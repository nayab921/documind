from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from app.services.pdf_loader import load_pdf


def test_load_pdf_extracts_page_numbers(tmp_path) -> None:
    pdf_path = tmp_path / "sample.pdf"
    pdf = canvas.Canvas(str(pdf_path), pagesize=letter)
    pdf.drawString(72, 720, "DocuMind sample PDF")
    pdf.showPage()
    pdf.drawString(72, 720, "Second page text")
    pdf.save()

    pages = load_pdf(pdf_path)

    assert len(pages) == 2
    assert pages[0].page_number == 1
    assert "DocuMind" in pages[0].text
    assert pages[1].page_number == 2
