const DISPLAY_COUNT_KEY = "dstash:displayCount";
const DEFAULT_DISPLAY_COUNT = 25;

const STREAK_BREAK_VALUE_KEY = "dstash:streakBreakValue";
const STREAK_BREAK_UNIT_KEY = "dstash:streakBreakUnit";
const DEFAULT_STREAK_BREAK_VALUE = 8;
const DEFAULT_STREAK_BREAK_UNIT: StreakBreakUnit = "hours";

const SHOW_LONGEST_STREAK_KEY = "dstash:showLongestStreak";

export type StreakBreakUnit = "hours" | "days";

export function getDisplayCount(): number {
  const raw = localStorage.getItem(DISPLAY_COUNT_KEY);
  if (!raw) return DEFAULT_DISPLAY_COUNT;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_DISPLAY_COUNT;
}

export function setDisplayCount(n: number): void {
  localStorage.setItem(DISPLAY_COUNT_KEY, String(n));
}

export function getStreakBreakValue(): number {
  const raw = localStorage.getItem(STREAK_BREAK_VALUE_KEY);
  if (!raw) return DEFAULT_STREAK_BREAK_VALUE;
  const n = parseFloat(raw);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_STREAK_BREAK_VALUE;
}

export function getStreakBreakUnit(): StreakBreakUnit {
  const raw = localStorage.getItem(STREAK_BREAK_UNIT_KEY);
  return raw === "days" ? "days" : DEFAULT_STREAK_BREAK_UNIT;
}

export function setStreakBreak(value: number, unit: StreakBreakUnit): void {
  localStorage.setItem(STREAK_BREAK_VALUE_KEY, String(value));
  localStorage.setItem(STREAK_BREAK_UNIT_KEY, unit);
}

export function getStreakBreakHours(): number {
  const value = getStreakBreakValue();
  const unit = getStreakBreakUnit();
  return unit === "days" ? value * 24 : value;
}

const PUNISHMENT_VALUE_KEY = "dstash:punishmentValue";
const PUNISHMENT_UNIT_KEY = "dstash:punishmentUnit";
const DEFAULT_PUNISHMENT_VALUE = 24;
const DEFAULT_PUNISHMENT_UNIT: StreakBreakUnit = "hours";

export function getPunishmentValue(): number {
  const raw = localStorage.getItem(PUNISHMENT_VALUE_KEY);
  if (!raw) return DEFAULT_PUNISHMENT_VALUE;
  const n = parseFloat(raw);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_PUNISHMENT_VALUE;
}

export function getPunishmentUnit(): StreakBreakUnit {
  const raw = localStorage.getItem(PUNISHMENT_UNIT_KEY);
  return raw === "days" ? "days" : DEFAULT_PUNISHMENT_UNIT;
}

export function setPunishment(value: number, unit: StreakBreakUnit): void {
  localStorage.setItem(PUNISHMENT_VALUE_KEY, String(value));
  localStorage.setItem(PUNISHMENT_UNIT_KEY, unit);
}

export function getPunishmentMs(): number {
  const value = getPunishmentValue();
  const unit = getPunishmentUnit();
  return (unit === "days" ? value * 24 : value) * 3_600_000;
}

export function getShowLongestStreak(): boolean {
  return localStorage.getItem(SHOW_LONGEST_STREAK_KEY) === "true";
}

export function setShowLongestStreak(v: boolean): void {
  localStorage.setItem(SHOW_LONGEST_STREAK_KEY, String(v));
}

const SYNC_INTERVAL_KEY = "dstash:syncIntervalMinutes";
const DEFAULT_SYNC_INTERVAL = 5;

export function getSyncIntervalMinutes(): number {
  const raw = localStorage.getItem(SYNC_INTERVAL_KEY);
  if (!raw) return DEFAULT_SYNC_INTERVAL;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n >= 1 ? n : DEFAULT_SYNC_INTERVAL;
}

export function setSyncIntervalMinutes(n: number): void {
  localStorage.setItem(SYNC_INTERVAL_KEY, String(n));
}

// ── Chaster integration toggle ────────────────────────────────────────────────

const CHASTER_ENABLED_KEY = "dstash:chasterEnabled";

export function getChasterEnabled(): boolean {
  const v = localStorage.getItem(CHASTER_ENABLED_KEY);
  return v !== "false";
}
export function setChasterEnabled(v: boolean): void {
  localStorage.setItem(CHASTER_ENABLED_KEY, String(v));
}

// ── Lookback / tracking start date ────────────────────────────────────────────

const LOOKBACK_START_KEY = "dstash:lookbackStart";

export function getLookbackStart(): number | null {
  const v = localStorage.getItem(LOOKBACK_START_KEY);
  const n = v ? parseInt(v, 10) : null;
  return n && Number.isFinite(n) ? n : null;
}
export function setLookbackStart(ms: number): void {
  localStorage.setItem(LOOKBACK_START_KEY, String(ms));
}
export function clearLookbackStart(): void {
  localStorage.removeItem(LOOKBACK_START_KEY);
}

// ── Target Chaster lock ───────────────────────────────────────────────────────

const TARGET_LOCK_ID_KEY = "dstash:targetLockId";

export function getTargetLockId(): string | null {
  return localStorage.getItem(TARGET_LOCK_ID_KEY);
}
export function setTargetLockId(id: string): void {
  localStorage.setItem(TARGET_LOCK_ID_KEY, id);
}
export function clearTargetLockId(): void {
  localStorage.removeItem(TARGET_LOCK_ID_KEY);
}

// ── Overnight windows ─────────────────────────────────────────────────────────

const OVERNIGHT_WEEKDAY_START_KEY = "dstash:overnightWeekdayStart";
const OVERNIGHT_WEEKDAY_END_KEY   = "dstash:overnightWeekdayEnd";
const OVERNIGHT_WEEKEND_START_KEY = "dstash:overnightWeekendStart";
const OVERNIGHT_WEEKEND_END_KEY   = "dstash:overnightWeekendEnd";

export function getOvernightWeekdayStart(): string { return localStorage.getItem(OVERNIGHT_WEEKDAY_START_KEY) ?? "22:00"; }
export function getOvernightWeekdayEnd():   string { return localStorage.getItem(OVERNIGHT_WEEKDAY_END_KEY)   ?? "06:00"; }
export function getOvernightWeekendStart(): string { return localStorage.getItem(OVERNIGHT_WEEKEND_START_KEY) ?? "01:00"; }
export function getOvernightWeekendEnd():   string { return localStorage.getItem(OVERNIGHT_WEEKEND_END_KEY)   ?? "09:00"; }
export function setOvernightWeekdayStart(v: string): void { localStorage.setItem(OVERNIGHT_WEEKDAY_START_KEY, v); }
export function setOvernightWeekdayEnd(v: string):   void { localStorage.setItem(OVERNIGHT_WEEKDAY_END_KEY, v); }
export function setOvernightWeekendStart(v: string): void { localStorage.setItem(OVERNIGHT_WEEKEND_START_KEY, v); }
export function setOvernightWeekendEnd(v: string):   void { localStorage.setItem(OVERNIGHT_WEEKEND_END_KEY, v); }

// ── Overnight reward ──────────────────────────────────────────────────────────

const OVERNIGHT_REWARD_ENABLED_KEY = "dstash:overnightRewardEnabled";
const OVERNIGHT_REWARD_HOURS_KEY   = "dstash:overnightRewardHours";

export function getOvernightRewardEnabled(): boolean { return localStorage.getItem(OVERNIGHT_REWARD_ENABLED_KEY) === "true"; }
export function setOvernightRewardEnabled(v: boolean): void { localStorage.setItem(OVERNIGHT_REWARD_ENABLED_KEY, String(v)); }
export function getOvernightRewardHours(): number {
  const n = parseFloat(localStorage.getItem(OVERNIGHT_REWARD_HOURS_KEY) ?? "");
  return Number.isFinite(n) && n >= 0 ? n : 1;
}
export function setOvernightRewardHours(n: number): void { localStorage.setItem(OVERNIGHT_REWARD_HOURS_KEY, String(n)); }

// ── Overnight punishment ──────────────────────────────────────────────────────

const OVERNIGHT_PUNISHMENT_ENABLED_KEY = "dstash:overnightPunishmentEnabled";
const OVERNIGHT_PUNISHMENT_HOURS_KEY   = "dstash:overnightPunishmentHours";

export function getOvernightPunishmentEnabled(): boolean { return localStorage.getItem(OVERNIGHT_PUNISHMENT_ENABLED_KEY) === "true"; }
export function setOvernightPunishmentEnabled(v: boolean): void { localStorage.setItem(OVERNIGHT_PUNISHMENT_ENABLED_KEY, String(v)); }
export function getOvernightPunishmentHours(): number {
  const n = parseFloat(localStorage.getItem(OVERNIGHT_PUNISHMENT_HOURS_KEY) ?? "");
  return Number.isFinite(n) && n >= 0 ? n : 2;
}
export function setOvernightPunishmentHours(n: number): void { localStorage.setItem(OVERNIGHT_PUNISHMENT_HOURS_KEY, String(n)); }

// ── Consecutive streak day reward ─────────────────────────────────────────────

const STREAK_REWARD_ENABLED_KEY = "dstash:streakRewardEnabled";
const STREAK_REWARD_DAYS_KEY    = "dstash:streakRewardDays";
const STREAK_REWARD_HOURS_KEY   = "dstash:streakRewardHours";

export function getStreakRewardEnabled(): boolean { return localStorage.getItem(STREAK_REWARD_ENABLED_KEY) === "true"; }
export function setStreakRewardEnabled(v: boolean): void { localStorage.setItem(STREAK_REWARD_ENABLED_KEY, String(v)); }
export function getStreakRewardDays(): number {
  const n = parseInt(localStorage.getItem(STREAK_REWARD_DAYS_KEY) ?? "", 10);
  return Number.isFinite(n) && n >= 1 ? n : 7;
}
export function setStreakRewardDays(n: number): void { localStorage.setItem(STREAK_REWARD_DAYS_KEY, String(n)); }
export function getStreakRewardHours(): number {
  const n = parseFloat(localStorage.getItem(STREAK_REWARD_HOURS_KEY) ?? "");
  return Number.isFinite(n) && n >= 0 ? n : 1;
}
export function setStreakRewardHours(n: number): void { localStorage.setItem(STREAK_REWARD_HOURS_KEY, String(n)); }

// ── Milestone day off ─────────────────────────────────────────────────────────

const MILESTONE_ENABLED_KEY               = "dstash:milestoneEnabled";
const MILESTONE_DAYS_KEY                  = "dstash:milestoneDays";
const MILESTONE_WINDOW_HOURS_KEY          = "dstash:milestoneWindowHours";
const MILESTONE_MISS_PUNISHMENT_HOURS_KEY = "dstash:milestoneMissPunishmentHours";

export function getMilestoneEnabled(): boolean { return localStorage.getItem(MILESTONE_ENABLED_KEY) === "true"; }
export function setMilestoneEnabled(v: boolean): void { localStorage.setItem(MILESTONE_ENABLED_KEY, String(v)); }
export function getMilestoneDays(): number {
  const n = parseInt(localStorage.getItem(MILESTONE_DAYS_KEY) ?? "", 10);
  return Number.isFinite(n) && n >= 1 ? n : 30;
}
export function setMilestoneDays(n: number): void { localStorage.setItem(MILESTONE_DAYS_KEY, String(n)); }
export function getMilestoneWindowHours(): number {
  const n = parseFloat(localStorage.getItem(MILESTONE_WINDOW_HOURS_KEY) ?? "");
  return Number.isFinite(n) && n >= 0 ? n : 24;
}
export function setMilestoneWindowHours(n: number): void { localStorage.setItem(MILESTONE_WINDOW_HOURS_KEY, String(n)); }
export function getMilestoneMissPunishmentHours(): number {
  const n = parseFloat(localStorage.getItem(MILESTONE_MISS_PUNISHMENT_HOURS_KEY) ?? "");
  return Number.isFinite(n) && n >= 0 ? n : 48;
}
export function setMilestoneMissPunishmentHours(n: number): void { localStorage.setItem(MILESTONE_MISS_PUNISHMENT_HOURS_KEY, String(n)); }

// ── Vacation mode ─────────────────────────────────────────────────────────────

const VACATION_START_KEY = "dstash:vacationStart";
const VACATION_END_KEY   = "dstash:vacationEnd";

export function getVacationStart(): number | null {
  const n = parseInt(localStorage.getItem(VACATION_START_KEY) ?? "", 10);
  return Number.isFinite(n) ? n : null;
}
export function getVacationEnd(): number | null {
  const n = parseInt(localStorage.getItem(VACATION_END_KEY) ?? "", 10);
  return Number.isFinite(n) ? n : null;
}
export function setVacation(start: number, end: number): void {
  localStorage.setItem(VACATION_START_KEY, String(start));
  localStorage.setItem(VACATION_END_KEY, String(end));
}
export function clearVacation(): void {
  localStorage.removeItem(VACATION_START_KEY);
  localStorage.removeItem(VACATION_END_KEY);
}
export function isInVacation(atMs = Date.now()): boolean {
  const start = getVacationStart();
  const end   = getVacationEnd();
  if (!start || !end) return false;
  return atMs >= start && atMs <= end;
}

// ── Settings export / import (for server-side persistence) ────────────────────

const ALL_SETTINGS_KEYS = [
  DISPLAY_COUNT_KEY, STREAK_BREAK_VALUE_KEY, STREAK_BREAK_UNIT_KEY,
  SHOW_LONGEST_STREAK_KEY, SYNC_INTERVAL_KEY, CHASTER_ENABLED_KEY,
  LOOKBACK_START_KEY, TARGET_LOCK_ID_KEY,
  OVERNIGHT_WEEKDAY_START_KEY, OVERNIGHT_WEEKDAY_END_KEY,
  OVERNIGHT_WEEKEND_START_KEY, OVERNIGHT_WEEKEND_END_KEY,
  OVERNIGHT_REWARD_ENABLED_KEY, OVERNIGHT_REWARD_HOURS_KEY,
  OVERNIGHT_PUNISHMENT_ENABLED_KEY, OVERNIGHT_PUNISHMENT_HOURS_KEY,
  STREAK_REWARD_ENABLED_KEY, STREAK_REWARD_DAYS_KEY, STREAK_REWARD_HOURS_KEY,
  MILESTONE_ENABLED_KEY, MILESTONE_DAYS_KEY, MILESTONE_WINDOW_HOURS_KEY,
  MILESTONE_MISS_PUNISHMENT_HOURS_KEY, VACATION_START_KEY, VACATION_END_KEY,
];

export function exportSettings(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of ALL_SETTINGS_KEYS) {
    const val = localStorage.getItem(key);
    if (val !== null) out[key] = val;
  }
  return out;
}

export function importSettings(data: Record<string, string>): void {
  for (const key of ALL_SETTINGS_KEYS) {
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      localStorage.setItem(key, data[key]);
    }
  }
}
