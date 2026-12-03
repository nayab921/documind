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
  id: string;
  role: "user" | "assistant";
  content: string;
  sources?: Source[];
  truncated?: boolean;
  error?: string;
  retry?: {
    question: string;
    history: ConversationTurn[];
  };
};

type ConversationTurn = {
  role: "user" | "assistant";
  content: string;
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
  const [dark, setDark] = useState<boolean | null>(null);
  const [deletingDocumentId, setDeletingDocumentId] = useState<string | null>(null);
  const [activeAnswerId, setActiveAnswerId] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const messagesContainer = useRef<HTMLDivElement>(null);
  const shouldAutoScroll = useRef(true);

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
    let savedTheme: string | null = null;
    try {
      savedTheme = localStorage.getItem("documind-theme");
    } catch (storageError) {
      console.warn("DocuMind could not read the saved theme preference.", storageError);
    }
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const isDark = savedTheme === "dark" || (savedTheme !== "light" && prefersDark);
    document.documentElement.classList.toggle("dark", isDark);
    // Initialize the toggle from the same preference applied before hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDark(isDark);
  }, []);

  useEffect(() => {
    const container = messagesContainer.current;
    if (container && shouldAutoScroll.current) {
      container.scrollTop = container.scrollHeight;
    }
  }, [messages, asking]);

  function toggleTheme() {
    const next = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("documind-theme", next ? "dark" : "light");
    } catch (storageError) {
      console.warn("DocuMind could not save the theme preference.", storageError);
    }
    setDark(next);
  }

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
        window.setTimeout(() => {
          setUploads((current) =>
            current.filter((item) => item.id !== upload.id),
          );
        }, 3000);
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

  async function deleteDocument(docId: string, filename: string) {
    if (deletingDocumentId || !window.confirm(`Delete "${filename}"? This cannot be undone.`)) {
      return;
    }
    setDeletingDocumentId(docId);
    setError("");
    try {
      await ensureBackendAwake();
      const response = await fetch(
        `${API_URL}/api/documents/${docId}?session_id=${encodeURIComponent(sessionId)}`,
        { method: "DELETE" },
      );
      if (!response.ok) throw new Error(await getUploadError(response));
      await loadDocuments(sessionId, false);
    } catch (err) {
      const message = err instanceof Error ? err.message : "The document could not be deleted.";
      console.error("DocuMind could not delete a document", { docId, error: err });
      setError(message);
    } finally {
      setDeletingDocumentId(null);
    }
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

  function updateMessage(id: string, update: Partial<ChatMessage>) {
    setMessages((current) =>
      current.map((message) =>
        message.id === id ? { ...message, ...update } : message,
      ),
    );
  }

  async function streamAnswer(
    questionText: string,
    history: ConversationTurn[],
    existingAnswerId?: string,
  ) {
    if (asking) return;
    const answerId = existingAnswerId ?? crypto.randomUUID();
    const retry = { question: questionText, history };
    if (existingAnswerId) {
      updateMessage(answerId, {
        content: "",
        sources: undefined,
        truncated: false,
        error: undefined,
        retry,
      });
    } else {
      setMessages((current) => [
        ...current,
        { id: crypto.randomUUID(), role: "user", content: questionText },
        { id: answerId, role: "assistant", content: "", retry },
      ]);
    }
    shouldAutoScroll.current = true;
    setActiveAnswerId(answerId);
    setAsking(true);
    setError("");
    let answerText = "";
    try {
      await ensureBackendAwake();
      const response = await fetch(`${API_URL}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: sessionId,
          question: questionText,
          history,
        }),
      });
      if (!response.ok) {
        throw new Error(`Could not reach the chat service (HTTP ${response.status}).`);
      }
      if (!response.body) throw new Error("The chat service did not return a response stream.");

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
            answerText += event.text;
            updateMessage(answerId, { content: answerText });
          }
          if (event.type === "sources") {
            updateMessage(answerId, { sources: event.sources });
          }
          if (event.type === "finish_reason" && event.reason === "length") {
            updateMessage(answerId, { truncated: true });
          }
          if (event.type === "error") {
            throw new Error(event.message || "The chat service encountered an error.");
          }
        }
      }
      if (!answerText.trim()) {
        updateMessage(answerId, {
          error: "No answer received, please try again",
          retry,
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "The chat request failed.";
      console.error("DocuMind chat request failed", err);
      updateMessage(answerId, { error: message, retry });
    } finally {
      setAsking(false);
      setActiveAnswerId(null);
    }
  }

  async function askQuestion(event: React.FormEvent) {
    event.preventDefault();
    const questionText = question.trim();
    if (!questionText || asking) return;
    const history = messages
      .filter((message) => message.content.trim())
      .slice(-6)
      .map(({ role, content }) => ({ role, content }));
    setQuestion("");
    await streamAnswer(questionText, history);
  }

  function retryAnswer(message: ChatMessage) {
    if (!message.retry) return;
    void streamAnswer(message.retry.question, message.retry.history, message.id);
  }

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-200 px-4 dark:border-white/10 sm:px-5">
        <div className="flex items-center gap-3">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-violet-600 font-bold text-white">D</div>
          <div>
            <p className="font-semibold">DocuMind</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">Chat with PDFs</p>
          </div>
        </div>
        <button
          onClick={toggleTheme}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-100 dark:border-white/10 dark:hover:bg-white/10"
          aria-label="Toggle theme"
          title="Toggle theme"
        >
          {dark === null ? "Theme" : dark ? "☀ Light" : "☾ Dark"}
        </button>
      </header>

      <div className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 flex-col gap-3 p-3 sm:p-4">
        {backendStatus === "waking" ? (
          <div role="status" className="shrink-0 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100">
            Waking up the server, please wait...
          </div>
        ) : null}
        {backendStatus === "unavailable" ? (
          <div role="alert" className="shrink-0 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-400/30 dark:bg-red-500/10 dark:text-red-100">
            The server is still unavailable. Please try again shortly.
          </div>
        ) : null}
        <div className="grid min-h-0 flex-1 grid-rows-[minmax(180px,0.38fr)_minmax(0,1fr)] gap-3 md:grid-cols-[280px_minmax(0,1fr)] md:grid-rows-1">
          <aside className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white p-3 dark:border-white/10 dark:bg-slate-900 sm:p-4">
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
              className={`shrink-0 cursor-pointer rounded-xl border border-dashed p-3 text-center sm:p-5 ${
                dropActive
                  ? "border-violet-500 bg-violet-100 dark:border-violet-300 dark:bg-violet-500/20"
                  : "border-violet-400/70 bg-violet-50 hover:bg-violet-100 dark:border-violet-400/50 dark:bg-violet-500/5 dark:hover:bg-violet-500/10"
              }`}
            >
              <p className="font-medium">Drop PDFs here</p>
              <p id="pdf-upload-help" className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                or click to browse · 10 MB max
              </p>
            </div>
            {uploads.length > 0 ? (
              <div className="mt-3 shrink-0 space-y-2" aria-live="polite">
                {uploads.map((upload) => {
                  const isBusy = upload.status === "waking" || upload.status === "uploading";
                  return (
                    <div
                      key={upload.id}
                      className={`flex items-start gap-2 rounded-lg border p-2 ${
                        upload.status === "error"
                          ? "border-red-300 bg-red-50 dark:border-red-400/30 dark:bg-red-500/5"
                          : upload.status === "success"
                            ? "border-emerald-300 bg-emerald-50 dark:border-emerald-400/30 dark:bg-emerald-500/5"
                            : "border-slate-200 dark:border-white/10"
                      }`}
                      role={upload.status === "error" ? "alert" : "status"}
                    >
                      {isBusy ? (
                        <svg
                          className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-violet-600 dark:text-violet-300"
                          viewBox="0 0 24 24"
                          fill="none"
                          aria-hidden="true"
                        >
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                        </svg>
                      ) : null}
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{upload.filename}</p>
                        <p
                          className={`text-xs ${
                            upload.status === "error"
                              ? "text-red-700 dark:text-red-200"
                              : upload.status === "success"
                                ? "text-emerald-700 dark:text-emerald-200"
                                : "text-slate-500 dark:text-slate-400"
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
            <div className="mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain pr-1">
              {documents.map((doc) => (
                <div key={doc.doc_id} className="flex items-center gap-2 rounded-lg border border-slate-200 p-3 dark:border-white/10">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{doc.filename}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{doc.page_count} pages · {doc.chunk_count} chunks</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void deleteDocument(doc.doc_id, doc.filename)}
                    disabled={deletingDocumentId !== null}
                    className="rounded-md p-2 text-slate-500 hover:bg-red-50 hover:text-red-600 disabled:opacity-50 dark:text-slate-400 dark:hover:bg-red-500/10 dark:hover:text-red-300"
                    aria-label={`Delete ${doc.filename}`}
                    title="Delete document"
                  >
                    {deletingDocumentId === doc.doc_id ? (
                      <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                      </svg>
                    ) : (
                      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M3 6h18m-2 0-.9 14H5.9L5 6m4 0V4h6v2m-5 4v6m4-6v6" />
                      </svg>
                    )}
                  </button>
                </div>
              ))}
            </div>
          </aside>

          <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-white/10 dark:bg-slate-900">
            <div
              ref={messagesContainer}
              onScroll={(event) => {
                const element = event.currentTarget;
                shouldAutoScroll.current =
                  element.scrollHeight - element.scrollTop - element.clientHeight < 80;
              }}
              className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-4 sm:p-5"
            >
              {messages.length === 0 ? (
                <div className="mx-auto mt-8 max-w-xl text-center sm:mt-16">
                  <h1 className="text-2xl font-semibold sm:text-3xl">Ask your documents</h1>
                  <p className="mt-2 text-slate-600 dark:text-slate-400">Upload a PDF, then ask a grounded question.</p>
                  <div className="mt-5 grid gap-2 sm:grid-cols-2">
                    {["Summarize this document", "What are the key conclusions?", "Find the main risks", "List the important dates"].map((example) => (
                      <button
                        key={example}
                        type="button"
                        onClick={() => setQuestion(example)}
                        className="rounded-xl border border-slate-200 px-4 py-3 text-left text-sm hover:border-violet-400 hover:bg-violet-50 dark:border-white/10 dark:hover:border-violet-400/50 dark:hover:bg-violet-500/5"
                      >
                        {example}
                      </button>
                    ))}
                  </div>
                </div>
              ) : messages.map((message) => (
                <div key={message.id} className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}>
                  <div
                    className={`max-w-[90%] rounded-2xl px-4 py-3 sm:max-w-[85%] ${
                      message.role === "user"
                        ? "bg-violet-600 text-white"
                        : "border border-slate-200 bg-slate-50 dark:border-white/10 dark:bg-slate-950"
                    }`}
                  >
                    {message.role === "assistant" ? (
                      <>
                        {message.content ? <ReactMarkdown>{message.content}</ReactMarkdown> : null}
                        {!message.content && message.id === activeAnswerId && asking ? (
                          <p className="text-slate-500 dark:text-slate-400">Thinking...</p>
                        ) : null}
                        {message.error ? (
                          <p className="text-sm text-red-700 dark:text-red-300">{message.error}</p>
                        ) : null}
                        {message.truncated ? (
                          <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">Answer was cut short.</p>
                        ) : null}
                        {message.error && message.retry ? (
                          <button
                            type="button"
                            onClick={() => retryAnswer(message)}
                            disabled={asking}
                            className="mt-3 rounded-lg border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-50 dark:border-white/20 dark:hover:bg-white/10"
                          >
                            Retry
                          </button>
                        ) : null}
                      </>
                    ) : (
                      <p>{message.content}</p>
                    )}
                    {message.sources?.length ? (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {message.sources.map((source, sourceIndex) => (
                          <button
                            key={`${source.doc_id}-${sourceIndex}`}
                            onClick={() => setSelectedSource(source)}
                            className="rounded-full border border-violet-300 bg-violet-50 px-3 py-1 text-xs text-violet-800 dark:border-violet-400/30 dark:bg-violet-500/10 dark:text-violet-200"
                          >
                            {source.filename} · p. {source.page_number}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
            {error ? (
              <div role="alert" className="mx-3 mb-2 shrink-0 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-400/30 dark:bg-red-500/10 dark:text-red-200 sm:mx-5">
                {error}
              </div>
            ) : null}
            <form onSubmit={askQuestion} className="shrink-0 border-t border-slate-200 p-3 dark:border-white/10 sm:p-4">
              <div className="flex gap-2">
                <input
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                  placeholder={documents.length ? "Ask about your PDFs..." : "Upload a PDF to start"}
                  className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-4 py-3 text-base outline-none focus:border-violet-500 dark:border-white/10 dark:bg-slate-950 sm:text-sm"
                />
                <button
                  disabled={asking || !question.trim()}
                  className="rounded-xl bg-violet-600 px-4 font-medium text-white hover:bg-violet-700 disabled:opacity-40 sm:px-5"
                >
                  Send
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>

      {selectedSource ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onClick={() => setSelectedSource(null)}>
          <div
            className="max-h-[70vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-slate-900"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="font-semibold">{selectedSource.filename}</p>
                <p className="text-sm text-slate-500 dark:text-slate-400">Page {selectedSource.page_number}</p>
              </div>
              <button
                onClick={() => setSelectedSource(null)}
                aria-label="Close"
                className="rounded-md px-2 py-1 hover:bg-slate-100 dark:hover:bg-white/10"
              >
                ×
              </button>
            </div>
            <p className="mt-4 whitespace-pre-wrap text-sm leading-6 text-slate-700 dark:text-slate-300">{selectedSource.chunk}</p>
          </div>
        </div>
      ) : null}
    </main>
  );
}
