from langchain_text_splitters import RecursiveCharacterTextSplitter

from app.services.pdf_loader import ExtractedPage


def chunk_pages(
    pages: list[ExtractedPage],
    chunk_size: int = 800,
    chunk_overlap: int = 150,
) -> list[dict]:
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=chunk_size,
        chunk_overlap=chunk_overlap,
        separators=["\n\n", "\n", ". ", " ", ""],
    )
    chunks: list[dict] = []
    chunk_index = 0
    for page in pages:
        if not page.text:
            continue
        for text in splitter.split_text(page.text):
            chunks.append(
                {
                    "text": text,
                    "page_number": page.page_number,
                    "chunk_index": chunk_index,
                }
            )
            chunk_index += 1
    return chunks
