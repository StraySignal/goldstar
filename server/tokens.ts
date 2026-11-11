import { readData, writeData } from "./store";

export interface TokenSet {
  access_token: string;
  refresh_token?: string;
  expires_at: number;
  scope?: string;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
}

/**
 * Token storage + refresh for one OAuth provider. Tokens live only in
 * data/<file> on the server; the browser never sees them.
 */
export class TokenStore {
  private refreshing: Promise<string | null> | null = null;

  constructor(
    private readonly file: string,
    private readonly tokenUrl: string,
    private readonly clientParams: () => Record<string, string>,
  ) {}

  load(): TokenSet | null {
    const t = readData<TokenSet | null>(this.file);
    return t && t.access_token ? t : null;
  }

  clear(): void {
    writeData(this.file, null);
  }

  /** Exchange an authorization code (PKCE) for tokens and store them. */
  async exchangeCode(code: string, verifier: string, redirectUri: string): Promise<void> {
    const tokens = await this.post({
      grant_type:    "authorization_code",
      code,
      redirect_uri:  redirectUri,
      code_verifier: verifier,
    });
    writeData(this.file, tokens);
  }

  /** A valid access token, refreshing if needed. null = not connected / refresh failed. */
  async accessToken(): Promise<string | null> {
    const t = this.load();
    if (!t) return null;
    if (Date.now() < t.expires_at - 30_000) return t.access_token;
    if (!t.refresh_token) return null;
    // Share one in-flight refresh so concurrent callers don't burn the refresh token twice
    this.refreshing ??= this.refresh(t).finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  private async refresh(t: TokenSet): Promise<string | null> {
    try {
      const fresh = await this.post({ grant_type: "refresh_token", refresh_token: t.refresh_token! });
      fresh.refresh_token ??= t.refresh_token;
      writeData(this.file, fresh);
      return fresh.access_token;
    } catch (err) {
      console.warn(`[${this.file}] token refresh failed:`, (err as Error).message);
      return null;
    }
  }

  private async post(params: Record<string, string>): Promise<TokenSet> {
    const res = await fetch(this.tokenUrl, {
      method:  "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body:    new URLSearchParams({ ...params, ...this.clientParams() }),
    });
    if (!res.ok) throw new Error(`token request failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
    const j = await res.json() as TokenResponse;
    return {
      access_token:  j.access_token,
      refresh_token: j.refresh_token,
      expires_at:    Date.now() + j.expires_in * 1000,
      scope:         j.scope,
    };
  }
}
