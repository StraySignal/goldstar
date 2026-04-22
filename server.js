import { createServer } from "http";
import { createReadStream, existsSync, statSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join, extname } from "path";
import { fileURLToPath } from "url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const distPath  = join(__dirname, "dist");
const dataPath  = join(__dirname, "data");
const PORT      = parseInt(process.env.PORT ?? "3000");

// ── Load .env ─────────────────────────────────────────────────────────────────

try {
  const envFile = readFileSync(join(__dirname, ".env"), "utf8");
  for (const line of envFile.split("\n")) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
} catch { /* no .env file */ }

mkdirSync(dataPath, { recursive: true });

// ── Data helpers ──────────────────────────────────────────────────────────────

function readData(name) {
  try { return JSON.parse(readFileSync(join(dataPath, name), "utf8")); }
  catch { return null; }
}

function writeData(name, value) {
  writeFileSync(join(dataPath, name), JSON.stringify(value, null, 2));
}

// ── DiapStash sync ────────────────────────────────────────────────────────────

const DS_API       = "https://api.diapstash.com";
const DS_TOKEN_URL = "https://account.diapstash.com/oidc/token";

function dsClientId() { return process.env.VITE_DS_CLIENT_ID ?? ""; }

async function dsRefresh(refreshToken) {
  const body = new URLSearchParams({
    grant_type:    "refresh_token",
    refresh_token: refreshToken,
    client_id:     dsClientId(),
  });
  const res = await fetch(DS_TOKEN_URL, {
    method:  "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) throw new Error(`DS refresh failed: ${res.status}`);
  const j = await res.json();
  return {
    access_token:  j.access_token,
    refresh_token: j.refresh_token ?? refreshToken,
    expires_at:    Date.now() + j.expires_in * 1000,
  };
}

async function dsAccessToken() {
  let t = readData("tokens.json");
  if (!t) return null;
  if (Date.now() < t.expires_at - 30_000) return t.access_token;
  if (!t.refresh_token) return null;
  try {
    t = await dsRefresh(t.refresh_token);
    writeData("tokens.json", t);
    return t.access_token;
  } catch (err) {
    console.warn("[sync] Token refresh failed:", err.message);
    return null;
  }
}

async function syncChanges() {
  if (!dsClientId()) { console.warn("[sync] VITE_DS_CLIENT_ID not set"); return; }
  const token = await dsAccessToken();
  if (!token) { console.log("[sync] No DiapStash token — skipping"); return; }

  const cache    = readData("changes.json");
  const cachedIds = cache ? new Set(cache.changes.map(c => c.id)) : null;
  const newChanges = [];
  let page = 0, done = false;

  while (!done) {
    const qs  = new URLSearchParams({ size: "100", page: String(page), sort: "startTime,desc" });
    const res = await fetch(`${DS_API}/api/v1/history/changes?${qs}`, {
      headers: {
        Authorization:    `Bearer ${token}`,
        "DS-API-CLIENT-ID": dsClientId(),
        Accept:           "application/json",
      },
    });
    if (!res.ok) { console.error(`[sync] Fetch failed: ${res.status}`); return; }
    const data = await res.json();

    for (const change of data.data) {
      if (cachedIds?.has(change.id)) { done = true; break; }
      newChanges.push(change);
    }
    if (!done && data.data.length < 100) done = true;
    else if (!done) page++;
  }

  const merged = [...newChanges, ...(cache?.changes ?? [])];
  const seen   = new Set();
  const deduped = merged.filter(c => !seen.has(c.id) && seen.add(c.id));

  writeData("changes.json", { changes: deduped, syncedAt: Date.now() });
  if (newChanges.length > 0) {
    console.log(`[sync] +${newChanges.length} changes (${deduped.length} total)`);
  }
}

// Recursive timer so each cycle picks up the current interval from settings
async function scheduledSync() {
  await syncChanges().catch(err => console.error("[sync] Error:", err.message));
  const settings   = readData("settings.json");
  const intervalMs = (settings?.syncIntervalMinutes ?? 5) * 60_000;
  setTimeout(scheduledSync, intervalMs);
}
scheduledSync();

// ── HTTP helpers ──────────────────────────────────────────────────────────────

const MIME = {
  ".html":  "text/html; charset=utf-8",
  ".js":    "application/javascript",
  ".css":   "text/css",
  ".json":  "application/json",
  ".png":   "image/png",
  ".ico":   "image/x-icon",
  ".svg":   "image/svg+xml",
  ".woff2": "font/woff2",
};

function serveFile(filePath, res) {
  const ct = MIME[extname(filePath)] ?? "application/octet-stream";
  res.writeHead(200, { "Content-Type": ct });
  createReadStream(filePath).on("error", () => {
    if (!res.headersSent) res.writeHead(500);
    res.end("Server error");
  }).pipe(res);
}

function json(res, data, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", c => (raw += c));
    req.on("end",  () => { try { resolve(JSON.parse(raw)); } catch { resolve({}); } });
    req.on("error", reject);
  });
}

// ── Request handler ───────────────────────────────────────────────────────────

createServer(async (req, res) => {
  const url      = new URL(req.url, "http://localhost");
  const path     = url.pathname;
  const method   = req.method;

  if (path.startsWith("/api/")) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    if (method === "OPTIONS") { res.writeHead(204); res.end(); return; }
  }

  // ── Public: feed ──────────────────────────────────────────────────────────
  if (path === "/api/feed" && method === "GET") {
    const cache  = readData("changes.json");
    const events = readData("events.json");
    json(res, {
      changes:  cache?.changes  ?? [],
      syncedAt: cache?.syncedAt ?? null,
      events:   events ?? [],
    });
    return;
  }

  // ── Admin: status ─────────────────────────────────────────────────────────
  if (path === "/api/admin/status" && method === "GET") {
    const cache = readData("changes.json");
    json(res, {
      dstashConnected:  !!readData("tokens.json"),
      chasterConnected: !!readData("chaster-tokens.json"),
      changeCount:      cache?.changes?.length ?? 0,
      syncedAt:         cache?.syncedAt ?? null,
    });
    return;
  }

  // ── Admin: push DiapStash tokens ──────────────────────────────────────────
  if (path === "/api/admin/tokens/dstash" && method === "POST") {
    const body = await readBody(req);
    if (!body.access_token) { json(res, { error: "missing access_token" }, 400); return; }
    writeData("tokens.json", body);
    syncChanges().catch(console.error); // kick off sync immediately
    json(res, { ok: true });
    return;
  }

  // ── Admin: push Chaster tokens ────────────────────────────────────────────
  if (path === "/api/admin/tokens/chaster" && method === "POST") {
    const body = await readBody(req);
    if (!body.access_token) { json(res, { error: "missing access_token" }, 400); return; }
    writeData("chaster-tokens.json", body);
    json(res, { ok: true });
    return;
  }

  // ── Admin: force sync ─────────────────────────────────────────────────────
  if (path === "/api/admin/sync" && method === "POST") {
    syncChanges().catch(console.error);
    json(res, { ok: true });
    return;
  }

  // ── Admin: settings ───────────────────────────────────────────────────────
  if (path === "/api/admin/settings" && method === "GET") {
    json(res, readData("settings.json") ?? {});
    return;
  }
  if (path === "/api/admin/settings" && method === "POST") {
    const body = await readBody(req);
    writeData("settings.json", body);
    json(res, { ok: true });
    return;
  }

  // ── Static files ──────────────────────────────────────────────────────────
  const filePath = join(distPath, path);
  const isFile   = existsSync(filePath) && !statSync(filePath).isDirectory();
  serveFile(isFile ? filePath : join(distPath, "index.html"), res);

}).listen(PORT, () => console.log(`dstash-panel: http://localhost:${PORT}`));
