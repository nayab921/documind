import json

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from slowapi import Limiter
from slowapi.util import get_remote_address

from app.api.documents import vector_store
from app.config import settings
from app.models.chat import ChatRequest
from app.services.llm import GroqLLM
from app.services.rag_pipeline import RagPipeline

router = APIRouter(prefix="/api", tags=["chat"])
limiter = Limiter(key_func=get_remote_address)
llm = GroqLLM()
rag = RagPipeline(vector_store, llm)


@router.post("/chat")
@limiter.limit("10/minute")
async def chat(request: Request, payload: ChatRequest) -> StreamingResponse:
    history = [turn.model_dump() for turn in payload.history]

    def event_stream():
        try:
            for token in rag.answer(
                payload.session_id,
                payload.question,
                history,
                settings.top_k,
            ):
                yield f"data: {json.dumps({'type': 'token', 'text': token})}\n\n"
            matches = rag.vector_store.search(
                payload.session_id,
                rag.rewrite_question(payload.question, history),
                settings.top_k,
            )
            sources = [
                {
                    "doc_id": match["doc_id"],
                    "filename": match["filename"],
                    "page_number": match["page_number"],
                    "chunk": match["text"],
                }
                for match in matches
            ]
            yield f"data: {json.dumps({'type': 'sources', 'sources': sources})}\n\n"
            yield "data: {\"type\": \"done\"}\n\n"
        except RuntimeError as exc:
            yield f"data: {json.dumps({'type': 'error', 'message': str(exc)})}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
