from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Protocol

import chromadb

from app.config import settings
from app.models.documents import DocumentInfo


class EmbeddingProvider(Protocol):
    def embed_documents(self, texts: list[str]) -> list[list[float]]: ...

    def embed_query(self, text: str) -> list[float]: ...


class VectorStore:
    def __init__(
        self,
        embedder: EmbeddingProvider,
        chroma_dir: str | None = None,
    ) -> None:
        Path(chroma_dir or settings.chroma_dir).mkdir(parents=True, exist_ok=True)
        self.client = chromadb.PersistentClient(path=chroma_dir or settings.chroma_dir)
        self.collection = self.client.get_or_create_collection(
            name="documind",
            metadata={"hnsw:space": "cosine"},
        )
        self.embedder = embedder

    def search(
        self,
        session_id: str,
        query: str,
        top_k: int,
    ) -> list[dict]:
        embedding = self.embedder.embed_query(query)
        result = self.collection.query(
            query_embeddings=[embedding],
            n_results=top_k,
            where={"session_id": session_id},
            include=["documents", "metadatas", "distances"],
        )
        matches: list[dict] = []
        for document, metadata, distance in zip(
            result["documents"][0],
            result["metadatas"][0],
            result["distances"][0],
            strict=True,
        ):
            matches.append(
                {
                    "text": document,
                    "filename": metadata["filename"],
                    "page_number": metadata["page_number"],
                    "doc_id": metadata["doc_id"],
                    "distance": distance,
                }
            )
        return matches

    def add_document(
        self,
        session_id: str,
        doc_id: str,
        filename: str,
        page_count: int,
        chunks: list[dict],
    ) -> None:
        texts = [chunk["text"] for chunk in chunks]
        embeddings = self.embedder.embed_documents(texts)
        created_at = datetime.now(UTC).isoformat()
        ids = [f"{doc_id}:{chunk['chunk_index']}" for chunk in chunks]
        metadatas = [
            {
                "session_id": session_id,
                "doc_id": doc_id,
                "filename": filename,
                "page_number": chunk["page_number"],
                "chunk_index": chunk["chunk_index"],
                "page_count": page_count,
                "created_at": created_at,
            }
            for chunk in chunks
        ]
        self.collection.add(ids=ids, embeddings=embeddings, documents=texts, metadatas=metadatas)

    def list_documents(self, session_id: str) -> list[DocumentInfo]:
        result = self.collection.get(
            where={"session_id": session_id},
            include=["metadatas"],
        )
        documents: dict[str, dict] = {}
        for metadata in result["metadatas"] or []:
            if not metadata:
                continue
            doc_id = str(metadata["doc_id"])
            current = documents.setdefault(
                doc_id,
                {
                    "filename": str(metadata["filename"]),
                    "page_count": int(metadata["page_count"]),
                    "chunk_count": 0,
                },
            )
            current["chunk_count"] += 1
        return [
            DocumentInfo(doc_id=doc_id, **details)
            for doc_id, details in sorted(documents.items())
        ]

    def delete_document(self, session_id: str, doc_id: str) -> bool:
        ids = self.collection.get(
            where={"$and": [{"session_id": session_id}, {"doc_id": doc_id}]},
        )["ids"]
        if not ids:
            return False
        self.collection.delete(ids=ids)
        return True

    def cleanup_old_sessions(self, hours: int = 24) -> int:
        cutoff = datetime.now(UTC) - timedelta(hours=hours)
        result = self.collection.get(include=["metadatas"])
        sessions: set[str] = set()
        ids_to_delete: list[str] = []
        for id_, metadata in zip(result["ids"], result["metadatas"] or [], strict=True):
            if not metadata:
                continue
            created_at = datetime.fromisoformat(str(metadata["created_at"]))
            if created_at.tzinfo is None:
                created_at = created_at.replace(tzinfo=UTC)
            if created_at < cutoff:
                ids_to_delete.append(id_)
                sessions.add(str(metadata["session_id"]))
        if ids_to_delete:
            self.collection.delete(ids=ids_to_delete)
        return len(sessions)
