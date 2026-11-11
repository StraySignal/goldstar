import { excusedMs, gapReason, longestUnexcused, type Interval } from "./excuses";
import type { Change, ExcuseReason } from "./types";

export interface StreakInfo {
  currentMs: number;
  currentDays: number;   // inclusive calendar days (day1 to day30 = 30)
  longestMs: number;
  longestDays: number;
  isActive: boolean;
  /** Set while out of padding on an excused break (the streak is paused, not broken). */
  onBreak: ExcuseReason | null;
}

// Inclusive count of UTC calendar days (note: UTC, unlike the event engine,
// which uses the server's local time zone for overnight windows and milestones) spanned by [startMs, endMs].
// e.g. a change started day 1 and latest is day 30 → 30 days.
function calendarDaysSpanned(startMs: number, endMs: number): number {
  const startDay = Math.floor(startMs / 86_400_000);
  const endDay = Math.floor(endMs / 86_400_000);
  return endDay - startDay + 1;
}

/**
 * Excused breaks (intervals) pause a streak: a gap only breaks it when its longest
 * unexcused stretch passes the threshold, and excused time isn't counted as streak time.
 */
export function calculateStreaks(changes: Change[], breakThresholdMs: number, now = Date.now(), intervals: Interval[] = []): StreakInfo {
  if (changes.length === 0) {
    return { currentMs: 0, currentDays: 0, longestMs: 0, longestDays: 0, isActive: false, onBreak: null };
  }

  const latest = changes[0];
  const latestEndMs = latest.endTime ? new Date(latest.endTime).getTime() : null;

  // Currently wearing if: no end time yet, or the unexcused part of the gap is within the threshold
  const isActive = !latestEndMs || longestUnexcused(latestEndMs, now, intervals) < breakThresholdMs;
  const onBreak  = latestEndMs && latestEndMs < now && intervals.some(i => i.start <= now && i.end > now)
    ? gapReason(latestEndMs, now, intervals)
    : null;

  // Split changes (newest→oldest) into runs separated by gaps > threshold
  const runs: Change[][] = [];
  let currentRun: Change[] = [changes[0]];

  for (let i = 1; i < changes.length; i++) {
    const newer = changes[i - 1];
    const older = changes[i];

    const newerStartMs = newer.startTime
      ? new Date(newer.startTime).getTime()
      : new Date(newer.createdAt).getTime();
    const olderEndMs = older.endTime ? new Date(older.endTime).getTime() : null;

    const gap = olderEndMs != null ? longestUnexcused(olderEndMs, newerStartMs, intervals) : 0;

    if (gap > breakThresholdMs) {
      runs.push(currentRun);
      currentRun = [older];
    } else {
      currentRun.push(older);
    }
  }
  runs.push(currentRun);

  interface RunStats { ms: number; days: number; }

  function runStats(run: Change[], isNewestRun: boolean): RunStats {
    const oldest = run[run.length - 1];
    const newest = run[0];

    const startMs = oldest.startTime
      ? new Date(oldest.startTime).getTime()
      : new Date(oldest.createdAt).getTime();

    const endMs = isNewestRun && isActive
      ? now
      : newest.endTime
        ? new Date(newest.endTime).getTime()
        : new Date(newest.createdAt).getTime();

    // Excused breaks inside the run pause it: take their time back out
    let paused = 0;
    for (let i = 0; i < run.length - 1; i++) {
      const olderEnd = run[i + 1].endTime ? new Date(run[i + 1].endTime!).getTime() : null;
      const newerStart = run[i].startTime ? new Date(run[i].startTime!).getTime() : null;
      if (olderEnd != null && newerStart != null) paused += excusedMs(olderEnd, newerStart, intervals);
    }
    if (isNewestRun && isActive && latestEndMs) paused += excusedMs(latestEndMs, now, intervals);

    const ms = Math.max(endMs - startMs - paused, 0);
    const days = ms > 0 ? Math.max(calendarDaysSpanned(startMs, endMs) - Math.floor(paused / 86_400_000), 1) : 0;
    return { ms, days };
  }

  const stats = runs.map((run, i) => runStats(run, i === 0));
  const currentStats = isActive ? stats[0] : { ms: 0, days: 0 };
  const longestStats = stats.reduce((best, s) => s.days > best.days ? s : best, { ms: 0, days: 0 });

  return {
    currentMs: currentStats.ms,
    currentDays: currentStats.days,
    longestMs: longestStats.ms,
    longestDays: longestStats.days,
    isActive,
    onBreak,
  };
}

export function formatStreakDuration(ms: number, days: number): string {
  if (ms <= 0) return "0 hours";
  if (days >= 1) return `${days} day${days !== 1 ? "s" : ""}`;
  const hours = Math.floor(ms / 3_600_000);
  return `${hours} hour${hours !== 1 ? "s" : ""}`;
}
