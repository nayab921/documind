from collections.abc import Iterator
from dataclasses import dataclass

from groq import Groq

from app.config import settings


@dataclass(frozen=True)
class LLMStreamChunk:
    content: str = ""
    finish_reason: str | None = None


class GroqLLM:
    def __init__(self, api_key: str | None = None, model: str | None = None) -> None:
        self.api_key = api_key if api_key is not None else settings.groq_api_key
        self.model = model or settings.groq_model
        self._client: Groq | None = None

    @property
    def client(self) -> Groq:
        if not self.api_key:
            raise RuntimeError("GROQ_API_KEY is not configured.")
        if self._client is None:
            self._client = Groq(api_key=self.api_key)
        return self._client

    def _completion_params(self, system_prompt: str, user_prompt: str) -> dict[str, object]:
        params: dict[str, object] = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": 0.1,
            "max_completion_tokens": settings.max_answer_tokens,
        }
        if self.model.startswith("openai/gpt-oss-"):
            params["reasoning_effort"] = "low"
            params["reasoning_format"] = "hidden"
        return params

    def complete(self, system_prompt: str, user_prompt: str) -> str:
        response = self.client.chat.completions.create(
            **self._completion_params(system_prompt, user_prompt)
        )
        return response.choices[0].message.content or ""

    def stream(
        self,
        system_prompt: str,
        user_prompt: str,
    ) -> Iterator[LLMStreamChunk]:
        params = self._completion_params(system_prompt, user_prompt)
        params["stream"] = True
        response = self.client.chat.completions.create(**params)
        for event in response:
            choice = event.choices[0]
            content = choice.delta.content or ""
            finish_reason = choice.finish_reason
            if content or finish_reason:
                yield LLMStreamChunk(
                    content=content,
                    finish_reason=finish_reason,
                )
