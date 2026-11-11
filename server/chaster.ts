import { randomInt } from "node:crypto";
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
  const res = await chasterFetch("/locks");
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

/**
 * Create a new 1-hour self-lock for the panel to steer. Only ever run on an
 * explicit admin click — never from the background sync.
 */
export async function createLock(): Promise<string> {
  // Step 1: create a combination code.
  const alphabet = "0123456789abcdefghjkmnpqrstvwxyz";
  const code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join("");
  const codeRes = await chasterFetch("/combinations/code", { method: "POST", body: { code } });
  if (!codeRes.ok) throw new Error(`Failed to create combination: ${await failText(codeRes)}`);
  const { combinationId } = await codeRes.json() as { combinationId: string };

  // Step 2: create the lock. All required fields per API spec including nullable ones.
  const lockRes = await chasterFetch("/locks", {
    method: "POST",
    body: {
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
    },
  });
  if (!lockRes.ok) throw new Error(`Failed to create lock: ${await failText(lockRes)}`);
  const data = await lockRes.json() as { lockId?: string; _id?: string; id?: string };
  const id = data.lockId ?? data._id ?? data.id;
  if (!id) throw new Error("No lock ID returned from Chaster");

  // Step 3: convert to self-lock so the same account has keyholder access,
  // enabling time removal (rewards) as well as time addition (punishments).
  const selfRes = await chasterFetch(`/locks/${id}/convert-to-self-lock`, { method: "POST" });
  if (!selfRes.ok) {
    // Non-fatal — lock still usable for adding time (punishments only)
    console.warn(`[chaster] convert-to-self-lock failed: ${await failText(selfRes)}`);
  }
  return id;
}

export async function updateLockTime(lockId: string, deltaSeconds: number): Promise<void> {
  const res = await chasterFetch(`/locks/${encodeURIComponent(lockId)}/update-time`, {
    method: "POST",
    body:   { duration: deltaSeconds },
  });
  if (!res.ok) throw new Error(`Failed to update lock time: ${await failText(res)}`);
}
