"""
DocuRAG - Authentication & Session Isolation Dependencies/Routes
"""
import re
from datetime import datetime, timedelta
from typing import Optional
from fastapi import APIRouter, Depends, Header, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from jose import JWTError, jwt
from passlib.context import CryptContext
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from app.core.config import get_settings
from app.core.database import get_db
from app.models.models import User, Document, Conversation
from app.schemas.schemas import (
    UserCreate, UserLogin, UserResponse, Token,
    SessionInfoResponse, SessionUpdateRequest,
)

settings = get_settings()
pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
security = HTTPBearer(auto_error=False)
router = APIRouter(tags=["Auth & Sessions"])

_SESSION_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(plain: str, hashed: str) -> bool:
    return pwd_context.verify(plain, hashed)


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    to_encode = data.copy()
    expire = datetime.utcnow() + (expires_delta or timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES))
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def _normalize_session_id(raw_session_id: Optional[str]) -> Optional[str]:
    if not raw_session_id:
        return None
    cleaned = raw_session_id.strip()
    if not cleaned:
        return None
    if not _SESSION_ID_RE.match(cleaned):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid X-Session-ID header format",
        )
    return cleaned


async def _get_or_create_session_user(db: AsyncSession, session_id: Optional[str]) -> User:
    if not session_id or session_id == "default":
        email = "demo@docurag.ai"
        username = "demo"
        full_name = "Default Session"
    else:
        email = f"session_{session_id}@session.docurag.local"
        username = f"session_{session_id}"
        full_name = f"Session {session_id[:8]}"

    result = await db.execute(select(User).where(User.email == email))
    user = result.scalar_one_or_none()
    if user:
        return user

    user = User(
        email=email,
        username=username,
        hashed_password=hash_password(f"session-locked-{username}"),
        full_name=full_name,
    )
    db.add(user)
    try:
        await db.flush()
        return user
    except IntegrityError:
        await db.rollback()
        result = await db.execute(select(User).where(User.email == email))
        existing = result.scalar_one_or_none()
        if existing:
            return existing
        raise


async def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
    x_session_id: Optional[str] = Header(default=None, alias="X-Session-ID"),
    db: AsyncSession = Depends(get_db),
) -> User:
    """
    Resolve the current user or isolated document session.
    - When Bearer JWT is provided: authenticates the registered user.
    - When X-Session-ID header is provided: isolates data strictly to that session.
    - When neither is provided: uses the fallback default workspace.
    """
    if credentials is None:
        session_id = _normalize_session_id(x_session_id)
        return await _get_or_create_session_user(db, session_id)

    try:
        payload = jwt.decode(credentials.credentials, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        user_id: Optional[str] = payload.get("sub")
        if user_id is None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")
    except JWTError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")

    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if user is None or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found or inactive")
    return user


@router.post("/api/auth/register", response_model=UserResponse, status_code=201)
async def register(payload: UserCreate, db: AsyncSession = Depends(get_db)):
    existing = await db.execute(
        select(User).where((User.email == payload.email) | (User.username == payload.username))
    )
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Email or username already registered")

    user = User(
        email=payload.email.strip().lower(),
        username=payload.username.strip(),
        hashed_password=hash_password(payload.password),
        full_name=payload.full_name,
    )
    db.add(user)
    await db.flush()
    await db.refresh(user)
    return UserResponse.model_validate(user)


@router.post("/api/auth/login", response_model=Token)
async def login(payload: UserLogin, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(User).where(User.email == payload.email.strip().lower()))
    user = result.scalar_one_or_none()
    if not user or not verify_password(payload.password, user.hashed_password):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect email or password")
    token = create_access_token({"sub": user.id})
    return Token(access_token=token)


@router.get("/api/auth/me", response_model=UserResponse)
async def get_me(user: User = Depends(get_current_user)):
    return UserResponse.model_validate(user)


@router.get("/api/sessions/current", response_model=SessionInfoResponse)
async def get_current_session_info(
    x_session_id: Optional[str] = Header(default=None, alias="X-Session-ID"),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Return metadata and item counts for the caller's active session."""
    doc_count = (
        await db.execute(select(func.count(Document.id)).where(Document.user_id == user.id))
    ).scalar() or 0
    conv_count = (
        await db.execute(select(func.count(Conversation.id)).where(Conversation.user_id == user.id))
    ).scalar() or 0

    sid = _normalize_session_id(x_session_id) or "default"
    return SessionInfoResponse(
        session_id=sid,
        name=user.full_name or f"Session {sid[:8]}",
        document_count=doc_count,
        conversation_count=conv_count,
        created_at=user.created_at or datetime.utcnow(),
    )


@router.patch("/api/sessions/current", response_model=SessionInfoResponse)
async def rename_current_session(
    payload: SessionUpdateRequest,
    x_session_id: Optional[str] = Header(default=None, alias="X-Session-ID"),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Rename the current workspace session."""
    user.full_name = payload.name.strip()
    await db.flush()
    return await get_current_session_info(x_session_id=x_session_id, db=db, user=user)


@router.delete("/api/sessions/current")
async def clear_current_session(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Delete all documents, vectors, conversations, and files belonging strictly to the current session."""
    import os
    import shutil
    from app.services.embedding_service import EmbeddingService

    docs_res = await db.execute(select(Document).where(Document.user_id == user.id))
    docs = docs_res.scalars().all()
    embedding_service = EmbeddingService()

    for doc in docs:
        await embedding_service.delete_document(doc.id)
        if doc.file_path and os.path.exists(doc.file_path):
            os.remove(doc.file_path)
        proc_dir = os.path.join(settings.PROCESSED_DIR, doc.id)
        if os.path.exists(proc_dir):
            shutil.rmtree(proc_dir, ignore_errors=True)
        await db.delete(doc)

    convs_res = await db.execute(select(Conversation).where(Conversation.user_id == user.id))
    for conv in convs_res.scalars().all():
        await db.delete(conv)

    await db.commit()
    return {"message": "Session data cleared", "deleted_documents": len(docs)}
