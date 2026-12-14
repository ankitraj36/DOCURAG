"""
DocuRAG - Evaluation, Analytics, Settings & Health API Routes
"""
import re
import shutil
import time
from collections import Counter
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import get_current_user
from app.core.config import get_settings, save_runtime_overrides
from app.core.database import get_db
from app.models.models import (
    Conversation, Document, DocumentChunk, DocumentStatus,
    EvaluationResult, Message, SearchResult, User,
)
from app.schemas.schemas import (
    AnalyticsDashboard, EvaluationMetrics, EvaluationResponse,
    HealthResponse, RuntimeSettingsResponse, RuntimeSettingsUpdate,
)
from app.services.llm_provider import resolve_provider

router = APIRouter(tags=["Evaluation & Analytics"])
settings = get_settings()


def _eval_scope_filter(user: User):
    if user.email == "demo@docurag.ai":
        return or_(EvaluationResult.user_id == user.id, EvaluationResult.user_id.is_(None))
    return EvaluationResult.user_id == user.id


@router.get("/api/evaluation", response_model=EvaluationResponse)
async def get_evaluation(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Get RAG evaluation metrics strictly scoped to the current session/user."""
    scope = _eval_scope_filter(user)
    evaluations = (
        await db.execute(
            select(EvaluationResult)
            .where(scope)
            .order_by(EvaluationResult.created_at.desc())
            .limit(100)
        )
    ).scalars().all()

    retrieval_metrics = {}
    generation_metrics = {}
    system_metrics = {}

    precision_vals = [e.precision_at_k for e in evaluations if e.precision_at_k is not None]
    recall_vals = [e.recall_at_k for e in evaluations if e.recall_at_k is not None]
    mrr_vals = [e.mrr for e in evaluations if e.mrr is not None]

    if precision_vals:
        retrieval_metrics["precision_at_k"] = sum(precision_vals) / len(precision_vals)
    if recall_vals:
        retrieval_metrics["recall_at_k"] = sum(recall_vals) / len(recall_vals)
    if mrr_vals:
        retrieval_metrics["mrr"] = sum(mrr_vals) / len(mrr_vals)

    relevance_vals = [e.answer_relevance for e in evaluations if e.answer_relevance is not None]
    context_vals = [e.context_relevance for e in evaluations if e.context_relevance is not None]
    faith_vals = [e.faithfulness for e in evaluations if e.faithfulness is not None]
    cite_vals = [e.citation_accuracy for e in evaluations if e.citation_accuracy is not None]

    if relevance_vals:
        generation_metrics["answer_relevance"] = sum(relevance_vals) / len(relevance_vals)
    if context_vals:
        generation_metrics["context_relevance"] = sum(context_vals) / len(context_vals)
    if faith_vals:
        generation_metrics["faithfulness"] = sum(faith_vals) / len(faith_vals)
    if cite_vals:
        generation_metrics["citation_accuracy"] = sum(cite_vals) / len(cite_vals)

    docs_count = (
        await db.execute(select(func.count(Document.id)).where(Document.user_id == user.id))
    ).scalar() or 0
    chunks_count = (
        await db.execute(
            select(func.count(DocumentChunk.id))
            .join(Document, DocumentChunk.document_id == Document.id)
            .where(Document.user_id == user.id)
        )
    ).scalar() or 0
    resp_times = [e.response_time_ms for e in evaluations if e.response_time_ms is not None]

    system_metrics["total_documents"] = docs_count
    system_metrics["total_chunks"] = chunks_count
    system_metrics["avg_response_time_ms"] = (sum(resp_times) / len(resp_times)) if resp_times else 0
    system_metrics["total_evaluations"] = len(evaluations)

    history = [
        {
            "id": e.id,
            "type": e.evaluation_type,
            "query": e.query,
            "precision": e.precision_at_k,
            "recall": e.recall_at_k,
            "mrr": e.mrr,
            "faithfulness": e.faithfulness,
            "context_relevance": e.context_relevance,
            "response_time_ms": e.response_time_ms,
            "created_at": e.created_at.isoformat() if e.created_at else None,
        }
        for e in evaluations[:20]
    ]

    return EvaluationResponse(
        metrics=EvaluationMetrics(
            retrieval=retrieval_metrics,
            generation=generation_metrics,
            system=system_metrics,
        ),
        history=history,
        total_evaluations=len(evaluations),
    )


@router.post("/api/evaluation/run", response_model=EvaluationResponse)
async def run_retrieval_benchmark(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """
    Run a real self-contained retrieval benchmark against the session's processed chunks
    to measure Precision@K, Recall@K, MRR, and retrieval latency.
    """
    from app.services.search_service import SearchService

    chunks = (
        await db.execute(
            select(DocumentChunk)
            .join(Document, DocumentChunk.document_id == Document.id)
            .where(Document.user_id == user.id, Document.status == DocumentStatus.PROCESSED)
            .order_by(DocumentChunk.created_at)
            .limit(40)
        )
    ).scalars().all()

    if not chunks:
        raise HTTPException(
            status_code=400,
            detail="Upload and process at least one document before running retrieval evaluation.",
        )

    step = max(1, len(chunks) // 5)
    probes = [chunks[i] for i in range(0, len(chunks), step)][:5]
    search = SearchService()
    k = 5

    for probe in probes:
        # Build a realistic query from the most informative sentence of the chunk
        sentences = [
            s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", probe.content) if len(s.strip()) >= 20
        ]
        probe_query = (sentences[0] if sentences else probe.content)[:120]

        t0 = time.time()
        results = await search.hybrid_search(
            query=probe_query,
            user_id=user.id,
            document_ids=None,
            content_types=None,
            top_k=k,
            use_hybrid=True,
            db=db,
        )
        ret_ms = int((time.time() - t0) * 1000)

        relevant_ranks = [
            idx + 1
            for idx, r in enumerate(results)
            if r.chunk_id == probe.id
            or (r.document_id == probe.document_id and r.page_number == probe.page_number)
        ]
        recall = 1.0 if relevant_ranks else 0.0
        mrr = (1.0 / relevant_ranks[0]) if relevant_ranks else 0.0
        precision = len(relevant_ranks) / max(len(results), 1) if results else 0.0

        db.add(EvaluationResult(
            user_id=user.id,
            evaluation_type="retrieval",
            query=probe_query,
            precision_at_k=round(precision, 4),
            recall_at_k=round(recall, 4),
            mrr=round(mrr, 4),
            retrieval_time_ms=ret_ms,
            response_time_ms=ret_ms,
        ))

    await db.commit()
    return await get_evaluation(db=db, user=user)


@router.get("/api/analytics", response_model=AnalyticsDashboard)
async def get_analytics(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Get analytics dashboard data strictly scoped to the current session/user."""
    docs_count = (
        await db.execute(select(func.count(Document.id)).where(Document.user_id == user.id))
    ).scalar() or 0

    pages_count = (
        await db.execute(select(func.sum(Document.num_pages)).where(Document.user_id == user.id))
    ).scalar() or 0

    chunks_count = (
        await db.execute(
            select(func.count(DocumentChunk.id))
            .join(Document, DocumentChunk.document_id == Document.id)
            .where(Document.user_id == user.id)
        )
    ).scalar() or 0

    questions_count = (
        await db.execute(
            select(func.count(Message.id))
            .join(Conversation, Message.conversation_id == Conversation.id)
            .where(Conversation.user_id == user.id, Message.role == "user")
        )
    ).scalar() or 0

    searches_count = (
        await db.execute(select(func.count(SearchResult.id)).where(SearchResult.user_id == user.id))
    ).scalar() or 0

    avg_time = (
        await db.execute(
            select(func.avg(Message.response_time_ms))
            .join(Conversation, Message.conversation_id == Conversation.id)
            .where(Conversation.user_id == user.id, Message.role == "assistant")
        )
    ).scalar() or 0

    type_rows = (
        await db.execute(
            select(Document.file_type, func.count(Document.id))
            .where(Document.user_id == user.id)
            .group_by(Document.file_type)
        )
    ).all()
    docs_by_type = {str(row[0].value) if row[0] else "unknown": row[1] for row in type_rows}

    # Aggregate questions over time by date
    msg_dates = (
        await db.execute(
            select(Message.created_at)
            .join(Conversation, Message.conversation_id == Conversation.id)
            .where(Conversation.user_id == user.id, Message.role == "user")
            .order_by(Message.created_at)
        )
    ).scalars().all()
    date_counts = Counter(dt.strftime("%Y-%m-%d") for dt in msg_dates if dt)
    questions_over_time = [{"date": d, "count": c} for d, c in sorted(date_counts.items())[-14:]]

    # Most retrieved/searched documents
    search_rows = (
        await db.execute(
            select(SearchResult.results)
            .where(SearchResult.user_id == user.id)
            .order_by(SearchResult.created_at.desc())
            .limit(100)
        )
    ).scalars().all()
    doc_hit_counts: Counter = Counter()
    for res_list in search_rows:
        if isinstance(res_list, list):
            for item in res_list:
                name = item.get("document_name")
                if name:
                    doc_hit_counts[name] += 1
    most_searched = [{"document": name, "hits": hits} for name, hits in doc_hit_counts.most_common(5)]

    return AnalyticsDashboard(
        total_documents=docs_count,
        total_pages=pages_count,
        total_chunks=chunks_count,
        total_questions=questions_count,
        total_searches=searches_count,
        avg_response_time_ms=float(avg_time),
        documents_by_type=docs_by_type,
        questions_over_time=questions_over_time,
        most_searched_documents=most_searched,
    )


@router.get("/api/settings", response_model=RuntimeSettingsResponse)
async def get_runtime_settings(user: User = Depends(get_current_user)):
    """Return safe, non-secret configuration and provider status."""
    s = get_settings()
    provider, active_model, _ = resolve_provider()
    has_google = bool((s.GOOGLE_API_KEY or "").strip()) and s.GOOGLE_API_KEY != "your-google-api-key"
    has_openai = bool((s.OPENAI_API_KEY or "").strip()) and s.OPENAI_API_KEY != "your-openai-api-key"
    return RuntimeSettingsResponse(
        llm_model=active_model,
        llm_provider=provider,
        google_api_configured=has_google,
        openai_api_configured=has_openai,
        embedding_model=s.EMBEDDING_MODEL,
        chunk_size=s.CHUNK_SIZE,
        chunk_overlap=s.CHUNK_OVERLAP,
        top_k=s.TOP_K,
        rerank_top_k=s.RERANK_TOP_K,
        ocr_engine=s.OCR_ENGINE,
        vector_db=s.VECTOR_DB,
        app_version=s.APP_VERSION,
    )


@router.put("/api/settings", response_model=RuntimeSettingsResponse)
async def update_runtime_settings(
    payload: RuntimeSettingsUpdate,
    user: User = Depends(get_current_user),
):
    """Persist safe runtime RAG/chunking/model settings."""
    updates = {
        "LLM_MODEL": payload.llm_model,
        "EMBEDDING_MODEL": payload.embedding_model,
        "CHUNK_SIZE": payload.chunk_size,
        "CHUNK_OVERLAP": payload.chunk_overlap,
        "TOP_K": payload.top_k,
        "RERANK_TOP_K": payload.rerank_top_k,
        "OCR_ENGINE": payload.ocr_engine,
    }
    if payload.chunk_size and payload.chunk_overlap is not None and payload.chunk_overlap >= payload.chunk_size:
        raise HTTPException(status_code=400, detail="chunk_overlap must be smaller than chunk_size")
    save_runtime_overrides(updates)
    return await get_runtime_settings(user=user)


@router.get("/api/health", response_model=HealthResponse)
async def health_check(db: AsyncSession = Depends(get_db)):
    """Verify database, vector index, OCR binary, and LLM readiness."""
    db_status = "connected"
    try:
        await db.execute(text("SELECT 1"))
    except Exception:
        db_status = "error"

    vector_count = 0
    vector_status = settings.VECTOR_DB
    try:
        from app.services.embedding_service import EmbeddingService
        vector_count = EmbeddingService().get_vector_count()
    except Exception:
        vector_status = f"{settings.VECTOR_DB} (unavailable)"

    _, active_model, llm_configured = resolve_provider()
    ocr_available = shutil.which("tesseract") is not None

    return HealthResponse(
        status="healthy" if db_status == "connected" else "degraded",
        version=settings.APP_VERSION,
        database=db_status,
        vector_store=vector_status,
        vector_count=vector_count,
        llm=active_model,
        llm_configured=llm_configured,
        ocr_available=ocr_available,
        timestamp=datetime.utcnow(),
    )
