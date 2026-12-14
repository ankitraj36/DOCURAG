"""
DocuRAG Backend - Database Engine & Session Management
"""
from pathlib import Path
from typing import AsyncGenerator

from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import DeclarativeBase
from app.core.config import get_settings

settings = get_settings()

# Ensure SQLite directory exists before creating engine
if settings.DATABASE_URL.startswith("sqlite+aiosqlite:///"):
    db_file = settings.DATABASE_URL.replace("sqlite+aiosqlite:///", "", 1)
    if db_file and db_file != ":memory:":
        Path(db_file).parent.mkdir(parents=True, exist_ok=True)

engine = create_async_engine(
    settings.DATABASE_URL,
    echo=settings.DEBUG,
    future=True,
)

async_session_factory = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


class Base(DeclarativeBase):
    """Base class for all database models."""
    pass


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """Dependency that provides a database session."""
    async with async_session_factory() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()


async def _run_sqlite_migrations(conn) -> None:
    """Add new columns safely to existing SQLite databases without losing data."""
    if not settings.DATABASE_URL.startswith("sqlite"):
        return

    migrations = [
        ("documents", "file_hash", "VARCHAR(64)"),
        ("documents", "error_message", "TEXT"),
        ("evaluation_results", "user_id", "VARCHAR"),
    ]
    for table, column, col_type in migrations:
        rows = (await conn.execute(text(f"PRAGMA table_info({table})"))).fetchall()
        existing_cols = {row[1] for row in rows}
        if existing_cols and column not in existing_cols:
            await conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {col_type}"))

    await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_documents_file_hash ON documents (file_hash)"))
    await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_evaluation_results_user_id ON evaluation_results (user_id)"))


async def init_db():
    """Initialize database tables and apply safe schema migrations."""
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await _run_sqlite_migrations(conn)


async def close_db():
    """Close database engine."""
    await engine.dispose()
