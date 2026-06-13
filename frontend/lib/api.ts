const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

export interface Case {
  id: string;
  title: string;
  description: string | null;
  created_at: string;
}

export interface CaseSession {
  id: string;
  case_id: string;
  created_at: string;
}

export interface CitedArticle {
  source: string;
  article: string;
  page: number;
  fragment: string;
}

export interface Message {
  id: number;
  session_id: string;
  role: "user" | "assistant";
  content: string;
  cited_articles: CitedArticle[] | null;
  created_at: string;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json", ...init?.headers },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${res.status}: ${text}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  listCases: () => apiFetch<Case[]>("/api/cases"),

  createCase: (title: string, description?: string) =>
    apiFetch<Case>("/api/cases", {
      method: "POST",
      body: JSON.stringify({ title, description }),
    }),

  listSessions: (caseId: string) =>
    apiFetch<CaseSession[]>(`/api/cases/${caseId}/sessions`),

  createSession: (caseId: string) =>
    apiFetch<CaseSession>(`/api/cases/${caseId}/sessions`, { method: "POST" }),

  listMessages: (sessionId: string) =>
    apiFetch<Message[]>(`/api/sessions/${sessionId}/messages`),
};
