import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config";

mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });

export function readData<T>(name: string): T | null {
  try {
    return JSON.parse(readFileSync(join(config.dataDir, name), "utf8")) as T;
  } catch {
    return null;
  }
}

/** Write via a temp file + rename so a crash mid-write can't corrupt the file. */
export function writeData(name: string, value: unknown): void {
  const path = join(config.dataDir, name);
  const tmp  = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(tmp, path);
}

export function deleteData(name: string): void {
  writeData(name, null);
}
