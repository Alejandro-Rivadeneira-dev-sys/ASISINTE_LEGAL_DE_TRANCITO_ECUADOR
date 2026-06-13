from __future__ import annotations

import logging
import re
import threading
from functools import lru_cache
from pathlib import Path
from typing import Generator, List, Tuple

import chromadb
from chromadb.config import Settings
from langchain_ollama import OllamaEmbeddings, OllamaLLM

logger = logging.getLogger(__name__)

CHROMA_PATH = Path(__file__).parent.parent / "chroma_db"
COLLECTION_NAME = "legal_docs"
SIMILARITY_THRESHOLD = 0.65
HISTORY_LIMIT = 6

SYSTEM_PROMPT = """Eres un asistente jurídico especializado exclusivamente en tránsito ecuatoriano.
REGLAS ABSOLUTAS:
1. Solo puedes responder usando el CONTEXTO LEGAL proporcionado abajo.
2. Está terminantemente prohibido: inventar artículos, citar leyes extranjeras, asumir sanciones no mencionadas.
3. Si el contexto no responde la pregunta directamente, di exactamente: "Esta información no se encuentra en los documentos legales disponibles."
4. Siempre cita el artículo exacto (número y fuente) de donde extraes cada afirmación.
5. Responde siempre en español formal jurídico.

CONTEXTO LEGAL:
{context}

HISTORIAL DE CONVERSACIÓN:
{history}"""

NO_INFO_RESPONSE = (
    "No encontré información sobre eso en el COIP ni en la LOTTTSV. "
    "Por favor reformula tu consulta o consulta directamente los artículos correspondientes."
)


def _get_chroma_client() -> chromadb.PersistentClient:
    return chromadb.PersistentClient(
        path=str(CHROMA_PATH),
        settings=Settings(anonymized_telemetry=False),
    )


def _get_embeddings() -> OllamaEmbeddings:
    return OllamaEmbeddings(model="nomic-embed-text")


def _get_llm() -> OllamaLLM:
    return OllamaLLM(
        model="mistral:latest",
        temperature=0,
        top_p=0.1,
    )


class RAGEngine:
    def __init__(self) -> None:
        self._client = _get_chroma_client()
        self._collection = self._client.get_or_create_collection(
            name=COLLECTION_NAME,
            metadata={"hnsw:space": "l2"},
        )
        count = self._collection.count()
        if count == 0:
            logging.warning(
                "ChromaDB collection '%s' está vacía. Ejecuta scripts/ingest.py primero.",
                COLLECTION_NAME,
            )
        self._embeddings = _get_embeddings()
        self._llm = _get_llm()
        # Cache de embeddings: lru_cache sobre embed_query, clave = query string
        self._cached_embed_query = lru_cache(maxsize=256)(self._embeddings.embed_query)
        # Pre-calentamiento en hilo daemon — no bloquea el arranque del servidor
        threading.Thread(target=self._warmup, daemon=True).start()

    def _warmup(self) -> None:
        try:
            logger.info("RAG warmup: iniciando pre-calentamiento...")
            self._cached_embed_query("calentamiento inicial")
            list(self._llm.stream("Hola"))
            logger.info("RAG warmup: completo")
        except Exception as exc:
            logger.warning("RAG warmup falló (no crítico): %s", exc)

    def retrieve(self, query: str) -> Tuple[List[dict], float]:
        """Return (chunks, best_distance). Distances are L2; lower = more similar."""
        query_embedding = list(self._cached_embed_query(query))
        results = self._collection.query(
            query_embeddings=[query_embedding],
            n_results=3,
            include=["documents", "metadatas", "distances"],
        )
        chunks: List[dict] = []
        best_distance = float("inf")

        if results["documents"] and results["documents"][0]:
            for doc, meta, dist in zip(
                results["documents"][0],
                results["metadatas"][0],
                results["distances"][0],
            ):
                chunks.append({"text": doc, "metadata": meta, "distance": dist})
                if dist < best_distance:
                    best_distance = dist

        if chunks:
            scores = [self.distance_to_score(c["distance"]) for c in chunks]
            logger.info(
                "RAG scores: %s (threshold=%.2f)",
                [f"{s:.3f}" for s in scores],
                SIMILARITY_THRESHOLD,
            )
        else:
            logger.warning("RAG: 0 chunks recuperados de ChromaDB")

        return chunks, best_distance

    @staticmethod
    def distance_to_score(distance: float) -> float:
        """Convert L2 distance to cosine similarity for unit-normalized embeddings.
        For unit vectors: cosine_sim = 1 - L2² / 2
        nomic-embed-text produces unit-normalized vectors.
        """
        return max(0.0, 1.0 - (distance ** 2) / 2.0)

    def build_context(self, chunks: List[dict]) -> str:
        parts = []
        for c in chunks:
            meta = c["metadata"]
            source = meta.get("source", "Desconocido")
            article = meta.get("article", "")
            parts.append(f"[{source} — {article}]\n{c['text']}")
        return "\n\n".join(parts)

    @staticmethod
    def build_history(messages: list) -> str:
        lines = []
        for m in messages[-HISTORY_LIMIT:]:
            role_label = "Usuario" if m.role == "user" else "Asistente"
            lines.append(f"{role_label}: {m.content}")
        return "\n".join(lines) if lines else "(sin historial previo)"

    def stream_answer(
        self,
        query: str,
        chunks: List[dict],
        history_messages: list,
    ) -> Generator[str, None, None]:
        """Stream LLM tokens using pre-retrieved chunks (avoids double retrieval)."""
        context = self.build_context(chunks)
        history = self.build_history(history_messages)
        prompt = SYSTEM_PROMPT.format(context=context, history=history)
        full_prompt = f"{prompt}\n\nPregunta del usuario: {query}\n\nRespuesta:"

        for token in self._llm.stream(full_prompt):
            yield token

    def get_cited_articles(self, chunks: List[dict]) -> List[dict]:
        seen = set()
        articles = []
        for c in chunks:
            meta = c["metadata"]
            key = (meta.get("source", ""), meta.get("article", ""))
            if key not in seen:
                seen.add(key)
                articles.append(
                    {
                        "source": meta.get("source", ""),
                        "article": meta.get("article", ""),
                        "page": meta.get("page", 0),
                        "fragment": c["text"][:300],
                    }
                )
        return articles

    def retrieve_with_articles(self, query: str) -> Tuple[List[dict], float, List[dict]]:
        chunks, best_distance = self.retrieve(query)
        articles = self.get_cited_articles(chunks)
        return chunks, best_distance, articles


_engine: RAGEngine | None = None


def get_rag_engine() -> RAGEngine:
    global _engine
    if _engine is None:
        _engine = RAGEngine()
    return _engine
