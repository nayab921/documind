# Architecture

```mermaid
flowchart LR
  U[User] --> F[Next.js frontend]
  F -->|PDF upload| B[FastAPI backend]
  B -->|Page text| C[PDF loader]
  C --> S[RecursiveCharacterTextSplitter]
  S --> E[FastEmbed locally or Gemini on Render]
  E --> V[(Persistent ChromaDB)]
  F -->|Question + history| B
  B -->|Standalone question| E
  E -->|Vector search| V
  V -->|Top-k chunks| B
  B -->|Grounded prompt| G[Groq Llama]
  G -->|SSE tokens| F
```

Every stored chunk contains `session_id`, `doc_id`, `filename`, `page_number`, `chunk_index`, `page_count`, and `created_at`. Retrieval is filtered by `session_id`, preventing one browser session from seeing another session's documents.
