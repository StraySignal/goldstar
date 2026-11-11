import { longestUnexcused, type Interval } from "./excuses";
import type { Change, ChasterLock } from "./types";
import { lockStartMs, lockEndMs } from "./locks";

export interface InfractionInfo {
  gapStartMs: number;
  gapEndMs: number;
  gapMs: number;
  punishmentMs: number;
}

export interface PunishmentReport {
  infractions: InfractionInfo[]; // newest-first, matching feed render order
  totalOwedMs: number;
  totalServedMs: number;
  remainingMs: number;
  chasterConnected: boolean;
}

export function calculatePunishment(
  changes: Change[],
  breakThresholdMs: number,
  punishmentPerInfractionMs: number,
  locks: ChasterLock[] | null, // null = Chaster not connected
  now = Date.now(),
  intervals: Interval[] = [], // excused breaks don't count as infractions
): PunishmentReport {
  const chasterConnected = locks !== null;
  const infractions: InfractionInfo[] = [];

  // Ongoing gap at the top
  if (changes.length > 0) {
    const latest = changes[0];
    const latestEndMs = latest.endTime ? new Date(latest.endTime).getTime() : null;
    if (latestEndMs && longestUnexcused(latestEndMs, now, intervals) >= breakThresholdMs) {
      infractions.push({
        gapStartMs: latestEndMs,
        gapEndMs: now,
        gapMs: now - latestEndMs,
        punishmentMs: punishmentPerInfractionMs,
      });
    }
  }

  // Gaps between consecutive changes (newest → oldest)
  for (let i = 0; i < changes.length - 1; i++) {
    const newer = changes[i];
    const older = changes[i + 1];
    const newerStartMs = newer.startTime
      ? new Date(newer.startTime).getTime()
      : new Date(newer.createdAt).getTime();
    const olderEndMs = older.endTime ? new Date(older.endTime).getTime() : null;
    if (!olderEndMs) continue;
    const gap = newerStartMs - olderEndMs;
    if (longestUnexcused(olderEndMs, newerStartMs, intervals) >= breakThresholdMs) {
      infractions.push({
        gapStartMs: olderEndMs,
        gapEndMs: newerStartMs,
        gapMs: gap,
        punishmentMs: punishmentPerInfractionMs,
      });
    }
  }

  const totalOwedMs = infractions.length * punishmentPerInfractionMs;

  let totalServedMs = 0;
  if (chasterConnected && locks!.length > 0 && infractions.length > 0) {
    // Punishment epoch = start of the oldest infraction
    const punishmentEpoch = infractions[infractions.length - 1].gapStartMs;
    for (const lock of locks!) {
      const start = Math.max(lockStartMs(lock), punishmentEpoch);
      const end = lockEndMs(lock, now);
      if (end > start) totalServedMs += end - start;
    }
  }

  return {
    infractions,
    totalOwedMs,
    totalServedMs,
    remainingMs: Math.max(0, totalOwedMs - totalServedMs),
    chasterConnected,
  };
}
