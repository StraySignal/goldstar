import { randomUUID } from "node:crypto";
import { daycareWindow, isExcuseReason } from "../src/core/excuses";
import type { Excuse } from "../src/core/types";
import { readData, writeData } from "./store";

const MAX_SPAN_MS = 14 * 86_400_000;

export function loadExcuses(): Excuse[] {
  return readData<Excuse[]>("excuses.json") ?? [];
}

/** Validate and store a new excuse. Daycare can be given as a date. */
export function addExcuse(body: Record<string, unknown>): Excuse {
  if (!isExcuseReason(body.reason)) throw new Error("unknown reason");
  let start = Number(body.start), end = Number(body.end);
  if (body.reason === "daycare" && typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date)) {
    ({ start, end } = daycareWindow(body.date));
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw new Error("start must be before end");
  if (end - start > MAX_SPAN_MS) throw new Error("an excuse can cover at most 14 days");
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 200) : "";
  const ex: Excuse = {
    id: randomUUID(), reason: body.reason, start, end, createdAt: Date.now(),
    ...(note ? { note } : {}),
    ...(body.untilBack === true ? { untilBack: true } : {}),
  };
  writeData("excuses.json", [...loadExcuses(), ex]);
  return ex;
}

export function deleteExcuse(id: string): void {
  writeData("excuses.json", loadExcuses().filter(e => e.id !== id));
}
