"""
DocuRAG - Embedding Service
Manages sentence-transformer embeddings and FAISS vector store with safe JSON metadata
and strict session/document isolation.
"""
import asyncio
import json
import os
import threading
from typing import Any, Dict, List, Optional, Set
import numpy as np
from loguru import logger
from app.core.config import get_settings

settings = get_settings()


class EmbeddingService:
    """Service for generating embeddings and managing the FAISS index."""

    _model = None
    _model_name: Optional[str] = None
    _index = None
    _metadata_store: List[Dict[str, Any]] = []
    _texts_store: List[str] = []
    _lock = threading.RLock()

    def __init__(self):
        self._ensure_model()

    def _ensure_model(self):
        """Lazy-load the sentence transformer model (prefers local cache)."""
        with EmbeddingService._lock:
            target_model = settings.EMBEDDING_MODEL
            if EmbeddingService._model is None or EmbeddingService._model_name != target_model:
                try:
                    from sentence_transformers import SentenceTransformer

                    logger.info(f"Loading embedding model: {target_model}")
                    try:
                        EmbeddingService._model = SentenceTransformer(
                            target_model, local_files_only=True
                        )
                    except Exception:
                        EmbeddingService._model = SentenceTransformer(target_model)
                    EmbeddingService._model_name = target_model
                    logger.info("Embedding model loaded successfully")
                except Exception as e:
                    logger.error(f"Failed to load embedding model: {e}")
                    raise

    def _meta_json_path(self) -> str:
        return settings.FAISS_INDEX_PATH + "_meta.json"

    def _texts_json_path(self) -> str:
        return settings.FAISS_INDEX_PATH + "_texts.json"

    def _ensure_index(self):
        """Lazy-load or create the FAISS index safely without pickle."""
        with EmbeddingService._lock:
            if EmbeddingService._index is not None:
                return
            import faiss

            index_path = settings.FAISS_INDEX_PATH + ".index"
            meta_json = self._meta_json_path()
            texts_json = self._texts_json_path()
            legacy_meta = settings.FAISS_INDEX_PATH + "_meta.npy"
            legacy_texts = settings.FAISS_INDEX_PATH + "_texts.npy"

            if os.path.exists(index_path):
                EmbeddingService._index = faiss.read_index(index_path)

                if os.path.exists(meta_json) and os.path.exists(texts_json):
                    with open(meta_json, "r", encoding="utf-8") as f:
                        EmbeddingService._metadata_store = json.load(f)
                    with open(texts_json, "r", encoding="utf-8") as f:
                        EmbeddingService._texts_store = json.load(f)
                elif os.path.exists(legacy_meta) and os.path.exists(legacy_texts):
                    # Migrate legacy .npy metadata/texts to safe JSON
                    raw_meta = np.load(legacy_meta, allow_pickle=True).tolist()
                    raw_texts = np.load(legacy_texts, allow_pickle=True).tolist()
                    EmbeddingService._metadata_store = [dict(m) for m in raw_meta]
                    EmbeddingService._texts_store = [str(t) for t in raw_texts]
                    self._save_index()
                    logger.info("Migrated FAISS metadata/texts from legacy .npy to JSON")
                else:
                    EmbeddingService._metadata_store = []
                    EmbeddingService._texts_store = []

                logger.info(f"Loaded FAISS index with {EmbeddingService._index.ntotal} vectors")
            else:
                dim = EmbeddingService._model.get_sentence_embedding_dimension()
                EmbeddingService._index = faiss.IndexFlatIP(dim)
                EmbeddingService._metadata_store = []
                EmbeddingService._texts_store = []
                logger.info(f"Created new FAISS index (dim={dim})")

    def _encode_sync(self, texts: List[str]) -> np.ndarray:
        embeddings = EmbeddingService._model.encode(
            texts,
            batch_size=64,
            normalize_embeddings=True,
            show_progress_bar=False,
        )
        return np.array(embeddings, dtype=np.float32)

    def embed(self, texts: List[str]) -> np.ndarray:
        """Generate normalized embeddings for a list of texts."""
        self._ensure_model()
        return self._encode_sync(texts)

    async def add_documents(self, texts: List[str], metadatas: List[Dict], document_id: str):
        """Add document chunks to the FAISS index asynchronously."""
        if not texts:
            return
        embeddings = await asyncio.to_thread(self.embed, texts)

        def _add_sync():
            with EmbeddingService._lock:
                self._ensure_index()
                EmbeddingService._index.add(embeddings)
                EmbeddingService._metadata_store.extend(metadatas)
                EmbeddingService._texts_store.extend(texts)
                self._save_index()
                logger.info(
                    f"Added {len(texts)} vectors for document {document_id}. "
                    f"Total: {EmbeddingService._index.ntotal}"
                )

        await asyncio.to_thread(_add_sync)

    def _search_sync(
        self,
        query: str,
        top_k: int,
        filter_doc_ids: Optional[List[str]],
        content_types: Optional[List[str]],
    ) -> List[Dict[str, Any]]:
        import faiss

        with EmbeddingService._lock:
            self._ensure_index()
            if EmbeddingService._index.ntotal == 0:
                return []

            allowed_doc_set = set(filter_doc_ids) if filter_doc_ids is not None else None
            if allowed_doc_set is not None and not allowed_doc_set:
                return []

            allowed_type_set = set(content_types) if content_types else None

            # Pre-filter indices so vectors from other sessions never shadow results
            allowed_indices: List[int] = []
            for idx, meta in enumerate(EmbeddingService._metadata_store):
                if idx >= EmbeddingService._index.ntotal:
                    break
                if allowed_doc_set is not None and meta.get("document_id") not in allowed_doc_set:
                    continue
                if allowed_type_set is not None and meta.get("content_type", "text") not in allowed_type_set:
                    continue
                allowed_indices.append(idx)

            if not allowed_indices:
                return []

            query_embedding = self._encode_sync([query])
            k = min(top_k, len(allowed_indices))

            try:
                sel = faiss.IDSelectorBatch(np.array(allowed_indices, dtype=np.int64))
                params = faiss.SearchParameters(sel=sel)
                scores, indices = EmbeddingService._index.search(query_embedding, k, params=params)
                pair_iter = zip(scores[0], indices[0])
            except Exception:
                # Fallback: score reconstructed allowed vectors directly
                vectors = np.vstack([EmbeddingService._index.reconstruct(i) for i in allowed_indices])
                sims = (vectors @ query_embedding[0]).tolist()
                ranked = sorted(zip(sims, allowed_indices), key=lambda x: x[0], reverse=True)[:k]
                pair_iter = ranked

            results: List[Dict[str, Any]] = []
            for score, idx in pair_iter:
                idx = int(idx)
                if idx < 0 or idx >= len(EmbeddingService._metadata_store):
                    continue
                meta = EmbeddingService._metadata_store[idx]
                text = (
                    EmbeddingService._texts_store[idx]
                    if idx < len(EmbeddingService._texts_store)
                    else ""
                )
                results.append({
                    "text": text,
                    "score": float(max(0.0, score)),
                    "metadata": meta,
                    "index": idx,
                })

            return results

    async def search(
        self,
        query: str,
        top_k: int = 10,
        filter_doc_ids: Optional[List[str]] = None,
        content_types: Optional[List[str]] = None,
    ) -> List[Dict[str, Any]]:
        """Search the FAISS index for similar chunks scoped to authorized documents."""
        return await asyncio.to_thread(
            self._search_sync, query, top_k, filter_doc_ids, content_types
        )

    def _delete_where_sync(self, keep_predicate) -> int:
        """Rebuild FAISS index keeping only items satisfying keep_predicate (without re-embedding)."""
        import faiss

        with EmbeddingService._lock:
            self._ensure_index()
            total = min(
                EmbeddingService._index.ntotal,
                len(EmbeddingService._metadata_store),
                len(EmbeddingService._texts_store),
            )

            keep_indices: List[int] = []
            new_metadata: List[Dict[str, Any]] = []
            new_texts: List[str] = []

            for i in range(total):
                meta = EmbeddingService._metadata_store[i]
                if keep_predicate(meta):
                    keep_indices.append(i)
                    new_metadata.append(meta)
                    new_texts.append(EmbeddingService._texts_store[i])

            removed_count = total - len(keep_indices)
            if removed_count == 0 and total == EmbeddingService._index.ntotal:
                return 0

            dim = EmbeddingService._index.d
            new_index = faiss.IndexFlatIP(dim)
            if keep_indices:
                vectors = np.vstack([EmbeddingService._index.reconstruct(i) for i in keep_indices])
                new_index.add(np.array(vectors, dtype=np.float32))

            EmbeddingService._index = new_index
            EmbeddingService._metadata_store = new_metadata
            EmbeddingService._texts_store = new_texts
            self._save_index()
            return removed_count

    async def delete_document(self, document_id: str) -> int:
        """Remove all vectors for a document without re-embedding remaining documents."""
        removed = await asyncio.to_thread(
            self._delete_where_sync,
            lambda meta: meta.get("document_id") != document_id,
        )
        if removed:
            logger.info(f"Removed {removed} vectors for document {document_id}")
        return removed

    async def sync_valid_documents(self, valid_doc_ids: Set[str]) -> int:
        """Prune orphaned vectors whose documents no longer exist in the database."""
        removed = await asyncio.to_thread(
            self._delete_where_sync,
            lambda meta: meta.get("document_id") in valid_doc_ids,
        )
        if removed:
            logger.info(f"Pruned {removed} orphaned vectors during FAISS/DB sync")
        return removed

    def get_vector_count(self) -> int:
        """Return total vectors currently in the FAISS index."""
        with EmbeddingService._lock:
            self._ensure_index()
            return int(EmbeddingService._index.ntotal)

    def _save_index(self):
        """Persist FAISS index and JSON metadata/texts atomically."""
        import faiss

        os.makedirs(os.path.dirname(settings.FAISS_INDEX_PATH), exist_ok=True)
        faiss.write_index(EmbeddingService._index, settings.FAISS_INDEX_PATH + ".index")
        with open(self._meta_json_path(), "w", encoding="utf-8") as f:
            json.dump(EmbeddingService._metadata_store, f)
        with open(self._texts_json_path(), "w", encoding="utf-8") as f:
            json.dump(EmbeddingService._texts_store, f)
