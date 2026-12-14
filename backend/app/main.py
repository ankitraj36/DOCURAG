"""
DocuRAG - Main Application Entry Point
AI-Powered Multimodal Document & Image Search & Analysis
"""
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select

from app.core.config import get_settings, ensure_directories
from app.core.database import init_db, close_db, async_session_factory
from app.core.logging import setup_logging
from app.api import auth, documents, search, chat, image, evaluation
from app.models.models import Document


settings = get_settings()
logger = setup_logging()


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan: startup and shutdown."""
    logger.info(f"Starting {settings.APP_NAME} v{settings.APP_VERSION}")

    ensure_directories()
    await init_db()
    logger.info("Database initialized")

    # Sync FAISS index with valid documents in database to prune any orphaned vectors
    try:
        from app.services.embedding_service import EmbeddingService
        async with async_session_factory() as db:
            rows = (await db.execute(select(Document.id))).all()
            valid_ids = {r[0] for r in rows}
        await EmbeddingService().sync_valid_documents(valid_ids)
    except Exception as e:
        logger.warning(f"Vector index startup sync skipped: {e}")

    logger.info("DocuRAG backend ready")
    yield

    await close_db()
    logger.info("DocuRAG backend shut down")


app = FastAPI(
    title="DocuRAG API",
    description="AI-Powered Multimodal Document & Image Search & Analysis",
    version=settings.APP_VERSION,
    lifespan=lifespan,
)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        settings.FRONTEND_URL,
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
        "https://docurag-blond.vercel.app",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Register routers (document files and rendered page images are served through
# session-authenticated endpoints in documents.py rather than public static mounts)
app.include_router(auth.router)
app.include_router(documents.router)
app.include_router(search.router)
app.include_router(chat.router)
app.include_router(image.router)
app.include_router(evaluation.router)


@app.get("/")
async def root():
    return {
        "name": settings.APP_NAME,
        "version": settings.APP_VERSION,
        "description": "AI-Powered Multimodal Document & Image Search & Analysis",
        "docs": "/docs",
    }


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "app.main:app",
        host=settings.BACKEND_HOST,
        port=settings.BACKEND_PORT,
        reload=True,
    )
