import type { ChasterLock } from "./types";

export function lockStartMs(lock: ChasterLock): number {
  return new Date(lock.startDate).getTime();
}

export function lockEndMs(lock: ChasterLock, now = Date.now()): number {
  return lock.endDate ? new Date(lock.endDate).getTime() : now;
}

export function lockDurationMs(lock: ChasterLock, now = Date.now()): number {
  if (lock.totalDuration && lock.totalDuration > 0) return lock.totalDuration * 1000;
  return Math.max(lockEndMs(lock, now) - lockStartMs(lock), 0);
}
