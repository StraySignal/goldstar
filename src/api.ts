import { clearTokens, getAccessToken } from "./oauth";

const BASE_URL = "https://api.diapstash.com";

export type ChangeState = "DRY" | "WET" | "MESSY" | "WET_MESSY";
export type ChangePeriod = "DAY" | "NIGHT";

export interface ChangeDiaper {
  order: number;
  typeId: number;
  variantId: string | null;
  size: string | null;
  price: number | null;
}

export interface Change {
  id: number;
  startTime: string | null;
  endTime: string | null;
  tags: unknown;
  note: string | null;
  state: ChangeState | null;
  wetness: number | null;
  messyLevel: number | null;
  leak: boolean | null;
  messyOverflow: boolean | null;
  changePeriod: ChangePeriod | null;
  createdAt: string;
  updatedAt: string;
  diapers: ChangeDiaper[] | null;
}

export interface Paginated<T> {
  page: number;
  size: number;
  count: number;
  totalCount: number;
  sort?: string[];
  data: T[];
}

export interface TypeRef {
  id: number;
  name: string;
  brand_code: string | null;
  category?: string;
  usage?: string;
  imageUrl?: string;
}

export class AuthRequiredError extends Error {
  constructor() {
    super("auth required");
  }
}

export interface ServerFeed {
  changes: Change[];
  syncedAt: number | null;
  events: unknown[];
}

export async function fetchServerFeed(): Promise<ServerFeed> {
  const res = await fetch("/api/feed");
  if (!res.ok) throw new Error(`Server feed unavailable: ${res.status}`);
  return res.json() as Promise<ServerFeed>;
}

function clientId(): string {
  const id = import.meta.env.VITE_DS_CLIENT_ID;
  if (!id) throw new Error("VITE_DS_CLIENT_ID is not set");
  return id;
}

async function authedFetch(path: string): Promise<Response> {
  const token = await getAccessToken();
  if (!token) throw new AuthRequiredError();
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      "DS-API-CLIENT-ID": clientId(),
      Accept: "application/json",
    },
  });
  if (res.status === 401) {
    clearTokens();
    throw new AuthRequiredError();
  }
  return res;
}

async function publicFetch(path: string): Promise<Response> {
  return fetch(`${BASE_URL}${path}`, {
    headers: {
      "DS-API-CLIENT-ID": clientId(),
      Accept: "application/json",
    },
  });
}

export async function fetchChanges(opts: { size?: number; page?: number } = {}): Promise<Paginated<Change>> {
  const size = opts.size ?? 25;
  const page = opts.page ?? 0;
  const qs = new URLSearchParams({
    size: String(size),
    page: String(page),
    sort: "startTime,desc",
  });
  const res = await authedFetch(`/api/v1/history/changes?${qs.toString()}`);
  if (!res.ok) throw new Error(`Failed to fetch changes: ${res.status} ${await res.text()}`);
  return res.json();
}

// ── Change cache ──────────────────────────────────────────────────────────────

const CHANGE_CACHE_KEY = "dstash.changes.cache";

interface ChangeCache {
  changes: Change[];
  syncedAt: number;
}

function loadChangeCache(): ChangeCache | null {
  try {
    const raw = localStorage.getItem(CHANGE_CACHE_KEY);
    return raw ? (JSON.parse(raw) as ChangeCache) : null;
  } catch {
    return null;
  }
}

function saveChangeCache(changes: Change[]): void {
  localStorage.setItem(
    CHANGE_CACHE_KEY,
    JSON.stringify({ changes, syncedAt: Date.now() } satisfies ChangeCache),
  );
}

export function clearChangeCache(): void {
  localStorage.removeItem(CHANGE_CACHE_KEY);
}

export function getChangeCacheSyncedAt(): number | null {
  return loadChangeCache()?.syncedAt ?? null;
}

// Returns cached changes immediately without any API call.
// Returns null only if there is no cache at all (first ever load).
export function getCachedChanges(): Change[] | null {
  return loadChangeCache()?.changes ?? null;
}

// Fetches only changes not already in the local cache (incremental sync).
// Stops paginating as soon as it encounters a change ID already cached.
// Pass force=true to bypass the cache and re-fetch everything.
export async function fetchAllChanges(opts: { force?: boolean } = {}): Promise<Change[]> {
  const PAGE_SIZE = 100;
  const cached = opts.force ? null : loadChangeCache();
  const cachedIds = cached ? new Set(cached.changes.map(c => c.id)) : null;

  const newChanges: Change[] = [];
  let page = 0;
  let reachedOverlap = false;

  while (!reachedOverlap) {
    const result = await fetchChanges({ size: PAGE_SIZE, page });
    for (const change of result.data) {
      if (cachedIds?.has(change.id)) { reachedOverlap = true; break; }
      newChanges.push(change);
    }
    if (!reachedOverlap && result.data.length < PAGE_SIZE) break;
    if (!reachedOverlap) page++;
  }

  const merged = cached ? [...newChanges, ...cached.changes] : newChanges;

  // Deduplicate (guards against page-boundary overlaps)
  const seen = new Set<number>();
  const deduped = merged.filter(c => !seen.has(c.id) && seen.add(c.id));

  saveChangeCache(deduped);
  return deduped;
}

const typeCache = new Map<number, TypeRef | null>();

export async function resolveType(id: number): Promise<TypeRef | null> {
  if (typeCache.has(id)) return typeCache.get(id)!;

  const pub = await publicFetch(`/api/v1/type/types/${id}`);
  if (pub.ok) {
    const body = await pub.json();
    const ref = extractType(body);
    typeCache.set(id, ref);
    return ref;
  }

  try {
    const cust = await authedFetch(`/api/v1/type/types/custom/${id}`);
    if (cust.ok) {
      const body = await cust.json();
      const ref = extractType(body);
      typeCache.set(id, ref);
      return ref;
    }
  } catch {
    // auth errors here shouldn't break the feed
  }

  typeCache.set(id, null);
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
    id: inner.id,
    name: inner.name,
    brand_code: (inner.brand_code as string | null) ?? null,
    category: inner.category as string | undefined,
    usage: inner.usage as string | undefined,
    imageUrl: typeof img?.url === "string" ? img.url : undefined,
  };
}
