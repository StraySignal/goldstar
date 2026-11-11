import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, isAbsolute, join, relative, resolve } from "node:path";
import { lockStartMs } from "../src/core/locks";
import type { AdminStatus, FeedResponse } from "../src/core/types";
import {
  adminConfigured, clearLoginFailures, clientIp, endSession, isLoggedIn,
  loginBlocked, passwordMatches, recordLoginFailure, startSession,
} from "./auth";
import { computeStatus } from "../src/core/events";
import { chasterTokens, loadLocks, lockIntervals } from "./chaster";
import { config } from "./config";
import { dsTokens, loadChanges, loadTypes } from "./dstash";
import { lastSyncError, runSync, startSyncLoop } from "./engine";
import { addExcuse, deleteExcuse, loadExcuses } from "./excuses";
import { previewTags } from "./preview";
import { loadSettings, updateSettings } from "./settings";
import { writeData } from "./store";

// ── HTTP helpers ──────────────────────────────────────────────────────────────

const MIME: Record<string, string> = {
  ".html":  "text/html; charset=utf-8",
  ".js":    "application/javascript",
  ".css":   "text/css",
  ".json":  "application/json",
  ".png":   "image/png",
  ".ico":   "image/x-icon",
  ".svg":   "image/svg+xml",
  ".woff2": "font/woff2",
};

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy":        "same-origin",
  "X-Frame-Options":        "DENY",
};

function json(res: ServerResponse, data: unknown, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...SECURITY_HEADERS });
  res.end(JSON.stringify(data));
}

class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const MAX_BODY = 64 * 1024;

function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) {
    // Requiring JSON forces a CORS preflight for cross-site requests, which we never allow
    return Promise.reject(new HttpError(415, "expected application/json"));
  }
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c: Buffer) => {
      raw += c;
      if (raw.length > MAX_BODY) { reject(new HttpError(413, "body too large")); req.destroy(); }
    });
    req.on("end", () => {
      try {
        const v = raw ? JSON.parse(raw) : {};
        resolve(v && typeof v === "object" && !Array.isArray(v) ? v : {});
      } catch {
        reject(new HttpError(400, "invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function str(v: unknown, name: string): string {
  if (typeof v !== "string" || !v) throw new HttpError(400, `missing ${name}`);
  return v;
}

function serveStatic(path: string, req: IncomingMessage, res: ServerResponse, live = false) {
  // Only serve files that resolve to somewhere inside dist/ (blocks ../ and %2f tricks)
  let decoded: string;
  try { decoded = decodeURIComponent(path); } catch { decoded = "/"; }
  const file    = resolve(config.distDir, `.${decoded}`);
  const rel     = relative(config.distDir, file);
  const inDist  = rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
  const isFile  = inDist && existsSync(file) && statSync(file).isFile();
  const target  = isFile ? file : join(config.distDir, "index.html");
  if (!existsSync(target)) {
    res.writeHead(503, { "Content-Type": "text/plain" });
    res.end("Front end not built — run `npm run build`.");
    return;
  }
  // The public page gets link-preview tags for what's being worn right now
  if (!isFile && path === "/") {
    let html = readFileSync(target, "utf8");
    try {
      const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "localhost");
      const proto = req.headers["x-forwarded-proto"] === "http" ? "http" : "https";
      const settings = loadSettings();
      html = html.replace("<!-- og:preview -->", previewTags({
        changes: loadChanges()?.changes ?? [], types: loadTypes(), excuses: loadExcuses(), settings,
        pageUrl: `${proto}://${host}/`,
        live,
      }));
    } catch (err) {
      console.warn("[preview]", (err as Error).message);
    }
    res.writeHead(200, { "Content-Type": MIME[".html"], "Cache-Control": "no-cache", ...SECURITY_HEADERS });
    res.end(html);
    return;
  }
  const cache = isFile && path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache";
  res.writeHead(200, { "Content-Type": MIME[extname(target)] ?? "application/octet-stream", "Cache-Control": cache, ...SECURITY_HEADERS });
  createReadStream(target).pipe(res);
}

// ── Routes ────────────────────────────────────────────────────────────────────

type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void> | void;

const publicRoutes: Record<string, Handler> = {
  "GET /api/feed": (_req, res) => {
    const settings = loadSettings();
    const cache    = loadChanges();
    const chaster  = settings.chasterEnabled && !!chasterTokens.load();
    const locks    = chaster ? loadLocks() : null;
    const changes  = cache?.changes ?? [];
    const excuses  = loadExcuses();
    const status   = computeStatus(changes, settings, Date.now(), excuses, chaster ? lockIntervals() : []);
    const body: FeedResponse = {
      changes,
      syncedAt:   cache?.syncedAt ?? null,
      types:      loadTypes(),
      events:     status.events,
      ledger:     status.ledger,
      locks:      locks ? [...locks.locks].sort((a, b) => lockStartMs(b) - lockStartMs(a)) : null,
      locksError: !!locks?.error,
      excuses:    excuses.map(({ note: _note, ...e }) => e),
      settings:   { ...settings, targetLockId: null },
    };
    json(res, body);
  },

  "GET /api/session": (req, res) => {
    json(res, { configured: adminConfigured(), loggedIn: isLoggedIn(req) });
  },

  "POST /api/login": async (req, res) => {
    const ip = clientIp(req);
    if (!adminConfigured()) throw new HttpError(503, "ADMIN_PASSWORD is not set on the server");
    if (loginBlocked(ip)) throw new HttpError(429, "Too many attempts — try again in 15 minutes");
    const body = await readJson(req);
    if (!passwordMatches(String(body.password ?? ""))) {
      recordLoginFailure(ip);
      throw new HttpError(401, "Wrong password");
    }
    clearLoginFailures(ip);
    startSession(req, res);
    json(res, { ok: true });
  },

  "POST /api/logout": (req, res) => {
    endSession(req, res);
    json(res, { ok: true });
  },
};

const adminRoutes: Record<string, Handler> = {
  "GET /api/admin/status": (_req, res) => {
    const body: AdminStatus = {
      dstashConnected:  !!dsTokens.load(),
      chasterConnected: !!chasterTokens.load(),
      changeCount:      loadChanges()?.changes.length ?? 0,
      syncedAt:         loadChanges()?.syncedAt ?? null,
      lastSyncError:    lastSyncError(),
      dsClientId:       config.dsClientId,
      chasterClientId:  config.chasterClientId,
    };
    json(res, body);
  },

  "GET /api/admin/settings": (_req, res) => json(res, loadSettings()),

  "POST /api/admin/settings": async (req, res) => {
    const before = loadSettings();
    const after  = updateSettings(await readJson(req));
    // New interval takes effect now; any rule change gets evaluated straight away
    if (after.syncIntervalMinutes !== before.syncIntervalMinutes) startSyncLoop();
    else void runSync().catch(() => {});
    json(res, after);
  },

  "POST /api/admin/sync": async (req, res) => {
    const body = await readJson(req);
    await runSync({ full: body.full === true });
    json(res, { ok: true, error: lastSyncError(), changeCount: loadChanges()?.changes.length ?? 0 });
  },

  "POST /api/admin/dstash/exchange": async (req, res) => {
    const b = await readJson(req);
    await dsTokens.exchangeCode(str(b.code, "code"), str(b.verifier, "verifier"), str(b.redirectUri, "redirectUri"));
    void runSync().catch(() => {});
    json(res, { ok: true });
  },

  "POST /api/admin/dstash/disconnect": (_req, res) => {
    dsTokens.clear();
    json(res, { ok: true });
  },

  "POST /api/admin/chaster/exchange": async (req, res) => {
    const b = await readJson(req);
    await chasterTokens.exchangeCode(str(b.code, "code"), str(b.verifier, "verifier"), str(b.redirectUri, "redirectUri"));
    void runSync().catch(() => {});
    json(res, { ok: true });
  },

  "POST /api/admin/chaster/disconnect": (_req, res) => {
    chasterTokens.clear();
    writeData("locks.json", null);
    json(res, { ok: true });
  },

  "GET /api/admin/excuses": (_req, res) => json(res, loadExcuses()),

  "POST /api/admin/excuses": async (req, res) => {
    let ex;
    try { ex = addExcuse(await readJson(req)); }
    catch (err) { throw err instanceof HttpError ? err : new HttpError(400, (err as Error).message); }
    json(res, ex);
  },

  "POST /api/admin/excuses/delete": async (req, res) => {
    deleteExcuse(str((await readJson(req)).id, "id"));
    json(res, { ok: true });
  },
};

// ── Server ────────────────────────────────────────────────────────────────────

createServer(async (req, res) => {
  const url  = new URL(req.url ?? "/", "http://localhost");
  const key  = `${req.method} ${url.pathname}`;

  try {
    if (url.pathname.startsWith("/api/")) {
      const pub = publicRoutes[key];
      if (pub) return await pub(req, res);
      const admin = adminRoutes[key];
      if (admin) {
        if (!isLoggedIn(req)) throw new HttpError(401, "not logged in");
        return await admin(req, res);
      }
      throw new HttpError(404, "not found");
    }
    if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "method not allowed");
    serveStatic(url.pathname, req, res, url.searchParams.has("t"));
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    if (status === 500) console.error(`[http] ${key}:`, err);
    if (!res.headersSent) json(res, { error: (err as Error).message }, status);
    else res.end();
  }
}).listen(config.port, config.host, () => {
  console.log(`goldstar: http://localhost:${config.port}`);
  if (!adminConfigured()) console.warn("ADMIN_PASSWORD is not set — the admin page is disabled until you set it in .env");
  if (!config.dsClientId) console.warn("DS_CLIENT_ID is not set — DiapStash sign-in won't work");
  if (process.env.TZ) console.log(`time zone: ${process.env.TZ}`);
  else console.warn("TZ is not set — overnight windows use the container's zone (often UTC). Set TZ in .env");
  startSyncLoop();
});
