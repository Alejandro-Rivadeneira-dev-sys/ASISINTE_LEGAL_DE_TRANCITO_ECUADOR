"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import ReactMarkdown from "react-markdown";
import { api, CitedArticle, Message } from "@/lib/api";

interface StreamMessage {
  type: "token" | "done";
  content?: string;
  cited_articles?: CitedArticle[];
  message_id?: number;
}

interface DisplayMessage {
  id: number | string;
  role: "user" | "assistant";
  content: string;
  cited_articles?: CitedArticle[];
  streaming?: boolean;
}

function ScalesAvatar() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <line x1="12" y1="3" x2="12" y2="21" />
      <line x1="3" y1="9" x2="21" y2="9" />
      <line x1="5.5" y1="9" x2="5.5" y2="13.5" />
      <line x1="18.5" y1="9" x2="18.5" y2="13.5" />
      <path d="M2 13.5 Q5.5 17.5 9 13.5" />
      <path d="M15 13.5 Q18.5 17.5 22 13.5" />
      <line x1="8" y1="21" x2="16" y2="21" />
    </svg>
  );
}

function BackArrow() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    >
      <polyline points="10,3 5,8 10,13" />
    </svg>
  );
}

function SendIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <line x1="22" y1="2" x2="11" y2="13" />
      <polygon points="22,2 15,22 11,13 2,9 22,2" />
    </svg>
  );
}

export default function SessionPage() {
  const params = useParams();
  const router = useRouter();
  const caseId = params.caseId as string;
  const sessionId = params.sessionId as string;

  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedSources, setExpandedSources] = useState<Set<string | number>>(new Set());
  const [dbEmpty, setDbEmpty] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  const loadHistory = useCallback(async () => {
    try {
      const data = await api.listMessages(sessionId);
      setMessages(
        data.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          cited_articles: m.cited_articles ?? [],
        }))
      );
    } catch {
      setError("Error al cargar el historial.");
    }
  }, [sessionId]);

  useEffect(() => {
    loadHistory();
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [loadHistory]);

  useEffect(() => {
    fetch("http://localhost:8000/api/health")
      .then((r) => r.json())
      .then((data) => { if (!data.ready) setDbEmpty(true); })
      .catch(() => {});
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  const toggleSources = (id: string | number) => {
    setExpandedSources((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const query = input.trim();
    if (!query || streaming) return;

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setInput("");
    setError(null);
    setStreaming(true);

    const userMsg: DisplayMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      content: query,
    };

    const assistantId = `assistant-${Date.now()}`;
    const assistantMsg: DisplayMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      streaming: true,
    };

    setMessages((prev) => [...prev, userMsg, assistantMsg]);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, session_id: sessionId, case_id: caseId }),
        signal: controller.signal,
      });

      if (!response.ok) throw new Error(`Error del servidor: ${response.status}`);
      if (!response.body) throw new Error("Sin cuerpo de respuesta");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const jsonStr = line.slice(6).trim();
          if (!jsonStr) continue;

          try {
            const event: StreamMessage = JSON.parse(jsonStr);

            if (event.type === "token" && event.content) {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? { ...m, content: m.content + event.content }
                    : m
                )
              );
            } else if (event.type === "done") {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        id: event.message_id ?? assistantId,
                        cited_articles: event.cited_articles ?? [],
                        streaming: false,
                      }
                    : m
                )
              );
            }
          } catch {
            // ignorar línea SSE malformada
          }
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      const msg = err instanceof Error ? err.message : "Error desconocido";
      setError(msg);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? { ...m, content: "Error al obtener respuesta.", streaming: false }
            : m
        )
      );
    } finally {
      setStreaming(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  return (
    <div
      className="min-h-screen flex flex-col"
      style={{ backgroundColor: "var(--bg-primary)" }}
    >
      {/* Tricolor Ecuador */}
      <div className="ec-tricolor" />

      {/* Header institucional compacto */}
      <header className="header-institucional px-5 py-2.5 flex items-center gap-3">
        <button
          onClick={() => router.push("/")}
          className="flex items-center gap-1.5 text-xs px-2 py-1 rounded transition-colors duration-150 flex-shrink-0"
          style={{ color: "rgba(255,255,255,0.5)" }}
          onMouseEnter={(e) => (e.currentTarget.style.color = "rgba(255,255,255,0.85)")}
          onMouseLeave={(e) => (e.currentTarget.style.color = "rgba(255,255,255,0.5)")}
        >
          <BackArrow />
          Expedientes
        </button>

        <div
          className="h-4 w-px flex-shrink-0"
          style={{ backgroundColor: "rgba(255,255,255,0.15)" }}
        />

        <div
          className="w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0"
          style={{ border: "1.5px solid var(--gold)", color: "var(--gold)" }}
        >
          <ScalesAvatar />
        </div>

        <div className="flex-1">
          <h1
            className="text-xs font-bold uppercase"
            style={{ color: "var(--text-inverse)", letterSpacing: "0.08em" }}
          >
            Asistente Jurídico de Tránsito
          </h1>
          <p className="text-xs" style={{ color: "rgba(255,255,255,0.35)" }}>
            Sesión{" "}
            <span className="font-mono" style={{ color: "rgba(255,255,255,0.55)" }}>
              {sessionId.slice(0, 8)}…
            </span>
          </p>
        </div>

        {/* Badge de estado */}
        <span
          className="text-xs font-bold px-2 py-0.5 rounded flex-shrink-0"
          style={{
            backgroundColor: streaming
              ? "rgba(0,61,165,0.35)"
              : "rgba(201,168,76,0.12)",
            color: streaming ? "#6AABFF" : "var(--gold)",
            border: streaming
              ? "1px solid rgba(106,171,255,0.35)"
              : "1px solid var(--gold-border)",
            letterSpacing: "0.06em",
          }}
        >
          {streaming ? "PROCESANDO" : "EN ESPERA"}
        </span>
      </header>

      {/* Área de mensajes */}
      <div className="flex-1 overflow-y-auto px-4 py-6">
        <div className="max-w-3xl mx-auto space-y-5">
          {/* Banner: base de conocimiento vacía */}
          {dbEmpty && (
            <div
              className="mb-4 rounded-xl px-4 py-3 text-sm flex items-start gap-3 animate-fade-in"
              style={{
                backgroundColor: "rgba(201,168,76,0.06)",
                border: "1px solid rgba(201,168,76,0.28)",
                color: "var(--gold-hover)",
              }}
            >
              <span className="mt-0.5 flex-shrink-0">⚠</span>
              <div>
                <p className="font-semibold">Base de conocimiento vacía</p>
                <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>
                  La ingesta de documentos no se ha ejecutado. Corre{" "}
                  <code
                    className="px-1 rounded text-xs"
                    style={{
                      backgroundColor: "var(--surface-hover)",
                      border: "1px solid var(--border)",
                      color: "var(--navy)",
                    }}
                  >
                    python scripts/ingest.py
                  </code>{" "}
                  en la raíz del proyecto y reinicia el backend.
                </p>
              </div>
            </div>
          )}

          {/* Estado vacío */}
          {messages.length === 0 && (
            <div className="text-center mt-20">
              <p className="text-sm" style={{ color: "var(--text-muted)" }}>
                Ingrese su consulta jurídica para comenzar.
              </p>
            </div>
          )}

          {/* Mensajes */}
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex gap-3 animate-fade-in ${
                msg.role === "user" ? "justify-end" : "justify-start"
              }`}
            >
              {/* Avatar asistente */}
              {msg.role === "assistant" && (
                <div
                  className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5"
                  style={{
                    backgroundColor: "var(--navy-dark)",
                    border: "1.5px solid var(--gold)",
                    color: "var(--gold)",
                  }}
                >
                  <ScalesAvatar />
                </div>
              )}

              <div
                className={`flex flex-col gap-1 ${
                  msg.role === "user" ? "items-end" : "items-start"
                }`}
              >
                {/* Burbuja */}
                {msg.role === "user" ? (
                  <div className="bubble-user">{msg.content}</div>
                ) : (
                  <div className="bubble-assistant">
                    <div className="prose-legal">
                      <ReactMarkdown>{msg.content}</ReactMarkdown>
                      {msg.streaming && (
                        <span
                          className="inline-block w-px h-4 ml-0.5 animate-blink align-middle"
                          style={{ backgroundColor: "var(--navy-dark)" }}
                        />
                      )}
                    </div>
                  </div>
                )}

                {/* Fuentes citadas */}
                {msg.role === "assistant" &&
                  !msg.streaming &&
                  msg.cited_articles &&
                  msg.cited_articles.length > 0 && (
                    <div className="w-full">
                      <button
                        onClick={() => toggleSources(msg.id)}
                        className="flex items-center gap-1.5 text-xs transition-colors duration-150 mt-0.5"
                        style={{ color: "var(--text-muted)" }}
                        onMouseEnter={(e) =>
                          (e.currentTarget.style.color = "var(--navy)")
                        }
                        onMouseLeave={(e) =>
                          (e.currentTarget.style.color = "var(--text-muted)")
                        }
                      >
                        <svg
                          width="10"
                          height="10"
                          viewBox="0 0 10 10"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          style={{
                            transform: expandedSources.has(msg.id)
                              ? "rotate(180deg)"
                              : "rotate(0deg)",
                            transition: "transform 250ms ease",
                          }}
                        >
                          <polyline points="2,3 5,7 8,3" />
                        </svg>
                        <span>
                          {msg.cited_articles.length} fuente
                          {msg.cited_articles.length !== 1 ? "s" : ""} citada
                          {msg.cited_articles.length !== 1 ? "s" : ""}
                        </span>
                      </button>

                      <div
                        className="overflow-hidden"
                        style={{
                          maxHeight: expandedSources.has(msg.id) ? "500px" : "0px",
                          transition: "max-height 300ms ease",
                        }}
                      >
                        <div className="mt-2 space-y-1.5">
                          {msg.cited_articles.map((art, i) => (
                            <div
                              key={i}
                              className="rounded-lg px-3 py-2.5 text-xs"
                              style={{
                                backgroundColor: "var(--bg-secondary)",
                                border: "1px solid var(--border)",
                              }}
                            >
                              <div className="flex items-center gap-2 mb-1.5">
                                <span className="badge-source">{art.source}</span>
                                <span
                                  className="font-semibold"
                                  style={{ color: "var(--navy)" }}
                                >
                                  {art.article}
                                </span>
                                <span
                                  className="ml-auto"
                                  style={{ color: "var(--text-muted)" }}
                                >
                                  Pág. {art.page}
                                </span>
                              </div>
                              <p
                                className="leading-relaxed line-clamp-3"
                                style={{ color: "var(--text-secondary)" }}
                              >
                                {art.fragment}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
              </div>
            </div>
          ))}

          {/* Error inline */}
          {error && (
            <div
              className="text-xs rounded-lg px-4 py-3 max-w-lg animate-fade-in"
              style={{
                backgroundColor: "var(--error-muted)",
                border: "1px solid var(--error)",
                color: "var(--error)",
              }}
            >
              {error}
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Barra de entrada */}
      <div
        className="px-4 py-4 flex-shrink-0"
        style={{
          backgroundColor: "var(--bg-secondary)",
          borderTop: "1px solid var(--border)",
        }}
      >
        <form
          onSubmit={handleSubmit}
          className="max-w-3xl mx-auto flex gap-3 items-end"
        >
          <div className="flex-1">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ingrese su consulta jurídica… (Enter para enviar)"
              rows={2}
              disabled={streaming}
              className="input-institucional"
              style={{ resize: "none" }}
            />
          </div>

          <button
            type="submit"
            disabled={streaming || !input.trim()}
            className="btn-primary flex-shrink-0"
            style={{
              width: "3rem",
              height: "72px",
              borderRadius: "0.75rem",
              padding: 0,
            }}
          >
            {streaming ? (
              <span className="flex flex-col gap-0.5 items-center">
                {[0, 150, 300].map((delay) => (
                  <span
                    key={delay}
                    className="w-1 h-1 rounded-full animate-bounce"
                    style={{
                      backgroundColor: "var(--navy-dark)",
                      animationDelay: `${delay}ms`,
                    }}
                  />
                ))}
              </span>
            ) : (
              <SendIcon />
            )}
          </button>
        </form>

        <p
          className="text-center text-xs mt-2 max-w-3xl mx-auto"
          style={{ color: "var(--text-muted)" }}
        >
          Respuestas basadas exclusivamente en el COIP y la LOTTTSV vigentes
        </p>
      </div>
    </div>
  );
}
