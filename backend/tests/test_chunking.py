from app.services.chunker import chunk_pages
from app.services.pdf_loader import ExtractedPage


def test_chunk_pages_preserves_page_metadata_and_overlap() -> None:
    pages = [ExtractedPage(page_number=2, text="A" * 950)]

    chunks = chunk_pages(pages, chunk_size=800, chunk_overlap=150)

    assert len(chunks) >= 2
    assert chunks[0]["page_number"] == 2
    assert chunks[0]["chunk_index"] == 0
    assert chunks[1]["chunk_index"] == 1
