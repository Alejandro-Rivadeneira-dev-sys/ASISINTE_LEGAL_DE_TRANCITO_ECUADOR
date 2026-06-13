"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { api, Case, CaseSession } from "@/lib/api";

function ScalesIcon({ size = 20 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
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

function ScalesLarge() {
  return (
    <svg
      width="90"
      height="90"
      viewBox="0 0 110 110"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <line x1="55" y1="8" x2="55" y2="102" />
      <circle cx="55" cy="8" r="2.5" fill="currentColor" />
      <line x1="14" y1="30" x2="96" y2="30" />
      <line x1="23" y1="30" x2="23" y2="55" />
      <line x1="87" y1="30" x2="87" y2="55" />
      <path d="M9 55 Q23 70 37 55" />
      <path d="M73 55 Q87 70 101 55" />
      <line x1="40" y1="102" x2="70" y2="102" />
    </svg>
  );
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      style={{
        transform: open ? "rotate(180deg)" : "rotate(0deg)",
        transition: "transform 200ms",
      }}
    >
      <polyline points="2,4 6,8 10,4" />
    </svg>
  );
}

export default function HomePage() {
  const router = useRouter();
  const [cases, setCases] = useState<Case[]>([]);
  const [sessions, setSessions] = useState<Record<string, CaseSession[]>>({});
  const [expandedCase, setExpandedCase] = useState<string | null>(null);
  const [newCaseTitle, setNewCaseTitle] = useState("");
  const [newCaseDesc, setNewCaseDesc] = useState("");
  const [showNewCaseForm, setShowNewCaseForm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);

  const loadCases = useCallback(async () => {
    setLoadError(false);
    try {
      const data = await api.listCases();
      setCases(data);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    loadCases();
  }, [loadCases]);

  const loadSessions = async (caseId: string) => {
    if (sessions[caseId]) {
      setExpandedCase(expandedCase === caseId ? null : caseId);
      return;
    }
    try {
      const data = await api.listSessions(caseId);
      setSessions((prev) => ({ ...prev, [caseId]: data }));
      setExpandedCase(caseId);
    } catch {
      setError("Error al cargar sesiones.");
    }
  };

  const handleCreateCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCaseTitle.trim()) return;
    setLoading(true);
    try {
      const created = await api.createCase(newCaseTitle.trim(), newCaseDesc.trim() || undefined);
      const session = await api.createSession(created.id);
      router.push(`/casos/${created.id}/sesiones/${session.id}`);
    } catch {
      setError("Error al crear el expediente.");
      setLoading(false);
    }
  };

  const handleNewSession = async (caseId: string) => {
    try {
      const session = await api.createSession(caseId);
      router.push(`/casos/${caseId}/sesiones/${session.id}`);
    } catch {
      setError("Error al crear la sesión.");
    }
  };

  const formatDate = (iso: string) =>
    new Date(iso).toLocaleDateString("es-EC", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: "var(--bg-primary)" }}>
      {/* Tricolor Ecuador */}
      <div className="ec-tricolor" />

      {/* Header institucional */}
      <header className="header-institucional px-6 py-3 flex items-center gap-3">
        <div
          className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0"
          style={{ border: "1.5px solid var(--gold)", color: "var(--gold)" }}
        >
          <ScalesIcon size={17} />
        </div>

        <div className="flex-1">
          <h1
            className="text-sm font-bold uppercase"
            style={{ color: "var(--text-inverse)", letterSpacing: "0.1em" }}
          >
            Asistente Jurídico de Tránsito
          </h1>
          <p className="text-xs" style={{ color: "rgba(255,255,255,0.4)" }}>
            COIP · LOTTTSV · República del Ecuador
          </p>
        </div>

        <span
          className="text-xs font-bold px-2 py-1 rounded flex-shrink-0"
          style={{
            backgroundColor: "var(--gold-muted)",
            color: "var(--gold)",
            border: "1px solid var(--gold-border)",
            letterSpacing: "0.06em",
          }}
        >
          SISTEMA RAG v1.0
        </span>
      </header>

      <div className="flex flex-1 overflow-hidden">
        {/* Sidebar */}
        <aside className="sidebar-institucional w-72 flex flex-col flex-shrink-0">
          {/* Sidebar header */}
          <div
            className="px-4 py-3 flex items-center justify-between flex-shrink-0"
            style={{ borderBottom: "1px solid var(--border)" }}
          >
            <span
              className="text-xs font-bold uppercase"
              style={{ color: "var(--navy)", letterSpacing: "0.12em" }}
            >
              Expedientes
            </span>
            <button
              onClick={() => setShowNewCaseForm((v) => !v)}
              className="btn-secondary"
              style={{ padding: "0.3rem 0.75rem", fontSize: "0.75rem" }}
            >
              + Nuevo
            </button>
          </div>

          {/* New case form */}
          {showNewCaseForm && (
            <form
              onSubmit={handleCreateCase}
              className="px-4 py-3 space-y-2 animate-fade-in flex-shrink-0"
              style={{
                borderBottom: "1px solid var(--border)",
                backgroundColor: "var(--surface-hover)",
              }}
            >
              <input
                type="text"
                placeholder="Título del expediente *"
                value={newCaseTitle}
                onChange={(e) => setNewCaseTitle(e.target.value)}
                className="input-institucional"
                required
                autoFocus
              />
              <textarea
                placeholder="Descripción breve (opcional)"
                value={newCaseDesc}
                onChange={(e) => setNewCaseDesc(e.target.value)}
                rows={2}
                className="input-institucional"
                style={{ resize: "none" }}
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={loading}
                  className="btn-primary flex-1"
                  style={{ padding: "0.5rem", fontSize: "0.8rem" }}
                >
                  {loading ? "Creando..." : "Crear y abrir"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowNewCaseForm(false);
                    setNewCaseTitle("");
                    setNewCaseDesc("");
                  }}
                  className="btn-secondary flex-1"
                  style={{ padding: "0.5rem", fontSize: "0.8rem" }}
                >
                  Cancelar
                </button>
              </div>
            </form>
          )}

          {/* Banner: backend no disponible */}
          {loadError && (
            <div
              className="mx-3 mt-3 text-xs rounded px-3 py-2 flex-shrink-0 flex items-center justify-between gap-2"
              style={{
                backgroundColor: "rgba(201,168,76,0.07)",
                border: "1px solid rgba(201,168,76,0.28)",
                color: "var(--gold-hover)",
              }}
            >
              <span>Backend no disponible</span>
              <button
                onClick={loadCases}
                className="underline"
                style={{ color: "var(--gold)" }}
              >
                Reintentar
              </button>
            </div>
          )}

          {/* Banner: error de acción */}
          {error && (
            <div
              className="mx-3 mt-3 text-xs rounded px-3 py-2 flex-shrink-0 flex items-center justify-between gap-2"
              style={{
                backgroundColor: "var(--error-muted)",
                border: "1px solid var(--error)",
                color: "var(--error)",
              }}
            >
              <span>{error}</span>
              <button
                onClick={() => setError(null)}
                className="opacity-60 hover:opacity-100 flex-shrink-0"
              >
                ✕
              </button>
            </div>
          )}

          {/* Lista de casos */}
          <div className="flex-1 overflow-y-auto">
            {cases.length === 0 && !showNewCaseForm && !loadError && (
              <div className="px-4 mt-8 text-center">
                <p className="text-xs leading-relaxed" style={{ color: "var(--text-muted)" }}>
                  Sin expedientes registrados.
                  <br />
                  Crea el primero para comenzar.
                </p>
              </div>
            )}

            {cases.map((c) => {
              const isExpanded = expandedCase === c.id;
              return (
                <div key={c.id} className={`case-card${isExpanded ? " case-card--active" : ""}`}>
                  <button
                    onClick={() => loadSessions(c.id)}
                    className="w-full text-left px-4 py-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        <p
                          className="text-sm font-semibold truncate"
                          style={{ color: "var(--text-primary)" }}
                        >
                          {c.title}
                        </p>
                        {c.description && (
                          <p
                            className="text-xs truncate mt-0.5"
                            style={{ color: "var(--text-secondary)" }}
                          >
                            {c.description}
                          </p>
                        )}
                        <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>
                          {formatDate(c.created_at)}
                        </p>
                      </div>
                      <span style={{ color: "var(--text-muted)", marginTop: "2px" }}>
                        <ChevronIcon open={isExpanded} />
                      </span>
                    </div>
                  </button>

                  {isExpanded && (
                    <div
                      className="px-3 pb-3 animate-fade-in"
                      style={{ backgroundColor: "var(--surface-hover)" }}
                    >
                      <button
                        onClick={() => handleNewSession(c.id)}
                        className="btn-secondary w-full mt-2 mb-1.5"
                        style={{ fontSize: "0.75rem", padding: "0.375rem" }}
                      >
                        + Nueva sesión
                      </button>

                      {(sessions[c.id] ?? []).length === 0 && (
                        <p
                          className="text-xs text-center py-1"
                          style={{ color: "var(--text-muted)" }}
                        >
                          Sin sesiones aún
                        </p>
                      )}

                      {(sessions[c.id] ?? []).map((s, i) => (
                        <button
                          key={s.id}
                          onClick={() => router.push(`/casos/${c.id}/sesiones/${s.id}`)}
                          className="w-full text-left px-3 py-1.5 text-xs rounded transition-colors duration-150"
                          style={{ color: "var(--text-secondary)" }}
                          onMouseEnter={(e) => {
                            e.currentTarget.style.backgroundColor = "var(--border)";
                            e.currentTarget.style.color = "var(--text-primary)";
                          }}
                          onMouseLeave={(e) => {
                            e.currentTarget.style.backgroundColor = "transparent";
                            e.currentTarget.style.color = "var(--text-secondary)";
                          }}
                        >
                          <span className="font-semibold">Sesión {i + 1}</span>
                          <span className="ml-2" style={{ color: "var(--text-muted)" }}>
                            {new Date(s.created_at).toLocaleTimeString("es-EC", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </aside>

        {/* Panel principal */}
        <main className="flex-1 flex flex-col items-center justify-center p-10">
          <div className="max-w-sm text-center">
            {/* Escudo con doble borde dorado */}
            <div className="mx-auto mb-7 flex items-center justify-center" style={{ width: "148px", height: "148px" }}>
              <div
                className="w-full h-full rounded-full flex items-center justify-center"
                style={{
                  backgroundColor: "var(--bg-secondary)",
                  border: "2px solid var(--gold)",
                  boxShadow: "0 0 0 6px var(--gold-muted), 0 4px 24px rgba(10,22,40,0.08)",
                  color: "var(--navy)",
                }}
              >
                <ScalesLarge />
              </div>
            </div>

            <h2
              className="font-bold text-xl uppercase mb-0.5"
              style={{ color: "var(--navy-dark)", letterSpacing: "0.1em" }}
            >
              Asistente Jurídico
            </h2>
            <h3
              className="font-semibold text-base uppercase mb-5"
              style={{ color: "var(--navy)", letterSpacing: "0.06em" }}
            >
              de Tránsito
            </h3>

            <p className="text-sm leading-relaxed mb-7" style={{ color: "var(--text-secondary)" }}>
              Sistema RAG especializado en el{" "}
              <strong style={{ color: "var(--navy-dark)" }}>COIP</strong> y la{" "}
              <strong style={{ color: "var(--navy-dark)" }}>LOTTTSV</strong> ecuatorianos.
              Consulta artículos, atenuantes y sanciones con respuestas basadas
              exclusivamente en los textos legales vigentes.
            </p>

            <button
              onClick={() => setShowNewCaseForm(true)}
              className="btn-primary px-8 py-3"
            >
              Crear Expediente
            </button>

            <p className="text-xs mt-4" style={{ color: "var(--text-muted)" }}>
              o selecciona un expediente existente en la barra lateral
            </p>
          </div>
        </main>
      </div>
    </div>
  );
}
