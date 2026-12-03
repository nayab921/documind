from types import SimpleNamespace

from app.config import settings
from app.services.llm import GroqLLM, LLMStreamChunk


class FakeCompletions:
    def __init__(self, chunks: list[object]) -> None:
        self.chunks = chunks
        self.params: dict[str, object] = {}

    def create(self, **params: object) -> list[object]:
        self.params = params
        return self.chunks


def make_chunk(
    content: str | None = None,
    reasoning: str | None = None,
    finish_reason: str | None = None,
) -> object:
    return SimpleNamespace(
        choices=[
            SimpleNamespace(
                delta=SimpleNamespace(content=content, reasoning=reasoning),
                finish_reason=finish_reason,
            )
        ]
    )


def test_gpt_oss_stream_hides_reasoning_and_preserves_finish_reason(monkeypatch) -> None:
    completions = FakeCompletions(
        [
            make_chunk(reasoning="internal reasoning"),
            make_chunk(content="A grounded summary.", finish_reason="length"),
        ]
    )
    client = SimpleNamespace(
        chat=SimpleNamespace(completions=completions),
    )
    llm = GroqLLM(api_key="test-key", model="openai/gpt-oss-20b")
    monkeypatch.setattr(settings, "max_answer_tokens", 2048)
    monkeypatch.setattr(llm, "_client", client)

    chunks = list(llm.stream("system", "question"))

    assert chunks == [
        LLMStreamChunk(content="A grounded summary.", finish_reason="length")
    ]
    assert completions.params["max_completion_tokens"] == 2048
    assert completions.params["reasoning_effort"] == "low"
    assert completions.params["reasoning_format"] == "hidden"


def test_non_reasoning_model_does_not_receive_reasoning_options(monkeypatch) -> None:
    completions = FakeCompletions([make_chunk(content="Summary.")])
    client = SimpleNamespace(
        chat=SimpleNamespace(completions=completions),
    )
    llm = GroqLLM(api_key="test-key", model="llama-3.3-70b-versatile")
    monkeypatch.setattr(settings, "max_answer_tokens", 2048)
    monkeypatch.setattr(llm, "_client", client)

    assert list(llm.stream("system", "question")) == [
        LLMStreamChunk(content="Summary.")
    ]
    assert "reasoning_effort" not in completions.params
    assert "reasoning_format" not in completions.params
