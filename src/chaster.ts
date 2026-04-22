const AUTH_URL = "https://sso.chaster.app/auth/realms/app/protocol/openid-connect/auth";
const TOKEN_URL = "https://sso.chaster.app/auth/realms/app/protocol/openid-connect/token";
const BASE_URL = "https://api.chaster.app";
const SCOPES = "locks keyholder profile";
const STORAGE_KEY = "chaster.tokens";
const PKCE_KEY = "chaster.pkce";

export interface ChasterTokenSet {
  access_token: string;
  refresh_token?: string;
  expires_at: number;
}

// Best-effort field map — Chaster's LockForWearer schema isn't fully published
export interface ChasterLock {
  _id: string;
  title: string;
  status: "locked" | "unlocked" | "deserted";
  startDate: string;       // ISO timestamp when lock started
  endDate: string | null;  // null when still active
  totalDuration: number;   // seconds; may be 0 for active locks
}

interface PkceState {
  verifier: string;
  state: string;
}

// ── helpers ──────────────────────────────────────────────────────────────────

function b64url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomString(bytes = 32): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return b64url(arr.buffer);
}

async function sha256(input: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
}

function clientId(): string {
  const id = import.meta.env.VITE_CHASTER_CLIENT_ID;
  if (!id) throw new Error("VITE_CHASTER_CLIENT_ID is not set. See .env.example.");
  return id;
}

function clientSecret(): string | null {
  return import.meta.env.VITE_CHASTER_CLIENT_SECRET ?? null;
}

function redirectUri(): string {
  return `${location.origin}/`;
}

// ── token storage ─────────────────────────────────────────────────────────────

export function loadChasterTokens(): ChasterTokenSet | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as ChasterTokenSet) : null;
  } catch {
    return null;
  }
}

function saveChasterTokens(t: ChasterTokenSet) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(t));
  // Push to server for future server-side Chaster sync (fire-and-forget)
  fetch("/api/admin/tokens/chaster", {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify(t),
  }).catch(err => console.warn("Chaster token push to server failed:", err));
}

export function clearChasterTokens() {
  localStorage.removeItem(STORAGE_KEY);
}

// ── OAuth flow ────────────────────────────────────────────────────────────────

export async function startChasterLogin(): Promise<void> {
  const verifier = randomString(48);
  const challenge = b64url(await sha256(verifier));
  const state = randomString(16);
  sessionStorage.setItem(PKCE_KEY, JSON.stringify({ verifier, state } satisfies PkceState));

  const params = new URLSearchParams({
    client_id: clientId(),
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: SCOPES,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
  });
  location.assign(`${AUTH_URL}?${params.toString()}`);
}

// Returns true if a Chaster callback was handled, false if not applicable.
// Called at boot alongside the DiapStash callback handler.
export async function handleChasterCallback(): Promise<boolean> {
  const raw = sessionStorage.getItem(PKCE_KEY);
  if (!raw) return false;

  const url = new URL(location.href);
  const code = url.searchParams.get("code");
  const returnedState = url.searchParams.get("state");
  if (!code) return false;

  const pkce = JSON.parse(raw) as PkceState;
  if (returnedState !== pkce.state) return false; // state belongs to DiapStash

  sessionStorage.removeItem(PKCE_KEY);

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri(),
    client_id: clientId(),
    code_verifier: pkce.verifier,
  });
  const secret = clientSecret();
  if (secret) body.append("client_secret", secret);

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) throw new Error(`Chaster token exchange failed: ${res.status} ${await res.text()}`);

  const json = await res.json() as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  };
  saveChasterTokens({
    access_token: json.access_token,
    refresh_token: json.refresh_token,
    expires_at: Date.now() + json.expires_in * 1000,
  });
  history.replaceState({}, "", location.pathname);
  return true;
}

async function refreshChaster(refreshToken: string): Promise<ChasterTokenSet> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: clientId(),
  });
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) throw new Error(`Chaster refresh failed: ${res.status}`);
  const json = await res.json() as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  };
  const tokens: ChasterTokenSet = {
    access_token: json.access_token,
    refresh_token: json.refresh_token,
    expires_at: Date.now() + json.expires_in * 1000,
  };
  saveChasterTokens(tokens);
  return tokens;
}

async function getChasterAccessToken(): Promise<string | null> {
  const t = loadChasterTokens();
  if (!t) return null;
  if (Date.now() < t.expires_at - 30_000) return t.access_token;
  if (!t.refresh_token) { clearChasterTokens(); return null; }
  try {
    return (await refreshChaster(t.refresh_token)).access_token;
  } catch {
    clearChasterTokens();
    return null;
  }
}

// ── API ───────────────────────────────────────────────────────────────────────

function chasterHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
  const h: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
    "X-Chaster-Client-Id": clientId(),
  };
  const secret = clientSecret();
  if (secret) h["X-Chaster-Client-Secret"] = secret;
  return { ...h, ...extra };
}

async function chasterFetch(path: string): Promise<Response> {
  const token = await getChasterAccessToken();
  if (!token) throw new Error("Not authenticated with Chaster");
  return fetch(`${BASE_URL}${path}`, { headers: chasterHeaders(token) });
}

export async function fetchAllLocks(): Promise<ChasterLock[]> {
  const res = await chasterFetch("/locks");
  if (!res.ok) throw new Error(`Chaster locks fetch failed: ${res.status}`);
  const data = await res.json() as ChasterLock[] | { locks?: ChasterLock[]; data?: ChasterLock[] };
  if (Array.isArray(data)) return data;
  if (data.locks) return data.locks;
  if (data.data) return data.data;
  return [];
}

// ── Write API ─────────────────────────────────────────────────────────────────

export async function createDstashLock(): Promise<string> {
  const token = await getChasterAccessToken();
  if (!token) throw new Error("Not authenticated with Chaster");

  const jsonHeaders = chasterHeaders(token, { "Content-Type": "application/json" });

  // Step 1: create a combination code.
  const code = Array.from(crypto.getRandomValues(new Uint8Array(6)))
    .map(b => "0123456789abcdefghjkmnpqrstvwxyz"[b % 32])
    .join("");

  const codeRes = await fetch(`${BASE_URL}/combinations/code`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ code }),
  });
  if (!codeRes.ok) throw new Error(`Failed to create combination: ${codeRes.status} ${await codeRes.text()}`);
  const { combinationId } = await codeRes.json() as { combinationId: string };

  // Step 2: create the lock. All required fields per API spec including nullable ones.
  const lockRes = await fetch(`${BASE_URL}/locks`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({
      lockType: "chastity",
      minDuration: 3600,
      maxDuration: 3600,
      maxLimitDuration: null,
      minLimitDuration: null,
      displayRemainingTime: true,
      limitLockTime: true,
      combinationId,
      extensions: [],
      allowSessionOffer: false,
      isTestLock: false,
      hideTimeLogs: false,
    }),
  });
  if (!lockRes.ok) throw new Error(`Failed to create lock: ${lockRes.status} ${await lockRes.text()}`);
  const data = await lockRes.json() as { lockId?: string; _id?: string; id?: string };
  const id = data.lockId ?? data._id ?? data.id;
  if (!id) throw new Error("No lock ID returned from Chaster");

  // Step 3: convert to self-lock so the same account has keyholder access,
  // enabling time removal (rewards) as well as time addition (punishments).
  const selfRes = await fetch(`${BASE_URL}/locks/${id}/convert-to-self-lock`, {
    method: "POST",
    headers: jsonHeaders,
  });
  if (!selfRes.ok) {
    // Non-fatal — lock still usable for adding time (punishments only)
    console.warn(`convert-to-self-lock failed: ${selfRes.status} ${await selfRes.text()}`);
  }

  return id;
}

export async function updateLockTime(lockId: string, deltaSeconds: number): Promise<void> {
  const token = await getChasterAccessToken();
  if (!token) throw new Error("Not authenticated with Chaster");

  const res = await fetch(`${BASE_URL}/locks/${lockId}/update-time`, {
    method: "POST",
    headers: chasterHeaders(token, { "Content-Type": "application/json" }),
    body: JSON.stringify({ duration: deltaSeconds }),
  });

  if (!res.ok) throw new Error(`Failed to update lock time: ${res.status} ${await res.text()}`);
}

export function lockDurationMs(lock: ChasterLock): number {
  if (lock.totalDuration && lock.totalDuration > 0) return lock.totalDuration * 1000;
  const start = new Date(lock.startDate).getTime();
  const end = lock.endDate ? new Date(lock.endDate).getTime() : Date.now();
  return Math.max(end - start, 0);
}

export function lockStartMs(lock: ChasterLock): number {
  return new Date(lock.startDate).getTime();
}

export function lockEndMs(lock: ChasterLock): number {
  return lock.endDate ? new Date(lock.endDate).getTime() : Date.now();
}
