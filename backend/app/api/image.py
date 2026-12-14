"""
DocuRAG - Image Analysis API Routes
"""
import os
import uuid
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from loguru import logger
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import get_current_user
from app.core.config import get_settings
from app.core.database import get_db
from app.models.models import User
from app.schemas.schemas import ImageAnalysisResponse

router = APIRouter(prefix="/api/image", tags=["Image Analysis"])
settings = get_settings()

ALLOWED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".bmp", ".tiff", ".tif", ".webp"}
MAX_IMAGE_BYTES = 20 * 1024 * 1024


@router.post("/analyze", response_model=ImageAnalysisResponse)
async def analyze_image(
    file: UploadFile = File(...),
    query: str = Form(default="Describe this image in detail."),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """
    Analyze an uploaded image using Tesseract OCR and Vision LLM.
    Validates type, size, and integrity, and cleans up temporary uploads afterward.
    """
    raw_name = os.path.basename(file.filename or "").strip()
    if not raw_name:
        raise HTTPException(status_code=400, detail="Missing image filename.")

    ext = os.path.splitext(raw_name)[1].lower()
    if ext not in ALLOWED_IMAGE_EXTENSIONS:
        raise HTTPException(status_code=400, detail=f"Unsupported image type: {ext}")

    image_id = str(uuid.uuid4())
    image_filename = f"{image_id}{ext}"
    image_path = os.path.join(settings.UPLOAD_DIR, "images", image_filename)
    os.makedirs(os.path.dirname(image_path), exist_ok=True)

    size = 0
    try:
        with open(image_path, "wb") as f:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                size += len(chunk)
                if size > MAX_IMAGE_BYTES:
                    raise HTTPException(status_code=413, detail="Image exceeds 20 MB limit.")
                f.write(chunk)

        if size == 0:
            raise HTTPException(status_code=400, detail="Uploaded image file is empty.")

        # Validate image integrity via PIL
        from PIL import Image
        try:
            with Image.open(image_path) as img:
                img.verify()
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid or corrupted image file.")

        logger.info(f"Image uploaded for analysis: {raw_name} -> {image_id}")

        from app.services.vision_service import VisionService
        result = await VisionService().analyze_image(image_path, query)

        return ImageAnalysisResponse(
            image_id=image_id,
            analysis=result.get("analysis", ""),
            ocr_text=result.get("ocr_text"),
            detected_elements=result.get("detected_elements", []),
            confidence_score=result.get("confidence_score", 0.0),
        )
    finally:
        if os.path.exists(image_path):
            try:
                os.remove(image_path)
            except Exception:
                pass
