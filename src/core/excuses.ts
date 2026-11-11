// Excused breaks: time out of padding that has a valid reason. An excused stretch
// doesn't count toward a streak break or punishment; it pauses the streak instead.
import type { Excuse, ExcuseReason } from "./types";

export const EXCUSE_REASONS: Record<ExcuseReason, { label: string; emoji: string }> = {
  daycare: { label: "At daycare",        emoji: "🏫" },
  gym:     { label: "Gym / run / hike",  emoji: "🏋️" },
  airing:  { label: "Airing out",        emoji: "🌬️" },
  wolf:    { label: "Big bad wolf mode", emoji: "🐺" },
};

export const isExcuseReason = (v: unknown): v is ExcuseReason =>
  typeof v === "string" && v in EXCUSE_REASONS;

export interface Interval { start: number; end: number; reason: ExcuseReason }

const HOUR = 3_600_000;

/** Office day: the evening before (17:00), that night, the day itself and the night after (to noon). */
export function daycareWindow(date: string): { start: number; end: number } {
  const day = new Date(`${date}T00:00`);
  const before = new Date(day); before.setDate(day.getDate() - 1); before.setHours(17, 0, 0, 0);
  const after  = new Date(day); after.setDate(day.getDate() + 1);  after.setHours(12, 0, 0, 0);
  return { start: before.getTime(), end: after.getTime() };
}

/** Local Monday 00:00 of the week containing ms. */
function weekStart(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

function nextWeek(ws: number): number {
  const d = new Date(ws);
  d.setDate(d.getDate() + 7);
  return d.getTime();
}

/**
 * The excuse intervals that actually count. Wolf mode is limited to a weekly
 * allowance (local Mon-Sun); wolf time past the allowance isn't excused.
 * Time after `now` never uses up allowance.
 */
export function effectiveExcuses(excuses: Excuse[], wolfHoursPerWeek: number, now = Date.now()): Interval[] {
  const out: Interval[] = [];
  const used = new Map<number, number>();
  for (const ex of [...excuses].sort((a, b) => a.start - b.start)) {
    if (!(ex.end > ex.start)) continue;
    if (ex.reason !== "wolf") { out.push({ start: ex.start, end: ex.end, reason: ex.reason }); continue; }
    // Split at week boundaries and spend each week's allowance in order
    let cur = ex.start;
    const end = Math.min(ex.end, Math.max(now, ex.start));
    while (cur < end) {
      const ws = weekStart(cur), we = Math.min(nextWeek(ws), end);
      const left = Math.max(wolfHoursPerWeek * HOUR - (used.get(ws) ?? 0), 0);
      const take = Math.min(left, we - cur);
      if (take > 0) {
        out.push({ start: cur, end: cur + take, reason: "wolf" });
        used.set(ws, (used.get(ws) ?? 0) + take);
      }
      cur = we;
    }
  }
  return out;
}

/** Wolf hours used in the week containing `at`. */
export function wolfHoursUsed(excuses: Excuse[], wolfHoursPerWeek: number, at = Date.now()): number {
  const ws = weekStart(at), we = nextWeek(ws);
  return effectiveExcuses(excuses, wolfHoursPerWeek, at)
    .filter(i => i.reason === "wolf")
    .reduce((sum, i) => sum + Math.max(0, Math.min(i.end, we) - Math.max(i.start, ws)), 0) / HOUR;
}

/** Parts of [start, end] not covered by any interval. */
export function unexcusedSegments(start: number, end: number, intervals: Interval[]): Array<[number, number]> {
  const covering = intervals
    .filter(i => i.end > start && i.start < end)
    .sort((a, b) => a.start - b.start);
  const out: Array<[number, number]> = [];
  let cur = start;
  for (const i of covering) {
    if (i.start > cur) out.push([cur, Math.min(i.start, end)]);
    cur = Math.max(cur, i.end);
    if (cur >= end) break;
  }
  if (cur < end) out.push([cur, end]);
  return out;
}

/** Longest stretch of [start, end] with no excuse. A gap only breaks a streak if this reaches the threshold. */
export function longestUnexcused(start: number, end: number, intervals: Interval[]): number {
  return unexcusedSegments(start, end, intervals).reduce((m, [s, e]) => Math.max(m, e - s), 0);
}

/** How much of [start, end] is excused. */
export function excusedMs(start: number, end: number, intervals: Interval[]): number {
  if (end <= start) return 0;
  const free = unexcusedSegments(start, end, intervals).reduce((sum, [s, e]) => sum + (e - s), 0);
  return end - start - free;
}

/** The reason covering most of [start, end], or null if none of it is excused. */
export function gapReason(start: number, end: number, intervals: Interval[]): ExcuseReason | null {
  const by = new Map<ExcuseReason, number>();
  for (const i of intervals) {
    const o = Math.min(i.end, end) - Math.max(i.start, start);
    if (o > 0) by.set(i.reason, (by.get(i.reason) ?? 0) + o);
  }
  let best: ExcuseReason | null = null, bestMs = 0;
  for (const [r, ms] of by) if (ms > bestMs) { best = r; bestMs = ms; }
  return best;
}
