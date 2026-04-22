const AUTH_URL = "https://account.diapstash.com/oidc/auth";
const TOKEN_URL = "https://account.diapstash.com/oidc/token";
const SCOPES = "cloud-sync.history cloud-sync.types offline_access";
const STORAGE_KEY = "dstash.tokens";
const PKCE_KEY = "dstash.pkce";

export interface TokenSet {
  access_token: string;
  refresh_token?: string;
  expires_at: number;
  scope?: string;
}

interface PkceState {
  verifier: string;
  state: string;
}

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
  const id = import.meta.env.VITE_DS_CLIENT_ID;
  if (!id) throw new Error("VITE_DS_CLIENT_ID is not set. See .env.example.");
  return id;
}

function redirectUri(): string {
  return `${location.origin}/`;
}

export function loadTokens(): TokenSet | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as TokenSet;
  } catch {
    return null;
  }
}

function saveTokens(t: TokenSet) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(t));
  // Push to server so background sync can use them (fire-and-forget)
  fetch("/api/admin/tokens/dstash", {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify(t),
  }).catch(err => console.warn("Token push to server failed:", err));
}

export function clearTokens() {
  localStorage.removeItem(STORAGE_KEY);
}

export async function startLogin(): Promise<void> {
  if (!crypto?.subtle) {
    throw new Error(
      "HTTPS required — crypto.subtle is unavailable over plain HTTP. " +
      "Access the panel via HTTPS, or see the README for server setup instructions."
    );
  }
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
    prompt: "consent",
  });
  location.assign(`${AUTH_URL}?${params.toString()}`);
}

export async function handleCallback(): Promise<TokenSet | null> {
  const url = new URL(location.href);
  const code = url.searchParams.get("code");
  const returnedState = url.searchParams.get("state");
  const error = url.searchParams.get("error");

  if (error) {
    const desc = url.searchParams.get("error_description") ?? "";
    history.replaceState({}, "", location.pathname);
    throw new Error(`OAuth error: ${error}${desc ? ` — ${desc}` : ""}`);
  }
  if (!code) return null;

  const raw = sessionStorage.getItem(PKCE_KEY);
  if (!raw) return null; // no DiapStash PKCE state — this is a Chaster callback
  sessionStorage.removeItem(PKCE_KEY);
  const pkce = JSON.parse(raw) as PkceState;
  if (returnedState !== pkce.state) throw new Error("OAuth state mismatch");

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri(),
    client_id: clientId(),
    code_verifier: pkce.verifier,
  });
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) throw new Error(`Token exchange failed: ${res.status} ${await res.text()}`);
  const tokens = toTokenSet(await res.json());
  saveTokens(tokens);
  history.replaceState({}, "", location.pathname);
  return tokens;
}

async function refresh(refreshToken: string): Promise<TokenSet> {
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
  if (!res.ok) throw new Error(`Refresh failed: ${res.status}`);
  const tokens = toTokenSet(await res.json());
  saveTokens(tokens);
  return tokens;
}

function toTokenSet(raw: {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
}): TokenSet {
  return {
    access_token: raw.access_token,
    refresh_token: raw.refresh_token,
    expires_at: Date.now() + raw.expires_in * 1000,
    scope: raw.scope,
  };
}

export async function getAccessToken(): Promise<string | null> {
  const t = loadTokens();
  if (!t) return null;
  if (Date.now() < t.expires_at - 30_000) return t.access_token;
  if (!t.refresh_token) return null;
  try {
    return (await refresh(t.refresh_token)).access_token;
  } catch {
    clearTokens();
    return null;
  }
}
