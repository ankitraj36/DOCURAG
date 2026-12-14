"""
DocuRAG - Unified LLM & Vision Provider
Supports Google Gemini (google-genai) and OpenAI (GPT-4o / GPT-4o Vision).
"""
import asyncio
import base64
import json
import os
import re
from typing import Any, Dict, List, Optional, Tuple
import httpx
from loguru import logger
from app.core.config import get_settings

_MIME_MAP = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
    ".tiff": "image/tiff",
    ".tif": "image/tiff",
}


def extract_text_from_content(content: Any) -> str:
    """Normalize string or structured list-of-blocks LLM responses into plain text."""
    if content is None:
        return ""
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        parts: List[str] = []
        for item in content:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict) and item.get("text"):
                parts.append(str(item["text"]))
        return "\n".join(parts).strip()
    return str(content).strip()


def _is_valid_key(val: str, placeholders: Tuple[str, ...]) -> bool:
    cleaned = (val or "").strip()
    return bool(cleaned) and cleaned not in placeholders


def resolve_provider() -> Tuple[str, str, bool]:
    """Return (provider_name, model_name, is_configured)."""
    settings = get_settings()
    model = (settings.LLM_MODEL or "gemini-3.5-flash-lite").strip()
    has_google = _is_valid_key(settings.GOOGLE_API_KEY, ("your-google-api-key",))
    has_openai = _is_valid_key(settings.OPENAI_API_KEY, ("your-openai-api-key",))

    wants_openai = model.startswith(("gpt-", "o1", "o3", "o4"))
    if wants_openai and has_openai:
        return "openai", model, True
    if has_google:
        gemini_model = "gemini-3.5-flash-lite" if wants_openai else model
        return "google", gemini_model, True
    if has_openai:
        openai_model = model if wants_openai else "gpt-4o"
        return "openai", openai_model, True
    return "extractive", model, False


async def generate_text(
    prompt: str,
    system_prompt: Optional[str] = None,
    temperature: float = 0.1,
    max_tokens: int = 2048,
) -> Optional[str]:
    """Generate text using the active configured LLM provider."""
    provider, model, configured = resolve_provider()
    if not configured:
        return None

    settings = get_settings()
    if provider == "google":
        return await _google_generate_text(
            api_key=settings.GOOGLE_API_KEY,
            model=model,
            prompt=prompt,
            system_prompt=system_prompt,
            temperature=temperature,
            max_tokens=max_tokens,
        )
    if provider == "openai":
        return await _openai_generate_text(
            api_key=settings.OPENAI_API_KEY,
            model=model,
            prompt=prompt,
            system_prompt=system_prompt,
            temperature=temperature,
            max_tokens=max_tokens,
        )
    return None


async def generate_vision(
    image_path: str,
    prompt: str,
    temperature: float = 0.2,
    max_tokens: int = 2048,
) -> Optional[str]:
    """Analyze an image using Gemini Vision or GPT-4o Vision."""
    provider, model, configured = resolve_provider()
    if not configured:
        return None

    ext = os.path.splitext(image_path)[1].lower()
    mime_type = _MIME_MAP.get(ext, "image/png")

    with open(image_path, "rb") as f:
        image_bytes = f.read()

    # Convert unsupported formats (bmp/tiff) to PNG for broad API compatibility
    if ext in (".bmp", ".tiff", ".tif"):
        import io
        from PIL import Image

        with Image.open(io.BytesIO(image_bytes)) as img:
            buf = io.BytesIO()
            img.convert("RGB").save(buf, format="PNG")
            image_bytes = buf.getvalue()
            mime_type = "image/png"

    settings = get_settings()
    if provider == "google":
        return await _google_generate_vision(
            api_key=settings.GOOGLE_API_KEY,
            model=model,
            image_bytes=image_bytes,
            mime_type=mime_type,
            prompt=prompt,
            temperature=temperature,
            max_tokens=max_tokens,
        )
    if provider == "openai":
        return await _openai_generate_vision(
            api_key=settings.OPENAI_API_KEY,
            model=model,
            image_bytes=image_bytes,
            mime_type=mime_type,
            prompt=prompt,
            temperature=temperature,
            max_tokens=max_tokens,
        )
    return None


async def _google_generate_text(
    api_key: str,
    model: str,
    prompt: str,
    system_prompt: Optional[str],
    temperature: float,
    max_tokens: int,
) -> str:
    def _call() -> str:
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=api_key)
        cfg = types.GenerateContentConfig(
            temperature=temperature,
            max_output_tokens=max_tokens,
            system_instruction=system_prompt if system_prompt else None,
        )
        resp = client.models.generate_content(model=model, contents=prompt, config=cfg)
        text = getattr(resp, "text", None)
        if text:
            return text.strip()
        if getattr(resp, "candidates", None):
            parts = []
            for cand in resp.candidates:
                content = getattr(cand, "content", None)
                for p in getattr(content, "parts", []) or []:
                    if getattr(p, "text", None):
                        parts.append(p.text)
            if parts:
                return "\n".join(parts).strip()
        return ""

    return await asyncio.to_thread(_call)


async def _google_generate_vision(
    api_key: str,
    model: str,
    image_bytes: bytes,
    mime_type: str,
    prompt: str,
    temperature: float,
    max_tokens: int,
) -> str:
    def _call() -> str:
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=api_key)
        cfg = types.GenerateContentConfig(
            temperature=temperature,
            max_output_tokens=max_tokens,
        )
        resp = client.models.generate_content(
            model=model,
            contents=[
                types.Part.from_bytes(data=image_bytes, mime_type=mime_type),
                prompt,
            ],
            config=cfg,
        )
        return (getattr(resp, "text", None) or "").strip()

    return await asyncio.to_thread(_call)


async def _openai_generate_text(
    api_key: str,
    model: str,
    prompt: str,
    system_prompt: Optional[str],
    temperature: float,
    max_tokens: int,
) -> str:
    messages: List[Dict[str, str]] = []
    if system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    messages.append({"role": "user", "content": prompt})

    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.post(
            "https://api.openai.com/v1/chat/completions",
            headers={"Authorization": f"Bearer {api_key}"},
            json={
                "model": model,
                "messages": messages,
                "temperature": temperature,
                "max_tokens": max_tokens,
            },
        )
        resp.raise_for_status()
        data = resp.json()
        return extract_text_from_content(data["choices"][0]["message"]["content"])


async def _openai_generate_vision(
    api_key: str,
    model: str,
    image_bytes: bytes,
    mime_type: str,
    prompt: str,
    temperature: float,
    max_tokens: int,
) -> str:
    b64 = base64.b64encode(image_bytes).decode("utf-8")
    vision_model = model if "gpt-4" in model or model.startswith("o") else "gpt-4o"

    async with httpx.AsyncClient(timeout=90.0) as client:
        resp = await client.post(
            "https://api.openai.com/v1/chat/completions",
            headers={"Authorization": f"Bearer {api_key}"},
            json={
                "model": vision_model,
                "messages": [
                    {
                        "role": "user",
                        "content": [
                            {"type": "text", "text": prompt},
                            {
                                "type": "image_url",
                                "image_url": {"url": f"data:{mime_type};base64,{b64}"},
                            },
                        ],
                    }
                ],
                "temperature": temperature,
                "max_tokens": max_tokens,
            },
        )
        resp.raise_for_status()
        data = resp.json()
        return extract_text_from_content(data["choices"][0]["message"]["content"])


def parse_json_block(text: str) -> Optional[Dict[str, Any]]:
    """Extract and parse a JSON object from LLM markdown/text output safely."""
    if not text:
        return None
    cleaned = text.strip()
    fence_match = re.search(r"```(?:json)?\s*(\{.*\})\s*```", cleaned, re.DOTALL)
    if fence_match:
        cleaned = fence_match.group(1)
    else:
        brace_match = re.search(r"\{.*\}", cleaned, re.DOTALL)
        if brace_match:
            cleaned = brace_match.group(0)
    try:
        parsed = json.loads(cleaned)
        return parsed if isinstance(parsed, dict) else None
    except Exception as e:
        logger.debug(f"JSON parsing fallback triggered: {e}")
        return None
