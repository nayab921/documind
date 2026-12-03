from pathlib import Path

from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas


PAGES = [
    (
        "DocuMind Field Guide",
        "DocuMind is a privacy-friendly PDF research assistant.",
        "The project was created in 2026 for students and small teams.",
        "The core pipeline retrieves relevant evidence before generating answers.",
    ),
    (
        "Features",
        "Users can upload up to ten PDF files per session.",
        "Each PDF may be no larger than ten megabytes.",
        "The system stores session data for twenty-four hours.",
        "Answers include filename and page citations.",
    ),
    (
        "Deployment",
        "The backend runs on a Hugging Face Docker Space.",
        "The frontend is deployed on Vercel.",
        "Groq provides the free-tier language model.",
        "FastEmbed creates local vector embeddings without a paid API.",
    ),
]


def main() -> None:
    output = Path(__file__).with_name("sample.pdf")
    pdf = canvas.Canvas(str(output), pagesize=letter)
    for title, *lines in PAGES:
        pdf.setFont("Helvetica-Bold", 18)
        pdf.drawString(72, 720, title)
        pdf.setFont("Helvetica", 11)
        y = 680
        for line in [*lines]:
            pdf.drawString(72, y, line)
            y -= 28
        pdf.showPage()
    pdf.save()
    print(output)


if __name__ == "__main__":
    main()
