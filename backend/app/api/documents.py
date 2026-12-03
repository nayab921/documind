from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from app.config import settings
from app.models.documents import DocumentInfo
from app.services.chunker import chunk_pages
from app.services.embedder import Embedder
from app.services.pdf_loader import PdfLoadError, load_pdf
from app.services.vector_store import VectorStore

router = APIRouter(prefix="/api", tags=["documents"])

embedder = Embedder()
vector_store = VectorStore(embedder)


@router.post("/documents", response_model=DocumentInfo)
async def upload_document(
    file: Annotated[UploadFile, File(...)],
    session_id: Annotated[str, Form(...)],
) -> DocumentInfo:
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF files are supported.")

    content = await file.read()
    if len(content) > settings.max_upload_mb * 1024 * 1024:
        raise HTTPException(
            status_code=413,
            detail=f"File exceeds the {settings.max_upload_mb} MB upload limit.",
        )
    if not content:
        raise HTTPException(status_code=400, detail="The uploaded PDF is empty.")

    with NamedTemporaryFile(suffix=".pdf", delete=False) as temporary:
        temporary.write(content)
        temporary_path = Path(temporary.name)

    try:
        pages = load_pdf(temporary_path)
        chunks = chunk_pages(pages, settings.chunk_size, settings.chunk_overlap)
        doc_id = str(uuid4())
        vector_store.add_document(
            session_id=session_id,
            doc_id=doc_id,
            filename=file.filename,
            page_count=len(pages),
            chunks=chunks,
        )
    except PdfLoadError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        temporary_path.unlink(missing_ok=True)

    return DocumentInfo(
        doc_id=doc_id,
        filename=file.filename,
        page_count=len(pages),
        chunk_count=len(chunks),
    )


@router.get("/documents", response_model=list[DocumentInfo])
def list_documents(session_id: str) -> list[DocumentInfo]:
    return vector_store.list_documents(session_id)


@router.delete("/documents/{doc_id}")
def delete_document(doc_id: str, session_id: str) -> dict[str, str]:
    if not vector_store.delete_document(session_id, doc_id):
        raise HTTPException(status_code=404, detail="Document not found.")
    return {"status": "deleted", "doc_id": doc_id}


@router.delete("/sessions/{session_id}")
def delete_session(session_id: str) -> dict[str, str]:
    result = vector_store.collection.get(
        where={"session_id": session_id},
        include=["metadatas"],
    )
    if result["ids"]:
        vector_store.collection.delete(ids=result["ids"])
        return {"status": "deleted", "session_id": session_id}
    raise HTTPException(status_code=404, detail="Session not found.")
