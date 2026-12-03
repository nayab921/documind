import pytest

from app.config import Settings
from app.services.embedder import (
    GEMINI_EMBEDDING_DIMENSIONS,
    Embedder,
    FastEmbedBackend,
)


class FakeResponse:
    def __init__(self, embeddings: list[dict]) -> None:
        self.payload = {"embeddings": embeddings}

    def raise_for_status(self) -> None:
        pass

    def json(self) -> dict:
        return self.payload


def test_gemini_batches_documents_and_uses_retrieval_task_types(monkeypatch) -> None:
    calls: list[dict] = []

    def fake_post(url: str, *, headers: dict, json: dict, timeout: float) -> FakeResponse:
        calls.append({"url": url, "headers": headers, "payload": json, "timeout": timeout})
        return FakeResponse(
            [{"values": [0.25] * GEMINI_EMBEDDING_DIMENSIONS} for _ in json["requests"]]
        )

    monkeypatch.setattr("app.services.embedder.httpx.post", fake_post)
    embedder = Embedder(provider="gemini", api_key="test-key")

    embeddings = embedder.embed_documents([f"document {index}" for index in range(101)])
    query = embedder.embed_query("a question")

    assert len(embeddings) == 101
    assert len(calls) == 3
    assert [len(call["payload"]["requests"]) for call in calls] == [100, 1, 1]
    assert calls[0]["headers"] == {"x-goog-api-key": "test-key"}
    assert calls[0]["payload"]["requests"][0]["taskType"] == "RETRIEVAL_DOCUMENT"
    assert calls[2]["payload"]["requests"][0]["taskType"] == "RETRIEVAL_QUERY"
    assert len(query) == GEMINI_EMBEDDING_DIMENSIONS


def test_gemini_provider_requires_api_key() -> None:
    with pytest.raises(ValueError, match="GEMINI_API_KEY is required"):
        Embedder(provider="gemini", api_key="")


def test_gemini_rejects_mismatched_response_count(monkeypatch) -> None:
    monkeypatch.setattr(
        "app.services.embedder.httpx.post",
        lambda *args, **kwargs: FakeResponse([]),
    )
    embedder = Embedder(provider="gemini", api_key="test-key")

    with pytest.raises(RuntimeError, match="unexpected number of embeddings"):
        embedder.embed_documents(["one"])


def test_fastembed_is_the_local_default_and_loads_lazily(monkeypatch) -> None:
    monkeypatch.delenv("EMBEDDING_PROVIDER", raising=False)
    config = Settings(_env_file=None)
    embedder = Embedder(provider=config.embedding_provider)

    assert config.embedding_provider == "fastembed"
    assert isinstance(embedder.backend, FastEmbedBackend)
    assert embedder.backend._model is None
