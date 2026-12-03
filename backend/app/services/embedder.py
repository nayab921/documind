from __future__ import annotations

import time
from typing import TYPE_CHECKING, Protocol

import httpx

from app.config import settings

if TYPE_CHECKING:
    from fastembed import TextEmbedding

GEMINI_EMBEDDING_DIMENSIONS = 384
GEMINI_BATCH_SIZE = 100
GEMINI_MAX_ATTEMPTS = 5
GEMINI_RETRY_BASE_SECONDS = 1.0
GEMINI_RETRY_MAX_SECONDS = 16.0


class EmbeddingBackend(Protocol):
    def embed_documents(self, texts: list[str]) -> list[list[float]]: ...

    def embed_query(self, text: str) -> list[float]: ...


class FastEmbedBackend:
    def __init__(self, model_name: str) -> None:
        self.model_name = model_name
        self._model: TextEmbedding | None = None

    @property
    def model(self) -> TextEmbedding:
        if self._model is None:
            from fastembed import TextEmbedding

            self._model = TextEmbedding(self.model_name)
        return self._model

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return [embedding.tolist() for embedding in self.model.embed(texts)]

    def embed_query(self, text: str) -> list[float]:
        return next(self.model.query_embed([text])).tolist()


class GeminiBackend:
    def __init__(self, api_key: str, model_name: str) -> None:
        if not api_key:
            raise ValueError("GEMINI_API_KEY is required when EMBEDDING_PROVIDER=gemini.")
        self.api_key = api_key
        self.model_name = model_name
        self.endpoint = (
            "https://generativelanguage.googleapis.com/v1beta/"
            f"models/{model_name}:batchEmbedContents"
        )

    def _post_batch(self, batch: list[str], task_type: str) -> httpx.Response:
        payload = {
            "requests": [
                {
                    "model": f"models/{self.model_name}",
                    "content": {"parts": [{"text": text}]},
                    "taskType": task_type,
                    "outputDimensionality": GEMINI_EMBEDDING_DIMENSIONS,
                }
                for text in batch
            ]
        }
        for attempt in range(GEMINI_MAX_ATTEMPTS):
            response = httpx.post(
                self.endpoint,
                headers={"x-goog-api-key": self.api_key},
                json=payload,
                timeout=60.0,
            )
            try:
                response.raise_for_status()
            except httpx.HTTPStatusError as exc:
                if exc.response.status_code != 429 or attempt == GEMINI_MAX_ATTEMPTS - 1:
                    raise
                retry_after = exc.response.headers.get("Retry-After")
                try:
                    delay = float(retry_after) if retry_after is not None else None
                except ValueError:
                    delay = None
                if delay is None:
                    delay = min(
                        GEMINI_RETRY_BASE_SECONDS * (2**attempt),
                        GEMINI_RETRY_MAX_SECONDS,
                    )
                time.sleep(min(max(delay, 0), GEMINI_RETRY_MAX_SECONDS))
            else:
                return response
        raise RuntimeError("Gemini embedding retry loop ended unexpectedly.")

    def _embed(self, texts: list[str], task_type: str) -> list[list[float]]:
        embeddings: list[list[float]] = []
        for start in range(0, len(texts), GEMINI_BATCH_SIZE):
            batch = texts[start : start + GEMINI_BATCH_SIZE]
            response = self._post_batch(batch, task_type)
            payload = response.json()
            batch_embeddings = payload["embeddings"]
            if len(batch_embeddings) != len(batch):
                raise RuntimeError("Gemini returned an unexpected number of embeddings.")
            for item in batch_embeddings:
                values = [float(value) for value in item["values"]]
                if len(values) != GEMINI_EMBEDDING_DIMENSIONS:
                    raise RuntimeError(
                        "Gemini returned an embedding with an unexpected dimension."
                    )
                embeddings.append(values)
        return embeddings

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return self._embed(texts, "RETRIEVAL_DOCUMENT")

    def embed_query(self, text: str) -> list[float]:
        return self._embed([text], "RETRIEVAL_QUERY")[0]


class Embedder:
    def __init__(
        self,
        model_name: str | None = None,
        provider: str | None = None,
        api_key: str | None = None,
    ) -> None:
        provider_name = provider or settings.embedding_provider
        if provider_name == "fastembed":
            self.backend: EmbeddingBackend = FastEmbedBackend(
                model_name or settings.embedding_model
            )
        elif provider_name == "gemini":
            self.backend = GeminiBackend(
                api_key if api_key is not None else settings.gemini_api_key,
                model_name or settings.gemini_embedding_model,
            )
        else:
            raise ValueError(f"Unsupported embedding provider: {provider_name}")

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return self.backend.embed_documents(texts)

    def embed_query(self, text: str) -> list[float]:
        return self.backend.embed_query(text)
