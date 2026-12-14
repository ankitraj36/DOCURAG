"""
DocuRAG - Search Service
Hybrid keyword (BM25Okapi) + semantic (FAISS) search with Reciprocal Rank Fusion (RRF).
"""
import asyncio
import re
from typing import Any, Dict, List, Optional
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.models.models import ContentType, Document, DocumentChunk, DocumentStatus
from app.schemas.schemas import ContentTypeEnum, SearchResultItem

_STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "has",
    "he", "in", "is", "it", "its", "of", "on", "or", "that", "the", "to",
    "was", "were", "will", "with", "what", "which", "who", "how", "when",
    "where", "why", "this", "these", "those", "can", "could", "should",
}


def _tokenize(text: str, drop_stopwords: bool = False) -> List[str]:
    tokens = re.findall(r"[a-z0-9]+", (text or "").lower())
    if drop_stopwords:
        meaningful = [t for t in tokens if t not in _STOPWORDS and len(t) > 1]
        if meaningful:
            return meaningful
    return [t for t in tokens if len(t) > 1 or t.isdigit()]


class SearchService:
    """Hybrid search combining BM25Okapi keyword search with FAISS semantic search."""

    async def hybrid_search(
        self,
        query: str,
        user_id: str,
        document_ids: Optional[List[str]],
        content_types: Optional[List[ContentTypeEnum]],
        top_k: int,
        use_hybrid: bool,
        db: AsyncSession,
    ) -> List[SearchResultItem]:
        """Perform hybrid search strictly scoped to documents owned by user_id."""
        details = await self.hybrid_search_detailed(
            query=query,
            user_id=user_id,
            document_ids=document_ids,
            content_types=content_types,
            top_k=top_k,
            use_hybrid=use_hybrid,
            db=db,
        )
        return [d["item"] for d in details]

    async def hybrid_search_detailed(
        self,
        query: str,
        user_id: str,
        document_ids: Optional[List[str]],
        content_types: Optional[List[ContentTypeEnum]],
        top_k: int,
        use_hybrid: bool,
        db: AsyncSession,
    ) -> List[Dict[str, Any]]:
        """Return SearchResultItem objects alongside raw semantic/BM25 diagnostic signals."""
        stmt = select(Document.id, Document.original_filename).where(
            Document.user_id == user_id,
            Document.status == DocumentStatus.PROCESSED,
        )
        if document_ids is not None:
            if not document_ids:
                return []
            stmt = stmt.where(Document.id.in_(document_ids))

        doc_rows = (await db.execute(stmt)).all()
        if not doc_rows:
            return []

        doc_names = {row[0]: row[1] for row in doc_rows}
        doc_filter = list(doc_names.keys())
        type_values = [ct.value for ct in content_types] if content_types else None

        # Semantic search via FAISS
        from app.services.embedding_service import EmbeddingService
        embedding_service = EmbeddingService()
        candidate_k = max(top_k * 3, 20)
        semantic_results = await embedding_service.search(
            query,
            top_k=candidate_k,
            filter_doc_ids=doc_filter,
            content_types=type_values,
        )

        # Keyword search via BM25Okapi
        keyword_results = (
            await self._bm25_search(query, doc_filter, type_values, candidate_k, db)
            if use_hybrid
            else []
        )

        if use_hybrid:
            merged = self._reciprocal_rank_fusion(semantic_results, keyword_results, k=60)
        else:
            merged = [
                {
                    **item,
                    "semantic_score": float(item.get("score", 0.0)),
                    "bm25_score": 0.0,
                    "rrf_score": 1.0 / (60 + idx + 1),
                    "score": round(float(item.get("score", 0.0)), 4),
                }
                for idx, item in enumerate(semantic_results)
            ]

        # Deduplicate BEFORE slicing top_k
        detailed_results: List[Dict[str, Any]] = []
        seen_keys = set()
        for entry in merged:
            meta = entry.get("metadata", {})
            doc_id = meta.get("document_id", "")
            text = entry.get("text", "")
            content_key = f"{doc_id}:{meta.get('page_number')}:{text[:160]}"
            if content_key in seen_keys:
                continue
            seen_keys.add(content_key)

            chunk_id = str(meta.get("chunk_id") or f"{doc_id}_{meta.get('chunk_index', 0)}")
            highlights = self._extract_highlights(text, query)
            item = SearchResultItem(
                chunk_id=chunk_id,
                document_id=doc_id,
                document_name=doc_names.get(doc_id, "Unknown"),
                page_number=meta.get("page_number"),
                content=text[:8000],
                content_type=meta.get("content_type", "text"),
                score=round(float(entry.get("score", 0.0)), 4),
                section=meta.get("section"),
                highlights=highlights,
            )
            detailed_results.append({
                "item": item,
                "semantic_score": float(entry.get("semantic_score", 0.0)),
                "bm25_score": float(entry.get("bm25_score", 0.0)),
                "rrf_score": float(entry.get("rrf_score", 0.0)),
            })
            if len(detailed_results) >= top_k:
                break

        return detailed_results

    async def _bm25_search(
        self,
        query: str,
        doc_ids: List[str],
        content_types: Optional[List[str]],
        top_k: int,
        db: AsyncSession,
    ) -> List[Dict[str, Any]]:
        """Keyword retrieval using rank_bm25.BM25Okapi over authorized document chunks."""
        query_tokens = _tokenize(query, drop_stopwords=True)
        if not query_tokens:
            query_tokens = _tokenize(query, drop_stopwords=False)
        if not query_tokens:
            return []

        stmt = select(DocumentChunk).where(DocumentChunk.document_id.in_(doc_ids))
        if content_types:
            enum_types = [ContentType(ct) for ct in content_types]
            stmt = stmt.where(DocumentChunk.content_type.in_(enum_types))

        chunks = (await db.execute(stmt)).scalars().all()
        if not chunks:
            return []

        def _score_sync() -> List[Dict[str, Any]]:
            from rank_bm25 import BM25Okapi

            tokenized_corpus = [_tokenize(c.content, drop_stopwords=False) for c in chunks]
            non_empty = [idx for idx, toks in enumerate(tokenized_corpus) if toks]
            if not non_empty:
                return []

            filtered_chunks = [chunks[i] for i in non_empty]
            filtered_corpus = [tokenized_corpus[i] for i in non_empty]
            bm25 = BM25Okapi(filtered_corpus)
            raw_scores = bm25.get_scores(query_tokens)

            query_set = set(query_tokens)
            query_lower = query.lower().strip()
            scored: List[Dict[str, Any]] = []

            for chunk, toks, raw_bm25 in zip(filtered_chunks, filtered_corpus, raw_scores):
                tok_set = set(toks)
                overlap_count = len(query_set & tok_set)
                if overlap_count == 0 and raw_bm25 <= 0:
                    continue

                # Handle tiny-corpus BM25Okapi edge case where IDF <= 0 for exact matches
                overlap_ratio = overlap_count / max(len(query_set), 1)
                phrase_bonus = 0.25 if len(query_lower) > 3 and query_lower in chunk.content.lower() else 0.0
                effective_score = max(float(raw_bm25), 0.0) + overlap_ratio + phrase_bonus
                if effective_score <= 0:
                    continue

                scored.append({
                    "text": chunk.content,
                    "score": effective_score,
                    "metadata": {
                        "chunk_id": chunk.id,
                        "document_id": chunk.document_id,
                        "page_number": chunk.page_number,
                        "content_type": chunk.content_type.value if chunk.content_type else "text",
                        "chunk_index": chunk.chunk_index,
                        "section": chunk.section,
                    },
                })

            scored.sort(key=lambda x: x["score"], reverse=True)
            return scored[:top_k]

        return await asyncio.to_thread(_score_sync)

    def _reciprocal_rank_fusion(
        self, semantic: List[Dict[str, Any]], keyword: List[Dict[str, Any]], k: int = 60
    ) -> List[Dict[str, Any]]:
        """Merge semantic and BM25 ranked lists via Reciprocal Rank Fusion and calibrate score."""
        rrf_scores: Dict[str, float] = {}
        semantic_scores: Dict[str, float] = {}
        bm25_scores: Dict[str, float] = {}
        items: Dict[str, Dict[str, Any]] = {}

        max_bm25 = max((item.get("score", 0.0) for item in keyword), default=0.0) or 1.0

        def _make_key(item: Dict[str, Any]) -> str:
            meta = item.get("metadata", {})
            if meta.get("chunk_id"):
                return str(meta["chunk_id"])
            return f"{meta.get('document_id')}_{meta.get('chunk_index')}"

        for rank, item in enumerate(semantic):
            key = _make_key(item)
            rrf_scores[key] = rrf_scores.get(key, 0.0) + 1.0 / (k + rank + 1)
            semantic_scores[key] = max(semantic_scores.get(key, 0.0), float(item.get("score", 0.0)))
            items[key] = item

        for rank, item in enumerate(keyword):
            key = _make_key(item)
            rrf_scores[key] = rrf_scores.get(key, 0.0) + 1.0 / (k + rank + 1)
            norm_bm25 = float(item.get("score", 0.0)) / max_bm25
            bm25_scores[key] = max(bm25_scores.get(key, 0.0), norm_bm25)
            if key not in items:
                items[key] = item

        sorted_keys = sorted(rrf_scores.keys(), key=lambda x: rrf_scores[x], reverse=True)
        max_rrf = 2.0 / (k + 1)

        results: List[Dict[str, Any]] = []
        for key in sorted_keys:
            item = items[key].copy()
            sem_s = semantic_scores.get(key, 0.0)
            bm_s = bm25_scores.get(key, 0.0)
            rrf_s = rrf_scores[key]
            # Calibrated relevance score in [0, 1] reflecting rank agreement + evidence strength
            rank_norm = min(1.0, rrf_s / max_rrf)
            signal_strength = max(sem_s, bm_s * 0.85)
            calibrated = (0.5 * rank_norm) + (0.5 * min(1.0, signal_strength))
            item["score"] = min(1.0, round(calibrated, 4))
            item["rrf_score"] = rrf_s
            item["semantic_score"] = sem_s
            item["bm25_score"] = bm_s
            results.append(item)

        return results

    def _extract_highlights(self, text: str, query: str, max_highlights: int = 3) -> List[str]:
        """Extract text snippets around query terms for highlighting."""
        query_terms = set(_tokenize(query, drop_stopwords=True)) or set(_tokenize(query, drop_stopwords=False))
        highlights: List[str] = []

        sentences = re.split(r"(?<=[.!?])\s+|\n+", text)
        for sentence in sentences:
            s_clean = sentence.strip()
            if not s_clean:
                continue
            s_tokens = set(_tokenize(s_clean, drop_stopwords=False))
            if query_terms & s_tokens:
                highlights.append(s_clean[:220])
            if len(highlights) >= max_highlights:
                break

        return highlights
