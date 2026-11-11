import { computeEvents, mergeEventLog, pendingEvents } from "../src/core/events";
import { loadExcuses } from "./excuses";
import type { PanelEvent } from "../src/core/types";
import { chasterTokens, syncLocks, updateLockTime } from "./chaster";
import { dsTokens, loadChanges, syncChanges, syncTypes } from "./dstash";
import { loadSettings } from "./settings";
import { readData, writeData } from "./store";

export function loadEventLog(): PanelEvent[] {
  return readData<PanelEvent[]>("events.json") ?? [];
}

export function clearEventLog(): void {
  writeData("events.json", []);
}

/** Let failed events be tried again on the next sync. */
export function retryFailedEvents(): void {
  writeData("events.json", loadEventLog().map(e => (e.error ? { ...e, error: undefined } : e)));
}

let lastError: string | null = null;
export function lastSyncError(): string | null { return lastError; }

let running: Promise<void> | null = null;

/** Run one sync. Concurrent callers share the same run. */
export function runSync(opts: { full?: boolean } = {}): Promise<void> {
  running ??= doSync(opts).finally(() => { running = null; });
  return running;
}

async function doSync({ full = false }: { full?: boolean }): Promise<void> {
  const errors: string[] = [];
  const settings = loadSettings();

  // 1. DiapStash changes + type names
  let changes = loadChanges()?.changes ?? [];
  if (dsTokens.load()) {
    try {
      const res = await syncChanges(full);
      changes = res.changes;
      if (res.added) console.log(`[sync] +${res.added} changes (${changes.length} total)`);
      await syncTypes(changes);
    } catch (err) {
      errors.push((err as Error).message);
    }
  }

  // 2. Chaster locks
  const chasterOn = settings.chasterEnabled && !!chasterTokens.load();
  if (chasterOn) {
    const locks = await syncLocks();
    if (locks.error) errors.push(locks.error);
  }

  // 3. Events: compute, merge into the log, apply pending ones to the target lock
  if (settings.lookbackStart && changes.length) {
    const now = Date.now();
    let log = mergeEventLog(loadEventLog(), computeEvents(changes, settings, now, loadExcuses()), now);
    writeData("events.json", log);

    if (chasterOn && settings.targetLockId) {
      // Events that failed once wait for a manual "retry failed" so a dead lock isn't hammered
      // Each event waits out the grace period first, so a break can still be excused
      const graceMs = settings.punishmentGraceHours * 3_600_000;
      for (const ev of pendingEvents(log, now, graceMs).filter(e => !e.error)) {
        let updated: PanelEvent;
        try {
          await updateLockTime(settings.targetLockId, Math.round(ev.deltaMs / 1000));
          updated = { ...ev, applied: true, appliedAt: Date.now(), lockId: settings.targetLockId };
        } catch (err) {
          updated = { ...ev, error: (err as Error).message };
          errors.push(updated.error!);
        }
        log = log.map(e => (e.id === ev.id ? updated : e));
        writeData("events.json", log); // save after each one so a crash can't re-apply
      }
    }
  }

  lastError = errors.length ? errors.join("; ") : null;
  if (lastError) console.warn("[sync]", lastError);
}

// ── Background loop ───────────────────────────────────────────────────────────

let timer: NodeJS.Timeout | null = null;
let generation = 0;

/** (Re)start the loop now; each cycle picks up the current interval from settings. */
export function startSyncLoop(): void {
  if (timer) clearTimeout(timer);
  const gen = ++generation;
  const tick = async () => {
    await runSync().catch(err => console.error("[sync] unexpected error:", err));
    if (gen !== generation) return; // a newer loop took over
    timer = setTimeout(tick, loadSettings().syncIntervalMinutes * 60_000);
  };
  void tick();
}
