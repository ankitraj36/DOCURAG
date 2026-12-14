"""
DocuRAG Backend - Core Configuration
"""
import json
import os
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict

from pydantic_settings import BaseSettings

BACKEND_DIR = Path(__file__).resolve().parent.parent.parent
RUNTIME_SETTINGS_FILE = BACKEND_DIR / "data" / "runtime_settings.json"


def _resolve_backend_path(raw_path: str) -> str:
    p = Path(raw_path)
    if p.is_absolute():
        return str(p)
    return str((BACKEND_DIR / p).resolve())


def _resolve_database_url(url: str) -> str:
    prefix = "sqlite+aiosqlite:///./"
    if url.startswith(prefix):
        rel = url[len(prefix):]
        abs_path = (BACKEND_DIR / rel).resolve()
        return f"sqlite+aiosqlite:///{abs_path}"
    return url


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    # App
    APP_NAME: str = "DocuRAG"
    APP_VERSION: str = "1.0.0"
    DEBUG: bool = False

    # Security
    SECRET_KEY: str = "dev-secret-key-change-in-production"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 1440

    # Database
    DATABASE_URL: str = f"sqlite+aiosqlite:///{(BACKEND_DIR / 'data' / 'docurag.db').resolve()}"

    # LLM
    GOOGLE_API_KEY: str = ""
    OPENAI_API_KEY: str = ""
    LLM_MODEL: str = "gemini-3.5-flash-lite"
    EMBEDDING_MODEL: str = "all-MiniLM-L6-v2"

    # Storage paths
    UPLOAD_DIR: str = str((BACKEND_DIR / "data" / "uploads").resolve())
    PROCESSED_DIR: str = str((BACKEND_DIR / "data" / "processed").resolve())
    VECTOR_DIR: str = str((BACKEND_DIR / "data" / "vectors").resolve())

    # Server
    BACKEND_HOST: str = "0.0.0.0"
    BACKEND_PORT: int = 8000
    FRONTEND_URL: str = "http://localhost:5173"
    MAX_UPLOAD_SIZE_MB: int = 50

    # OCR
    OCR_ENGINE: str = "tesseract"

    # Vector DB
    VECTOR_DB: str = "faiss"
    FAISS_INDEX_PATH: str = str((BACKEND_DIR / "data" / "vectors" / "faiss_index").resolve())

    # Chunking
    CHUNK_SIZE: int = 512
    CHUNK_OVERLAP: int = 50

    # Retrieval
    TOP_K: int = 10
    RERANK_TOP_K: int = 5

    # Logging
    LOG_LEVEL: str = "INFO"

    model_config = {
        "env_file": str(BACKEND_DIR / ".env"),
        "env_file_encoding": "utf-8",
        "case_sensitive": True,
        "extra": "ignore",
    }

    def model_post_init(self, __context: Any) -> None:
        self.DATABASE_URL = _resolve_database_url(self.DATABASE_URL)
        self.UPLOAD_DIR = _resolve_backend_path(self.UPLOAD_DIR)
        self.PROCESSED_DIR = _resolve_backend_path(self.PROCESSED_DIR)
        self.VECTOR_DIR = _resolve_backend_path(self.VECTOR_DIR)
        self.FAISS_INDEX_PATH = _resolve_backend_path(self.FAISS_INDEX_PATH)
        self._apply_runtime_overrides()

    def _apply_runtime_overrides(self) -> None:
        if RUNTIME_SETTINGS_FILE.exists():
            try:
                data = json.loads(RUNTIME_SETTINGS_FILE.read_text(encoding="utf-8"))
                allowed = {
                    "LLM_MODEL", "EMBEDDING_MODEL", "CHUNK_SIZE",
                    "CHUNK_OVERLAP", "TOP_K", "RERANK_TOP_K", "OCR_ENGINE",
                }
                for key, val in data.items():
                    if key in allowed and val is not None:
                        setattr(self, key, val)
            except Exception:
                pass


@lru_cache()
def get_settings() -> Settings:
    """Get cached settings instance."""
    return Settings()


def save_runtime_overrides(updates: Dict[str, Any]) -> Settings:
    """Persist safe non-secret runtime settings and apply immediately."""
    settings = get_settings()
    allowed = {
        "LLM_MODEL", "EMBEDDING_MODEL", "CHUNK_SIZE",
        "CHUNK_OVERLAP", "TOP_K", "RERANK_TOP_K", "OCR_ENGINE",
    }
    current: Dict[str, Any] = {}
    if RUNTIME_SETTINGS_FILE.exists():
        try:
            current = json.loads(RUNTIME_SETTINGS_FILE.read_text(encoding="utf-8"))
        except Exception:
            current = {}

    for key, val in updates.items():
        if key in allowed and val is not None:
            current[key] = val
            setattr(settings, key, val)

    RUNTIME_SETTINGS_FILE.parent.mkdir(parents=True, exist_ok=True)
    RUNTIME_SETTINGS_FILE.write_text(json.dumps(current, indent=2), encoding="utf-8")
    return settings


def ensure_directories():
    """Create required data directories."""
    settings = get_settings()
    dirs = [
        settings.UPLOAD_DIR,
        settings.PROCESSED_DIR,
        settings.VECTOR_DIR,
        os.path.join(settings.UPLOAD_DIR, "images"),
        os.path.join(settings.PROCESSED_DIR, "images"),
        os.path.join(settings.PROCESSED_DIR, "text"),
        os.path.join(settings.PROCESSED_DIR, "metadata"),
        str(BACKEND_DIR / "logs"),
    ]
    for d in dirs:
        Path(d).mkdir(parents=True, exist_ok=True)
