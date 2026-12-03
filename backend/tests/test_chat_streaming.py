import json

from fastapi.testclient import TestClient

from app.api import chat as chat_module
from app.main import app
from app.services.llm import LLMStreamChunk


class FakeVectorStore:
    def search(self, session_id: str, query: str, top_k: int) -> list[dict]:
        return [
            {
                "doc_id": "doc-1",
                "filename": "policy.pdf",
                "page_number": 2,
                "text": "The policy allows 30 days.",
            }
        ]


class FakeRag:
    vector_store = FakeVectorStore()

    def __init__(self, fail: bool = False) -> None:
        self.fail = fail

    def answer(
        self,
        session_id: str,
        question: str,
        history: list[dict],
        top_k: int,
    ):
        if self.fail:
            raise ValueError("internal provider error")
        yield LLMStreamChunk(content="A grounded answer.")
        yield LLMStreamChunk(finish_reason="length")

    def rewrite_question(self, question: str, history: list[dict]) -> str:
        return question


def get_events(response_text: str) -> list[dict]:
    return [
        json.loads(line.removeprefix("data: "))
        for line in response_text.splitlines()
        if line.startswith("data: ")
    ]


def test_chat_streams_final_answer_sources_and_cutoff_metadata(monkeypatch) -> None:
    monkeypatch.setattr(chat_module, "rag", FakeRag())

    response = TestClient(app).post(
        "/api/chat",
        json={"session_id": "session-1", "question": "Summarize", "history": []},
    )

    assert response.status_code == 200
    events = get_events(response.text)
    assert events == [
        {"type": "token", "text": "A grounded answer."},
        {"type": "finish_reason", "reason": "length"},
        {
            "type": "sources",
            "sources": [
                {
                    "doc_id": "doc-1",
                    "filename": "policy.pdf",
                    "page_number": 2,
                    "chunk": "The policy allows 30 days.",
                }
            ],
        },
        {"type": "done"},
    ]


def test_chat_stream_converts_backend_exception_to_error_event(monkeypatch) -> None:
    monkeypatch.setattr(chat_module, "rag", FakeRag(fail=True))

    response = TestClient(app).post(
        "/api/chat",
        json={"session_id": "session-1", "question": "Summarize", "history": []},
    )

    assert response.status_code == 200
    assert get_events(response.text) == [
        {
            "type": "error",
            "message": "The chat service encountered an error. Please try again.",
        }
    ]
