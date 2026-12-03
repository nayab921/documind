# DocuMind

Chat with your PDFs through a grounded, citation-aware RAG application.

![CI](https://github.com/nayab921/documind/actions/workflows/ci.yml/badge.svg)
![License](https://img.shields.io/badge/license-MIT-blue)
![Python](https://img.shields.io/badge/python-3.11%2B-blue)
![Next.js](https://img.shields.io/badge/next.js-16-black)
![Render](https://img.shields.io/badge/backend-Render%20Free-46E3B7?logo=render&logoColor=black)

## Live Demo

Demo URL: `https://replace-with-vercel-url.vercel.app`

## Screenshot

Screenshot or GIF placeholder: add `docs/screenshot.png` or `docs/demo.gif` here.

## Features

- Drag-and-drop PDF upload, validation, and 10 MB limits
- Page-aware chunking, local embeddings, and persistent ChromaDB storage
- Browser-session isolation and 24-hour cleanup
- FastEmbed locally and Gemini embeddings for the memory-limited Render free instance
- Grounded Groq answers with streaming SSE responses
- Filename/page citations with exact chunk previews
- Follow-up question rewriting and chat history
- Document listing and deletion
- Dark, responsive UI
- Docker Compose and GitHub Actions CI

## Architecture

```mermaid
flowchart LR
  PDF[PDFs] --> UP[Upload] --> EX[Page extraction] --> CH[Chunking]
  CH --> EMB[FastEmbed locally or Gemini on Render] --> CHROMA[(ChromaDB)]
  Q[Question] --> RE[Rewrite + embed] --> RET[Top-k retrieval]
  CHROMA --> RET --> PROMPT[Grounded prompt] --> GROQ[Groq LLM]
  GROQ --> SSE[Streaming answer + citations]
```

## Tech Stack

| Area | Technology |
|---|---|
| Backend | Python, FastAPI, Uvicorn |
| PDF/chunks | pypdf, LangChain text splitters |
| Embeddings | FastEmbed locally; Gemini `gemini-embedding-001` on Render |
| Vector store | ChromaDB |
| LLM | Groq SDK |
| Frontend | Next.js App Router, TypeScript, Tailwind |
| Markdown | react-markdown |
| Deployment | Render free Docker web service, Vercel |

## How RAG Works

1. PDFs are extracted one page at a time.
2. Text is split into overlapping chunks for context.
3. Each chunk is embedded and stored with filename/page metadata.
4. The question is embedded and matched to the top-k session-only chunks.
5. Groq receives only that context and streams a grounded answer with citations.

## Deployment

The backend runs as a free Docker web service on Render, and the frontend
deploys to Vercel. Follow the [beginner deployment guide](docs/DEPLOYMENT.md).
Render's free service sleeps after 15 minutes without traffic, so the first
request after sleep can take about a minute. It has 512 MB RAM and temporary
disk; uploaded documents can reset after restarts or redeploys.

## Evaluation

Measured against 15 questions on the included public-domain-style sample PDF:

| Chunk size | Overlap | Hits (top-5) | Retrieval hit rate |
|---:|---:|---:|---:|
| 800 | 150 | 15/15 | 100.0% |
| 500 | 100 | 15/15 | 100.0% |
| 300 | 50 | 15/15 | 100.0% |

## Local Setup

### Without Docker

```powershell
cd backend
python -m pip install -r requirements.txt
Copy-Item .env.example .env
uvicorn app.main:app --reload --port 8000

cd ..\frontend
npm install
Copy-Item .env.example .env.local
npm run dev
```

Create a Groq API key and add it to `backend/.env`.

### With Docker

```powershell
Copy-Item backend/.env.example backend/.env
docker compose up --build
```

Open `http://localhost:3000`.

## Environment Variables

| Variable | Location | Purpose |
|---|---|---|
| `GROQ_API_KEY` | backend | Groq authentication secret |
| `GROQ_MODEL` | backend | Groq chat model; default `openai/gpt-oss-20b`, switchable to `llama-3.3-70b-versatile` |
| `MAX_ANSWER_TOKENS` | backend | Maximum generated answer tokens; defaults to `2048` |
| `EMBEDDING_PROVIDER` | backend | `fastembed` locally or `gemini` on Render |
| `EMBEDDING_MODEL` | backend | Local fastembed model |
| `GEMINI_API_KEY` | backend | Google AI Studio embedding API secret |
| `GEMINI_EMBEDDING_MODEL` | backend | Gemini embedding model |
| `CHROMA_DIR` | backend | Persistent Chroma data path |
| `CHUNK_SIZE` | backend | Characters per chunk |
| `CHUNK_OVERLAP` | backend | Overlap between chunks |
| `TOP_K` | backend | Retrieved chunks per question |
| `MAX_UPLOAD_MB` | backend | Maximum PDF size |
| `FRONTEND_ORIGIN` | backend | Allowed frontend CORS origin |
| `NEXT_PUBLIC_API_URL` | frontend | Public backend URL |

## API

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/health` | Status and version |
| POST | `/api/documents` | Upload a PDF |
| GET | `/api/documents?session_id=` | List session documents |
| DELETE | `/api/documents/{doc_id}?session_id=` | Delete a document |
| DELETE | `/api/sessions/{session_id}` | Delete a browser session |
| POST | `/api/chat` | Stream grounded answers and sources |

## Project Structure

```text
backend/app/       FastAPI routes, services, models, and prompts
backend/tests/     pytest unit and integration tests
backend/eval/      Retrieval evaluation PDF, questions, and script
frontend/app/      Next.js UI
docs/              Architecture and deployment documentation
.github/workflows/ CI
```

## What I Learned

- Building a complete RAG pipeline rather than treating embeddings and LLM calls as isolated features
- Maintaining document/page metadata across chunking, retrieval, and citations
- Preventing cross-session vector leakage through metadata filters
- Streaming Server-Sent Events from FastAPI to React
- Designing bounded context and honest fallback behavior

## Future Improvements

- OCR for scanned PDFs
- Hybrid lexical and vector retrieval
- Persistent user accounts and document sharing
- Cloud-managed vector storage
- Automated answer quality scoring

## License

MIT. See [LICENSE](LICENSE).
