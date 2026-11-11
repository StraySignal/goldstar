// Shared types used by both the server and the browser.

export type ChangeState = "DRY" | "WET" | "MESSY" | "WET_MESSY";
export type ChangePeriod = "DAY" | "NIGHT";

export interface ChangeDiaper {
  order: number;
  typeId: number;
  variantId: string | null;
  size: string | null;
  price: number | null;
}

export interface Change {
  id: number;
  startTime: string | null;
  endTime: string | null;
  tags: unknown;
  note: string | null;
  state: ChangeState | null;
  wetness: number | null;
  messyLevel: number | null;
  leak: boolean | null;
  messyOverflow: boolean | null;
  changePeriod: ChangePeriod | null;
  createdAt: string;
  updatedAt: string;
  diapers: ChangeDiaper[] | null;
}

export interface TypeRef {
  id: number;
  name: string;
  brand_code: string | null;
  category?: string;
  usage?: string;
  imageUrl?: string;
}

// Best-effort field map — Chaster's LockForWearer schema isn't fully published
export interface ChasterLock {
  _id: string;
  title: string;
  status: "locked" | "unlocked" | "deserted";
  startDate: string;       // ISO timestamp when lock started
  endDate: string | null;  // null when still active
  totalDuration: number;   // seconds; may be 0 for active locks
}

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
  /** When the server first logged it; pending events wait out the grace period from here. */
  seenAt?: number;
  lockId?: string;
  error?: string;
}

export type DurationUnit = "hours" | "days";

export interface Settings {
  displayCount: number;
  streakBreakValue: number;
  streakBreakUnit: DurationUnit;
  showLongestStreak: boolean;
  punishmentValue: number;
  punishmentUnit: DurationUnit;
  syncIntervalMinutes: number;
  chasterEnabled: boolean;
  /** Events (and Chaster time changes) only count from this moment on. null = events off. */
  lookbackStart: number | null;
  targetLockId: string | null;
  overnightWeekdayStart: string; // "HH:MM"
  overnightWeekdayEnd: string;
  overnightWeekendStart: string;
  overnightWeekendEnd: string;
  overnightRewardEnabled: boolean;
  overnightRewardHours: number;
  overnightPunishmentEnabled: boolean;
  overnightPunishmentHours: number;
  streakRewardEnabled: boolean;
  streakRewardDays: number;
  streakRewardHours: number;
  milestoneEnabled: boolean;
  milestoneDays: number;
  milestoneWindowHours: number;
  milestoneMissPunishmentHours: number;
  vacationStart: number | null;
  vacationEnd: number | null;
  /** Big bad wolf mode excuses allowed per week (local Mon-Sun). */
  wolfHoursPerWeek: number;
  /** Punishments and rewards wait this long before going to Chaster, so a break can be excused first. */
  punishmentGraceHours: number;
}

export type ExcuseReason = "daycare" | "gym" | "airing" | "wolf";

/** A stretch of time out of padding with a valid reason. */
export interface Excuse {
  id: string;
  reason: ExcuseReason;
  start: number;
  end: number;
  note?: string;
  createdAt: number;
}

/** What the public page gets from GET /api/feed. */
export interface FeedResponse {
  changes: Change[];
  syncedAt: number | null;
  types: Record<number, TypeRef | null>;
  events: PanelEvent[];
  /** null when Chaster isn't enabled/connected. */
  locks: ChasterLock[] | null;
  locksError: boolean;
  /** Excused breaks, without private notes. */
  excuses: Excuse[];
  settings: Settings;
}

export interface AdminStatus {
  dstashConnected: boolean;
  chasterConnected: boolean;
  changeCount: number;
  syncedAt: number | null;
  lastSyncError: string | null;
  dsClientId: string;
  chasterClientId: string;
}
