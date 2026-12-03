from app.prompts import RAG_PROMPT, REWRITE_PROMPT
from app.services.llm import LLMStreamChunk
from app.services.vector_store import VectorStore


class RagPipeline:
    def __init__(self, vector_store: VectorStore, llm) -> None:
        self.vector_store = vector_store
        self.llm = llm

    def rewrite_question(self, question: str, history: list[dict]) -> str:
        if not history:
            return question
        history_text = "\n".join(
            f"{turn['role']}: {turn['content']}" for turn in history[-6:]
        )
        prompt = REWRITE_PROMPT.format(history=history_text, question=question)
        return self.llm.complete("You rewrite questions for retrieval.", prompt).strip()

    def answer(self, session_id: str, question: str, history: list[dict], top_k: int):
        standalone = self.rewrite_question(question, history)
        matches = self.vector_store.search(session_id, standalone, top_k)
        if not matches:
            yield LLMStreamChunk(
                content="I don't know based on the uploaded documents.",
            )
            return

        context = "\n\n".join(
            f"[{match['filename']} - page {match['page_number']}]\n{match['text']}"
            for match in matches
        )
        prompt = RAG_PROMPT.format(context=context, question=standalone)
        yield from self.llm.stream(
            "You are a factual document question-answering assistant.",
            prompt,
        )
