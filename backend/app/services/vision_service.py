"""
DocuRAG - Vision Service
Image/chart/diagram analysis using Tesseract OCR and multimodal Vision LLMs
(Google Gemini Vision / OpenAI GPT-4o Vision).
"""
import asyncio
from typing import Any, Dict, List, Optional
from loguru import logger
from app.services.llm_provider import generate_vision, resolve_provider


class VisionService:
    """Service for analyzing images using OCR and vision-capable LLMs."""

    async def analyze_image(
        self, image_path: str, query: str = "Describe this image in detail."
    ) -> Dict[str, Any]:
        """Analyze an image with Tesseract OCR and multimodal Vision LLM."""
        result: Dict[str, Any] = {
            "analysis": "",
            "ocr_text": None,
            "detected_elements": [],
            "confidence_score": 0.0,
        }

        ocr_text = await self._run_ocr(image_path)
        result["ocr_text"] = ocr_text

        _, _, configured = resolve_provider()
        try:
            if configured:
                prompt = (
                    f"Analyze this image and answer the user request: {query}\n\n"
                    "Provide a structured, evidence-based analysis:\n"
                    "1. Visual overview of what the image shows\n"
                    "2. Any readable text visible in the image (do not invent unreadable text)\n"
                    "3. If it contains a chart/graph: axes, data points, trends, and conclusions\n"
                    "4. If it contains a table: structured markdown extraction\n"
                    "5. If it contains a diagram: components and relationships"
                )
                analysis = await generate_vision(image_path, prompt, temperature=0.2)
                if analysis:
                    result["analysis"] = analysis
                    result["confidence_score"] = 0.88
            if not result["analysis"]:
                if ocr_text:
                    result["analysis"] = f"Text extracted from image via OCR:\n\n{ocr_text}"
                    result["confidence_score"] = 0.6
                else:
                    result["analysis"] = (
                        "Image uploaded, but OCR detected no readable text and no Vision LLM API key is configured."
                    )
                    result["confidence_score"] = 0.2
        except Exception as e:
            logger.error(f"Vision analysis failed: {e}")
            if ocr_text:
                result["analysis"] = (
                    f"Vision LLM unavailable ({e}). Extracted OCR text:\n\n{ocr_text}"
                )
                result["confidence_score"] = 0.5
            else:
                result["analysis"] = f"Vision analysis encountered an error: {e}"
                result["confidence_score"] = 0.15

        result["detected_elements"] = self._detect_elements(ocr_text, result["analysis"])
        return result

    async def _run_ocr(self, image_path: str) -> Optional[str]:
        """Run OCR on an image asynchronously."""
        def _ocr_sync() -> Optional[str]:
            try:
                import pytesseract
                from PIL import Image

                with Image.open(image_path) as img:
                    if img.mode not in ("RGB", "L"):
                        img = img.convert("RGB")
                    text = pytesseract.image_to_string(img)
                return text.strip() if text and text.strip() else None
            except ImportError:
                logger.warning("pytesseract not installed")
                return None
            except Exception as e:
                logger.warning(f"OCR failed: {e}")
                return None

        return await asyncio.to_thread(_ocr_sync)

    def _detect_elements(self, ocr_text: Optional[str], analysis: str) -> List[str]:
        """Detect types of elements in the image."""
        elements: List[str] = []
        combined = f"{ocr_text or ''} {analysis}".lower()

        if any(w in combined for w in ["table", "row", "column", "header"]):
            elements.append("table")
        if any(w in combined for w in ["chart", "graph", "plot", "axis", "bar", "line"]):
            elements.append("chart")
        if any(w in combined for w in ["diagram", "flow", "architecture", "component"]):
            elements.append("diagram")
        if ocr_text and len(ocr_text) > 30:
            elements.append("text")
        if any(w in combined for w in ["photo", "image", "picture"]):
            elements.append("photo")

        return elements if elements else ["image"]
