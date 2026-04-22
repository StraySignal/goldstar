import { AuthRequiredError, fetchAllChanges, fetchServerFeed, getCachedChanges, clearChangeCache, getChangeCacheSyncedAt } from "./api";
import { clearTokens, handleCallback, loadTokens, startLogin } from "./oauth";
import { renderFeed } from "./feed";
import {
  getDisplayCount, setDisplayCount,
  getStreakBreakHours,
  getStreakBreakValue, getStreakBreakUnit, setStreakBreak,
  getPunishmentValue, getPunishmentUnit, setPunishment, getPunishmentMs,
  getShowLongestStreak, setShowLongestStreak,
  getSyncIntervalMinutes, setSyncIntervalMinutes,
  getChasterEnabled, setChasterEnabled,
  getLookbackStart, setLookbackStart, clearLookbackStart,
  getTargetLockId, setTargetLockId, clearTargetLockId,
  getOvernightWeekdayStart, getOvernightWeekdayEnd, setOvernightWeekdayStart, setOvernightWeekdayEnd,
  getOvernightWeekendStart, getOvernightWeekendEnd, setOvernightWeekendStart, setOvernightWeekendEnd,
  getOvernightRewardEnabled, setOvernightRewardEnabled, getOvernightRewardHours, setOvernightRewardHours,
  getOvernightPunishmentEnabled, setOvernightPunishmentEnabled,
  getOvernightPunishmentHours, setOvernightPunishmentHours,
  getStreakRewardEnabled, setStreakRewardEnabled, getStreakRewardDays, setStreakRewardDays,
  getStreakRewardHours, setStreakRewardHours,
  getMilestoneEnabled, setMilestoneEnabled, getMilestoneDays, setMilestoneDays,
  getMilestoneWindowHours, setMilestoneWindowHours,
  getMilestoneMissPunishmentHours, setMilestoneMissPunishmentHours,
  getVacationStart, getVacationEnd, setVacation, clearVacation, isInVacation,
  exportSettings, importSettings,
} from "./settings";
import { calculateStreaks, formatStreakDuration } from "./streak";
import {
  loadChasterTokens, clearChasterTokens,
  startChasterLogin, handleChasterCallback,
  fetchAllLocks, createDstashLock, lockStartMs, lockEndMs,
  type ChasterLock,
} from "./chaster";
import { calculatePunishment } from "./punishment";
import { syncEvents, loadEventLog, clearEventLog, formatEventDelta } from "./events";

const app = document.getElementById("app")!;

// ── Background sync timer ─────────────────────────────────────────────────────

let syncTimer: ReturnType<typeof setInterval> | null = null;

function startSyncTimer() {
  if (syncTimer) clearInterval(syncTimer);
  const ms = getSyncIntervalMinutes() * 60_000;
  syncTimer = setInterval(async () => {
    try {
      // Only sync from DiapStash when the admin is authenticated in this browser
      if (loadTokens()) {
        const all = await fetchAllChanges();
        if (getChasterEnabled() && loadChasterTokens()) {
          await syncEvents(all).catch(console.error);
        }
      }
      if (location.pathname !== "/admin") void loadFeed();
    } catch { /* silent background error */ }
  }, ms);
}

// ── Boot ──────────────────────────────────────────────────────────────────────

async function boot() {
  try {
    await handleCallback();
  } catch (err) {
    renderError(err);
    return;
  }

  try {
    await handleChasterCallback();
  } catch (err) {
    console.warn("Chaster callback failed:", err);
  }

  route();
}

// ── Server settings sync ──────────────────────────────────────────────────────

function pushSettingsToServer(): void {
  fetch("/api/admin/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(exportSettings()),
  }).catch(err => console.warn("Settings push failed:", err));
}

async function loadServerSettings(): Promise<void> {
  try {
    const res = await fetch("/api/admin/settings");
    if (res.ok) importSettings(await res.json() as Record<string, string>);
  } catch { /* non-fatal */ }
}

async function route() {
  if (location.pathname === "/admin") {
    if (!loadTokens()) {
      renderLogin();
    } else {
      await loadServerSettings();
      renderAdmin();
    }
  } else {
    renderPanel();
    void loadFeed();
  }
}

window.addEventListener("popstate", () => route());

// ── Views ─────────────────────────────────────────────────────────────────────

function renderLogin() {
  app.innerHTML = `
    <div class="login">
      <h1>dstash panel</h1>
      <p>Sign in with your DiapStash account to view your recent changes.</p>
      <button class="primary" id="login-btn">Sign in</button>
    </div>
  `;
  app.querySelector<HTMLButtonElement>("#login-btn")!.addEventListener("click", () => {
    startLogin().catch(renderError);
  });
}

function renderPanel() {
  app.innerHTML = `
    <header class="topbar">
      <h1>Recent changes</h1>
    </header>
    <div id="streak-banner"></div>
    <div id="punishment-banner"></div>
    <div class="status" id="status"></div>
    <div class="feed-wrap">
      <div id="feed"></div>
      <div id="lock-timeline"></div>
    </div>
  `;
  startSyncTimer();
}

// ── Streak banner ─────────────────────────────────────────────────────────────

function renderStreakBanner(allChanges: Parameters<typeof calculateStreaks>[0]) {
  const banner = document.getElementById("streak-banner");
  if (!banner) return;

  const thresholdMs = getStreakBreakHours() * 3_600_000;
  const info = calculateStreaks(allChanges, thresholdMs);
  const showLongest = getShowLongestStreak();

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
      ${showLongest ? `
      <span class="streak-divider">|</span>
      <span class="streak-item streak-item--longest">
        🏆 <strong>${formatStreakDuration(info.longestMs, info.longestDays)}</strong>
        <span class="streak-sub">longest</span>
      </span>` : ""}
    </div>
  `;
}

// ── Punishment banner ─────────────────────────────────────────────────────────

function renderPunishmentBanner(allChanges: Parameters<typeof calculateStreaks>[0], locks: ChasterLock[] | null, locksError = false) {
  const banner = document.getElementById("punishment-banner");
  if (!banner) return;

  const punishmentMs = getPunishmentMs();
  if (punishmentMs <= 0) { banner.innerHTML = ""; return; }

  const thresholdMs = getStreakBreakHours() * 3_600_000;
  const report = calculatePunishment(allChanges, thresholdMs, punishmentMs, locks);
  if (report.totalOwedMs <= 0) { banner.innerHTML = ""; return; }

  const cleared = report.remainingMs <= 0;
  const servedInfo = report.chasterConnected
    ? `<span class="punishment-served">${formatMs(report.totalServedMs)} served in Chaster</span>`
    : locksError
      ? `<span class="punishment-served muted">⚠ Could not load Chaster locks — <a href="/admin">reconnect in admin</a></span>`
      : `<span class="punishment-served muted">Connect Chaster in admin to track time served</span>`;

  banner.innerHTML = `
    <div class="punishment-banner${cleared ? " punishment-banner--cleared" : ""}">
      <span class="punishment-icon">${cleared ? "✅" : "⚠️"}</span>
      <div class="punishment-body">
        ${cleared
          ? `<strong>Punishment cleared!</strong> ${formatMs(report.totalOwedMs)} served.`
          : `<strong>${formatMs(report.remainingMs)} outstanding</strong> of ${formatMs(report.totalOwedMs)} total`}
        ${!cleared ? servedInfo : ""}
      </div>
    </div>
  `;
}

// ── Lock timeline (right side) ────────────────────────────────────────────────

function renderLockTimeline(locks: ChasterLock[] | null, locksError = false) {
  const container = document.getElementById("lock-timeline");
  if (!container) return;

  if (!getChasterEnabled()) { container.innerHTML = ""; return; }

  if (!locks) {
    if (locksError) {
      container.innerHTML = `<div class="lock-tl-empty muted">⚠ Could not load Chaster locks.<br><a href="/admin">Reconnect in admin</a></div>`;
    } else {
      container.innerHTML = "";
    }
    return;
  }

  if (locks.length === 0) {
    container.innerHTML = `<div class="lock-tl-empty">🔓 No lock sessions</div>`;
    return;
  }

  const sorted = [...locks].sort((a, b) => lockStartMs(b) - lockStartMs(a));
  const timeline = document.createElement("div");
  timeline.className = "lock-timeline";

  for (const lock of sorted) {
    const item = document.createElement("div");
    item.className = "lock-tl-item";

    const dot = document.createElement("span");
    dot.className = `lock-tl-dot${lock.status === "locked" ? " lock-tl-dot--active" : ""}`;
    item.appendChild(dot);

    const card = document.createElement("article");
    card.className = `lock-card${lock.status === "locked" ? " lock-card--active" : ""}`;
    const durationMs = lockEndMs(lock) - lockStartMs(lock);
    card.innerHTML = `
      <div class="lock-card-head">
        <span class="lock-icon">${lock.status === "locked" ? "🔒" : "🔓"}</span>
        <span class="lock-title">${escapeHtml(lock.title || "Lock session")}</span>
        ${lock.status === "locked" ? `<span class="lock-badge">Active</span>` : ""}
      </div>
      <div class="lock-card-meta">
        <span class="lock-date">${formatLockDate(new Date(lock.startDate))}</span>
        <span class="lock-dur">${formatMs(durationMs)}${lock.status === "locked" ? " and counting" : ""}</span>
      </div>
    `;
    item.appendChild(card);
    timeline.appendChild(item);
  }

  container.replaceChildren(timeline);
}

// ── Feed loader ───────────────────────────────────────────────────────────────

async function loadFeed() {
  const status = document.getElementById("status");
  const feed   = document.getElementById("feed");
  if (!status || !feed) return;

  status.classList.remove("error");

  const isAdmin = !!loadTokens();

  try {
    let allChanges: Awaited<ReturnType<typeof fetchAllChanges>>;
    let syncedAt: number | null;

    if (isAdmin) {
      let cached = getCachedChanges();
      if (!cached) {
        status.textContent = "Fetching history for the first time…";
        cached = await fetchAllChanges();
      }
      allChanges = cached;
      syncedAt = getChangeCacheSyncedAt();
    } else {
      // Public visitor — load from server
      status.textContent = "Loading…";
      const serverFeed = await fetchServerFeed();
      allChanges = serverFeed.changes;
      syncedAt   = serverFeed.syncedAt;
    }

    // Chaster (locks, events) only available when admin is authenticated in this browser
    const chasterOn = isAdmin && getChasterEnabled() && !!loadChasterTokens();
    let locks: ChasterLock[] | null = null;
    let locksError = false;
    if (chasterOn) {
      try {
        locks = await fetchAllLocks();
      } catch (err) {
        locksError = true;
        console.warn("Chaster locks fetch failed:", err);
      }
    }

    const syncedStr = syncedAt
      ? new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(new Date(syncedAt))
      : "never";

    const displayCount = getDisplayCount();
    const displayData  = allChanges.slice(0, displayCount);

    status.textContent = `${displayData.length} of ${allChanges.length} changes · synced ${syncedStr}`;

    renderStreakBanner(allChanges);
    renderPunishmentBanner(allChanges, locks, locksError);
    renderLockTimeline(locks, locksError);

    const eventLog = isAdmin ? loadEventLog() : [];
    const oldestDisplayMs = displayData.length > 0 && displayData[displayData.length - 1].startTime
      ? new Date(displayData[displayData.length - 1].startTime!).getTime()
      : 0;
    const displayEvents = eventLog.filter(e => e.triggeredAt >= oldestDisplayMs - 86_400_000 * 7);

    const thresholdMs = getStreakBreakHours() * 3_600_000;
    await renderFeed(feed, displayData, {
      punishmentPerInfractionMs: getPunishmentMs() > 0 ? getPunishmentMs() : undefined,
      streakBreakThresholdMs: thresholdMs,
      events: displayEvents,
    });
  } catch (err) {
    if (err instanceof AuthRequiredError) {
      status.textContent = "";
      feed.innerHTML = `
        <div class="not-setup">
          <p>This panel hasn't been set up yet.</p>
          <p>Visit <a href="/admin">/admin</a> to connect your DiapStash account.</p>
        </div>
      `;
      return;
    }
    // Public feed unavailable — show friendly message instead of raw error
    if (!isAdmin) {
      status.textContent = "";
      feed.innerHTML = `<div class="not-setup"><p>No data available yet — check back soon.</p></div>`;
      return;
    }
    status.classList.add("error");
    status.textContent = err instanceof Error ? err.message : String(err);
  }
}

// ── Admin panel ───────────────────────────────────────────────────────────────

function renderAdmin() {
  const chasterOn       = getChasterEnabled();
  const chasterConnected = !!loadChasterTokens();
  const showLongest     = getShowLongestStreak();
  const lookback        = getLookbackStart();
  const vacStart        = getVacationStart();
  const vacEnd          = getVacationEnd();
  const targetLockId    = getTargetLockId();
  const nowInVacation   = isInVacation();

  const lookbackVal = lookback
    ? new Date(lookback).toISOString().slice(0, 10)
    : "";
  const vacStartVal = vacStart
    ? new Date(vacStart).toISOString().slice(0, 16)
    : "";
  const vacEndVal = vacEnd
    ? new Date(vacEnd).toISOString().slice(0, 16)
    : "";

  app.innerHTML = `
    <header class="topbar topbar--admin">
      <div class="topbar-left">
        <a href="/" class="back-link">← Back</a>
        <h1>Admin</h1>
      </div>
    </header>

    <!-- ── DiapStash ── -->
    <div class="admin-section-header">DiapStash</div>
    <section class="admin-grid">

      <div class="admin-card">
        <div class="admin-card-icon">🔑</div>
        <div class="admin-card-body">
          <h2>Account</h2>
          <p>Signed in to DiapStash.</p>
          <button id="logout-btn" class="danger">Sign out</button>
        </div>
      </div>

      <div class="admin-card">
        <div class="admin-card-icon">🔄</div>
        <div class="admin-card-body">
          <h2>Sync</h2>
          <p>Only new changes since the last sync are fetched.</p>
          ${(() => {
            const t = getChangeCacheSyncedAt();
            return t ? `<p class="muted" style="font-size:0.8em">Last synced: ${new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(t))}</p>` : "";
          })()}
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
            <button id="refresh-btn" class="primary">Sync new changes</button>
            <button id="repull-btn" class="danger">Re-pull full history</button>
          </div>
          <div class="setting-row">
            <label class="setting-label" for="sync-interval">Auto-sync every</label>
            <div class="setting-control">
              <input id="sync-interval" type="number" min="1" max="60" class="setting-input" value="${getSyncIntervalMinutes()}" />
              <span class="setting-unit">min</span>
              <button id="save-sync-interval" class="primary">Save</button>
            </div>
          </div>
        </div>
      </div>

      <div class="admin-card">
        <div class="admin-card-icon">⚙️</div>
        <div class="admin-card-body">
          <h2>Display</h2>
          <div class="setting-row">
            <label class="setting-label" for="display-count">Changes to show</label>
            <div class="setting-control">
              <input id="display-count" type="number" min="1" max="200" class="setting-input" value="${getDisplayCount()}" />
              <button id="save-display-count" class="primary">Save</button>
            </div>
          </div>
        </div>
      </div>

      <div class="admin-card">
        <div class="admin-card-icon">🔥</div>
        <div class="admin-card-body">
          <h2>Streak</h2>
          <div class="setting-row">
            <label class="setting-label" for="streak-break-value">Streak break after</label>
            <div class="setting-control">
              <input id="streak-break-value" type="number" min="1" max="365" step="1" class="setting-input" value="${getStreakBreakValue()}" />
              <select id="streak-break-unit" class="setting-select">
                <option value="hours" ${getStreakBreakUnit() === "hours" ? "selected" : ""}>hours</option>
                <option value="days"  ${getStreakBreakUnit() === "days"  ? "selected" : ""}>days</option>
              </select>
              <button id="save-streak-break" class="primary">Save</button>
            </div>
          </div>
          <div class="setting-row" style="margin-top:14px">
            <label class="setting-label toggle-label" for="show-longest-streak">
              <span>Show longest streak</span>
              <span class="toggle-wrap">
                <input id="show-longest-streak" type="checkbox" class="toggle-input" ${showLongest ? "checked" : ""} />
                <span class="toggle-track"><span class="toggle-thumb"></span></span>
              </span>
            </label>
          </div>
        </div>
      </div>

    </section>

    <!-- ── Chaster ── -->
    <div class="admin-section-header">
      Chaster
      <label class="toggle-label admin-section-toggle" for="chaster-enabled">
        <span class="toggle-wrap">
          <input id="chaster-enabled" type="checkbox" class="toggle-input" ${chasterOn ? "checked" : ""} />
          <span class="toggle-track"><span class="toggle-thumb"></span></span>
        </span>
      </label>
    </div>

    <section class="admin-grid" id="chaster-section" ${!chasterOn ? 'style="display:none"' : ""}>

      <div class="admin-card">
        <div class="admin-card-icon">🔗</div>
        <div class="admin-card-body">
          <h2>Connection</h2>
          <p>${chasterConnected ? "Connected to Chaster." : "Not connected — connect to enable lock tracking."}</p>
          ${chasterConnected
            ? `<button id="chaster-disconnect-btn" class="danger">Disconnect Chaster</button>`
            : `<button id="chaster-connect-btn" class="primary">Connect Chaster</button>`}
        </div>
      </div>

      <div class="admin-card">
        <div class="admin-card-icon">🔐</div>
        <div class="admin-card-body">
          <h2>Lock</h2>
          <p>The panel will add or remove time from this Chaster lock based on your rules below.</p>
          ${targetLockId
            ? `<p class="muted" style="font-size:0.8em">Active lock: <code>${escapeHtml(targetLockId)}</code></p>
               <div style="display:flex;gap:8px;flex-wrap:wrap">
                 <button id="load-locks-btn" class="primary">Change lock</button>
                 <button id="clear-lock-btn" class="danger">Clear lock ID</button>
               </div>`
            : `<p class="muted">Select one of your active Chaster locks, or paste an ID manually.</p>
               <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
                 <button id="load-locks-btn" class="primary">Load my locks</button>
                 <button id="create-lock-btn" class="primary">Create new lock</button>
               </div>`}
          <div id="lock-picker" style="display:none;margin-top:8px"></div>
          ${!targetLockId ? `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px">
            <input id="lock-id-input" type="text" class="setting-input" placeholder="or paste a lock ID" style="flex:1;min-width:140px" />
            <button id="save-lock-id-btn" class="primary">Use this ID</button>
          </div>` : ""}
          <p id="lock-status" class="muted" style="font-size:0.8em;margin-top:8px"></p>
        </div>
      </div>

      <div class="admin-card">
        <div class="admin-card-icon">📅</div>
        <div class="admin-card-body">
          <h2>Lookback start</h2>
          <p>Events (punishments & rewards) are only tracked from this date onward. Changes before this date are ignored.</p>
          <div class="setting-row">
            <label class="setting-label" for="lookback-date">Start tracking from</label>
            <div class="setting-control">
              <input id="lookback-date" type="date" class="setting-input" value="${lookbackVal}" />
              <button id="save-lookback-btn" class="primary">Save</button>
              ${lookback ? `<button id="clear-lookback-btn" class="danger">Clear</button>` : ""}
            </div>
          </div>
        </div>
      </div>

      <div class="admin-card">
        <div class="admin-card-icon">⚠️</div>
        <div class="admin-card-body">
          <h2>Punishments</h2>

          <p class="setting-section-label">Streak break</p>
          <div class="setting-row">
            <label class="setting-label" for="punishment-value">Per break</label>
            <div class="setting-control">
              <input id="punishment-value" type="number" min="0" max="720" step="1" class="setting-input" value="${getPunishmentValue()}" />
              <select id="punishment-unit" class="setting-select">
                <option value="hours" ${getPunishmentUnit() === "hours" ? "selected" : ""}>hours</option>
                <option value="days"  ${getPunishmentUnit() === "days"  ? "selected" : ""}>days</option>
              </select>
              <button id="save-punishment" class="primary">Save</button>
            </div>
          </div>

          <p class="setting-section-label" style="margin-top:16px">Overnight miss</p>
          <div class="setting-row">
            <label class="setting-label toggle-label" for="overnight-punishment-enabled">
              <span>Enabled</span>
              <span class="toggle-wrap">
                <input id="overnight-punishment-enabled" type="checkbox" class="toggle-input" ${getOvernightPunishmentEnabled() ? "checked" : ""} />
                <span class="toggle-track"><span class="toggle-thumb"></span></span>
              </span>
            </label>
          </div>
          <div class="setting-row">
            <label class="setting-label" for="overnight-punishment-hours">Per miss</label>
            <div class="setting-control">
              <input id="overnight-punishment-hours" type="number" min="0" max="72" step="0.5" class="setting-input" value="${getOvernightPunishmentHours()}" />
              <span class="setting-unit">hours</span>
              <button id="save-overnight-punishment" class="primary">Save</button>
            </div>
          </div>

          <p class="setting-section-label" style="margin-top:16px">Milestone miss</p>
          <div class="setting-row">
            <label class="setting-label" for="milestone-miss-hours">Per miss</label>
            <div class="setting-control">
              <input id="milestone-miss-hours" type="number" min="0" max="720" step="1" class="setting-input" value="${getMilestoneMissPunishmentHours()}" />
              <span class="setting-unit">hours</span>
              <button id="save-milestone-miss" class="primary">Save</button>
            </div>
          </div>
        </div>
      </div>

      <div class="admin-card">
        <div class="admin-card-icon">✨</div>
        <div class="admin-card-body">
          <h2>Rewards</h2>

          <p class="setting-section-label">Consecutive streak days</p>
          <div class="setting-row">
            <label class="setting-label toggle-label" for="streak-reward-enabled">
              <span>Enabled</span>
              <span class="toggle-wrap">
                <input id="streak-reward-enabled" type="checkbox" class="toggle-input" ${getStreakRewardEnabled() ? "checked" : ""} />
                <span class="toggle-track"><span class="toggle-thumb"></span></span>
              </span>
            </label>
          </div>
          <div class="setting-row">
            <label class="setting-label" for="streak-reward-days">Every N days</label>
            <div class="setting-control">
              <input id="streak-reward-days" type="number" min="1" max="365" step="1" class="setting-input" value="${getStreakRewardDays()}" />
              <span class="setting-unit">days</span>
            </div>
          </div>
          <div class="setting-row">
            <label class="setting-label" for="streak-reward-hours">Remove</label>
            <div class="setting-control">
              <input id="streak-reward-hours" type="number" min="0" max="72" step="0.5" class="setting-input" value="${getStreakRewardHours()}" />
              <span class="setting-unit">hours</span>
              <button id="save-streak-reward" class="primary">Save</button>
            </div>
          </div>

          <p class="setting-section-label" style="margin-top:16px">Overnight wear</p>
          <div class="setting-row">
            <label class="setting-label toggle-label" for="overnight-reward-enabled">
              <span>Enabled</span>
              <span class="toggle-wrap">
                <input id="overnight-reward-enabled" type="checkbox" class="toggle-input" ${getOvernightRewardEnabled() ? "checked" : ""} />
                <span class="toggle-track"><span class="toggle-thumb"></span></span>
              </span>
            </label>
          </div>
          <div class="setting-row">
            <label class="setting-label" for="overnight-reward-hours">Per night</label>
            <div class="setting-control">
              <input id="overnight-reward-hours" type="number" min="0" max="72" step="0.5" class="setting-input" value="${getOvernightRewardHours()}" />
              <span class="setting-unit">hours</span>
              <button id="save-overnight-reward" class="primary">Save</button>
            </div>
          </div>

          <p class="setting-section-label" style="margin-top:16px">Streak milestone — day off</p>
          <div class="setting-row">
            <label class="setting-label toggle-label" for="milestone-enabled">
              <span>Enabled</span>
              <span class="toggle-wrap">
                <input id="milestone-enabled" type="checkbox" class="toggle-input" ${getMilestoneEnabled() ? "checked" : ""} />
                <span class="toggle-track"><span class="toggle-thumb"></span></span>
              </span>
            </label>
          </div>
          <div class="setting-row">
            <label class="setting-label" for="milestone-days">Every N days</label>
            <div class="setting-control">
              <input id="milestone-days" type="number" min="1" max="365" step="1" class="setting-input" value="${getMilestoneDays()}" />
              <span class="setting-unit">days</span>
            </div>
          </div>
          <div class="setting-row">
            <label class="setting-label" for="milestone-window-hours">Lock back up within</label>
            <div class="setting-control">
              <input id="milestone-window-hours" type="number" min="1" max="72" step="1" class="setting-input" value="${getMilestoneWindowHours()}" />
              <span class="setting-unit">hours</span>
              <button id="save-milestone" class="primary">Save</button>
            </div>
          </div>
        </div>
      </div>

      <div class="admin-card">
        <div class="admin-card-icon">🌙</div>
        <div class="admin-card-body">
          <h2>Overnight windows</h2>
          <p class="muted" style="font-size:0.8em">Windows that cross midnight: set start hour &gt; end hour (e.g. 22:00 → 06:00).</p>

          <p class="setting-section-label">Weekday (Mon–Fri)</p>
          <div class="setting-row">
            <label class="setting-label">From</label>
            <div class="setting-control">
              <input id="wday-start" type="time" class="setting-input" value="${getOvernightWeekdayStart()}" />
              <span class="setting-unit">to</span>
              <input id="wday-end" type="time" class="setting-input" value="${getOvernightWeekdayEnd()}" />
              <button id="save-wday-window" class="primary">Save</button>
            </div>
          </div>

          <p class="setting-section-label" style="margin-top:12px">Weekend (Sat–Sun)</p>
          <div class="setting-row">
            <label class="setting-label">From</label>
            <div class="setting-control">
              <input id="wend-start" type="time" class="setting-input" value="${getOvernightWeekendStart()}" />
              <span class="setting-unit">to</span>
              <input id="wend-end" type="time" class="setting-input" value="${getOvernightWeekendEnd()}" />
              <button id="save-wend-window" class="primary">Save</button>
            </div>
          </div>
        </div>
      </div>

      <div class="admin-card${nowInVacation ? " admin-card--vacation" : ""}">
        <div class="admin-card-icon">🏖️</div>
        <div class="admin-card-body">
          <h2>Vacation mode${nowInVacation ? " <span class='lock-badge'>Active</span>" : ""}</h2>
          <p>Pauses all streak/punishment ticking while away. No punishments are generated for gaps within the vacation window.</p>
          <div class="setting-row">
            <label class="setting-label" for="vacation-start">From</label>
            <div class="setting-control">
              <input id="vacation-start" type="datetime-local" class="setting-input" value="${vacStartVal}" />
            </div>
          </div>
          <div class="setting-row">
            <label class="setting-label" for="vacation-end">To</label>
            <div class="setting-control">
              <input id="vacation-end" type="datetime-local" class="setting-input" value="${vacEndVal}" />
              <button id="save-vacation-btn" class="primary">Save</button>
              ${(vacStart || vacEnd) ? `<button id="clear-vacation-btn" class="danger">Clear</button>` : ""}
            </div>
          </div>
        </div>
      </div>

      <div class="admin-card">
        <div class="admin-card-icon">📋</div>
        <div class="admin-card-body">
          <h2>Event log</h2>
          <div style="display:flex;gap:8px;margin-bottom:12px">
            <button id="sync-events-btn" class="primary">Apply pending events now</button>
            <button id="clear-events-btn" class="danger">Clear log</button>
          </div>
          ${renderEventLogHtml()}
        </div>
      </div>

    </section>
  `;

  // ── Back link ──
  app.querySelector<HTMLAnchorElement>(".back-link")!.addEventListener("click", (e) => {
    e.preventDefault();
    history.pushState(null, "", "/");
    renderPanel();
    void loadFeed();
    startSyncTimer();
  });

  // ── DiapStash ──
  app.querySelector<HTMLButtonElement>("#refresh-btn")!.addEventListener("click", async () => {
    const btn = app.querySelector<HTMLButtonElement>("#refresh-btn")!;
    btn.disabled = true; btn.textContent = "Syncing…";
    try {
      const all = await fetchAllChanges();
      btn.textContent = `Done — ${all.length} changes`;
    } catch {
      btn.textContent = "Error";
    }
    setTimeout(() => { btn.textContent = "Sync new changes"; btn.disabled = false; }, 2000);
  });

  app.querySelector<HTMLButtonElement>("#repull-btn")!.addEventListener("click", async () => {
    const btn = app.querySelector<HTMLButtonElement>("#repull-btn")!;
    btn.disabled = true; btn.textContent = "Re-pulling…";
    try {
      clearChangeCache();
      const all = await fetchAllChanges({ force: true });
      btn.textContent = `Done — ${all.length} changes`;
    } catch {
      btn.textContent = "Error";
    }
    setTimeout(() => { btn.textContent = "Re-pull full history"; btn.disabled = false; }, 2000);
  });

  const saveSyncBtn = app.querySelector<HTMLButtonElement>("#save-sync-interval")!;
  saveSyncBtn.addEventListener("click", () => {
    const n = parseInt(app.querySelector<HTMLInputElement>("#sync-interval")!.value, 10);
    if (!Number.isFinite(n) || n < 1) return;
    setSyncIntervalMinutes(n);
    startSyncTimer();
    pushSettingsToServer();
    flash(saveSyncBtn, "Saved!");
  });

  app.querySelector<HTMLButtonElement>("#logout-btn")!.addEventListener("click", () => {
    clearTokens();
    renderLogin();
  });

  const saveDisplayBtn = app.querySelector<HTMLButtonElement>("#save-display-count")!;
  saveDisplayBtn.addEventListener("click", () => {
    const n = parseInt(app.querySelector<HTMLInputElement>("#display-count")!.value, 10);
    if (!Number.isFinite(n) || n < 1) return;
    setDisplayCount(n);
    pushSettingsToServer();
    flash(saveDisplayBtn, "Saved!");
  });

  const saveStreakBtn = app.querySelector<HTMLButtonElement>("#save-streak-break")!;
  saveStreakBtn.addEventListener("click", () => {
    const n    = parseFloat(app.querySelector<HTMLInputElement>("#streak-break-value")!.value);
    const unit = app.querySelector<HTMLSelectElement>("#streak-break-unit")!.value === "days" ? "days" : "hours";
    if (!Number.isFinite(n) || n < 0) return;
    setStreakBreak(n, unit);
    pushSettingsToServer();
    flash(saveStreakBtn, "Saved!");
  });

  app.querySelector<HTMLInputElement>("#show-longest-streak")!.addEventListener("change", (e) => {
    setShowLongestStreak((e.target as HTMLInputElement).checked);
    pushSettingsToServer();
  });

  // ── Chaster section toggle ──
  app.querySelector<HTMLInputElement>("#chaster-enabled")!.addEventListener("change", (e) => {
    const enabled = (e.target as HTMLInputElement).checked;
    setChasterEnabled(enabled);
    pushSettingsToServer();
    const section = app.querySelector<HTMLElement>("#chaster-section");
    if (section) section.style.display = enabled ? "" : "none";
  });

  // ── Chaster: connection ──
  app.querySelector<HTMLButtonElement>("#chaster-connect-btn")?.addEventListener("click", () => {
    startChasterLogin().catch(console.error);
  });
  app.querySelector<HTMLButtonElement>("#chaster-disconnect-btn")?.addEventListener("click", () => {
    clearChasterTokens();
    renderAdmin();
  });

  // ── Chaster: lock picker ──
  app.querySelector<HTMLButtonElement>("#load-locks-btn")?.addEventListener("click", async () => {
    const btn    = app.querySelector<HTMLButtonElement>("#load-locks-btn")!;
    const status = app.querySelector<HTMLElement>("#lock-status")!;
    const picker = app.querySelector<HTMLElement>("#lock-picker")!;
    btn.disabled = true; btn.textContent = "Loading…";
    try {
      const { fetchAllLocks } = await import("./chaster");
      const locks = await fetchAllLocks();
      if (locks.length === 0) {
        status.textContent = "No locks found on your Chaster account.";
        btn.disabled = false; btn.textContent = "Load my locks";
        return;
      }
      picker.style.display = "block";
      picker.innerHTML = `
        <select id="lock-select" class="setting-select" style="flex:1;min-width:180px">
          <option value="">— choose a lock —</option>
          ${locks.map(l => `<option value="${escapeHtml(l._id)}">${escapeHtml(l.title || l._id)} (${l.status})</option>`).join("")}
        </select>
        <button id="pick-lock-btn" class="primary" style="margin-left:8px">Select</button>
      `;
      picker.querySelector<HTMLButtonElement>("#pick-lock-btn")!.addEventListener("click", () => {
        const sel = picker.querySelector<HTMLSelectElement>("#lock-select")!;
        const id  = sel.value;
        if (!id) return;
        setTargetLockId(id);
        pushSettingsToServer();
        renderAdmin();
      });
      btn.disabled = false; btn.textContent = "Refresh";
    } catch (err) {
      status.textContent = String(err);
      btn.disabled = false; btn.textContent = "Load my locks";
    }
  });

  app.querySelector<HTMLButtonElement>("#create-lock-btn")?.addEventListener("click", async () => {
    const btn    = app.querySelector<HTMLButtonElement>("#create-lock-btn")!;
    const status = app.querySelector<HTMLElement>("#lock-status")!;
    btn.disabled = true; btn.textContent = "Creating…";
    try {
      const id = await createDstashLock();
      setTargetLockId(id);
      pushSettingsToServer();
      renderAdmin();
    } catch (err) {
      status.textContent = String(err);
      btn.disabled = false; btn.textContent = "Create new lock";
    }
  });

  app.querySelector<HTMLButtonElement>("#clear-lock-btn")?.addEventListener("click", () => {
    clearTargetLockId();
    pushSettingsToServer();
    renderAdmin();
  });

  app.querySelector<HTMLButtonElement>("#save-lock-id-btn")?.addEventListener("click", () => {
    const val = app.querySelector<HTMLInputElement>("#lock-id-input")!.value.trim();
    if (!val) return;
    setTargetLockId(val);
    pushSettingsToServer();
    renderAdmin();
  });

  // ── Chaster: lookback ──
  app.querySelector<HTMLButtonElement>("#save-lookback-btn")!.addEventListener("click", () => {
    const val = app.querySelector<HTMLInputElement>("#lookback-date")!.value;
    if (!val) return;
    setLookbackStart(new Date(val).getTime());
    pushSettingsToServer();
    flash(app.querySelector<HTMLButtonElement>("#save-lookback-btn")!, "Saved!");
  });
  app.querySelector<HTMLButtonElement>("#clear-lookback-btn")?.addEventListener("click", () => {
    clearLookbackStart();
    pushSettingsToServer();
    renderAdmin();
  });

  // ── Punishments ──
  const savePunBtn = app.querySelector<HTMLButtonElement>("#save-punishment")!;
  savePunBtn.addEventListener("click", () => {
    const n    = parseFloat(app.querySelector<HTMLInputElement>("#punishment-value")!.value);
    const unit = app.querySelector<HTMLSelectElement>("#punishment-unit")!.value === "days" ? "days" : "hours";
    if (!Number.isFinite(n) || n < 0) return;
    setPunishment(n, unit);
    pushSettingsToServer();
    flash(savePunBtn, "Saved!");
  });

  app.querySelector<HTMLInputElement>("#overnight-punishment-enabled")!.addEventListener("change", (e) => {
    setOvernightPunishmentEnabled((e.target as HTMLInputElement).checked);
    pushSettingsToServer();
  });
  const saveOvernightPunBtn = app.querySelector<HTMLButtonElement>("#save-overnight-punishment")!;
  saveOvernightPunBtn.addEventListener("click", () => {
    const n = parseFloat(app.querySelector<HTMLInputElement>("#overnight-punishment-hours")!.value);
    if (!Number.isFinite(n) || n < 0) return;
    setOvernightPunishmentHours(n);
    pushSettingsToServer();
    flash(saveOvernightPunBtn, "Saved!");
  });

  const saveMissPunBtn = app.querySelector<HTMLButtonElement>("#save-milestone-miss")!;
  saveMissPunBtn.addEventListener("click", () => {
    const n = parseFloat(app.querySelector<HTMLInputElement>("#milestone-miss-hours")!.value);
    if (!Number.isFinite(n) || n < 0) return;
    setMilestoneMissPunishmentHours(n);
    pushSettingsToServer();
    flash(saveMissPunBtn, "Saved!");
  });

  // ── Rewards ──
  app.querySelector<HTMLInputElement>("#streak-reward-enabled")!.addEventListener("change", (e) => {
    setStreakRewardEnabled((e.target as HTMLInputElement).checked);
    pushSettingsToServer();
  });
  const saveStreakRewBtn = app.querySelector<HTMLButtonElement>("#save-streak-reward")!;
  saveStreakRewBtn.addEventListener("click", () => {
    const days  = parseInt(app.querySelector<HTMLInputElement>("#streak-reward-days")!.value, 10);
    const hours = parseFloat(app.querySelector<HTMLInputElement>("#streak-reward-hours")!.value);
    if (!Number.isFinite(days) || days < 1 || !Number.isFinite(hours) || hours < 0) return;
    setStreakRewardDays(days);
    setStreakRewardHours(hours);
    pushSettingsToServer();
    flash(saveStreakRewBtn, "Saved!");
  });

  app.querySelector<HTMLInputElement>("#overnight-reward-enabled")!.addEventListener("change", (e) => {
    setOvernightRewardEnabled((e.target as HTMLInputElement).checked);
    pushSettingsToServer();
  });
  const saveOvernightRewBtn = app.querySelector<HTMLButtonElement>("#save-overnight-reward")!;
  saveOvernightRewBtn.addEventListener("click", () => {
    const n = parseFloat(app.querySelector<HTMLInputElement>("#overnight-reward-hours")!.value);
    if (!Number.isFinite(n) || n < 0) return;
    setOvernightRewardHours(n);
    pushSettingsToServer();
    flash(saveOvernightRewBtn, "Saved!");
  });

  app.querySelector<HTMLInputElement>("#milestone-enabled")!.addEventListener("change", (e) => {
    setMilestoneEnabled((e.target as HTMLInputElement).checked);
    pushSettingsToServer();
  });
  const saveMilestoneBtn = app.querySelector<HTMLButtonElement>("#save-milestone")!;
  saveMilestoneBtn.addEventListener("click", () => {
    const days  = parseInt(app.querySelector<HTMLInputElement>("#milestone-days")!.value, 10);
    const hours = parseFloat(app.querySelector<HTMLInputElement>("#milestone-window-hours")!.value);
    if (!Number.isFinite(days) || days < 1 || !Number.isFinite(hours) || hours < 0) return;
    setMilestoneDays(days);
    setMilestoneWindowHours(hours);
    pushSettingsToServer();
    flash(saveMilestoneBtn, "Saved!");
  });

  // ── Overnight windows ──
  const saveWdayBtn = app.querySelector<HTMLButtonElement>("#save-wday-window")!;
  saveWdayBtn.addEventListener("click", () => {
    setOvernightWeekdayStart(app.querySelector<HTMLInputElement>("#wday-start")!.value);
    setOvernightWeekdayEnd(app.querySelector<HTMLInputElement>("#wday-end")!.value);
    pushSettingsToServer();
    flash(saveWdayBtn, "Saved!");
  });
  const saveWendBtn = app.querySelector<HTMLButtonElement>("#save-wend-window")!;
  saveWendBtn.addEventListener("click", () => {
    setOvernightWeekendStart(app.querySelector<HTMLInputElement>("#wend-start")!.value);
    setOvernightWeekendEnd(app.querySelector<HTMLInputElement>("#wend-end")!.value);
    pushSettingsToServer();
    flash(saveWendBtn, "Saved!");
  });

  // ── Vacation ──
  app.querySelector<HTMLButtonElement>("#save-vacation-btn")!.addEventListener("click", () => {
    const startVal = app.querySelector<HTMLInputElement>("#vacation-start")!.value;
    const endVal   = app.querySelector<HTMLInputElement>("#vacation-end")!.value;
    if (!startVal || !endVal) return;
    setVacation(new Date(startVal).getTime(), new Date(endVal).getTime());
    pushSettingsToServer();
    renderAdmin();
  });
  app.querySelector<HTMLButtonElement>("#clear-vacation-btn")?.addEventListener("click", () => {
    clearVacation();
    pushSettingsToServer();
    renderAdmin();
  });

  // ── Event log ──
  app.querySelector<HTMLButtonElement>("#sync-events-btn")!.addEventListener("click", async () => {
    const btn = app.querySelector<HTMLButtonElement>("#sync-events-btn")!;
    btn.disabled = true; btn.textContent = "Applying…";
    try {
      const all = getCachedChanges() ?? await fetchAllChanges();
      await syncEvents(all);
      flash(btn, "Done!");
      setTimeout(() => renderAdmin(), 1000);
    } catch (err) {
      btn.textContent = String(err);
      setTimeout(() => { btn.textContent = "Apply pending events now"; btn.disabled = false; }, 3000);
    }
  });

  app.querySelector<HTMLButtonElement>("#clear-events-btn")!.addEventListener("click", () => {
    clearEventLog();
    renderAdmin();
  });
}

// ── Event log HTML helper ─────────────────────────────────────────────────────

function renderEventLogHtml(): string {
  const log = loadEventLog().sort((a, b) => b.triggeredAt - a.triggeredAt).slice(0, 50);
  if (log.length === 0) return `<p class="muted">No events yet. Set a lookback date and run a sync.</p>`;

  return `<div class="event-log">${log.map(ev => {
    const isPun  = ev.type.startsWith("punishment_");
    const isInfo = ev.deltaMs === 0;
    const icon   = isPun ? "⚠️" : isInfo ? "🏆" : "✨";
    const cls    = isPun ? "event-log-row--punishment" : isInfo ? "event-log-row--info" : "event-log-row--reward";
    const delta  = formatEventDelta(ev.deltaMs);
    const status = ev.error
      ? `<span class="event-status event-status--error" title="${escapeHtml(ev.error)}">failed</span>`
      : !ev.applied && ev.deltaMs !== 0
        ? `<span class="event-status event-status--pending">pending</span>`
        : `<span class="event-status event-status--ok">applied</span>`;
    const d = new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "short" }).format(new Date(ev.triggeredAt));
    return `<div class="event-log-row ${cls}">
      <span class="event-icon">${icon}</span>
      <span class="event-desc">${escapeHtml(ev.description)}</span>
      ${delta ? `<span class="event-delta">${escapeHtml(delta)}</span>` : ""}
      <span class="event-time">${d}</span>
      ${status}
    </div>`;
  }).join("")}</div>`;
}

// ── Error screen ──────────────────────────────────────────────────────────────

function renderError(err: unknown) {
  app.innerHTML = `
    <div class="login">
      <h1>dstash panel</h1>
      <p class="status error">${err instanceof Error ? err.message : String(err)}</p>
      <button class="primary" id="retry-btn">Try again</button>
    </div>
  `;
  app.querySelector<HTMLButtonElement>("#retry-btn")!.addEventListener("click", () => {
    clearTokens();
    location.assign("/");
  });
}

// ── Utilities ─────────────────────────────────────────────────────────────────

function flash(btn: HTMLButtonElement, label: string, origLabel?: string) {
  const orig = origLabel ?? btn.textContent ?? "Save";
  btn.textContent = label;
  btn.disabled = true;
  setTimeout(() => { btn.textContent = orig; btn.disabled = false; }, 1500);
}

function formatMs(ms: number): string {
  if (ms <= 0) return "0h";
  const hours = Math.floor(ms / 3_600_000);
  const days  = Math.floor(hours / 24);
  if (days >= 1) {
    const rem = hours % 24;
    return rem > 0 ? `${days}d ${rem}h` : `${days}d`;
  }
  return `${hours}h`;
}

function formatLockDate(d: Date): string {
  const now     = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return new Intl.DateTimeFormat(undefined, sameDay
    ? { hour: "2-digit", minute: "2-digit" }
    : { month: "short", day: "numeric", year: d.getFullYear() !== now.getFullYear() ? "numeric" : undefined }
  ).format(d);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] ?? c)
  );
}

void boot();
