"""
Script de ingesta: lee COIP.pdf y LOTTTSV.pdf, chunking por artículo,
genera embeddings con nomic-embed-text y persiste en ChromaDB.
"""
from __future__ import annotations

import re
import sys
import uuid
from pathlib import Path
from typing import List

import pdfplumber
import chromadb
from chromadb.config import Settings
from langchain_ollama import OllamaEmbeddings

ROOT_DIR = Path(__file__).parent.parent
CHROMA_PATH = ROOT_DIR / "chroma_db"
COLLECTION_NAME = "legal_docs"

# Busca los PDFs primero en /data/, luego directamente en la raíz del proyecto.
def _find_pdf(candidates: list[Path]) -> Path | None:
    for p in candidates:
        if p.exists():
            return p
    return None

DOCUMENTS: dict[str, Path | None] = {
    "COIP": _find_pdf([
        ROOT_DIR / "data" / "COIP.pdf",
        ROOT_DIR / "COIP_act_feb-2021.pdf",
    ]),
    "LOTTTSV": _find_pdf([
        ROOT_DIR / "data" / "LOTTTSV.pdf",
        ROOT_DIR / "LOTAIP_6_Ley-Organica-de-Transporte-Terrestre-Transito-y-Seguridad-Vial-2021.pdf",
    ]),
}

# Patrones de ruido a eliminar (encabezados, pies, numeración de página)
NOISE_PATTERNS = [
    re.compile(r"^\s*Registro\s+Oficial\b.*$", re.IGNORECASE),
    re.compile(r"^\s*Suplemento\b.*$", re.IGNORECASE),
    re.compile(r"^\s*--+\s*$"),
    re.compile(r"^\s*\d{1,4}\s*$"),
    re.compile(r"^\s*Pág(?:ina)?\.?\s*\d+\s*$", re.IGNORECASE),
    re.compile(r"^\s*www\.\S+\s*$", re.IGNORECASE),
]

# Matches: "Art. 183", "Art. 183.1", "Artículo 5", "Art. 1.-"
# Also: "Artículo Innumerado" numbered occurrences tracked via counter
ARTICLE_PATTERN = re.compile(r"\b(Art\.|Artículo)\s+(\d+[\w\-\.]*)", re.IGNORECASE)
INNUMERADO_PATTERN = re.compile(r"\bArt(?:ículo|\.)\s+[Ii]nnumerado\b")


def is_noise(line: str) -> bool:
    for pattern in NOISE_PATTERNS:
        if pattern.match(line):
            return True
    return False


def extract_text(pdf_path: Path) -> List[tuple[str, int]]:
    """Extrae (texto_limpio, numero_pagina) por página."""
    pages = []
    with pdfplumber.open(pdf_path) as pdf:
        for page_num, page in enumerate(pdf.pages, start=1):
            raw = page.extract_text() or ""
            cleaned_lines = [ln for ln in raw.splitlines() if not is_noise(ln)]
            text = "\n".join(cleaned_lines).strip()
            if text:
                pages.append((text, page_num))
    return pages


def chunk_by_article(pages: List[tuple[str, int]], source: str) -> List[dict]:
    """
    Divide el texto por artículo preservando literales y párrafos dentro del mismo chunk.
    Cada chunk: {"text": str, "source": str, "article": str, "page": int}
    """
    chunks: List[dict] = []
    current_article = "Preámbulo"
    current_page = 1
    current_lines: List[str] = []
    innumerado_counter = 0

    def flush():
        text = "\n".join(current_lines).strip()
        if text:
            chunks.append(
                {
                    "text": text,
                    "source": source,
                    "article": current_article,
                    "page": current_page,
                }
            )

    for text, page_num in pages:
        for line in text.splitlines():
            stripped = line.strip()
            innumerado_match = INNUMERADO_PATTERN.match(stripped)
            article_match = ARTICLE_PATTERN.match(stripped)

            if innumerado_match:
                flush()
                innumerado_counter += 1
                current_lines = [line]
                current_article = f"Art. Innumerado-{innumerado_counter}"
                current_page = page_num
            elif article_match:
                flush()
                current_lines = [line]
                current_article = f"Art. {article_match.group(2)}"
                current_page = page_num
            else:
                current_lines.append(line)

    flush()
    return chunks


def embed_and_store(chunks: List[dict], embeddings_model: OllamaEmbeddings, collection) -> int:
    texts = [c["text"] for c in chunks]
    metadatas = [
        {"source": c["source"], "article": c["article"], "page": c["page"]} for c in chunks
    ]
    ids = [str(uuid.uuid4()) for _ in chunks]

    batch_size = 50
    stored = 0
    for i in range(0, len(texts), batch_size):
        batch_texts = texts[i : i + batch_size]
        batch_meta = metadatas[i : i + batch_size]
        batch_ids = ids[i : i + batch_size]

        embeddings = embeddings_model.embed_documents(batch_texts)
        collection.add(
            embeddings=embeddings,
            documents=batch_texts,
            metadatas=batch_meta,
            ids=batch_ids,
        )
        stored += len(batch_texts)
        print(f"  Almacenados {stored}/{len(texts)} chunks...", end="\r")

    print()
    return stored


def main() -> None:
    print("Inicializando ChromaDB...")
    client = chromadb.PersistentClient(
        path=str(CHROMA_PATH),
        settings=Settings(anonymized_telemetry=False),
    )

    # Recrear colección limpia en cada ingesta
    try:
        client.delete_collection(COLLECTION_NAME)
        print(f"Colección '{COLLECTION_NAME}' existente eliminada.")
    except Exception:
        pass

    collection = client.create_collection(
        name=COLLECTION_NAME,
        metadata={"hnsw:space": "l2"},
    )

    print("Cargando modelo de embeddings nomic-embed-text...")
    embeddings_model = OllamaEmbeddings(model="nomic-embed-text")

    summary: dict[str, int] = {}

    for source_name, pdf_path in DOCUMENTS.items():
        if pdf_path is None or not pdf_path.exists():
            print(f"[ADVERTENCIA] No se encontró PDF para '{source_name}'. Omitiendo.", file=sys.stderr)
            continue

        print(f"\nProcesando {source_name} ({pdf_path.name})...")
        pages = extract_text(pdf_path)
        print(f"  Páginas extraídas: {len(pages)}")

        chunks = chunk_by_article(pages, source_name)
        print(f"  Chunks generados: {len(chunks)}")

        print(f"  Generando embeddings y almacenando en ChromaDB...")
        count = embed_and_store(chunks, embeddings_model, collection)
        summary[source_name] = count

    print("\n" + "=" * 50)
    print("RESUMEN DE INGESTA")
    print("=" * 50)
    for src, count in summary.items():
        print(f"  {src}: {count} chunks almacenados")
    total = sum(summary.values())
    print(f"  TOTAL: {total} chunks")
    print("=" * 50)
    print("Ingesta completada exitosamente.")


if __name__ == "__main__":
    main()
