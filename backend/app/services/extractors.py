"""
DocuRAG - File Content Extractors
Extract text, tables, headings, images, and OCR text from supported document formats.
"""
import asyncio
import io
import os
import statistics
from typing import Any, Dict, List, Optional, Tuple
from loguru import logger
from app.core.config import get_settings

settings = get_settings()


def _format_table_markdown(rows: List[List[Any]]) -> str:
    """Format extracted table rows cleanly as a Markdown table."""
    cleaned_rows: List[List[str]] = []
    for row in rows or []:
        cells = [str(cell).replace("\n", " ").strip() if cell is not None else "" for cell in row]
        if any(cells):
            cleaned_rows.append(cells)

    if not cleaned_rows:
        return ""
    if len(cleaned_rows) == 1 and len(cleaned_rows[0]) == 1:
        # Single-cell boxes are usually layout frames, not real tables
        return ""

    col_count = max(len(r) for r in cleaned_rows)
    normalized = [r + [""] * (col_count - len(r)) for r in cleaned_rows]

    header = "| " + " | ".join(normalized[0]) + " |"
    separator = "| " + " | ".join(["---"] * col_count) + " |"
    body = ["| " + " | ".join(r) + " |" for r in normalized[1:]]
    return "\n".join([header, separator, *body])


def _ocr_pil_image(img) -> Optional[str]:
    """Run Tesseract OCR on a PIL Image safely."""
    try:
        import pytesseract

        if img.mode not in ("RGB", "L"):
            img = img.convert("RGB")
        text = pytesseract.image_to_string(img)
        cleaned = text.strip() if text else ""
        return cleaned or None
    except ImportError:
        logger.warning("pytesseract not installed, skipping OCR")
        return None
    except Exception as e:
        logger.warning(f"OCR failed: {e}")
        return None


def _classify_image_heuristic(ocr_text: Optional[str], width: Optional[int], height: Optional[int]) -> str:
    """Classify an extracted image heuristically as chart, table_image, diagram, or embedded."""
    combined = (ocr_text or "").lower()
    if any(k in combined for k in ("axis", "chart", "%", "q1", "q2", "q3", "q4", "y-axis", "x-axis", "trend")):
        return "chart"
    if any(k in combined for k in ("architecture", "workflow", "pipeline", "step", "diagram", "component")):
        return "diagram"
    if combined.count("|") >= 2 or (ocr_text and len(ocr_text.splitlines()) >= 4 and len(ocr_text) > 80):
        return "table_image"
    return "embedded"


def _detect_page_headings(page) -> List[str]:
    """Heuristically extract headings from a PDF page using font size & bold styling."""
    headings: List[str] = []
    try:
        page_dict = page.get_text("dict")
        span_sizes: List[float] = []
        candidates: List[Tuple[str, float, bool]] = []

        for block in page_dict.get("blocks", []):
            if block.get("type") != 0:
                continue
            for line in block.get("lines", []):
                line_text_parts: List[str] = []
                line_sizes: List[float] = []
                is_bold = False
                for span in line.get("spans", []):
                    s_text = span.get("text", "").strip()
                    if not s_text:
                        continue
                    size = float(span.get("size", 0) or 0)
                    flags = int(span.get("flags", 0) or 0)
                    font = str(span.get("font", "")).lower()
                    if (flags & 16) or "bold" in font:
                        is_bold = True
                    span_sizes.append(size)
                    line_sizes.append(size)
                    line_text_parts.append(s_text)

                line_text = " ".join(line_text_parts).strip()
                if line_text and line_sizes and 2 <= len(line_text) <= 120:
                    candidates.append((line_text, max(line_sizes), is_bold))

        if not span_sizes:
            return []
        body_size = statistics.median(span_sizes)
        for text, max_size, is_bold in candidates:
            if max_size >= body_size * 1.18 or (is_bold and max_size >= body_size * 1.02 and len(text.split()) <= 12):
                if text not in headings:
                    headings.append(text)
    except Exception:
        pass
    return headings[:10]


def _is_pixmap_non_blank(pix) -> bool:
    """Check whether a rendered page pixmap contains visible non-white content."""
    try:
        import numpy as np

        arr = np.frombuffer(pix.samples, dtype=np.uint8)
        if arr.size == 0:
            return False
        return float(arr.std()) > 2.5
    except Exception:
        return bool(pix and pix.samples)


def _extract_pdf_sync(file_path: str, document_id: str) -> Dict[str, Any]:
    """Synchronous PDF parser with heuristic heading/table/image extraction and OCR."""
    import pymupdf
    from PIL import Image

    try:
        doc = pymupdf.open(file_path)
    except Exception as e:
        raise ValueError(f"Corrupted or unreadable PDF file: {e}")

    try:
        if doc.needs_pass:
            unlocked = False
            try:
                unlocked = bool(doc.authenticate(""))
            except Exception:
                unlocked = False
            if not unlocked or doc.is_encrypted:
                raise ValueError("PDF is password-protected. Please unlock the PDF before uploading.")

        if len(doc) == 0:
            raise ValueError("Empty PDF: document contains 0 pages.")

        raw_meta = doc.metadata or {}
        doc_metadata = {
            "title": (raw_meta.get("title") or "").strip() or None,
            "author": (raw_meta.get("author") or "").strip() or None,
            "subject": (raw_meta.get("subject") or "").strip() or None,
        }

        output_dir = os.path.join(settings.PROCESSED_DIR, document_id)
        os.makedirs(output_dir, exist_ok=True)
        img_dir = os.path.join(output_dir, "images")
        os.makedirs(img_dir, exist_ok=True)

        pages_data: List[Dict[str, Any]] = []
        current_section: Optional[str] = None
        any_ocr_applied = False
        has_any_content = False

        for page_num in range(len(doc)):
            page = doc[page_num]
            text = (page.get_text("text") or "").strip()

            headings = _detect_page_headings(page)
            if headings:
                current_section = headings[0]

            # Extract tables as Markdown
            tables: List[str] = []
            try:
                table_data = page.find_tables()
                if table_data and table_data.tables:
                    for table in table_data.tables:
                        md_table = _format_table_markdown(table.extract())
                        if md_table:
                            tables.append(md_table)
            except Exception as e:
                logger.debug(f"Table extraction failed on page {page_num + 1}: {e}")

            # Extract unique embedded images (skip tiny icons/spacers)
            images: List[Dict[str, Any]] = []
            seen_xrefs = set()
            image_ocr_parts: List[str] = []
            image_list = page.get_images(full=True)
            for img_idx, img in enumerate(image_list):
                xref = img[0]
                if xref in seen_xrefs:
                    continue
                seen_xrefs.add(xref)
                try:
                    base_image = doc.extract_image(xref)
                    if not base_image:
                        continue
                    width = base_image.get("width") or 0
                    height = base_image.get("height") or 0
                    if width < 40 or height < 40:
                        continue

                    img_ext = base_image.get("ext", "png")
                    img_filename = f"page_{page_num + 1}_img_{img_idx + 1}.{img_ext}"
                    img_path = os.path.join(img_dir, img_filename)

                    with open(img_path, "wb") as f:
                        f.write(base_image["image"])

                    img_ocr = None
                    # OCR large embedded images on mixed text+image pages (max 5 per page)
                    if width >= 120 and height >= 120 and len(image_ocr_parts) < 5:
                        with Image.open(io.BytesIO(base_image["image"])) as pil_img:
                            img_ocr = _ocr_pil_image(pil_img)
                        if img_ocr:
                            any_ocr_applied = True
                            if img_ocr not in text:
                                image_ocr_parts.append(img_ocr)

                    img_type = _classify_image_heuristic(img_ocr, width, height)
                    images.append({
                        "path": img_path,
                        "type": img_type,
                        "width": width,
                        "height": height,
                        "ocr_text": img_ocr,
                    })
                except Exception as e:
                    logger.debug(f"Image extraction failed on page {page_num + 1}: {e}")

            # Render page image once for viewer and blankness detection
            page_img_path = os.path.join(output_dir, f"page_{page_num + 1}.png")
            non_blank = False
            pix = None
            try:
                pix = page.get_pixmap(dpi=150)
                non_blank = _is_pixmap_non_blank(pix)
                pix.save(page_img_path)
            except Exception:
                page_img_path = None
            finally:
                pix = None

            # Scanned page OCR when native text is scarce and page has visual content
            ocr_text: Optional[str] = None
            if len(text) < 50 and (images or non_blank):
                ocr_pix = None
                try:
                    ocr_pix = page.get_pixmap(dpi=250)
                    img_data = ocr_pix.tobytes("png")
                    with Image.open(io.BytesIO(img_data)) as pil_page:
                        ocr_text = _ocr_pil_image(pil_page)
                    if ocr_text:
                        any_ocr_applied = True
                except Exception as e:
                    logger.warning(f"OCR failed on page {page_num + 1}: {e}")
                finally:
                    ocr_pix = None
            elif image_ocr_parts:
                ocr_text = "\n\n".join(image_ocr_parts)

            has_charts = any(img.get("type") == "chart" for img in images)
            if text or ocr_text or tables or images:
                has_any_content = True

            pages_data.append({
                "page_number": page_num + 1,
                "text": text,
                "tables": tables,
                "images": images,
                "headings": headings,
                "section": current_section,
                "has_tables": len(tables) > 0,
                "has_images": len(images) > 0,
                "has_charts": has_charts,
                "ocr_text": ocr_text,
                "page_image_path": page_img_path,
            })

        if not has_any_content:
            raise ValueError("Empty PDF: no extractable text, tables, or images found.")

        logger.info(
            f"PDF extracted: {len(pages_data)} pages, ocr_applied={any_ocr_applied}"
        )
        return {
            "metadata": doc_metadata,
            "ocr_applied": any_ocr_applied,
            "pages": pages_data,
        }
    finally:
        doc.close()


async def extract_pdf(file_path: str, document_id: str) -> Dict[str, Any]:
    """Extract content from PDF asynchronously using a worker thread."""
    return await asyncio.to_thread(_extract_pdf_sync, file_path, document_id)


def _extract_docx_sync(file_path: str, document_id: str) -> Dict[str, Any]:
    """Extract content from DOCX files."""
    from docx import Document as DocxDocument

    try:
        doc = DocxDocument(file_path)
    except Exception as e:
        raise ValueError(f"Corrupted or unreadable DOCX file: {e}")

    full_text: List[str] = []
    tables: List[str] = []
    current_section: Optional[str] = None

    for para in doc.paragraphs:
        if para.text and para.text.strip():
            if para.style and para.style.name and "Heading" in para.style.name:
                current_section = para.text.strip()
            full_text.append(para.text.strip())

    for table in doc.tables:
        rows = [[cell.text.strip() for cell in row.cells] for row in table.rows]
        md_table = _format_table_markdown(rows)
        if md_table:
            tables.append(md_table)

    combined_text = "\n\n".join(full_text)
    if not combined_text.strip() and not tables:
        raise ValueError("Empty DOCX: no extractable text or tables found.")

    pages_data: List[Dict[str, Any]] = []
    chars_per_page = 3000

    for i in range(0, max(1, len(combined_text)), chars_per_page):
        page_text = combined_text[i:i + chars_per_page]
        page_num = (i // chars_per_page) + 1
        page_tables = tables if page_num == 1 else []
        pages_data.append({
            "page_number": page_num,
            "text": page_text,
            "tables": page_tables,
            "images": [],
            "section": current_section,
            "has_tables": len(page_tables) > 0,
            "has_images": False,
            "has_charts": False,
            "ocr_text": None,
        })

    core_props = getattr(doc, "core_properties", None)
    metadata = {
        "title": getattr(core_props, "title", None) or None,
        "author": getattr(core_props, "author", None) or None,
        "subject": getattr(core_props, "subject", None) or None,
    }
    logger.info(f"DOCX extracted: {len(pages_data)} pages")
    return {"metadata": metadata, "ocr_applied": False, "pages": pages_data}


async def extract_docx(file_path: str, document_id: str) -> Dict[str, Any]:
    """Extract content from DOCX asynchronously."""
    return await asyncio.to_thread(_extract_docx_sync, file_path, document_id)


def _extract_pptx_sync(file_path: str, document_id: str) -> Dict[str, Any]:
    """Extract content from PPTX files."""
    from pptx import Presentation

    try:
        prs = Presentation(file_path)
    except Exception as e:
        raise ValueError(f"Corrupted or unreadable PPTX file: {e}")

    pages_data: List[Dict[str, Any]] = []
    has_any_content = False

    for slide_num, slide in enumerate(prs.slides, 1):
        text_parts: List[str] = []
        tables: List[str] = []
        slide_title: Optional[str] = None

        if slide.shapes.title and slide.shapes.title.text:
            slide_title = slide.shapes.title.text.strip()

        for shape in slide.shapes:
            if shape.has_text_frame:
                for para in shape.text_frame.paragraphs:
                    if para.text and para.text.strip():
                        text_parts.append(para.text.strip())

            if shape.has_table:
                rows = [[cell.text.strip() for cell in row.cells] for row in shape.table.rows]
                md_table = _format_table_markdown(rows)
                if md_table:
                    tables.append(md_table)

        if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
            notes = slide.notes_slide.notes_text_frame.text.strip()
            if notes:
                text_parts.append(f"[Speaker Notes]\n{notes}")

        slide_text = "\n".join(text_parts)
        if slide_text.strip() or tables:
            has_any_content = True

        pages_data.append({
            "page_number": slide_num,
            "text": slide_text,
            "tables": tables,
            "images": [],
            "section": slide_title,
            "has_tables": len(tables) > 0,
            "has_images": False,
            "has_charts": False,
            "ocr_text": None,
        })

    if not pages_data or not has_any_content:
        raise ValueError("Empty PPTX: no extractable slide text or tables found.")

    logger.info(f"PPTX extracted: {len(pages_data)} slides")
    return {"metadata": {}, "ocr_applied": False, "pages": pages_data}


async def extract_pptx(file_path: str, document_id: str) -> Dict[str, Any]:
    """Extract content from PPTX asynchronously."""
    return await asyncio.to_thread(_extract_pptx_sync, file_path, document_id)


def _extract_txt_sync(file_path: str, document_id: str) -> Dict[str, Any]:
    """Extract content from plain text files."""
    with open(file_path, "r", encoding="utf-8", errors="replace") as f:
        content = f.read()

    if not content.strip():
        raise ValueError("Empty text file.")

    lines = content.split("\n")
    lines_per_page = 60
    pages_data: List[Dict[str, Any]] = []

    for i in range(0, len(lines), lines_per_page):
        page_lines = lines[i:i + lines_per_page]
        page_text = "\n".join(page_lines)
        page_num = (i // lines_per_page) + 1
        pages_data.append({
            "page_number": page_num,
            "text": page_text,
            "tables": [],
            "images": [],
            "section": None,
            "has_tables": False,
            "has_images": False,
            "has_charts": False,
            "ocr_text": None,
        })

    logger.info(f"TXT extracted: {len(pages_data)} pages")
    return {"metadata": {}, "ocr_applied": False, "pages": pages_data}


async def extract_txt(file_path: str, document_id: str) -> Dict[str, Any]:
    """Extract content from TXT asynchronously."""
    return await asyncio.to_thread(_extract_txt_sync, file_path, document_id)


def _extract_image_sync(file_path: str, document_id: str) -> Dict[str, Any]:
    """Extract content from image files using OCR."""
    from PIL import Image

    try:
        with Image.open(file_path) as img:
            width, height = img.size
            ocr_text = _ocr_pil_image(img)
    except Exception as e:
        raise ValueError(f"Corrupted or unreadable image file: {e}")

    img_type = _classify_image_heuristic(ocr_text, width, height)
    return {
        "metadata": {},
        "ocr_applied": bool(ocr_text),
        "pages": [{
            "page_number": 1,
            "text": "",
            "tables": [],
            "images": [{
                "path": file_path,
                "type": img_type,
                "width": width,
                "height": height,
                "ocr_text": ocr_text,
            }],
            "section": None,
            "has_tables": img_type == "table_image",
            "has_images": True,
            "has_charts": img_type == "chart",
            "ocr_text": ocr_text,
            "page_image_path": file_path,
        }],
    }


async def extract_image(file_path: str, document_id: str) -> Dict[str, Any]:
    """Extract content from image files asynchronously."""
    return await asyncio.to_thread(_extract_image_sync, file_path, document_id)
