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
