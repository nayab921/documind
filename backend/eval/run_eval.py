import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.services.chunker import chunk_pages
from app.services.embedder import Embedder
from app.services.pdf_loader import load_pdf
from app.services.vector_store import VectorStore


def main() -> None:
    eval_dir = Path(__file__).parent
    questions = json.loads((eval_dir / "questions.json").read_text(encoding="utf-8"))
    pages = load_pdf(eval_dir / "sample.pdf")
    settings = [(800, 150), (500, 100), (300, 50)]
    results: list[tuple[int, int, int, float]] = []

    for chunk_size, overlap in settings:
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as temp_dir:
            embedder = Embedder()
            store = VectorStore(embedder, chroma_dir=temp_dir)
            chunks = chunk_pages(pages, chunk_size, overlap)
            store.add_document(
                session_id="eval",
                doc_id="sample",
                filename="sample.pdf",
                page_count=len(pages),
                chunks=chunks,
            )
            hits = sum(
                item["page"]
                in [match["page_number"] for match in store.search("eval", item["question"], 5)]
                for item in questions
            )
            results.append((chunk_size, overlap, hits, hits / len(questions) * 100))

    lines = [
        "# Retrieval Evaluation Results",
        "",
        "| Chunk size | Overlap | Hits (top-5) | Retrieval hit rate |",
        "|---:|---:|---:|---:|",
    ]
    for chunk_size, overlap, hits, rate in results:
        lines.append(f"| {chunk_size} | {overlap} | {hits}/{len(questions)} | {rate:.1f}% |")
    (eval_dir / "results.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
