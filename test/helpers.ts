import type { Change } from "../src/core/types";

let nextId = 1;

/** A change worn from start to end (local-time strings like "2026-11-01T08:00"). */
export function change(start: string, end: string | null): Change {
  return {
    id: nextId++,
    startTime: new Date(start).toISOString(),
    endTime: end ? new Date(end).toISOString() : null,
    tags: null, note: null, state: "WET", wetness: 1, messyLevel: null,
    leak: false, messyOverflow: false, changePeriod: null,
    createdAt: new Date(start).toISOString(), updatedAt: new Date(start).toISOString(),
    diapers: [],
  };
}

/** Newest-first, like the API returns. */
export function newestFirst(changes: Change[]): Change[] {
  return [...changes].sort((a, b) => Date.parse(b.startTime!) - Date.parse(a.startTime!));
}

export const at = (s: string) => new Date(s).getTime();
