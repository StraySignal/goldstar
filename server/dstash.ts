import type { Change, TypeRef } from "../src/core/types";
import { config } from "./config";
import { readData, writeData } from "./store";
import { TokenStore } from "./tokens";

const API       = "https://api.diapstash.com";
const TOKEN_URL = "https://account.diapstash.com/oidc/token";
const PAGE_SIZE = 100;

export const dsTokens = new TokenStore("tokens.json", TOKEN_URL, () => ({ client_id: config.dsClientId }));

interface ChangeCache { changes: Change[]; syncedAt: number }
interface Paginated<T> { data: T[] }

export function loadChanges(): ChangeCache | null {
  return readData<ChangeCache>("changes.json");
}

export class NotConnectedError extends Error {}

async function dsFetch(path: string, auth: boolean): Promise<Response> {
  const headers: Record<string, string> = {
    "DS-API-CLIENT-ID": config.dsClientId,
    Accept:             "application/json",
  };
  if (auth) {
    const token = await dsTokens.accessToken();
    if (!token) throw new NotConnectedError("DiapStash not connected");
    headers.Authorization = `Bearer ${token}`;
  }
  return fetch(`${API}${path}`, { headers });
}

/**
 * Fetch changes newer than the cache (or everything when full=true), merge,
 * store and return the full list newest-first.
 */
export async function syncChanges(full = false): Promise<{ changes: Change[]; added: number }> {
  const cache     = full ? null : loadChanges();
  const cachedIds = cache ? new Set(cache.changes.map(c => c.id)) : null;
  const fresh: Change[] = [];

  for (let page = 0; ; page++) {
    const qs  = new URLSearchParams({ size: String(PAGE_SIZE), page: String(page), sort: "startTime,desc" });
    const res = await dsFetch(`/api/v1/history/changes?${qs}`, true);
    if (res.status === 401) throw new NotConnectedError("DiapStash rejected the token (401) — reconnect in admin");
    if (!res.ok) throw new Error(`DiapStash changes fetch failed: ${res.status}`);
    const data = await res.json() as Paginated<Change>;

    let overlap = false;
    for (const change of data.data) {
      if (cachedIds?.has(change.id)) { overlap = true; break; }
      fresh.push(change);
    }
    if (overlap || data.data.length < PAGE_SIZE) break;
  }

  const seen    = new Set<number>();
  const changes = [...fresh, ...(cache?.changes ?? [])].filter(c => !seen.has(c.id) && seen.add(c.id));
  writeData("changes.json", { changes, syncedAt: Date.now() } satisfies ChangeCache);
  return { changes, added: fresh.length };
}

// ── Diaper type names ─────────────────────────────────────────────────────────

interface TypeCacheEntry { ref: TypeRef | null; checkedAt: number }
type TypeCache = Record<string, TypeCacheEntry>;

const TYPE_RETRY_MS = 24 * 3_600_000;

export function loadTypes(): Record<number, TypeRef | null> {
  const cache = readData<TypeCache>("types.json") ?? {};
  return Object.fromEntries(Object.entries(cache).map(([id, e]) => [id, e.ref]));
}

/** Look up names for any diaper type IDs not cached yet (unknowns retried daily). */
export async function syncTypes(changes: Change[]): Promise<void> {
  const cache = readData<TypeCache>("types.json") ?? {};
  const ids   = new Set<number>();
  for (const c of changes) for (const d of c.diapers ?? []) ids.add(d.typeId);

  let dirty = false;
  for (const id of ids) {
    const hit = cache[id];
    if (hit && (hit.ref || Date.now() - hit.checkedAt < TYPE_RETRY_MS)) continue;
    cache[id] = { ref: await resolveType(id), checkedAt: Date.now() };
    dirty = true;
  }
  if (dirty) writeData("types.json", cache);
}

async function resolveType(id: number): Promise<TypeRef | null> {
  try {
    const pub = await dsFetch(`/api/v1/type/types/${id}`, false);
    if (pub.ok) return extractType(await pub.json());
    const custom = await dsFetch(`/api/v1/type/types/custom/${id}`, true);
    if (custom.ok) return extractType(await custom.json());
  } catch {
    // a missing name shouldn't break the sync
  }
  return null;
}

function extractType(body: unknown): TypeRef | null {
  if (!body || typeof body !== "object") return null;
  const obj = body as Record<string, unknown>;
  // GetTypeResponse wraps under "type" key; fall back to "data" then root
  const inner = (obj.type ?? obj.data ?? obj) as Record<string, unknown>;
  if (typeof inner.id !== "number" || typeof inner.name !== "string") return null;
  const img = inner.primaryImage as Record<string, unknown> | null | undefined;
  return {
    id:         inner.id,
    name:       inner.name,
    brand_code: (inner.brand_code as string | null) ?? null,
    category:   inner.category as string | undefined,
    usage:      inner.usage as string | undefined,
    imageUrl:   typeof img?.url === "string" ? img.url : undefined,
  };
}
