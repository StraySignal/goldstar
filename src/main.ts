import { AuthRequiredError, fetchAllChanges, getCachedChanges, clearChangeCache, getChangeCacheSyncedAt } from "./api";
import { clearTokens, handleCallback, loadTokens, startLogin } from "./oauth";
import { renderFeed } from "./feed";
import {
  getDisplayCount, setDisplayCount,
  getStreakBreakHours,
  getStreakBreakValue, getStreakBreakUnit, setStreakBreak,
  getPunishmentValue, getPunishmentUnit, setPunishment, getPunishmentMs,
  getShowLongestStreak, setShowLongestStreak,
  getSyncIntervalMinutes, setSyncIntervalMinutes,
} from "./settings";
import { calculateStreaks, formatStreakDuration } from "./streak";
import {
  loadChasterTokens, clearChasterTokens,
  startChasterLogin, handleChasterCallback,
  fetchAllLocks, lockStartMs, lockEndMs,
  type ChasterLock,
} from "./chaster";
import { calculatePunishment } from "./punishment";

const app = document.getElementById("app")!;

// ── Background sync timer ─────────────────────────────────────────────────────

let syncTimer: ReturnType<typeof setInterval> | null = null;

function startSyncTimer() {
  if (syncTimer) clearInterval(syncTimer);
  const ms = getSyncIntervalMinutes() * 60_000;
  syncTimer = setInterval(async () => {
    try {
      await fetchAllChanges();
      if (location.pathname !== "/admin") void loadFeed();
    } catch { /* silent background error */ }
  }, ms);
};

// ── Boot ──────────────────────────────────────────────────────────────────────

async function boot() {
  try {
    await handleCallback();
  } catch (err) {
    renderError(err);
    return;
  }

  // Chaster is optional — handle its callback silently
  try {
    await handleChasterCallback();
  } catch (err) {
    console.warn("Chaster callback failed:", err);
  }

  if (!loadTokens()) {
    renderLogin();
    return;
  }

  route();
}

function route() {
  if (location.pathname === "/admin") {
    renderAdmin();
  } else {
    renderPanel();
    void loadFeed();
  }
}

window.addEventListener("popstate", () => {
  if (!loadTokens()) { renderLogin(); return; }
  route();
});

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
      <a href="/admin" class="admin-link" title="Admin panel">⚙</a>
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

  app.querySelector<HTMLAnchorElement>(".admin-link")!.addEventListener("click", (e) => {
    e.preventDefault();
    history.pushState(null, "", "/admin");
    renderAdmin();
  });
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

function renderPunishmentBanner(allChanges: Parameters<typeof calculateStreaks>[0], locks: ChasterLock[] | null) {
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
    : `<span class="punishment-served muted">Connect Chaster to track time served</span>`;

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

function renderLockTimeline(locks: ChasterLock[] | null) {
  const container = document.getElementById("lock-timeline");
  if (!container) return;

  if (!locks) { container.innerHTML = ""; return; }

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
  const feed = document.getElementById("feed");
  if (!status || !feed) return;

  status.classList.remove("error");

  try {
    // Use cache; only hit the API on first-ever load when cache is empty
    let allChanges = getCachedChanges();
    if (!allChanges) {
      status.textContent = "Fetching history for the first time…";
      allChanges = await fetchAllChanges();
    }

    const displayCount = getDisplayCount();
    const displayData = allChanges.slice(0, displayCount);

    const locks = loadChasterTokens()
      ? await fetchAllLocks().catch(() => null as ChasterLock[] | null)
      : null;

    const syncedAt = getChangeCacheSyncedAt();
    const syncedStr = syncedAt
      ? new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(new Date(syncedAt))
      : "never";
    status.textContent = `${displayData.length} of ${allChanges.length} changes · synced ${syncedStr}`;

    renderStreakBanner(allChanges);
    renderPunishmentBanner(allChanges, locks);
    renderLockTimeline(locks);

    const thresholdMs = getStreakBreakHours() * 3_600_000;
    await renderFeed(feed, displayData, {
      punishmentPerInfractionMs: getPunishmentMs() > 0 ? getPunishmentMs() : undefined,
      streakBreakThresholdMs: thresholdMs,
    });
  } catch (err) {
    if (err instanceof AuthRequiredError) { renderLogin(); return; }
    status.classList.add("error");
    status.textContent = err instanceof Error ? err.message : String(err);
  }
}

// ── Admin panel ───────────────────────────────────────────────────────────────

function renderAdmin() {
  const showLongest = getShowLongestStreak();
  const chasterConnected = !!loadChasterTokens();

  app.innerHTML = `
    <header class="topbar topbar--admin">
      <div class="topbar-left">
        <a href="/" class="back-link">← Back</a>
        <h1>Admin</h1>
      </div>
    </header>

    <section class="admin-grid">

      <div class="admin-card">
        <div class="admin-card-icon">🔄</div>
        <div class="admin-card-body">
          <h2>Sync changes</h2>
          <p>Only new changes since the last sync are fetched. Use <em>Re-pull full history</em> if you need to rebuild the local cache from scratch.</p>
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
              <span style="line-height:2;white-space:nowrap">min</span>
              <button id="save-sync-interval" class="primary">Save</button>
            </div>
          </div>
        </div>
      </div>

      <div class="admin-card">
        <div class="admin-card-icon">🔑</div>
        <div class="admin-card-body">
          <h2>DiapStash account</h2>
          <p>Sign out of your DiapStash account.</p>
          <button id="logout-btn" class="danger">Sign out</button>
        </div>
      </div>

      <div class="admin-card">
        <div class="admin-card-icon">🔒</div>
        <div class="admin-card-body">
          <h2>Chaster</h2>
          <p>${chasterConnected
            ? "Connected — lock sessions sync to the panel."
            : "Connect your Chaster account to track lock time and punishments."}</p>
          ${chasterConnected
            ? `<button id="chaster-disconnect-btn" class="danger">Disconnect Chaster</button>`
            : `<button id="chaster-connect-btn" class="primary">Connect Chaster</button>`}
        </div>
      </div>

      <div class="admin-card">
        <div class="admin-card-icon">⚙️</div>
        <div class="admin-card-body">
          <h2>Display settings</h2>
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
          <h2>Streak settings</h2>
          <div class="setting-row">
            <label class="setting-label" for="streak-break-value">Streak break after</label>
            <div class="setting-control">
              <input id="streak-break-value" type="number" min="1" max="365" step="1" class="setting-input" value="${getStreakBreakValue()}" />
              <select id="streak-break-unit" class="setting-select">
                <option value="hours" ${getStreakBreakUnit() === "hours" ? "selected" : ""}>hours</option>
                <option value="days" ${getStreakBreakUnit() === "days" ? "selected" : ""}>days</option>
              </select>
              <button id="save-streak-break" class="primary">Save</button>
            </div>
          </div>
          <div class="setting-row" style="margin-top: 14px;">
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

      <div class="admin-card">
        <div class="admin-card-icon">⚠️</div>
        <div class="admin-card-body">
          <h2>Punishment</h2>
          <p>Time added to Chaster for each streak break. Stacks if not served before the next break.</p>
          <div class="setting-row">
            <label class="setting-label" for="punishment-value">Per streak break</label>
            <div class="setting-control">
              <input id="punishment-value" type="number" min="0" max="365" step="1" class="setting-input" value="${getPunishmentValue()}" />
              <select id="punishment-unit" class="setting-select">
                <option value="hours" ${getPunishmentUnit() === "hours" ? "selected" : ""}>hours</option>
                <option value="days" ${getPunishmentUnit() === "days" ? "selected" : ""}>days</option>
              </select>
              <button id="save-punishment" class="primary">Save</button>
            </div>
          </div>
        </div>
      </div>

    </section>
  `;

  app.querySelector<HTMLAnchorElement>(".back-link")!.addEventListener("click", (e) => {
    e.preventDefault();
    history.pushState(null, "", "/");
    renderPanel();
    void loadFeed();
    startSyncTimer();
  });

  app.querySelector<HTMLButtonElement>("#refresh-btn")!.addEventListener("click", async () => {
    const btn = app.querySelector<HTMLButtonElement>("#refresh-btn")!;
    btn.disabled = true; btn.textContent = "Syncing…";
    try {
      const all = await fetchAllChanges();
      btn.textContent = `Done — ${all.length} changes cached`;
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

  const saveSyncIntervalBtn = app.querySelector<HTMLButtonElement>("#save-sync-interval")!;
  saveSyncIntervalBtn.addEventListener("click", () => {
    const n = parseInt(app.querySelector<HTMLInputElement>("#sync-interval")!.value, 10);
    if (!Number.isFinite(n) || n < 1) return;
    setSyncIntervalMinutes(n);
    startSyncTimer();
    saveSyncIntervalBtn.textContent = "Saved!";
    setTimeout(() => { saveSyncIntervalBtn.textContent = "Save"; }, 1500);
  });

  app.querySelector<HTMLButtonElement>("#logout-btn")!.addEventListener("click", () => {
    clearTokens();
    history.pushState(null, "", "/");
    renderLogin();
  });

  app.querySelector<HTMLButtonElement>("#chaster-connect-btn")?.addEventListener("click", () => {
    startChasterLogin().catch(console.error);
  });

  app.querySelector<HTMLButtonElement>("#chaster-disconnect-btn")?.addEventListener("click", () => {
    clearChasterTokens();
    renderAdmin();
  });

  const saveDisplayBtn = app.querySelector<HTMLButtonElement>("#save-display-count")!;
  saveDisplayBtn.addEventListener("click", () => {
    const n = parseInt(app.querySelector<HTMLInputElement>("#display-count")!.value, 10);
    if (!Number.isFinite(n) || n < 1) return;
    setDisplayCount(n);
    saveDisplayBtn.textContent = "Saved!";
    setTimeout(() => { saveDisplayBtn.textContent = "Save"; }, 1500);
  });

  const saveStreakBtn = app.querySelector<HTMLButtonElement>("#save-streak-break")!;
  saveStreakBtn.addEventListener("click", () => {
    const n = parseFloat(app.querySelector<HTMLInputElement>("#streak-break-value")!.value);
    const unit = app.querySelector<HTMLSelectElement>("#streak-break-unit")!.value === "days" ? "days" : "hours";
    if (!Number.isFinite(n) || n < 0) return;
    setStreakBreak(n, unit);
    saveStreakBtn.textContent = "Saved!";
    setTimeout(() => { saveStreakBtn.textContent = "Save"; }, 1500);
  });

  app.querySelector<HTMLInputElement>("#show-longest-streak")!.addEventListener("change", (e) => {
    setShowLongestStreak((e.target as HTMLInputElement).checked);
  });

  const savePunishmentBtn = app.querySelector<HTMLButtonElement>("#save-punishment")!;
  savePunishmentBtn.addEventListener("click", () => {
    const n = parseFloat(app.querySelector<HTMLInputElement>("#punishment-value")!.value);
    const unit = app.querySelector<HTMLSelectElement>("#punishment-unit")!.value === "days" ? "days" : "hours";
    if (!Number.isFinite(n) || n < 0) return;
    setPunishment(n, unit);
    savePunishmentBtn.textContent = "Saved!";
    setTimeout(() => { savePunishmentBtn.textContent = "Save"; }, 1500);
  });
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

function formatMs(ms: number): string {
  if (ms <= 0) return "0h";
  const hours = Math.floor(ms / 3_600_000);
  const days = Math.floor(hours / 24);
  if (days >= 1) {
    const rem = hours % 24;
    return rem > 0 ? `${days}d ${rem}h` : `${days}d`;
  }
  return `${hours}h`;
}

function formatLockDate(d: Date): string {
  const now = new Date();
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
