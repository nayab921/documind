from app.services.rag_pipeline import RagPipeline


class FakeVectorStore:
    def search(self, session_id: str, query: str, top_k: int) -> list[dict]:
        return [
            {
                "text": "The policy allows 30 days.",
                "filename": "policy.pdf",
                "page_number": 4,
                "doc_id": "doc-1",
            }
        ]


class FakeLLM:
    def complete(self, system_prompt: str, prompt: str) -> str:
        return "What is the policy period?"

    def stream(self, system_prompt: str, prompt: str):
        yield "The policy allows 30 days."


def test_rag_answer_uses_retrieved_context() -> None:
    pipeline = RagPipeline(FakeVectorStore(), FakeLLM())  # type: ignore[arg-type]

    tokens = list(
        pipeline.answer(
            "session-1",
            "How long?",
            [{"role": "assistant", "content": "We discussed the policy."}],
            5,
        )
    )

    assert tokens == ["The policy allows 30 days."]
