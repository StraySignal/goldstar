import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

// Project root: the server bundle lives in <root>/dist-server, dev runs from <root>/server.
export const ROOT = resolve(import.meta.dirname, "..");

// ── Load .env (values already in the environment win) ─────────────────────────

function loadDotEnv(path: string) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
  }
}
loadDotEnv(join(ROOT, ".env"));

function env(name: string, ...legacy: string[]): string {
  for (const n of [name, ...legacy]) {
    const v = process.env[n];
    if (v) return v;
  }
  return "";
}

export const config = {
  port:                parseInt(env("PORT") || "3000", 10),
  host:                env("HOST") || "0.0.0.0",
  dataDir:             resolve(ROOT, env("DATA_DIR") || "data"),
  distDir:             join(ROOT, "dist"),
  adminPassword:       env("ADMIN_PASSWORD"),
  dsClientId:          env("DS_CLIENT_ID", "VITE_DS_CLIENT_ID"),
  chasterClientId:     env("CHASTER_CLIENT_ID", "VITE_CHASTER_CLIENT_ID"),
  chasterClientSecret: env("CHASTER_CLIENT_SECRET", "VITE_CHASTER_CLIENT_SECRET"),
};
