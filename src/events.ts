import type { Change } from "./api";
import {
  getLookbackStart,
  getStreakBreakHours, getPunishmentMs,
  getOvernightWeekdayStart, getOvernightWeekdayEnd,
  getOvernightWeekendStart, getOvernightWeekendEnd,
  getOvernightRewardEnabled, getOvernightRewardHours,
  getOvernightPunishmentEnabled, getOvernightPunishmentHours,
  getStreakRewardEnabled, getStreakRewardDays, getStreakRewardHours,
  getMilestoneEnabled, getMilestoneDays, getMilestoneWindowHours,
  getMilestoneMissPunishmentHours,
  isInVacation,
  getTargetLockId, setTargetLockId,
} from "./settings";
import { createDstashLock, updateLockTime } from "./chaster";

// ── Types ─────────────────────────────────────────────────────────────────────

export type EventType =
  | "punishment_streak_break"
  | "punishment_overnight_miss"
  | "punishment_milestone_miss"
  | "reward_streak_days"
  | "reward_overnight_wear"
  | "reward_milestone_dayoff";

export interface PanelEvent {
  id: string;
  type: EventType;
  triggeredAt: number;
  description: string;
  /** Positive = add time to lock, negative = remove time. 0 = informational only. */
  deltaMs: number;
  applied: boolean;
  appliedAt?: number;
  lockId?: string;
  error?: string;
}

// ── Event log storage ─────────────────────────────────────────────────────────

const EVENT_LOG_KEY = "dstash:events";

export function loadEventLog(): PanelEvent[] {
  try {
    const raw = localStorage.getItem(EVENT_LOG_KEY);
    return raw ? (JSON.parse(raw) as PanelEvent[]) : [];
  } catch {
    return [];
  }
}

export function saveEventLog(events: PanelEvent[]): void {
  localStorage.setItem(EVENT_LOG_KEY, JSON.stringify(events));
}

export function clearEventLog(): void {
  localStorage.removeItem(EVENT_LOG_KEY);
}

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

function overnightWindowForDay(dayMs: number): OvernightWindow {
  const dow = new Date(dayMs).getDay(); // 0=Sun, 6=Sat
  const isWeekend = dow === 0 || dow === 6;
  const sod = startOfDay(dayMs);

  if (isWeekend) {
    return {
      start: sod + parseHHMM(getOvernightWeekendStart()),
      end:   sod + parseHHMM(getOvernightWeekendEnd()),
    };
  } else {
    // Weekday: window starts the evening before (e.g. 22:00 prev day → 06:00 today)
    return {
      start: sod - 86_400_000 + parseHHMM(getOvernightWeekdayStart()),
      end:   sod               + parseHHMM(getOvernightWeekdayEnd()),
    };
  }
}

function changeOverlapsWindow(c: Change, w: OvernightWindow): boolean {
  const s = c.startTime ? new Date(c.startTime).getTime() : null;
  const e = c.endTime   ? new Date(c.endTime).getTime()   : null;
  if (!s || !e) return false;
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

function computeStreakSegments(changes: Change[], breakThresholdMs: number): StreakSegment[] {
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

    if (cStart - prevEnd >= breakThresholdMs) {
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

export function computeEvents(changes: Change[]): PanelEvent[] {
  const lookback = getLookbackStart();
  if (!lookback) return []; // events disabled until user sets a lookback date

  const events: PanelEvent[] = [];
  const now              = Date.now();
  const breakThresholdMs = getStreakBreakHours() * 3_600_000;

  const sorted = [...changes]
    .filter(c => c.startTime)
    .sort((a, b) => new Date(b.startTime!).getTime() - new Date(a.startTime!).getTime()); // newest first

  // Build milestone windows early so break computation can check them
  const milestoneWindows: Array<{ start: number; end: number }> = [];
  if (getMilestoneEnabled()) {
    const mDays    = getMilestoneDays();
    const segments = computeStreakSegments(changes, breakThresholdMs);
    for (const seg of segments) {
      for (let n = mDays; n <= seg.dates.length; n += mDays) {
        const mMs = new Date(seg.dates[n - 1] + "T23:59:59").getTime();
        if (mMs >= lookback && mMs <= now) {
          milestoneWindows.push({ start: mMs, end: mMs + getMilestoneWindowHours() * 3_600_000 });
        }
      }
    }
  }

  // ── 1. Streak break punishments ─────────────────────────────────────────
  const punMs = getPunishmentMs();
  if (punMs > 0) {
    for (let i = 0; i < sorted.length - 1; i++) {
      const newer   = sorted[i];
      const older   = sorted[i + 1];
      const nStart  = new Date(newer.startTime!).getTime();
      const oEnd    = older.endTime ? new Date(older.endTime).getTime() : null;
      if (!oEnd) continue;
      const gap = nStart - oEnd;
      if (gap < breakThresholdMs) continue;
      if (oEnd < lookback) continue;
      if (isInVacation(oEnd)) continue;
      if (milestoneWindows.some(w => oEnd >= w.start && oEnd < w.end)) continue; // forgiven

      events.push({
        id: `break:${oEnd}`,
        type: "punishment_streak_break",
        triggeredAt: oEnd,
        description: `Streak break (${formatMs(gap)} gap)`,
        deltaMs: punMs,
        applied: false,
      });
    }

    // Ongoing gap from newest change
    if (sorted.length > 0) {
      const latest   = sorted[0];
      const latestEnd = latest.endTime ? new Date(latest.endTime).getTime() : null;
      if (latestEnd && now - latestEnd >= breakThresholdMs && latestEnd >= lookback
          && !isInVacation(latestEnd)
          && !milestoneWindows.some(w => latestEnd >= w.start && latestEnd < w.end)) {
        events.push({
          id: `break:${latestEnd}`,
          type: "punishment_streak_break",
          triggeredAt: latestEnd,
          description: `Streak break — ongoing (${formatMs(now - latestEnd)})`,
          deltaMs: punMs,
          applied: false,
        });
      }
    }
  }

  // ── 2. Overnight events ─────────────────────────────────────────────────
  const oRewardEnabled = getOvernightRewardEnabled();
  const oPunishEnabled = getOvernightPunishmentEnabled();

  if (oRewardEnabled || oPunishEnabled) {
    const oRewardMs = getOvernightRewardHours() * 3_600_000;
    const oPunishMs = getOvernightPunishmentHours() * 3_600_000;
    const maxLookbackStart = Math.max(lookback, now - 90 * 86_400_000); // cap at 90 days

    let cur = new Date(startOfDay(maxLookbackStart));
    const today = new Date(startOfDay(now));

    while (cur < today) {
      const w = overnightWindowForDay(cur.getTime());
      if (w.end < now && w.end >= lookback) {
        const dateStr = toDateStr(cur.getTime());
        const wore    = sorted.some(c => changeOverlapsWindow(c, w));

        if (wore && oRewardEnabled && oRewardMs > 0) {
          events.push({
            id: `overnight-reward:${dateStr}`,
            type: "reward_overnight_wear",
            triggeredAt: w.end,
            description: `Overnight wear reward — ${dateStr}`,
            deltaMs: -oRewardMs,
            applied: false,
          });
        } else if (!wore && oPunishEnabled && oPunishMs > 0 && !isInVacation(w.start)) {
          events.push({
            id: `overnight-miss:${dateStr}`,
            type: "punishment_overnight_miss",
            triggeredAt: w.end,
            description: `Overnight miss — ${dateStr}`,
            deltaMs: oPunishMs,
            applied: false,
          });
        }
      }
      cur.setDate(cur.getDate() + 1);
    }
  }

  // ── 3. Consecutive streak day rewards ────────────────────────────────────
  if (getStreakRewardEnabled()) {
    const rDays = getStreakRewardDays();
    const rMs   = getStreakRewardHours() * 3_600_000;
    const segs  = computeStreakSegments(changes, breakThresholdMs);

    for (const seg of segs) {
      for (let n = rDays; n <= seg.dates.length; n += rDays) {
        const tMs = new Date(seg.dates[n - 1] + "T23:59:59").getTime();
        if (tMs < lookback || tMs > now) continue;
        events.push({
          id: `streak-reward:${seg.startMs}:${n}`,
          type: "reward_streak_days",
          triggeredAt: tMs,
          description: `${n}-day streak reward`,
          deltaMs: -rMs,
          applied: false,
        });
      }
    }
  }

  // ── 4. Milestone day off + miss punishment ───────────────────────────────
  if (getMilestoneEnabled()) {
    const mDays      = getMilestoneDays();
    const windowMs   = getMilestoneWindowHours() * 3_600_000;
    const missPunMs  = getMilestoneMissPunishmentHours() * 3_600_000;
    const segs       = computeStreakSegments(changes, breakThresholdMs);

    for (const seg of segs) {
      for (let n = mDays; n <= seg.dates.length; n += mDays) {
        const mMs = new Date(seg.dates[n - 1] + "T23:59:59").getTime();
        if (mMs < lookback || mMs > now) continue;

        events.push({
          id: `milestone:${seg.startMs}:${n}`,
          type: "reward_milestone_dayoff",
          triggeredAt: mMs,
          description: `${n}-day milestone — day off available (${getMilestoneWindowHours()}h window)`,
          deltaMs: 0,
          applied: true, // informational, no lock action
          appliedAt: mMs,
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
            description: `${n}-day milestone — did not lock back up within ${getMilestoneWindowHours()}h`,
            deltaMs: missPunMs,
            applied: false,
          });
        }
      }
    }
  }

  return events;
}

// ── Apply events to Chaster ───────────────────────────────────────────────────

export async function syncEvents(changes: Change[]): Promise<void> {
  if (!getLookbackStart()) return;

  const computed  = computeEvents(changes);
  const log       = loadEventLog();
  const logById   = new Map(log.map(e => [e.id, e]));

  // Merge new computed events into the log (never overwrite already-applied entries)
  const merged = [...log];
  for (const ev of computed) {
    if (!logById.has(ev.id)) {
      merged.push(ev);
      logById.set(ev.id, ev);
    }
  }

  const pending = merged.filter(e => !e.applied && e.deltaMs !== 0);
  if (pending.length === 0) {
    saveEventLog(merged);
    return;
  }

  // Resolve target lock
  let lockId = getTargetLockId();
  if (!lockId) {
    try {
      lockId = await createDstashLock();
      setTargetLockId(lockId);
    } catch (err) {
      console.error("Failed to create Chaster lock:", err);
      saveEventLog(merged);
      return;
    }
  }

  for (const ev of pending) {
    const idx = merged.findIndex(e => e.id === ev.id);
    if (idx === -1) continue;
    try {
      await updateLockTime(lockId, Math.round(ev.deltaMs / 1000));
      merged[idx] = { ...ev, applied: true, appliedAt: Date.now(), lockId };
    } catch (err) {
      merged[idx] = { ...ev, error: String(err) };
    }
  }

  saveEventLog(merged);
}

// ── Utilities ─────────────────────────────────────────────────────────────────

export function formatEventDelta(deltaMs: number): string {
  if (deltaMs === 0) return "";
  const abs  = Math.abs(deltaMs);
  const h    = Math.floor(abs / 3_600_000);
  const d    = Math.floor(h / 24);
  const label = d >= 1 ? (h % 24 ? `${d}d ${h % 24}h` : `${d}d`) : `${h}h`;
  return deltaMs > 0 ? `+${label} to lock` : `-${label} from lock`;
}

function formatMs(ms: number): string {
  const h = Math.floor(ms / 3_600_000);
  const d = Math.floor(h / 24);
  return d >= 1 ? `${d}d` : `${h}h`;
}
