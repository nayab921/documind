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

type UploadItem = {
  id: string;
  filename: string;
  status: "validating" | "waking" | "uploading" | "success" | "error";
  message: string;
};

const configuredApiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const API_URL =
  process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_API_URL
    ? "/documind-api"
    : configuredApiUrl;
const BACKEND_WAKE_TIMEOUT_MS = 90_000;
const UPLOAD_TIMEOUT_MS = 120_000;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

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

async function getUploadError(response: Response): Promise<string> {
  const bodyText = await response.text();
  let serverMessage = "";
  if (bodyText) {
    try {
      const body: unknown = JSON.parse(bodyText);
      if (typeof body === "object" && body !== null && "detail" in body) {
        const detail = body.detail;
        serverMessage = typeof detail === "string" ? detail : JSON.stringify(detail);
      } else {
        serverMessage = bodyText;
      }
    } catch {
      serverMessage = bodyText;
    }
  }

  if (response.status === 413) {
    return serverMessage
      ? `File is too large: ${serverMessage}`
      : "File is too large. The maximum PDF size is 10 MB.";
  }
  if (response.status >= 500) {
    return `Server error (${response.status}): ${serverMessage || response.statusText}`;
  }
  return `Upload failed (${response.status}): ${serverMessage || response.statusText}`;
}

function getUploadRequestError(error: unknown): string {
  if (error instanceof DOMException && error.name === "TimeoutError") {
    return "Upload timed out after 120 seconds. The server may still be waking; please try again.";
  }
  if (error instanceof Error && error.message.startsWith("Upload failed")) {
    return error.message;
  }
  if (error instanceof Error && error.message.startsWith("Server error")) {
    return error.message;
  }
  return "Network/CORS error while uploading. Check your connection and the backend CORS settings.";
}

export default function Home() {
  const [sessionId, setSessionId] = useState("");
  const [documents, setDocuments] = useState<DocumentInfo[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [backendStatus, setBackendStatus] = useState<"waking" | "ready" | "unavailable">("waking");
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [dropActive, setDropActive] = useState(false);
  const [error, setError] = useState("");
  const [selectedSource, setSelectedSource] = useState<Source | null>(null);
  const [dark, setDark] = useState(true);
  const fileInput = useRef<HTMLInputElement>(null);

  const preventWindowFileNavigation = useCallback((event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  }, []);

  useEffect(() => {
    const dragEvents: (keyof WindowEventMap)[] = [
      "dragenter",
      "dragover",
      "dragleave",
      "drop",
    ];
    for (const eventName of dragEvents) {
      window.addEventListener(eventName, preventWindowFileNavigation);
    }
    return () => {
      for (const eventName of dragEvents) {
        window.removeEventListener(eventName, preventWindowFileNavigation);
      }
    };
  }, [preventWindowFileNavigation]);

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

  const loadDocuments = useCallback(async (id: string, checkHealth = true) => {
    if (checkHealth) await ensureBackendAwake();
    const response = await fetch(`${API_URL}/api/documents?session_id=${encodeURIComponent(id)}`);
    if (!response.ok) {
      throw new Error(`Could not load documents (HTTP ${response.status}).`);
    }
    setDocuments(await response.json());
  }, [ensureBackendAwake]);

  useEffect(() => {
    const id = getSessionId();
    // Initialize the browser-only session ID after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSessionId(id);
    loadDocuments(id).catch((err: Error) => {
      console.error("DocuMind could not load documents", err);
      setError(err.message);
    });
  }, [loadDocuments]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  function updateUpload(id: string, update: Partial<UploadItem>) {
    setUploads((current) =>
      current.map((upload) => (upload.id === id ? { ...upload, ...update } : upload)),
    );
  }

  function validatePdf(file: File): string | null {
    const hasPdfExtension = file.name.toLowerCase().endsWith(".pdf");
    const hasPdfMime = !file.type || file.type === "application/pdf";
    if (!hasPdfExtension || !hasPdfMime) {
      return "This file is not a PDF. Choose a .pdf file.";
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return "File is too large. The maximum PDF size is 10 MB.";
    }
    return null;
  }

  async function uploadFiles(files: File[]) {
    if (!files.length) return;
    setError("");
    const items = files.map((file) => ({
      file,
      upload: {
        id: crypto.randomUUID(),
        filename: file.name,
        status: "validating" as const,
        message: "Checking file…",
      },
    }));
    setUploads((current) => [...items.map((item) => item.upload), ...current]);

    const validItems = items.filter(({ file, upload }) => {
      const validationError = validatePdf(file);
      if (validationError) {
        updateUpload(upload.id, { status: "error", message: validationError });
        console.error("DocuMind rejected an upload", {
          filename: file.name,
          reason: validationError,
        });
        return false;
      }
      updateUpload(upload.id, { status: "waking", message: "Waiting for server…" });
      return true;
    });

    if (!validItems.length) {
      if (fileInput.current) fileInput.current.value = "";
      return;
    }

    if (!sessionId) {
      const message = "Your session is still preparing. Please select the file again in a moment.";
      console.error("DocuMind upload could not start because the browser session is unavailable.");
      validItems.forEach(({ upload }) =>
        updateUpload(upload.id, { status: "error", message }),
      );
      if (fileInput.current) fileInput.current.value = "";
      return;
    }

    try {
      await ensureBackendAwake();
    } catch (err) {
      const message =
        err instanceof Error && err.message.includes("90 seconds")
          ? "The server is still waking up. Please try again shortly."
          : err instanceof Error
            ? err.message
            : "Could not connect to the server.";
      console.error("DocuMind backend health check failed before upload", err);
      validItems.forEach(({ upload }) =>
        updateUpload(upload.id, { status: "error", message }),
      );
      if (fileInput.current) fileInput.current.value = "";
      return;
    }

    for (const { file, upload } of validItems) {
      updateUpload(upload.id, { status: "uploading", message: "Uploading…" });
      try {
        const form = new FormData();
        form.append("file", file);
        form.append("session_id", sessionId);
        const response = await fetch(`${API_URL}/api/documents`, {
          method: "POST",
          body: form,
          signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
        });
        if (!response.ok) {
          throw new Error(await getUploadError(response));
        }
        updateUpload(upload.id, { status: "success", message: "Uploaded successfully." });
      } catch (err) {
        const message = getUploadRequestError(err);
        console.error("DocuMind PDF upload failed", { filename: file.name, error: err });
        updateUpload(upload.id, { status: "error", message });
      }
    }

    try {
      await loadDocuments(sessionId, false);
    } catch (err) {
      console.error("DocuMind could not refresh the document list after upload", err);
      setError("Upload finished, but the document list could not be refreshed. Please reload.");
    } finally {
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
      const message = await getUploadError(response);
      console.error("DocuMind could not delete a document", { docId, message });
      setError(message);
      return;
    }
    await loadDocuments(sessionId, false);
  }

  function handleDropZoneDrag(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (event.type === "dragenter" || event.type === "dragover") {
      setDropActive(true);
    } else if (event.type === "dragleave") {
      setDropActive(false);
    }
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    setDropActive(false);
    void uploadFiles(Array.from(event.dataTransfer.files));
  }

  function openFilePicker() {
    fileInput.current?.click();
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
          <input
            ref={fileInput}
            id="pdf-upload-input"
            type="file"
            accept="application/pdf,.pdf"
            multiple
            className="hidden"
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = "";
              void uploadFiles(files);
            }}
          />
          <div
            role="button"
            tabIndex={0}
            aria-label="Choose or drop PDF files to upload"
            aria-describedby="pdf-upload-help"
            onClick={openFilePicker}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                openFilePicker();
              }
            }}
            onDragEnter={handleDropZoneDrag}
            onDragOver={handleDropZoneDrag}
            onDragLeave={handleDropZoneDrag}
            onDrop={handleDrop}
            className={`cursor-pointer rounded-xl border border-dashed p-5 text-center ${
              dropActive
                ? "border-violet-300 bg-violet-500/20"
                : "border-violet-400/50 bg-violet-500/5"
            }`}
          >
            <p className="font-medium">Drop PDFs here</p>
            <p id="pdf-upload-help" className="mt-1 text-xs text-slate-400">
              or click to browse · 10 MB max
            </p>
          </div>
          {uploads.length > 0 ? (
            <div className="mt-4 space-y-2" aria-live="polite">
              {uploads.map((upload) => {
                const isBusy = upload.status === "waking" || upload.status === "uploading";
                return (
                  <div
                    key={upload.id}
                    className={`flex items-start gap-2 rounded-lg border p-3 ${
                      upload.status === "error"
                        ? "border-red-400/30 bg-red-500/5"
                        : upload.status === "success"
                          ? "border-emerald-400/30 bg-emerald-500/5"
                          : "border-white/10"
                    }`}
                    role={upload.status === "error" ? "alert" : "status"}
                  >
                    {isBusy ? (
                      <svg
                        className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-violet-300"
                        viewBox="0 0 24 24"
                        fill="none"
                        aria-hidden="true"
                      >
                        <circle
                          className="opacity-25"
                          cx="12"
                          cy="12"
                          r="10"
                          stroke="currentColor"
                          strokeWidth="4"
                        />
                        <path
                          className="opacity-75"
                          fill="currentColor"
                          d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                        />
                      </svg>
                    ) : null}
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{upload.filename}</p>
                      <p
                        className={`text-xs ${
                          upload.status === "error"
                            ? "text-red-200"
                            : upload.status === "success"
                              ? "text-emerald-200"
                              : "text-slate-400"
                        }`}
                      >
                        {upload.status === "uploading" ? "Uploading…" : upload.message}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}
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
