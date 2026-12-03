from app.models.documents import DocumentInfo
from app.services.vector_store import VectorStore


class FakeEmbedder:
    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return [[1.0, 0.0] for _ in texts]

    def embed_query(self, text: str) -> list[float]:
        return [1.0, 0.0]


def test_vector_store_isolates_and_lists_documents(tmp_path) -> None:
    store = VectorStore(FakeEmbedder(), chroma_dir=str(tmp_path))
    store.add_document(
        session_id="session-a",
        doc_id="doc-a",
        filename="alpha.pdf",
        page_count=2,
        chunks=[
            {"text": "first chunk", "page_number": 1, "chunk_index": 0},
            {"text": "second chunk", "page_number": 2, "chunk_index": 1},
        ],
    )
    store.add_document(
        session_id="session-b",
        doc_id="doc-b",
        filename="beta.pdf",
        page_count=1,
        chunks=[{"text": "other session", "page_number": 1, "chunk_index": 0}],
    )

    documents = store.list_documents("session-a")

    assert documents == [
        DocumentInfo(doc_id="doc-a", filename="alpha.pdf", page_count=2, chunk_count=2)
    ]
    assert store.delete_document("session-a", "doc-a") is True
    assert store.list_documents("session-a") == []
