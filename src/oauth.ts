// Starts the OAuth sign-in in the browser (PKCE) and hands the returned code to
// our server, which does the token exchange and keeps the tokens.
import { api, type Provider } from "./api";

const PKCE_KEY = "oauth.pkce";

// redirectPath must match a redirect URL registered with the provider exactly
// (DiapStash rejects "/" if only "/admin" is registered, Chaster the other way round)
const PROVIDERS: Record<Provider, { authUrl: string; scopes: string; redirectPath: string; extra?: Record<string, string> }> = {
  dstash: {
    authUrl: "https://account.diapstash.com/oidc/auth",
    redirectPath: "/admin",
    scopes:  "cloud-sync.history cloud-sync.types offline_access",
    extra:   { prompt: "consent" },
  },
  chaster: {
    authUrl: "https://sso.chaster.app/auth/realms/app/protocol/openid-connect/auth",
    redirectPath: "/",
    scopes:  "locks keyholder profile",
  },
};

interface PkceState { provider: Provider; verifier: string; state: string }

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomString(bytes: number): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

function redirectUri(provider: Provider): string {
  return `${location.origin}${PROVIDERS[provider].redirectPath}`;
}

export async function startLogin(provider: Provider, clientId: string): Promise<void> {
  if (!crypto?.subtle) throw new Error("HTTPS required — sign-in doesn't work over plain HTTP.");
  if (!clientId) throw new Error(`No client ID configured for ${provider} — set it in the server's .env`);

  const verifier  = randomString(48);
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const state     = randomString(16);
  sessionStorage.setItem(PKCE_KEY, JSON.stringify({ provider, verifier, state } satisfies PkceState));

  const p = PROVIDERS[provider];
  const params = new URLSearchParams({
    client_id:             clientId,
    redirect_uri:          redirectUri(provider),
    response_type:         "code",
    scope:                 p.scopes,
    code_challenge:        challenge,
    code_challenge_method: "S256",
    state,
    ...p.extra,
  });
  location.assign(`${p.authUrl}?${params}`);
}

/**
 * If this page load is an OAuth redirect, finish it. Returns the provider that
 * was connected, or null when there was nothing to handle.
 */
export async function handleCallback(): Promise<Provider | null> {
  const url   = new URL(location.href);
  const code  = url.searchParams.get("code");
  const error = url.searchParams.get("error");
  if (!code && !error) return null;

  const clean = () => history.replaceState({}, "", location.pathname);
  const raw   = sessionStorage.getItem(PKCE_KEY);
  sessionStorage.removeItem(PKCE_KEY);

  if (error) {
    clean();
    const desc = url.searchParams.get("error_description") ?? "";
    throw new Error(`Sign-in error: ${error}${desc ? ` — ${desc}` : ""}`);
  }
  if (!raw) { clean(); return null; }

  const pkce = JSON.parse(raw) as PkceState;
  if (url.searchParams.get("state") !== pkce.state) { clean(); throw new Error("Sign-in state mismatch — try again"); }

  await api.exchange(pkce.provider, code!, pkce.verifier, redirectUri(pkce.provider));
  clean();
  return pkce.provider;
}
