import { chasterTokens, syncLocks } from "./chaster";
import { dsTokens, syncChanges, syncTypes } from "./dstash";
import { loadSettings } from "./settings";

// Punishments, rewards and debt are derived from this data on every request
// (src/core/events.ts computeStatus); the sync only keeps the data fresh.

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

  if (dsTokens.load()) {
    try {
      const res = await syncChanges(full);
      if (res.added) console.log(`[sync] +${res.added} changes (${res.changes.length} total)`);
      await syncTypes(res.changes);
    } catch (err) {
      errors.push((err as Error).message);
    }
  }

  // Lock sessions pay off cage debt
  if (settings.chasterEnabled && chasterTokens.load()) {
    const locks = await syncLocks();
    if (locks.error) errors.push(locks.error);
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

