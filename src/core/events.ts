import { allIntervals, excusedMs, longestUnexcused, type Interval } from "./excuses";
import { computeLedger, type Charge, type Credit, type Ledger } from "./ledger";
import type { Change, Excuse, PanelEvent, Settings } from "./types";
import { isInVacation, punishmentMs, streakBreakMs } from "./settings";

// The event engine works in the process's local time zone (overnight windows,
// "end of day" for streak and milestone rewards). The server sets TZ from .env.

// ── Overnight window helpers ──────────────────────────────────────────────────

function parseHHMM(s: string): number {
  const [h = 0, m = 0] = s.split(":").map(Number);
  return (h * 60 + m) * 60_000; // ms from midnight
}

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

interface OvernightWindow { start: number; end: number }

function overnightWindowForDay(s: Settings, dayMs: number): OvernightWindow {
  const dow = new Date(dayMs).getDay(); // 0=Sun, 6=Sat
  const isWeekend = dow === 0 || dow === 6;
  const sod = startOfDay(dayMs);

  if (isWeekend) {
    return {
      start: sod + parseHHMM(s.overnightWeekendStart),
      end:   sod + parseHHMM(s.overnightWeekendEnd),
    };
  } else {
    // Weekday: window starts the evening before (e.g. 22:00 prev day → 06:00 today)
    return {
      start: sod - 86_400_000 + parseHHMM(s.overnightWeekdayStart),
      end:   sod               + parseHHMM(s.overnightWeekdayEnd),
    };
  }
}

function changeOverlapsWindow(c: Change, w: OvernightWindow, now: number): boolean {
  const s = c.startTime ? new Date(c.startTime).getTime() : null;
  const e = c.endTime   ? new Date(c.endTime).getTime()   : now; // still being worn
  if (!s) return false;
  return s < w.end && e > w.start;
}

// ── Streak segment helpers ────────────────────────────────────────────────────

function toDateStr(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

interface StreakSegment {
  startMs: number;
  dates: string[]; // sorted calendar dates that have at least one change
}

function computeStreakSegments(changes: Change[], breakThresholdMs: number, intervals: Interval[]): StreakSegment[] {
  const sorted = [...changes]
    .filter(c => c.startTime)
    .sort((a, b) => new Date(a.startTime!).getTime() - new Date(b.startTime!).getTime());

  if (sorted.length === 0) return [];

  const segments: StreakSegment[] = [];
  let segStart = new Date(sorted[0].startTime!).getTime();
  let prevEnd  = sorted[0].endTime ? new Date(sorted[0].endTime).getTime() : segStart;
  let dates    = new Set<string>([toDateStr(segStart)]);

  for (let i = 1; i < sorted.length; i++) {
    const c      = sorted[i];
    const cStart = new Date(c.startTime!).getTime();
    const cEnd   = c.endTime ? new Date(c.endTime).getTime() : cStart;

    if (longestUnexcused(prevEnd, cStart, intervals) >= breakThresholdMs) {
      segments.push({ startMs: segStart, dates: [...dates].sort() });
      segStart = cStart;
      dates    = new Set<string>();
    }

    dates.add(toDateStr(cStart));
    prevEnd = Math.max(prevEnd, cEnd);
  }

  segments.push({ startMs: segStart, dates: [...dates].sort() });
  return segments;
}

// ── Event computation (pure, no side effects) ─────────────────────────────────

interface Computed { events: PanelEvent[]; charges: Charge[]; credits: Credit[] }

/**
 * Work out every punishment and reward since the lookback date. Nothing is sent
 * anywhere: punishments become debt in the ledger (see ledger.ts), rewards pay it off.
 */
export function computeEvents(changes: Change[], s: Settings, now = Date.now(), iv: Interval[] = []): Computed {
  const lookback = s.lookbackStart;
  const events: PanelEvent[] = [], charges: Charge[] = [], credits: Credit[] = [];
  if (!lookback) return { events, charges, credits }; // off until a lookback date is set

  const breakThresholdMs = streakBreakMs(s);
  const breakKind = s.breakPenalty;
  const breakMs   = breakKind === "diaper" ? s.diaperDebtHours * 3_600_000 : punishmentMs(s);

  const sorted = [...changes]
    .filter(c => c.startTime)
    .sort((a, b) => new Date(b.startTime!).getTime() - new Date(a.startTime!).getTime()); // newest first

  // Build milestone windows early so break computation can check them
  const milestoneWindows: Array<{ start: number; end: number }> = [];
  if (s.milestoneEnabled) {
    const mDays    = s.milestoneDays;
    const segments = computeStreakSegments(changes, breakThresholdMs, iv);
    for (const seg of segments) {
      for (let n = mDays; n <= seg.dates.length; n += mDays) {
        const mMs = new Date(seg.dates[n - 1] + "T23:59:59").getTime();
        if (mMs >= lookback && mMs <= now) {
          milestoneWindows.push({ start: mMs, end: mMs + s.milestoneWindowHours * 3_600_000 });
        }
      }
    }
  }

  // ── 1. Streak break punishments ─────────────────────────────────────────
  if (breakMs > 0) {
    for (let i = 0; i < sorted.length - 1; i++) {
      const newer   = sorted[i];
      const older   = sorted[i + 1];
      const nStart  = new Date(newer.startTime!).getTime();
      const oEnd    = older.endTime ? new Date(older.endTime).getTime() : null;
      if (!oEnd) continue;
      const gap = nStart - oEnd;
      if (longestUnexcused(oEnd, nStart, iv) < breakThresholdMs) continue; // short, or excused
      if (oEnd < lookback) continue;
      if (isInVacation(s, oEnd)) continue;
      if (milestoneWindows.some(w => oEnd >= w.start && oEnd < w.end)) continue; // forgiven

      const description = `Streak break (${formatMs(gap)} gap)`;
      events.push({ id: `break:${oEnd}`, type: "punishment_streak_break", triggeredAt: oEnd, description, debtMs: breakMs, debtKind: breakKind });
      // The debt starts once back in padding, so a long break can't escalate before it's over
      charges.push({ id: `break:${oEnd}`, kind: breakKind, at: nStart, ms: breakMs, description });
    }

    // Ongoing gap from newest change
    if (sorted.length > 0) {
      const latest   = sorted[0];
      const latestEnd = latest.endTime ? new Date(latest.endTime).getTime() : null;
      if (latestEnd && longestUnexcused(latestEnd, now, iv) >= breakThresholdMs && latestEnd >= lookback
          && !isInVacation(s, latestEnd)
          && !milestoneWindows.some(w => latestEnd >= w.start && latestEnd < w.end)) {
        events.push({
          id: `break:${latestEnd}`,
          type: "punishment_streak_break",
          triggeredAt: latestEnd,
          description: `Streak break — ongoing (${formatMs(now - latestEnd)}); debt starts when back in padding`,
          debtMs: breakMs,
          debtKind: breakKind,
        });
      }
    }
  }

  // ── 2. Overnight events ─────────────────────────────────────────────────
  const oRewardEnabled = s.overnightRewardEnabled;
  const oPunishEnabled = s.overnightPunishmentEnabled;

  if (oRewardEnabled || oPunishEnabled) {
    const oRewardMs = s.overnightRewardHours * 3_600_000;
    const oPunishMs = s.overnightPunishmentHours * 3_600_000;
    const maxLookbackStart = Math.max(lookback, now - 90 * 86_400_000); // cap at 90 days

    let cur = new Date(startOfDay(maxLookbackStart));
    const today = new Date(startOfDay(now));

    while (cur <= today) { // today's window counts once it has ended
      const w = overnightWindowForDay(s, cur.getTime());
      if (w.end < now && w.end >= lookback) {
        const dateStr = toDateStr(cur.getTime());
        const wore    = sorted.some(c => changeOverlapsWindow(c, w, now));

        if (wore && oRewardEnabled && oRewardMs > 0) {
          events.push({
            id: `overnight-reward:${dateStr}`,
            type: "reward_overnight_wear",
            triggeredAt: w.end,
            description: `Overnight wear reward — ${dateStr}`,
            debtMs: -oRewardMs,
          });
          credits.push({ id: `overnight-reward:${dateStr}`, at: w.end, ms: oRewardMs, description: `Overnight wear reward — ${dateStr}` });
        } else if (!wore && oPunishEnabled && oPunishMs > 0 && !isInVacation(s, w.start)
                   && excusedMs(w.start, w.end, iv) < (w.end - w.start) / 2) {
          events.push({
            id: `overnight-miss:${dateStr}`,
            type: "punishment_overnight_miss",
            triggeredAt: w.end,
            description: `Overnight miss — ${dateStr}`,
            debtMs: oPunishMs,
            debtKind: "cage",
          });
          charges.push({ id: `overnight-miss:${dateStr}`, kind: "cage", at: w.end, ms: oPunishMs, description: `Overnight miss — ${dateStr}` });
        }
      }
      cur.setDate(cur.getDate() + 1);
    }
  }

  // ── 3. Consecutive streak day rewards ────────────────────────────────────
  if (s.streakRewardEnabled) {
    const rDays = s.streakRewardDays;
    const rMs   = s.streakRewardHours * 3_600_000;
    const segs  = computeStreakSegments(changes, breakThresholdMs, iv);

    for (const seg of segs) {
      for (let n = rDays; n <= seg.dates.length; n += rDays) {
        const tMs = new Date(seg.dates[n - 1] + "T23:59:59").getTime();
        if (tMs < lookback || tMs > now) continue;
        events.push({
          id: `streak-reward:${seg.startMs}:${n}`,
          type: "reward_streak_days",
          triggeredAt: tMs,
          description: `${n}-day streak reward`,
          debtMs: -rMs,
        });
        credits.push({ id: `streak-reward:${seg.startMs}:${n}`, at: tMs, ms: rMs, description: `${n}-day streak reward` });
      }
    }
  }

  // ── 4. Milestone day off + miss punishment ───────────────────────────────
  if (s.milestoneEnabled) {
    const mDays      = s.milestoneDays;
    const windowMs   = s.milestoneWindowHours * 3_600_000;
    const missPunMs  = s.milestoneMissPunishmentHours * 3_600_000;
    const segs       = computeStreakSegments(changes, breakThresholdMs, iv);

    for (const seg of segs) {
      for (let n = mDays; n <= seg.dates.length; n += mDays) {
        const mMs = new Date(seg.dates[n - 1] + "T23:59:59").getTime();
        if (mMs < lookback || mMs > now) continue;

        events.push({
          id: `milestone:${seg.startMs}:${n}`,
          type: "reward_milestone_dayoff",
          triggeredAt: mMs,
          description: `${n}-day milestone — day off available (${s.milestoneWindowHours}h window)`,
          debtMs: 0,
        });

        const windowEnd = mMs + windowMs;
        if (windowEnd > now) continue; // window hasn't closed yet

        // If no new change started during the window, it's a miss
        const usedDayOff = sorted.some(c => {
          const cs = c.startTime ? new Date(c.startTime).getTime() : null;
          return cs && cs > mMs && cs <= windowEnd;
        });

        if (!usedDayOff && missPunMs > 0) {
          events.push({
            id: `milestone-miss:${seg.startMs}:${n}`,
            type: "punishment_milestone_miss",
            triggeredAt: windowEnd,
            description: `${n}-day milestone — did not lock back up within ${s.milestoneWindowHours}h`,
            debtMs: missPunMs,
            debtKind: "cage",
          });
          charges.push({ id: `milestone-miss:${seg.startMs}:${n}`, kind: "cage", at: windowEnd, ms: missPunMs, description: `${n}-day milestone missed` });
        }
      }
    }
  }

  return { events, charges, credits };
}

export interface Status { events: PanelEvent[]; ledger: Ledger | null; intervals: Interval[] }

/** Events plus the debt ledger, everything derived from history. Shared by server and browser. */
export function computeStatus(
  changes: Change[], s: Settings, now: number, excuses: Excuse[], lockIntervals: Array<[number, number]>,
): Status {
  const intervals = allIntervals(excuses, s, changes, now);
  const { events, charges, credits } = computeEvents(changes, s, now, intervals);
  if (!s.lookbackStart) return { events, ledger: null, intervals };
  const ledger = computeLedger({ changes, settings: s, now, intervals, lockIntervals, charges, rewards: credits });
  for (const e of ledger.escalations) {
    events.push({ id: e.id, type: "punishment_debt_escalated", triggeredAt: e.at, description: "Diaper debt unpaid by the deadline", debtMs: e.ms, debtKind: "cage" });
  }
  return { events: events.sort((a, b) => b.triggeredAt - a.triggeredAt), ledger, intervals };
}

// ── Utilities ─────────────────────────────────────────────────────────────────

export function formatEventDelta(deltaMs: number, kind?: "diaper" | "cage"): string {
  if (deltaMs === 0) return "";
  const abs  = Math.abs(deltaMs);
  const h    = Math.floor(abs / 3_600_000);
  const d    = Math.floor(h / 24);
  const label = d >= 1 ? (h % 24 ? `${d}d ${h % 24}h` : `${d}d`) : `${h}h`;
  const what = kind === "cage" ? "cage debt" : kind === "diaper" ? "diaper debt" : "debt";
  return deltaMs > 0 ? `+${label} ${what}` : `-${label} debt`;
}

function formatMs(ms: number): string {
  const h = Math.floor(ms / 3_600_000);
  const d = Math.floor(h / 24);
  return d >= 1 ? `${d}d` : `${h}h`;
}
