import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { config } from "./config";
import { readData, writeData } from "./store";

const COOKIE      = "goldstar_session";
const SESSION_TTL = 30 * 86_400_000;

type Sessions = Record<string, number>; // sha256(token) → expiry

function sha256(s: string): Buffer {
  return createHash("sha256").update(s).digest();
}

function loadSessions(): Sessions {
  const now = Date.now();
  const all = readData<Sessions>("sessions.json") ?? {};
  return Object.fromEntries(Object.entries(all).filter(([, exp]) => exp > now));
}

export function adminConfigured(): boolean {
  return config.adminPassword.length > 0;
}

export function passwordMatches(given: string): boolean {
  // Compare hashes so the comparison is constant-time regardless of length
  return adminConfigured() && timingSafeEqual(sha256(given), sha256(config.adminPassword));
}

function readCookie(req: IncomingMessage): string | null {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return v.join("=");
  }
  return null;
}

function isHttps(req: IncomingMessage): boolean {
  return req.headers["x-forwarded-proto"] === "https" || /"scheme":"https"/.test(String(req.headers["cf-visitor"] ?? ""));
}

export function isLoggedIn(req: IncomingMessage): boolean {
  const token = readCookie(req);
  if (!token || !adminConfigured()) return false;
  return sha256(token).toString("hex") in loadSessions();
}

export function startSession(req: IncomingMessage, res: ServerResponse): void {
  const token    = randomBytes(32).toString("base64url");
  const sessions = loadSessions();
  sessions[sha256(token).toString("hex")] = Date.now() + SESSION_TTL;
  writeData("sessions.json", sessions);
  const flags = ["HttpOnly", "SameSite=Lax", "Path=/", `Max-Age=${SESSION_TTL / 1000}`];
  if (isHttps(req)) flags.push("Secure");
  res.setHeader("Set-Cookie", `${COOKIE}=${token}; ${flags.join("; ")}`);
}

export function endSession(req: IncomingMessage, res: ServerResponse): void {
  const token = readCookie(req);
  if (token) {
    const sessions = loadSessions();
    delete sessions[sha256(token).toString("hex")];
    writeData("sessions.json", sessions);
  }
  res.setHeader("Set-Cookie", `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

// ── Login throttling ──────────────────────────────────────────────────────────

const MAX_FAILURES = 5;
const WINDOW_MS    = 15 * 60_000;
const failures     = new Map<string, { count: number; first: number }>();

export function clientIp(req: IncomingMessage): string {
  const cf = req.headers["cf-connecting-ip"];
  if (typeof cf === "string") return cf;
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string") return fwd.split(",")[0].trim();
  return req.socket.remoteAddress ?? "unknown";
}

export function loginBlocked(ip: string): boolean {
  const f = failures.get(ip);
  if (!f) return false;
  if (Date.now() - f.first > WINDOW_MS) { failures.delete(ip); return false; }
  return f.count >= MAX_FAILURES;
}

export function recordLoginFailure(ip: string): void {
  const f = failures.get(ip);
  if (!f || Date.now() - f.first > WINDOW_MS) failures.set(ip, { count: 1, first: Date.now() });
  else f.count++;
}

export function clearLoginFailures(ip: string): void {
  failures.delete(ip);
}
