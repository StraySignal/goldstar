import type { Change } from "./types";

export interface StreakInfo {
  currentMs: number;
  currentDays: number;   // inclusive calendar days (day1 to day30 = 30)
  longestMs: number;
  longestDays: number;
  isActive: boolean;
}

// Inclusive count of UTC calendar days (note: UTC, unlike the event engine,
// which uses the server's local time zone for overnight windows and milestones) spanned by [startMs, endMs].
// e.g. a change started day 1 and latest is day 30 → 30 days.
function calendarDaysSpanned(startMs: number, endMs: number): number {
  const startDay = Math.floor(startMs / 86_400_000);
  const endDay = Math.floor(endMs / 86_400_000);
  return endDay - startDay + 1;
}

export function calculateStreaks(changes: Change[], breakThresholdMs: number, now = Date.now()): StreakInfo {
  if (changes.length === 0) {
    return { currentMs: 0, currentDays: 0, longestMs: 0, longestDays: 0, isActive: false };
  }

  const latest = changes[0];
  const latestEndMs = latest.endTime ? new Date(latest.endTime).getTime() : null;

  // Currently wearing if: no end time yet, or ended within the threshold
  const isActive = !latestEndMs || (now - latestEndMs) < breakThresholdMs;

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

    const gap = olderEndMs != null ? newerStartMs - olderEndMs : 0;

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

    const ms = Math.max(endMs - startMs, 0);
    const days = ms > 0 ? calendarDaysSpanned(startMs, endMs) : 0;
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
  };
}

export function formatStreakDuration(ms: number, days: number): string {
  if (ms <= 0) return "0 hours";
  if (days >= 1) return `${days} day${days !== 1 ? "s" : ""}`;
  const hours = Math.floor(ms / 3_600_000);
  return `${hours} hour${hours !== 1 ? "s" : ""}`;
}
