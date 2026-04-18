import { AuthRequiredError, fetchChanges, fetchAllChanges } from "./api";
import { clearTokens, handleCallback, loadTokens, startLogin } from "./oauth";
import { renderFeed } from "./feed";
import {
  getDisplayCount, setDisplayCount,
  getStreakBreakHours,
  getStreakBreakValue, getStreakBreakUnit, setStreakBreak,
  getShowLongestStreak, setShowLongestStreak,
} from "./settings";
import { calculateStreaks, formatStreakDuration } from "./streak";

const app = document.getElementById("app")!;

async function boot() {
  try {
    await handleCallback();
  } catch (err) {
    renderError(err);
    return;
  }

  if (!loadTokens()) {
    renderLogin();
    return;
  }

  route();
}

function route() {
  if (location.hash === "#admin") {
    renderAdmin();
  } else {
    renderPanel();
    void loadFeed();
  }
}

window.addEventListener("hashchange", () => {
  if (!loadTokens()) {
    renderLogin();
    return;
  }
  route();
});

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
      <a href="#admin" class="admin-link" title="Admin panel">⚙</a>
    </header>
    <div id="streak-banner"></div>
    <div class="status" id="status"></div>
    <div id="feed"></div>
  `;
}

function renderStreakBanner(changes: Parameters<typeof calculateStreaks>[0]) {
  const banner = document.getElementById("streak-banner");
  if (!banner) return;

  const thresholdMs = getStreakBreakHours() * 3_600_000;
  const info = calculateStreaks(changes, thresholdMs);
  const showLongest = getShowLongestStreak();

  if (!info.isActive && info.currentMs === 0) {
    banner.innerHTML = `
      <div class="streak-banner streak-banner--inactive">
        <span class="streak-item">😴 Not currently wearing</span>
      </div>
    `;
    return;
  }

  const currentLabel = formatStreakDuration(info.currentMs, info.currentDays);
  const longestLabel = formatStreakDuration(info.longestMs, info.longestDays);

  banner.innerHTML = `
    <div class="streak-banner">
      <span class="streak-item streak-item--current">
        🔥 <strong>${currentLabel}</strong> <span class="streak-sub">current streak</span>
      </span>
      ${showLongest ? `
      <span class="streak-divider">|</span>
      <span class="streak-item streak-item--longest">
        🏆 <strong>${longestLabel}</strong> <span class="streak-sub">longest</span>
      </span>` : ""}
    </div>
  `;
}

async function loadFeed() {
  const status = document.getElementById("status");
  const feed = document.getElementById("feed");
  if (!status || !feed) return;

  status.classList.remove("error");
  status.textContent = "Loading…";

  try {
    const [page, allChanges] = await Promise.all([
      fetchChanges({ size: getDisplayCount() }),
      fetchAllChanges(),
    ]);
    status.textContent = `${page.count} of ${page.totalCount} changes`;
    renderStreakBanner(allChanges);
    await renderFeed(feed, page.data);
  } catch (err) {
    if (err instanceof AuthRequiredError) {
      renderLogin();
      return;
    }
    status.classList.add("error");
    status.textContent = err instanceof Error ? err.message : String(err);
  }
}

function renderAdmin() {
  const showLongest = getShowLongestStreak();

  app.innerHTML = `
    <header class="topbar topbar--admin">
      <div class="topbar-left">
        <a href="#" class="back-link">← Back</a>
        <h1>Admin</h1>
      </div>
    </header>

    <section class="admin-grid">
      <div class="admin-card">
        <div class="admin-card-icon">🔄</div>
        <div class="admin-card-body">
          <h2>Refresh feed</h2>
          <p>Reload the latest changes from DiapStash.</p>
          <button id="refresh-btn" class="primary">Refresh now</button>
        </div>
      </div>

      <div class="admin-card">
        <div class="admin-card-icon">🔑</div>
        <div class="admin-card-body">
          <h2>Account</h2>
          <p>Sign out of your DiapStash account.</p>
          <button id="logout-btn" class="danger">Sign out</button>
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

      <div class="admin-card admin-card--placeholder">
        <div class="admin-card-icon">🔔</div>
        <div class="admin-card-body">
          <h2>Notifications</h2>
          <p>Coming soon — set up alerts and reminders.</p>
        </div>
      </div>
    </section>
  `;

  app.querySelector<HTMLButtonElement>("#refresh-btn")!.addEventListener("click", async () => {
    const btn = app.querySelector<HTMLButtonElement>("#refresh-btn")!;
    btn.disabled = true;
    btn.textContent = "Refreshing…";
    try {
      await fetchChanges({ size: getDisplayCount() });
      btn.textContent = "Done!";
      setTimeout(() => { btn.textContent = "Refresh now"; btn.disabled = false; }, 1500);
    } catch {
      btn.textContent = "Error";
      setTimeout(() => { btn.textContent = "Refresh now"; btn.disabled = false; }, 1500);
    }
  });

  app.querySelector<HTMLButtonElement>("#logout-btn")!.addEventListener("click", () => {
    clearTokens();
    location.hash = "";
    renderLogin();
  });

  const saveDisplayBtn = app.querySelector<HTMLButtonElement>("#save-display-count")!;
  saveDisplayBtn.addEventListener("click", () => {
    const input = app.querySelector<HTMLInputElement>("#display-count")!;
    const n = parseInt(input.value, 10);
    if (!Number.isFinite(n) || n < 1) return;
    setDisplayCount(n);
    saveDisplayBtn.textContent = "Saved!";
    setTimeout(() => { saveDisplayBtn.textContent = "Save"; }, 1500);
  });

  const saveStreakBtn = app.querySelector<HTMLButtonElement>("#save-streak-break")!;
  saveStreakBtn.addEventListener("click", () => {
    const valueInput = app.querySelector<HTMLInputElement>("#streak-break-value")!;
    const unitSelect = app.querySelector<HTMLSelectElement>("#streak-break-unit")!;
    const n = parseFloat(valueInput.value);
    if (!Number.isFinite(n) || n < 0) return;
    const unit = unitSelect.value === "days" ? "days" : "hours";
    setStreakBreak(n, unit);
    saveStreakBtn.textContent = "Saved!";
    setTimeout(() => { saveStreakBtn.textContent = "Save"; }, 1500);
  });

  app.querySelector<HTMLInputElement>("#show-longest-streak")!.addEventListener("change", (e) => {
    setShowLongestStreak((e.target as HTMLInputElement).checked);
  });
}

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

void boot();
