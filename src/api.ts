// Client for this app's own server. The browser never talks to DiapStash or
// Chaster APIs directly (only to their sign-in pages).
import type { AdminStatus, ChasterLock, Excuse, ExcuseReason, FeedResponse, PanelEvent, Settings } from "./core/types";

export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: body !== undefined || method === "POST" ? { "Content-Type": "application/json" } : undefined,
    body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
  });
  const data = await res.json().catch(() => ({})) as { error?: string };
  if (!res.ok) throw new HttpError(res.status, data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  feed:          () => call<FeedResponse>("GET", "/api/feed"),
  session:       () => call<{ configured: boolean; loggedIn: boolean }>("GET", "/api/session"),
  login:         (password: string) => call("POST", "/api/login", { password }),
  logout:        () => call("POST", "/api/logout"),

  status:        () => call<AdminStatus>("GET", "/api/admin/status"),
  settings:      () => call<Settings>("GET", "/api/admin/settings"),
  saveSettings:  (patch: Partial<Settings>) => call<Settings>("POST", "/api/admin/settings", patch),
  sync:          (full = false) => call<{ ok: boolean; error: string | null; changeCount: number }>("POST", "/api/admin/sync", { full }),

  exchange:      (provider: Provider, code: string, verifier: string, redirectUri: string) =>
    call("POST", `/api/admin/${provider}/exchange`, { code, verifier, redirectUri }),
  disconnect:    (provider: Provider) => call("POST", `/api/admin/${provider}/disconnect`),

  locks:         () => call<ChasterLock[]>("GET", "/api/admin/chaster/locks"),
  createLock:    () => call<Settings>("POST", "/api/admin/chaster/create-lock"),

  events:        () => call<PanelEvent[]>("GET", "/api/admin/events"),
  clearEvents:   () => call("POST", "/api/admin/events/clear"),
  retryEvents:   () => call("POST", "/api/admin/events/retry"),

  excuses:       () => call<Excuse[]>("GET", "/api/admin/excuses"),
  addExcuse:     (e: { reason: ExcuseReason; start?: number; end?: number; date?: string; note?: string }) =>
    call<Excuse>("POST", "/api/admin/excuses", e),
  deleteExcuse:  (id: string) => call("POST", "/api/admin/excuses/delete", { id }),
};

export type Provider = "dstash" | "chaster";
