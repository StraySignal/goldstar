import type { DurationUnit, Settings } from "./types";

export const DEFAULT_SETTINGS: Settings = {
  displayCount: 25,
  streakBreakValue: 8,
  streakBreakUnit: "hours",
  showLongestStreak: false,
  punishmentValue: 24,
  punishmentUnit: "hours",
  syncIntervalMinutes: 5,
  chasterEnabled: true,
  lookbackStart: null,
  targetLockId: null,
  overnightWeekdayStart: "22:00",
  overnightWeekdayEnd: "06:00",
  overnightWeekendStart: "01:00",
  overnightWeekendEnd: "09:00",
  overnightRewardEnabled: false,
  overnightRewardHours: 1,
  overnightPunishmentEnabled: false,
  overnightPunishmentHours: 2,
  streakRewardEnabled: false,
  streakRewardDays: 7,
  streakRewardHours: 1,
  milestoneEnabled: false,
  milestoneDays: 30,
  milestoneWindowHours: 24,
  milestoneMissPunishmentHours: 48,
  vacationStart: null,
  vacationEnd: null,
  wolfHoursPerWeek: 8,
  breakPenalty: "diaper",
  diaperDebtHours: 12,
  debtDeadlineDays: 3,
  escalationCageHours: 24,
  diaperDebtCapHours: 48,
  cageDebtCapHours: 72,
  officeWeekdays: [],
  officeSince: null,
};

// ── Coercion helpers ──────────────────────────────────────────────────────────

function num(v: unknown, fallback: number, min: number): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? parseFloat(v) : NaN;
  return Number.isFinite(n) && n >= min ? n : fallback;
}

function int(v: unknown, fallback: number, min: number): number {
  return Math.floor(num(v, fallback, min));
}

function bool(v: unknown, fallback: boolean): boolean {
  if (typeof v === "boolean") return v;
  if (v === "true") return true;
  if (v === "false") return false;
  return fallback;
}

function unit(v: unknown, fallback: DurationUnit): DurationUnit {
  return v === "days" || v === "hours" ? v : fallback;
}

function hhmm(v: unknown, fallback: string): string {
  return typeof v === "string" && /^\d{1,2}:\d{2}$/.test(v) ? v : fallback;
}

function timestamp(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? parseInt(v, 10) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/**
 * Turn anything (stored JSON, a partial update, the old localStorage export)
 * into a complete, valid Settings object. Unknown keys are dropped.
 */
export function normalizeSettings(raw: unknown): Settings {
  const r = migrateLegacyKeys(raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {});
  const d = DEFAULT_SETTINGS;
  return {
    displayCount:          int(r.displayCount, d.displayCount, 1),
    streakBreakValue:      num(r.streakBreakValue, d.streakBreakValue, 0),
    streakBreakUnit:       unit(r.streakBreakUnit, d.streakBreakUnit),
    showLongestStreak:     bool(r.showLongestStreak, d.showLongestStreak),
    punishmentValue:       num(r.punishmentValue, d.punishmentValue, 0),
    punishmentUnit:        unit(r.punishmentUnit, d.punishmentUnit),
    syncIntervalMinutes:   int(r.syncIntervalMinutes, d.syncIntervalMinutes, 1),
    chasterEnabled:        bool(r.chasterEnabled, d.chasterEnabled),
    lookbackStart:         timestamp(r.lookbackStart),
    targetLockId:          str(r.targetLockId),
    overnightWeekdayStart: hhmm(r.overnightWeekdayStart, d.overnightWeekdayStart),
    overnightWeekdayEnd:   hhmm(r.overnightWeekdayEnd, d.overnightWeekdayEnd),
    overnightWeekendStart: hhmm(r.overnightWeekendStart, d.overnightWeekendStart),
    overnightWeekendEnd:   hhmm(r.overnightWeekendEnd, d.overnightWeekendEnd),
    overnightRewardEnabled:     bool(r.overnightRewardEnabled, d.overnightRewardEnabled),
    overnightRewardHours:       num(r.overnightRewardHours, d.overnightRewardHours, 0),
    overnightPunishmentEnabled: bool(r.overnightPunishmentEnabled, d.overnightPunishmentEnabled),
    overnightPunishmentHours:   num(r.overnightPunishmentHours, d.overnightPunishmentHours, 0),
    streakRewardEnabled:   bool(r.streakRewardEnabled, d.streakRewardEnabled),
    streakRewardDays:      int(r.streakRewardDays, d.streakRewardDays, 1),
    streakRewardHours:     num(r.streakRewardHours, d.streakRewardHours, 0),
    milestoneEnabled:      bool(r.milestoneEnabled, d.milestoneEnabled),
    milestoneDays:         int(r.milestoneDays, d.milestoneDays, 1),
    milestoneWindowHours:  num(r.milestoneWindowHours, d.milestoneWindowHours, 0),
    milestoneMissPunishmentHours: num(r.milestoneMissPunishmentHours, d.milestoneMissPunishmentHours, 0),
    vacationStart:         timestamp(r.vacationStart),
    vacationEnd:           timestamp(r.vacationEnd),
    wolfHoursPerWeek:      num(r.wolfHoursPerWeek, d.wolfHoursPerWeek, 0),
    breakPenalty:          r.breakPenalty === "cage" ? "cage" : "diaper",
    diaperDebtHours:       num(r.diaperDebtHours, d.diaperDebtHours, 0),
    debtDeadlineDays:      num(r.debtDeadlineDays, d.debtDeadlineDays, 0.5),
    escalationCageHours:   num(r.escalationCageHours, d.escalationCageHours, 0),
    diaperDebtCapHours:    num(r.diaperDebtCapHours, d.diaperDebtCapHours, 0),
    cageDebtCapHours:      num(r.cageDebtCapHours, d.cageDebtCapHours, 0),
    officeWeekdays:        Array.isArray(r.officeWeekdays)
      ? [...new Set(r.officeWeekdays.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6))].sort()
      : d.officeWeekdays,
    officeSince:           typeof r.officeSince === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.officeSince) ? r.officeSince : null,
  };
}

/**
 * Older builds stored settings as localStorage strings under "dstash:<name>"
 * (and pushed that same shape to the server). Strip the prefix so they load.
 */
function migrateLegacyKeys(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) {
    const key = k.startsWith("dstash:") ? k.slice("dstash:".length) : k;
    if (!(key in out) || !k.startsWith("dstash:")) out[key] = v;
  }
  return out;
}

// ── Derived values ────────────────────────────────────────────────────────────

const HOUR = 3_600_000;

export function streakBreakMs(s: Settings): number {
  return (s.streakBreakUnit === "days" ? s.streakBreakValue * 24 : s.streakBreakValue) * HOUR;
}

export function punishmentMs(s: Settings): number {
  return (s.punishmentUnit === "days" ? s.punishmentValue * 24 : s.punishmentValue) * HOUR;
}

export function isInVacation(s: Settings, atMs: number): boolean {
  if (!s.vacationStart || !s.vacationEnd) return false;
  return atMs >= s.vacationStart && atMs <= s.vacationEnd;
}
