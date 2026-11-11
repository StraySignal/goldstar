import type { ChasterLock } from "../src/core/types";
import { config } from "./config";
import { readData, writeData } from "./store";
import { TokenStore } from "./tokens";

const TOKEN_URL = "https://sso.chaster.app/auth/realms/app/protocol/openid-connect/token";
const API       = "https://api.chaster.app";

export const chasterTokens = new TokenStore("chaster-tokens.json", TOKEN_URL, () => {
  const p: Record<string, string> = { client_id: config.chasterClientId };
  if (config.chasterClientSecret) p.client_secret = config.chasterClientSecret;
  return p;
});

interface LockCache { locks: ChasterLock[]; fetchedAt: number; error: string | null }

export function loadLocks(): LockCache | null {
  return readData<LockCache>("locks.json");
}

async function chasterFetch(path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  const token = await chasterTokens.accessToken();
  if (!token) throw new Error("Chaster not connected");
  const headers: Record<string, string> = {
    Authorization:         `Bearer ${token}`,
    Accept:                "application/json",
    "X-Chaster-Client-Id": config.chasterClientId,
  };
  if (config.chasterClientSecret) headers["X-Chaster-Client-Secret"] = config.chasterClientSecret;
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  return fetch(`${API}${path}`, {
    method:  init.method ?? "GET",
    headers,
    body:    init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
}

async function failText(res: Response): Promise<string> {
  return `${res.status} ${(await res.text()).slice(0, 300)}`;
}

export async function fetchLocks(): Promise<ChasterLock[]> {
  const res = await chasterFetch("/locks?status=all");   // past sessions count toward cage debt too
  if (!res.ok) throw new Error(`Chaster locks fetch failed: ${await failText(res)}`);
  const data = await res.json() as ChasterLock[] | { locks?: ChasterLock[]; data?: ChasterLock[] };
  if (Array.isArray(data)) return data;
  return data.locks ?? data.data ?? [];
}

/** Fetch locks and cache them for the public page. Never throws. */
export async function syncLocks(): Promise<LockCache> {
  let cache: LockCache;
  try {
    cache = { locks: await fetchLocks(), fetchedAt: Date.now(), error: null };
  } catch (err) {
    cache = { ...(loadLocks() ?? { locks: [], fetchedAt: 0 }), error: (err as Error).message };
  }
  writeData("locks.json", cache);
  return cache;
}

/** Locked time from every session, for paying off cage debt (stints add up). */
export function lockIntervals(now = Date.now()): Array<[number, number]> {
  return (loadLocks()?.locks ?? []).map(l => [
    new Date(l.startDate).getTime(),
    l.endDate ? new Date(l.endDate).getTime() : now,
  ] as [number, number]).filter(([a, b]) => b > a);
}
