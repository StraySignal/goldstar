import { api } from "../api";
import { EXCUSE_REASONS, effectiveExcuses, type Interval } from "../core/excuses";
import { lockEndMs, lockStartMs } from "../core/locks";
import { calculatePunishment } from "../core/punishment";
import { punishmentMs, streakBreakMs } from "../core/settings";
import { calculateStreaks, formatStreakDuration } from "../core/streak";
import type { Change, ChasterLock, FeedResponse, Settings } from "../core/types";
import { renderFeed } from "../feed";
import { escapeHtml, formatLockDate, formatMs } from "../util";

const REFRESH_MS = 60_000;
let refreshTimer: ReturnType<typeof setInterval> | null = null;

export function stopPublicRefresh() {
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = null;
}

export function renderPublic(app: HTMLElement) {
  app.innerHTML = `
    <header class="topbar">
      <h1>Recent changes</h1>
      <a href="/admin" class="admin-link" aria-label="Admin" title="Admin">⚙️</a>
    </header>
    <div id="streak-banner"></div>
    <div id="punishment-banner"></div>
    <div class="status" id="status"></div>
    <div class="feed-wrap">
      <div id="feed"></div>
      <div id="lock-timeline"></div>
    </div>
  `;
  void loadFeed();
  stopPublicRefresh();
  // The server does the syncing; the page just re-reads its cache
  refreshTimer = setInterval(() => void loadFeed(), REFRESH_MS);
}

async function loadFeed() {
  const status = document.getElementById("status");
  const feed   = document.getElementById("feed");
  if (!status || !feed) return;

  let data: FeedResponse;
  try {
    data = await api.feed();
  } catch {
    status.textContent = "";
    feed.innerHTML = `<div class="not-setup"><p>No data available yet — check back soon.</p></div>`;
    return;
  }

  const { changes, settings } = data;
  const intervals = effectiveExcuses(data.excuses ?? [], settings.wolfHoursPerWeek);
  if (changes.length === 0 && !data.syncedAt) {
    status.textContent = "";
    feed.innerHTML = `
      <div class="not-setup">
        <p>This panel hasn't been set up yet.</p>
        <p>Visit <a href="/admin">/admin</a> to connect your DiapStash account.</p>
      </div>
    `;
    return;
  }

  const shown    = changes.slice(0, settings.displayCount);
  const syncedAt = data.syncedAt
    ? new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(new Date(data.syncedAt))
    : "never";
  status.textContent = `${shown.length} of ${changes.length} changes · synced ${syncedAt}`;

  renderStreakBanner(changes, settings, intervals);
  renderPunishmentBanner(changes, settings, intervals);
  renderLockTimeline(settings, data.locks, data.locksError);

  const oldestShownMs = shown.length && shown[shown.length - 1].startTime
    ? new Date(shown[shown.length - 1].startTime!).getTime()
    : 0;
  renderFeed(feed, shown, {
    punishmentPerInfractionMs: punishmentMs(settings) > 0 ? punishmentMs(settings) : undefined,
    countFrom:                 settings.lookbackStart,
    streakBreakThresholdMs:    streakBreakMs(settings),
    events:                    data.events.filter(e => e.triggeredAt >= oldestShownMs - 7 * 86_400_000),
    types:                     data.types,
    intervals,
  });
}

// ── Streak banner ─────────────────────────────────────────────────────────────

function renderStreakBanner(changes: Change[], settings: Settings, intervals: Interval[]) {
  const banner = document.getElementById("streak-banner");
  if (!banner) return;

  const info = calculateStreaks(changes, streakBreakMs(settings), Date.now(), intervals);
  const breakNote = info.onBreak
    ? `<span class="streak-divider">|</span><span class="streak-item">${EXCUSE_REASONS[info.onBreak].emoji} ${EXCUSE_REASONS[info.onBreak].label}, streak paused</span>`
    : "";

  if (!info.isActive && info.currentMs === 0) {
    banner.innerHTML = `
      <div class="streak-banner streak-banner--inactive">
        <span class="streak-item">😴 Not currently wearing</span>
      </div>
    `;
    return;
  }

  banner.innerHTML = `
    <div class="streak-banner">
      <span class="streak-item streak-item--current">
        🔥 <strong>${formatStreakDuration(info.currentMs, info.currentDays)}</strong>
        <span class="streak-sub">current streak</span>
      </span>
      ${settings.showLongestStreak ? `
      <span class="streak-divider">|</span>
      <span class="streak-item streak-item--longest">
        🏆 <strong>${formatStreakDuration(info.longestMs, info.longestDays)}</strong>
        <span class="streak-sub">longest</span>
      </span>` : ""}
      ${breakNote}
    </div>
  `;
}

// ── Punishment banner ─────────────────────────────────────────────────────────

// Only breaks since the lookback date count (fresh start); with no lookback set,
// nothing is owed. Chaster enforces its own time, so this only reports Goldstar's tally.
function renderPunishmentBanner(changes: Change[], settings: Settings, intervals: Interval[]) {
  const banner = document.getElementById("punishment-banner");
  if (!banner) return;

  const perBreak = punishmentMs(settings);
  const since = settings.lookbackStart;
  if (perBreak <= 0 || !since) { banner.innerHTML = ""; return; }

  const report = calculatePunishment(changes, streakBreakMs(settings), perBreak, null, Date.now(), intervals);
  const counted = report.infractions.filter(i => i.gapStartMs >= since);
  if (counted.length === 0) { banner.innerHTML = ""; return; }

  const sinceStr = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(new Date(since));
  banner.innerHTML = `
    <div class="punishment-banner">
      <span class="punishment-icon">⚠️</span>
      <div class="punishment-body">
        <strong>${counted.length} break${counted.length === 1 ? "" : "s"}</strong> since ${sinceStr}
        <span class="punishment-served">${formatMs(counted.length * perBreak)} of punishment</span>
      </div>
    </div>
  `;
}

// ── Lock timeline (right side) ────────────────────────────────────────────────

function renderLockTimeline(settings: Settings, locks: ChasterLock[] | null, locksError: boolean) {
  const container = document.getElementById("lock-timeline");
  if (!container) return;

  if (!settings.chasterEnabled || !locks) {
    container.innerHTML = locksError
      ? `<div class="lock-tl-empty muted">⚠ Could not load Chaster locks.</div>`
      : "";
    return;
  }

  if (locks.length === 0) {
    container.innerHTML = `<div class="lock-tl-empty">🔓 No lock sessions</div>`;
    return;
  }

  const timeline = document.createElement("div");
  timeline.className = "lock-timeline";

  for (const lock of locks) {
    const active = lock.status === "locked";
    const item = document.createElement("div");
    item.className = "lock-tl-item";
    item.innerHTML = `
      <span class="lock-tl-dot${active ? " lock-tl-dot--active" : ""}"></span>
      <article class="lock-card${active ? " lock-card--active" : ""}">
        <div class="lock-card-head">
          <span class="lock-icon">${active ? "🔒" : "🔓"}</span>
          <span class="lock-title">${escapeHtml(lock.title || "Lock session")}</span>
          ${active ? `<span class="lock-badge">Active</span>` : ""}
        </div>
        <div class="lock-card-meta">
          <span class="lock-date">${formatLockDate(new Date(lock.startDate))}</span>
          <span class="lock-dur">${formatMs(lockEndMs(lock) - lockStartMs(lock))}${active ? " and counting" : ""}</span>
        </div>
      </article>
    `;
    timeline.appendChild(item);
  }

  container.replaceChildren(timeline);
}
