"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";

type DocumentInfo = {
  doc_id: string;
  filename: string;
  page_count: number;
  chunk_count: number;
};

type Source = {
  doc_id: string;
  filename: string;
  page_number: number;
  chunk: string;
};

type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  sources?: Source[];
};

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const BACKEND_WAKE_TIMEOUT_MS = 90_000;

function getSessionId() {
  const existing = localStorage.getItem("documind-session");
  if (existing) return existing;
  const id = crypto.randomUUID();
  localStorage.setItem("documind-session", id);
  return id;
}

async function waitForBackend(
  onWaking: () => void,
  onReady: () => void,
): Promise<void> {
  const deadline = Date.now() + BACKEND_WAKE_TIMEOUT_MS;
  onWaking();

  while (Date.now() < deadline) {
    const remainingMs = deadline - Date.now();
    try {
      const response = await fetch(`${API_URL}/api/health`, {
        cache: "no-store",
        signal: AbortSignal.timeout(Math.min(5_000, remainingMs)),
      });
      if (response.ok) {
        onReady();
        return;
      }
    } catch {
      // A sleeping free service may refuse connections until it has restarted.
    }

    const retryDelayMs = Math.min(2_000, Math.max(0, deadline - Date.now()));
    if (retryDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
  }

  throw new Error("The server did not wake up within 90 seconds. Please try again.");
}

export default function Home() {
  const [sessionId, setSessionId] = useState("");
  const [documents, setDocuments] = useState<DocumentInfo[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [uploading, setUploading] = useState(false);
  const [asking, setAsking] = useState(false);
  const [backendStatus, setBackendStatus] = useState<"waking" | "ready" | "unavailable">("waking");
  const [error, setError] = useState("");
  const [selectedSource, setSelectedSource] = useState<Source | null>(null);
  const [dark, setDark] = useState(true);
  const fileInput = useRef<HTMLInputElement>(null);

  const ensureBackendAwake = useCallback(async () => {
    setBackendStatus("waking");
    try {
      await waitForBackend(
        () => setBackendStatus("waking"),
        () => setBackendStatus("ready"),
      );
    } catch (err) {
      setBackendStatus("unavailable");
      throw err;
    }
  }, []);

  const loadDocuments = useCallback(async (id: string) => {
    await ensureBackendAwake();
    const response = await fetch(`${API_URL}/api/documents?session_id=${encodeURIComponent(id)}`);
    if (!response.ok) throw new Error("Could not load documents.");
    setDocuments(await response.json());
  }, [ensureBackendAwake]);

  useEffect(() => {
    const id = getSessionId();
    // Initialize the browser-only session ID after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSessionId(id);
    loadDocuments(id).catch((err: Error) => setError(err.message));
  }, [loadDocuments]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  async function uploadFiles(files: FileList | null) {
    if (!files?.length || !sessionId) return;
    setUploading(true);
    setError("");
    try {
      await ensureBackendAwake();
      for (const file of Array.from(files)) {
        if (!file.name.toLowerCase().endsWith(".pdf")) {
          throw new Error(`${file.name} is not a PDF.`);
        }
        if (file.size > 10 * 1024 * 1024) {
          throw new Error(`${file.name} exceeds 10 MB.`);
        }
        const form = new FormData();
        form.append("file", file);
        form.append("session_id", sessionId);
        const response = await fetch(`${API_URL}/api/documents`, { method: "POST", body: form });
        if (!response.ok) {
          const body = await response.json();
          throw new Error(body.detail ?? "Upload failed.");
        }
      }
      await loadDocuments(sessionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function deleteDocument(docId: string) {
    try {
      await ensureBackendAwake();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The backend is unavailable.");
      return;
    }
    const response = await fetch(
      `${API_URL}/api/documents/${docId}?session_id=${encodeURIComponent(sessionId)}`,
      { method: "DELETE" },
    );
    if (!response.ok) {
      setError("Could not delete this document.");
      return;
    }
    await loadDocuments(sessionId);
  }

  async function askQuestion(event: React.FormEvent) {
    event.preventDefault();
    if (!question.trim() || asking) return;
    const userMessage: ChatMessage = { role: "user", content: question.trim() };
    const history = messages.slice(-6).map(({ role, content }) => ({ role, content }));
    setMessages((current) => [...current, userMessage, { role: "assistant", content: "" }]);
    setQuestion("");
    setAsking(true);
    setError("");
    try {
      await ensureBackendAwake();
      const response = await fetch(`${API_URL}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: sessionId,
          question: userMessage.content,
          history,
        }),
      });
      if (!response.ok) throw new Error("Could not reach the chat service.");
      if (!response.body) throw new Error("Streaming is not supported.");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";
        for (const part of parts) {
          const line = part.trim();
          if (!line.startsWith("data: ")) continue;
          const event = JSON.parse(line.slice(6));
          if (event.type === "token") {
            setMessages((current) => {
              const copy = [...current];
              const last = copy[copy.length - 1];
              copy[copy.length - 1] = { ...last, content: last.content + event.text };
              return copy;
            });
          }
          if (event.type === "sources") {
            setMessages((current) => {
              const copy = [...current];
              copy[copy.length - 1] = { ...copy[copy.length - 1], sources: event.sources };
              return copy;
            });
          }
          if (event.type === "error") throw new Error(event.message);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Chat failed.");
    } finally {
      setAsking(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100">
      <header className="flex h-16 items-center justify-between border-b border-white/10 px-5">
        <div className="flex items-center gap-3">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-violet-500 font-bold">D</div>
          <div><p className="font-semibold">DocuMind</p><p className="text-xs text-slate-400">Chat with PDFs</p></div>
        </div>
        <button onClick={() => setDark((value) => !value)} className="rounded-lg border border-white/10 px-3 py-2 text-sm" aria-label="Toggle theme">
          {dark ? "☀ Light" : "☾ Dark"}
        </button>
      </header>

      <div className="mx-auto grid max-w-7xl gap-4 p-4 md:grid-cols-[280px_minmax(0,1fr)]">
        {backendStatus === "waking" ? (
          <div role="status" className="col-span-full rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
            Waking up the server, please wait...
          </div>
        ) : null}
        {backendStatus === "unavailable" ? (
          <div role="alert" className="col-span-full rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-3 text-sm text-red-100">
            The server is still unavailable. Please try again shortly.
          </div>
        ) : null}
        <aside className="rounded-2xl border border-white/10 bg-slate-900 p-4">
          <div
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => { event.preventDefault(); void uploadFiles(event.dataTransfer.files); }}
            onClick={() => fileInput.current?.click()}
            className="cursor-pointer rounded-xl border border-dashed border-violet-400/50 bg-violet-500/5 p-5 text-center"
          >
            <input ref={fileInput} type="file" accept=".pdf,application/pdf" multiple className="hidden" onChange={(event) => void uploadFiles(event.target.files)} />
            <p className="font-medium">{uploading ? "Uploading..." : "Drop PDFs here"}</p>
            <p className="mt-1 text-xs text-slate-400">or click to browse · 10 MB max</p>
          </div>
          <div className="mt-4 space-y-2">
            {documents.map((doc) => (
              <div key={doc.doc_id} className="flex items-center gap-2 rounded-lg border border-white/10 p-3">
                <div className="min-w-0 flex-1"><p className="truncate text-sm">{doc.filename}</p><p className="text-xs text-slate-400">{doc.page_count} pages · {doc.chunk_count} chunks</p></div>
                <button onClick={() => void deleteDocument(doc.doc_id)} className="text-slate-400 hover:text-red-400" aria-label={`Delete ${doc.filename}`}>×</button>
              </div>
            ))}
          </div>
        </aside>

        <section className="flex min-h-[calc(100vh-105px)] flex-col rounded-2xl border border-white/10 bg-slate-900">
          <div className="flex-1 space-y-5 overflow-y-auto p-5">
            {messages.length === 0 ? (
              <div className="mx-auto mt-20 max-w-xl text-center">
                <h1 className="text-3xl font-semibold">Ask your documents</h1>
                <p className="mt-2 text-slate-400">Upload a PDF, then ask a grounded question.</p>
                <div className="mt-6 grid gap-2 sm:grid-cols-2">
                  {["Summarize this document", "What are the key conclusions?", "Find the main risks", "List the important dates"].map((example) => (
                    <button key={example} onClick={() => setQuestion(example)} className="rounded-xl border border-white/10 px-4 py-3 text-left text-sm hover:border-violet-400/50">{example}</button>
                  ))}
                </div>
              </div>
            ) : messages.map((message, index) => (
              <div key={index} className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[85%] rounded-2xl px-4 py-3 ${message.role === "user" ? "bg-violet-600" : "border border-white/10 bg-slate-950"}`}>
                  {message.role === "assistant" ? <ReactMarkdown>{message.content || (asking ? "Thinking..." : "")}</ReactMarkdown> : <p>{message.content}</p>}
                  {message.sources?.length ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {message.sources.map((source, sourceIndex) => (
                        <button key={`${source.doc_id}-${sourceIndex}`} onClick={() => setSelectedSource(source)} className="rounded-full border border-violet-400/30 bg-violet-500/10 px-3 py-1 text-xs text-violet-200">
                          {source.filename} · p. {source.page_number}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
          {error ? <div className="mx-5 mb-3 rounded-lg border border-red-400/30 bg-red-500/10 px-3 py-2 text-sm text-red-200">{error}</div> : null}
          <form onSubmit={askQuestion} className="border-t border-white/10 p-4">
            <div className="flex gap-2">
              <input value={question} onChange={(event) => setQuestion(event.target.value)} placeholder={documents.length ? "Ask about your PDFs..." : "Upload a PDF to start"} className="min-w-0 flex-1 rounded-xl border border-white/10 bg-slate-950 px-4 py-3 outline-none focus:border-violet-400" />
              <button disabled={asking || !question.trim()} className="rounded-xl bg-violet-600 px-5 font-medium disabled:opacity-40">Send</button>
            </div>
          </form>
        </section>
      </div>

      {selectedSource ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4" onClick={() => setSelectedSource(null)}>
          <div className="max-h-[70vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-white/10 bg-slate-900 p-5" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-start justify-between gap-4"><div><p className="font-semibold">{selectedSource.filename}</p><p className="text-sm text-slate-400">Page {selectedSource.page_number}</p></div><button onClick={() => setSelectedSource(null)} aria-label="Close">×</button></div>
            <p className="mt-4 whitespace-pre-wrap text-sm leading-6 text-slate-300">{selectedSource.chunk}</p>
          </div>
        </div>
      ) : null}
    </main>
  );
}
