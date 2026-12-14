"""
DocuRAG - Document API Routes
"""
import hashlib
import os
import shutil
import uuid
from pathlib import Path
from typing import Optional
from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from loguru import logger
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import get_current_user
from app.core.config import get_settings
from app.core.database import get_db
from app.models.models import (
    Document, DocumentImage, DocumentPage, DocumentStatus, FileType, User,
)
from app.schemas.schemas import (
    CompareRequest, CompareResponse,
    DocumentDetailResponse, DocumentListResponse, DocumentResponse, DocumentUploadResponse,
    PageExplainRequest, PageExplainResponse,
    SummarizeRequest, SummarizeResponse,
)

router = APIRouter(prefix="/api/documents", tags=["Documents"])
settings = get_settings()

ALLOWED_EXTENSIONS = {".pdf", ".docx", ".pptx", ".txt", ".jpg", ".jpeg", ".png"}


def get_file_type(filename: str) -> FileType:
    ext = os.path.splitext(filename)[1].lower().lstrip(".")
    try:
        return FileType(ext)
    except ValueError:
        raise HTTPException(status_code=400, detail=f"Unsupported file type: .{ext}")


def _safe_contained_path(base_dir: str, target_path: str) -> Path:
    """Prevent path traversal outside expected base directory."""
    base = Path(base_dir).resolve()
    target = Path(target_path).resolve()
    if base != target and base not in target.parents:
        raise HTTPException(status_code=403, detail="Access denied")
    return target


@router.post("/upload", response_model=DocumentUploadResponse)
async def upload_document(
    file: UploadFile = File(...),
    background_tasks: BackgroundTasks = BackgroundTasks(),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Upload a document, validate size/type, deduplicate per session, and queue processing."""
    raw_name = os.path.basename(file.filename or "").strip()
    if not raw_name:
        raise HTTPException(status_code=400, detail="Missing filename.")

    ext = os.path.splitext(raw_name)[1].lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"File type {ext or '(none)'} not supported. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}",
        )

    file_type = get_file_type(raw_name)
    os.makedirs(settings.UPLOAD_DIR, exist_ok=True)
    file_id = str(uuid.uuid4())
    safe_filename = f"{file_id}{ext}"
    file_path = os.path.join(settings.UPLOAD_DIR, safe_filename)

    max_size = settings.MAX_UPLOAD_SIZE_MB * 1024 * 1024
    file_size = 0
    sha256 = hashlib.sha256()

    try:
        with open(file_path, "wb") as out_f:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                file_size += len(chunk)
                if file_size > max_size:
                    raise HTTPException(
                        status_code=413,
                        detail=f"File exceeds maximum allowed size of {settings.MAX_UPLOAD_SIZE_MB} MB.",
                    )
                sha256.update(chunk)
                out_f.write(chunk)
    except HTTPException:
        if os.path.exists(file_path):
            os.remove(file_path)
        raise
    except Exception as e:
        if os.path.exists(file_path):
            os.remove(file_path)
        raise HTTPException(status_code=500, detail=f"Failed to save upload: {e}")

    if file_size == 0:
        if os.path.exists(file_path):
            os.remove(file_path)
        raise HTTPException(status_code=400, detail="Uploaded file is empty (0 bytes).")

    file_hash = sha256.hexdigest()

    # Check for duplicate upload within this same session
    dup_res = await db.execute(
        select(Document).where(
            Document.user_id == user.id,
            Document.file_hash == file_hash,
            Document.status != DocumentStatus.FAILED,
        )
    )
    existing = dup_res.scalar_one_or_none()
    if existing:
        if os.path.exists(file_path):
            os.remove(file_path)
        logger.info(f"Duplicate upload ignored for session {user.id}: {raw_name} -> {existing.id}")
        return DocumentUploadResponse(
            id=existing.id,
            filename=existing.original_filename,
            status=existing.status.value,
            message=f"Duplicate file detected — reusing '{existing.original_filename}'.",
            duplicate=True,
        )

    doc = Document(
        id=file_id,
        user_id=user.id,
        filename=safe_filename,
        original_filename=raw_name[:500],
        file_type=file_type,
        file_size=file_size,
        file_path=file_path,
        file_hash=file_hash,
        status=DocumentStatus.PENDING,
    )
    db.add(doc)
    await db.commit()

    logger.info(f"Document uploaded: {raw_name} ({file_size} bytes) -> {file_id}")
    background_tasks.add_task(process_document_task, file_id)

    return DocumentUploadResponse(
        id=file_id,
        filename=raw_name,
        status="pending",
        message="Document uploaded successfully. Processing started.",
        duplicate=False,
    )


async def process_document_task(document_id: str):
    """Background task to process a document. Delegates to the ingestion service."""
    from app.services.document_service import DocumentService
    try:
        service = DocumentService()
        await service.process_document(document_id)
    except Exception as e:
        logger.error(f"Error processing document {document_id}: {e}")


@router.get("", response_model=DocumentListResponse)
async def list_documents(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    file_type: Optional[str] = None,
    status: Optional[str] = None,
    search: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """List all documents strictly for the current session/user."""
    query = select(Document).where(Document.user_id == user.id)
    count_query = select(func.count(Document.id)).where(Document.user_id == user.id)

    if file_type:
        ft_norm = file_type.strip().lower()
        if ft_norm == "images":
            image_types = [FileType.JPG, FileType.JPEG, FileType.PNG]
            query = query.where(Document.file_type.in_(image_types))
            count_query = count_query.where(Document.file_type.in_(image_types))
        else:
            try:
                ft_enum = FileType(ft_norm)
            except ValueError:
                raise HTTPException(status_code=400, detail=f"Invalid file_type filter: {file_type}")
            query = query.where(Document.file_type == ft_enum)
            count_query = count_query.where(Document.file_type == ft_enum)

    if status:
        try:
            st_enum = DocumentStatus(status.strip().lower())
        except ValueError:
            raise HTTPException(status_code=400, detail=f"Invalid status filter: {status}")
        query = query.where(Document.status == st_enum)
        count_query = count_query.where(Document.status == st_enum)

    if search and search.strip():
        pattern = f"%{search.strip()}%"
        query = query.where(Document.original_filename.ilike(pattern))
        count_query = count_query.where(Document.original_filename.ilike(pattern))

    total = (await db.execute(count_query)).scalar() or 0
    query = query.order_by(Document.created_at.desc()).offset((page - 1) * page_size).limit(page_size)
    documents = (await db.execute(query)).scalars().all()

    return DocumentListResponse(
        documents=[DocumentResponse.model_validate(d) for d in documents],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/{document_id}", response_model=DocumentDetailResponse)
async def get_document(
    document_id: str,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Get full document details, extracted pages, OCR text, tables, and image metadata."""
    doc = (
        await db.execute(
            select(Document).where(Document.id == document_id, Document.user_id == user.id)
        )
    ).scalar_one_or_none()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")

    pages = (
        await db.execute(
            select(DocumentPage)
            .where(DocumentPage.document_id == document_id)
            .order_by(DocumentPage.page_number)
        )
    ).scalars().all()

    images = (
        await db.execute(
            select(DocumentImage)
            .where(DocumentImage.document_id == document_id)
            .order_by(DocumentImage.page_number)
        )
    ).scalars().all()
    imgs_by_page = {}
    for img in images:
        imgs_by_page.setdefault(img.page_number, []).append({
            "id": img.id,
            "image_type": img.image_type,
            "width": img.width,
            "height": img.height,
            "ocr_text": img.ocr_text,
        })

    base_data = DocumentResponse.model_validate(doc).model_dump()
    pages_payload = [
        {
            "page_number": p.page_number,
            "has_tables": p.has_tables,
            "has_images": p.has_images,
            "has_charts": p.has_charts,
            "text_content": p.text_content or "",
            "text_preview": (p.text_content or p.ocr_text or "")[:500],
            "ocr_text": p.ocr_text,
            "has_page_image": bool(p.page_image_path and os.path.exists(p.page_image_path)),
            "headings": (p.metadata_json or {}).get("headings", []),
            "section": (p.metadata_json or {}).get("section"),
            "tables": (p.metadata_json or {}).get("tables", []),
            "images": imgs_by_page.get(p.page_number, []),
        }
        for p in pages
    ]
    return DocumentDetailResponse(
        **base_data,
        pages=pages_payload,
        metadata_json=doc.metadata_json,
    )


@router.get("/{document_id}/file")
async def get_document_file(
    document_id: str,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Stream the original uploaded file after verifying session ownership."""
    doc = (
        await db.execute(
            select(Document).where(Document.id == document_id, Document.user_id == user.id)
        )
    ).scalar_one_or_none()
    if not doc or not doc.file_path or not os.path.exists(doc.file_path):
        raise HTTPException(status_code=404, detail="Document file not found")

    safe_path = _safe_contained_path(settings.UPLOAD_DIR, doc.file_path)
    return FileResponse(path=str(safe_path), filename=doc.original_filename)


@router.get("/{document_id}/pages/{page_number}/image")
async def get_page_image(
    document_id: str,
    page_number: int,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Serve the rendered PNG preview of a document page after session check."""
    doc = (
        await db.execute(
            select(Document).where(Document.id == document_id, Document.user_id == user.id)
        )
    ).scalar_one_or_none()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")

    page = (
        await db.execute(
            select(DocumentPage).where(
                DocumentPage.document_id == document_id,
                DocumentPage.page_number == page_number,
            )
        )
    ).scalar_one_or_none()
    if not page or not page.page_image_path or not os.path.exists(page.page_image_path):
        raise HTTPException(status_code=404, detail="Page image not found")

    # Image documents store page_image_path in UPLOAD_DIR; PDFs store in PROCESSED_DIR
    base_dir = settings.UPLOAD_DIR if page.page_image_path.startswith(settings.UPLOAD_DIR) else settings.PROCESSED_DIR
    safe_path = _safe_contained_path(base_dir, page.page_image_path)
    return FileResponse(path=str(safe_path), media_type="image/png")


@router.delete("/{document_id}")
async def delete_document(
    document_id: str,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Delete a document, its DB records, disk files, processed assets, and FAISS vectors."""
    doc = (
        await db.execute(
            select(Document).where(Document.id == document_id, Document.user_id == user.id)
        )
    ).scalar_one_or_none()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")

    from app.services.embedding_service import EmbeddingService
    await EmbeddingService().delete_document(document_id)

    if doc.file_path and os.path.exists(doc.file_path):
        os.remove(doc.file_path)

    proc_dir = os.path.join(settings.PROCESSED_DIR, document_id)
    if os.path.exists(proc_dir):
        shutil.rmtree(proc_dir, ignore_errors=True)

    await db.delete(doc)
    await db.commit()
    logger.info(f"Document deleted: {document_id}")
    return {"message": "Document deleted successfully"}


@router.post("/{document_id}/process")
async def reprocess_document(
    document_id: str,
    background_tasks: BackgroundTasks = BackgroundTasks(),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Reprocess an existing document cleanly."""
    doc = (
        await db.execute(
            select(Document).where(Document.id == document_id, Document.user_id == user.id)
        )
    ).scalar_one_or_none()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    if not doc.file_path or not os.path.exists(doc.file_path):
        raise HTTPException(status_code=404, detail="Source file missing on disk")

    doc.status = DocumentStatus.PENDING
    doc.error_message = None
    await db.commit()

    background_tasks.add_task(process_document_task, document_id)
    return {"message": "Reprocessing started"}


@router.post("/summarize", response_model=SummarizeResponse)
async def summarize_document(
    request: SummarizeRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Generate a structured summary of a document."""
    from app.services.rag_service import RAGService
    try:
        return await RAGService().summarize_document(request, db, user.id)
    except ValueError as e:
        msg = str(e)
        code = 404 if "not found" in msg.lower() else 400
        raise HTTPException(status_code=code, detail=msg)


@router.post("/compare", response_model=CompareResponse)
async def compare_documents(
    request: CompareRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Compare two or more documents."""
    from app.services.rag_service import RAGService
    try:
        return await RAGService().compare_documents(request, db, user.id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/explain-page", response_model=PageExplainResponse)
async def explain_page(
    request: PageExplainRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Explain everything on a specific page."""
    from app.services.rag_service import RAGService
    try:
        return await RAGService().explain_page(request, db, user.id)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
