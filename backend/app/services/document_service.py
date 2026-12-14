"""
DocuRAG - Document Processing Service
Handles end-to-end document ingestion: extraction, OCR, chunking, embedding.
"""
import re
import time
import uuid
from datetime import datetime
from typing import Any, Dict, List
from loguru import logger
from sqlalchemy import delete, select

from app.core.config import get_settings
from app.core.database import async_session_factory
from app.models.models import (
    Document, DocumentPage, DocumentChunk, DocumentImage,
    DocumentStatus, ContentType, FileType,
)

settings = get_settings()


class DocumentService:
    """Service for processing uploaded documents."""

    async def process_document(self, document_id: str):
        """
        Main processing pipeline for a document:
        1. Clean up prior derived rows/vectors (supports safe reprocessing)
        2. Extract text, headings, tables, images, and OCR
        3. Generate structure-aware chunks
        4. Generate embeddings and index in FAISS
        5. Update document statistics and status
        """
        async with async_session_factory() as db:
            doc = None
            try:
                result = await db.execute(select(Document).where(Document.id == document_id))
                doc = result.scalar_one_or_none()
                if not doc:
                    logger.error(f"Document not found: {document_id}")
                    return

                doc.status = DocumentStatus.PROCESSING
                doc.error_message = None
                await db.commit()

                # Clean up any prior derived records/vectors in case of reprocessing
                await db.execute(delete(DocumentChunk).where(DocumentChunk.document_id == doc.id))
                await db.execute(delete(DocumentImage).where(DocumentImage.document_id == doc.id))
                await db.execute(delete(DocumentPage).where(DocumentPage.document_id == doc.id))
                await db.flush()

                from app.services.embedding_service import EmbeddingService
                embedding_service = EmbeddingService()
                await embedding_service.delete_document(doc.id)

                logger.info(f"Processing document: {doc.original_filename} ({doc.file_type.value})")
                start = time.time()

                # Step 1: Extract content
                extraction = await self._extract_content(doc)
                pages_data = extraction.get("pages", [])
                doc_meta = extraction.get("metadata", {})
                ocr_applied = bool(extraction.get("ocr_applied", False))

                if doc_meta.get("title"):
                    doc.title = doc_meta["title"][:500]
                if doc_meta.get("author"):
                    doc.author = doc_meta["author"][:255]
                if doc_meta.get("subject"):
                    doc.subject = doc_meta["subject"][:500]

                # Step 2: Store pages & images
                total_words = 0
                total_tables = 0
                total_images = 0

                for page_data in pages_data:
                    page_text = page_data.get("text", "") or ""
                    page_ocr = page_data.get("ocr_text") or ""
                    if page_ocr.strip():
                        ocr_applied = True

                    page = DocumentPage(
                        document_id=doc.id,
                        page_number=page_data["page_number"],
                        text_content=page_text,
                        has_tables=page_data.get("has_tables", False),
                        has_images=page_data.get("has_images", False),
                        has_charts=page_data.get("has_charts", False),
                        ocr_text=page_ocr or None,
                        page_image_path=page_data.get("page_image_path"),
                        metadata_json={
                            "headings": page_data.get("headings", []),
                            "section": page_data.get("section"),
                            "tables": page_data.get("tables", []),
                        },
                    )
                    db.add(page)

                    combined_page_words = len(page_text.split()) + (
                        len(page_ocr.split()) if page_ocr and not page_text.strip() else 0
                    )
                    total_words += combined_page_words
                    if page_data.get("has_tables"):
                        total_tables += len(page_data.get("tables", []))
                    if page_data.get("has_images"):
                        total_images += len(page_data.get("images", []))

                    for img_data in page_data.get("images", []):
                        img = DocumentImage(
                            document_id=doc.id,
                            page_number=page_data["page_number"],
                            image_path=img_data["path"],
                            image_type=img_data.get("type", "embedded"),
                            ocr_text=img_data.get("ocr_text"),
                            width=img_data.get("width"),
                            height=img_data.get("height"),
                        )
                        db.add(img)

                # Step 3: Generate chunks (never skip scanned OCR or table-only pages)
                chunks = await self._generate_chunks(doc, pages_data)
                if not chunks:
                    raise ValueError("No searchable content could be extracted from this document.")

                chunk_models: List[DocumentChunk] = []
                for i, chunk_data in enumerate(chunks):
                    chunk_id = str(uuid.uuid4())
                    chunk_data["chunk_id"] = chunk_id
                    chunk = DocumentChunk(
                        id=chunk_id,
                        document_id=doc.id,
                        page_number=chunk_data.get("page_number"),
                        chunk_index=i,
                        content=chunk_data["content"],
                        content_type=ContentType(chunk_data.get("content_type", "text")),
                        section=chunk_data.get("section"),
                        token_count=len(chunk_data["content"].split()),
                        metadata_json={
                            "document_name": doc.original_filename,
                            "page_number": chunk_data.get("page_number"),
                            "content_type": chunk_data.get("content_type", "text"),
                            "section": chunk_data.get("section"),
                        },
                    )
                    db.add(chunk)
                    chunk_models.append(chunk)

                await db.flush()

                # Step 4: Generate embeddings & store in FAISS
                await self._generate_embeddings(doc.id, chunks, chunk_models, embedding_service)

                # Step 5: Update document stats
                doc.num_pages = len(pages_data)
                doc.num_words = total_words
                doc.num_tables = total_tables
                doc.num_images = total_images
                doc.num_chunks = len(chunks)
                doc.ocr_applied = ocr_applied
                doc.status = DocumentStatus.PROCESSED
                doc.error_message = None
                doc.processed_at = datetime.utcnow()

                await db.commit()

                elapsed = time.time() - start
                logger.info(
                    f"Document processed: {doc.original_filename} | "
                    f"{len(pages_data)} pages, {len(chunks)} chunks, "
                    f"{total_words} words, ocr={ocr_applied} in {elapsed:.1f}s"
                )

            except Exception as e:
                logger.error(f"Failed to process document {document_id}: {e}")
                try:
                    await db.rollback()
                    res = await db.execute(select(Document).where(Document.id == document_id))
                    failed_doc = res.scalar_one_or_none()
                    if failed_doc:
                        failed_doc.status = DocumentStatus.FAILED
                        failed_doc.error_message = str(e)[:1000]
                        await db.commit()
                except Exception as inner_e:
                    logger.error(f"Failed to persist error status for {document_id}: {inner_e}")

    async def _extract_content(self, doc: Document) -> Dict[str, Any]:
        """Extract content from document based on file type."""
        from app.services.extractors import (
            extract_pdf, extract_docx, extract_pptx, extract_txt, extract_image,
        )

        extractors = {
            FileType.PDF: extract_pdf,
            FileType.DOCX: extract_docx,
            FileType.PPTX: extract_pptx,
            FileType.TXT: extract_txt,
            FileType.JPG: extract_image,
            FileType.JPEG: extract_image,
            FileType.PNG: extract_image,
        }

        extractor = extractors.get(doc.file_type)
        if not extractor:
            raise ValueError(f"No extractor for file type: {doc.file_type}")

        return await extractor(doc.file_path, doc.id)

    async def _generate_chunks(self, doc: Document, pages_data: List[Dict]) -> List[Dict[str, Any]]:
        """Generate text, table, and OCR chunks with metadata from extracted pages."""
        chunks: List[Dict[str, Any]] = []
        chunk_size = max(64, int(settings.CHUNK_SIZE))
        overlap = max(0, min(int(settings.CHUNK_OVERLAP), chunk_size - 1))

        for page_data in pages_data:
            page_num = page_data["page_number"]
            section = page_data.get("section")
            text = (page_data.get("text") or "").strip()

            if text:
                for chunk_text in self._split_text(text, chunk_size=chunk_size, overlap=overlap):
                    chunks.append({
                        "content": chunk_text,
                        "page_number": page_num,
                        "content_type": "text",
                        "section": section,
                    })

            for table in page_data.get("tables", []):
                table_text = table if isinstance(table, str) else str(table)
                if table_text.strip():
                    for t_chunk in self._split_text(table_text.strip(), chunk_size=chunk_size, overlap=0):
                        chunks.append({
                            "content": t_chunk,
                            "page_number": page_num,
                            "content_type": "table",
                            "section": section or "Table",
                        })

            ocr_text = (page_data.get("ocr_text") or "").strip()
            if ocr_text:
                for ocr_chunk in self._split_text(ocr_text, chunk_size=chunk_size, overlap=overlap):
                    chunks.append({
                        "content": ocr_chunk,
                        "page_number": page_num,
                        "content_type": "text",
                        "section": section or "OCR",
                    })

        return chunks

    def _split_text(self, text: str, chunk_size: int = 512, overlap: int = 50) -> List[str]:
        """Split text into sentence/paragraph-aware overlapping chunks by word count."""
        cleaned = text.strip()
        if not cleaned:
            return []

        overlap = max(0, min(overlap, chunk_size - 1))
        total_words = len(cleaned.split())
        if total_words <= chunk_size:
            return [cleaned]

        # Split into paragraphs first, then sentences if a paragraph exceeds chunk_size
        units: List[str] = []
        for para in re.split(r"\n{2,}", cleaned):
            para = para.strip()
            if not para:
                continue
            if len(para.split()) <= chunk_size:
                units.append(para)
            else:
                sentences = re.split(r"(?<=[.!?])\s+|\n+", para)
                for s in sentences:
                    s = s.strip()
                    if not s:
                        continue
                    s_words = s.split()
                    if len(s_words) <= chunk_size:
                        units.append(s)
                    else:
                        step = max(1, chunk_size - overlap)
                        for idx in range(0, len(s_words), step):
                            units.append(" ".join(s_words[idx:idx + chunk_size]))

        chunks: List[str] = []
        current_units: List[str] = []
        current_words = 0

        for unit in units:
            u_words = len(unit.split())
            if current_units and current_words + u_words > chunk_size:
                chunk_str = "\n".join(current_units).strip()
                if chunk_str:
                    chunks.append(chunk_str)

                # Carry trailing overlap words into next chunk
                if overlap > 0:
                    tail_words = chunk_str.split()[-overlap:]
                    tail_text = " ".join(tail_words)
                    current_units = [tail_text, unit] if tail_text else [unit]
                    current_words = len(tail_words) + u_words
                else:
                    current_units = [unit]
                    current_words = u_words
            else:
                current_units.append(unit)
                current_words += u_words

        if current_units:
            final_chunk = "\n".join(current_units).strip()
            if final_chunk:
                chunks.append(final_chunk)

        return chunks

    async def _generate_embeddings(
        self,
        document_id: str,
        chunks: List[Dict[str, Any]],
        chunk_models: List[DocumentChunk],
        embedding_service,
    ):
        """Generate embeddings for chunks and store in vector database."""
        texts = [c["content"] for c in chunks]
        metadatas = [
            {
                "chunk_id": c["chunk_id"],
                "document_id": document_id,
                "page_number": c.get("page_number"),
                "content_type": c.get("content_type", "text"),
                "section": c.get("section"),
                "chunk_index": i,
            }
            for i, c in enumerate(chunks)
        ]

        await embedding_service.add_documents(texts, metadatas, document_id)

        for idx, chunk in enumerate(chunk_models):
            chunk.has_embedding = True
            chunk.embedding_id = chunks[idx]["chunk_id"]
