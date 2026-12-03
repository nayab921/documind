from dataclasses import dataclass
from pathlib import Path

from pypdf import PdfReader
from pypdf.errors import PdfReadError


@dataclass(frozen=True)
class ExtractedPage:
    page_number: int
    text: str


class PdfLoadError(ValueError):
    pass


def load_pdf(file_path: Path) -> list[ExtractedPage]:
    try:
        reader = PdfReader(str(file_path))
        if reader.is_encrypted:
            reader.decrypt("")
    except (PdfReadError, OSError, ValueError) as exc:
        raise PdfLoadError("The uploaded file is not a readable PDF.") from exc

    if len(reader.pages) == 0:
        raise PdfLoadError("The PDF contains no pages.")

    pages: list[ExtractedPage] = []
    for index, page in enumerate(reader.pages, start=1):
        text = page.extract_text() or ""
        pages.append(ExtractedPage(page_number=index, text=text.strip()))

    if not any(page.text for page in pages):
        raise PdfLoadError("The PDF contains no extractable text.")
    return pages
