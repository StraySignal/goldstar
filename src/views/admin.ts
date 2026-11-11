import { api } from "../api";
import { formatEventDelta } from "../core/events";
import { isInVacation } from "../core/settings";
import { EXCUSE_REASONS, effectiveExcuses, gapReason, longestUnexcused, wolfHoursUsed } from "../core/excuses";
import { streakBreakMs } from "../core/settings";
import type { AdminStatus, Change, Excuse, ExcuseReason, PanelEvent, Settings } from "../core/types";
import { startLogin } from "../oauth";
import { errorText, escapeHtml, flash, formatDateTime, toLocalDateInput, toLocalInput } from "../util";

type Navigate = (path: string) => void;

// ── Login ─────────────────────────────────────────────────────────────────────

export async function renderAdminGate(app: HTMLElement, navigate: Navigate) {
  const session = await api.session();
  if (session.loggedIn) return renderAdmin(app, navigate);

  app.innerHTML = `
    <div class="login">
      <h1>Admin</h1>
      ${session.configured
        ? `<form id="login-form">
             <p>Enter the admin password to manage the panel.</p>
             <input id="password" type="password" class="setting-input" autocomplete="current-password" required autofocus />
             <button class="primary" type="submit">Log in</button>
             <p id="login-error" class="status error"></p>
           </form>`
        : `<p class="status error">The admin page is disabled until <code>ADMIN_PASSWORD</code> is set in the server's <code>.env</code>.</p>`}
      <p><a href="/" class="back-link">← Back</a></p>
    </div>
  `;
  bindBack(app, navigate);
  app.querySelector<HTMLFormElement>("#login-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = app.querySelector<HTMLElement>("#login-error")!;
    try {
      await api.login(app.querySelector<HTMLInputElement>("#password")!.value);
      await renderAdmin(app, navigate);
    } catch (ex) {
      err.textContent = errorText(ex);
    }
  });
}

function bindBack(app: HTMLElement, navigate: Navigate) {
  app.querySelector<HTMLAnchorElement>(".back-link")?.addEventListener("click", (e) => {
    e.preventDefault();
    navigate("/");
  });
}

// ── Admin panel ───────────────────────────────────────────────────────────────

export async function renderAdmin(app: HTMLElement, navigate: Navigate) {
  let s: Settings, status: AdminStatus, events: PanelEvent[], excuses: Excuse[], changes: Change[];
  try {
    let feed;
    [s, status, events, excuses, feed] = await Promise.all([api.settings(), api.status(), api.events(), api.excuses(), api.feed()]);
    changes = feed.changes;
  } catch (err) {
    app.innerHTML = `<div class="login"><h1>Admin</h1><p class="status error">${escapeHtml(errorText(err))}</p></div>`;
    return;
  }

  const rerender = () => void renderAdmin(app, navigate);
  const chasterOn        = s.chasterEnabled;
  const chasterConnected = status.chasterConnected;
  const showLongest      = s.showLongestStreak;
  const lookback         = s.lookbackStart;
  const lookbackVal      = toLocalDateInput(lookback);
  const vacStart         = s.vacationStart;
  const vacEnd           = s.vacationEnd;
  const vacStartVal      = toLocalInput(vacStart);
  const vacEndVal        = toLocalInput(vacEnd);
  const targetLockId     = s.targetLockId;
  const nowInVacation    = isInVacation(s, Date.now());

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
          ${status.dstashConnected
            ? `<p>Connected to DiapStash.</p>
               <button id="dstash-disconnect-btn" class="danger">Disconnect DiapStash</button>`
            : `<p>Not connected — connect to start syncing your changes.</p>
               <button id="dstash-connect-btn" class="primary">Connect DiapStash</button>`}
          <p style="margin-top:12px"><button id="logout-btn">Log out of admin</button></p>
        </div>
      </div>

      <div class="admin-card">
        <div class="admin-card-icon">🔄</div>
        <div class="admin-card-body">
          <h2>Sync</h2>
          <p>The server syncs in the background. Only new changes are fetched.</p>
          <p class="muted" style="font-size:0.8em">${status.changeCount} changes · last synced ${status.syncedAt ? formatDateTime(status.syncedAt) : "never"}</p>
          ${status.lastSyncError ? `<p class="status error" style="font-size:0.8em">Last sync problem: ${escapeHtml(status.lastSyncError)}</p>` : ""}
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
            <button id="refresh-btn" class="primary">Sync new changes</button>
            <button id="repull-btn" class="danger">Re-pull full history</button>
          </div>
          <div class="setting-row">
            <label class="setting-label" for="sync-interval">Auto-sync every</label>
            <div class="setting-control">
              <input id="sync-interval" type="number" min="1" max="60" class="setting-input" value="${s.syncIntervalMinutes}" />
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
              <input id="display-count" type="number" min="1" max="200" class="setting-input" value="${s.displayCount}" />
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
              <input id="streak-break-value" type="number" min="1" max="365" step="1" class="setting-input" value="${s.streakBreakValue}" />
              <select id="streak-break-unit" class="setting-select">
                <option value="hours" ${s.streakBreakUnit === "hours" ? "selected" : ""}>hours</option>
                <option value="days"  ${s.streakBreakUnit === "days"  ? "selected" : ""}>days</option>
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

      ${breaksCardHtml(s, excuses, changes)}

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
          <p>The panel will add or remove time from this Chaster lock based on your rules below. Nothing is applied until a lock is set.</p>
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
          <p>Events (punishments & rewards) are only tracked from this date onward. Changes before this date are ignored. Setting it far back applies every past event to the lock.</p>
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
              <input id="punishment-value" type="number" min="0" max="720" step="1" class="setting-input" value="${s.punishmentValue}" />
              <select id="punishment-unit" class="setting-select">
                <option value="hours" ${s.punishmentUnit === "hours" ? "selected" : ""}>hours</option>
                <option value="days"  ${s.punishmentUnit === "days"  ? "selected" : ""}>days</option>
              </select>
              <button id="save-punishment" class="primary">Save</button>
            </div>
          </div>

          <p class="setting-section-label" style="margin-top:16px">Overnight miss</p>
          <div class="setting-row">
            <label class="setting-label toggle-label" for="overnight-punishment-enabled">
              <span>Enabled</span>
              <span class="toggle-wrap">
                <input id="overnight-punishment-enabled" type="checkbox" class="toggle-input" ${s.overnightPunishmentEnabled ? "checked" : ""} />
                <span class="toggle-track"><span class="toggle-thumb"></span></span>
              </span>
            </label>
          </div>
          <div class="setting-row">
            <label class="setting-label" for="overnight-punishment-hours">Per miss</label>
            <div class="setting-control">
              <input id="overnight-punishment-hours" type="number" min="0" max="72" step="0.5" class="setting-input" value="${s.overnightPunishmentHours}" />
              <span class="setting-unit">hours</span>
              <button id="save-overnight-punishment" class="primary">Save</button>
            </div>
          </div>

          <p class="setting-section-label" style="margin-top:16px">Milestone miss</p>
          <div class="setting-row">
            <label class="setting-label" for="milestone-miss-hours">Per miss</label>
            <div class="setting-control">
              <input id="milestone-miss-hours" type="number" min="0" max="720" step="1" class="setting-input" value="${s.milestoneMissPunishmentHours}" />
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
                <input id="streak-reward-enabled" type="checkbox" class="toggle-input" ${s.streakRewardEnabled ? "checked" : ""} />
                <span class="toggle-track"><span class="toggle-thumb"></span></span>
              </span>
            </label>
          </div>
          <div class="setting-row">
            <label class="setting-label" for="streak-reward-days">Every N days</label>
            <div class="setting-control">
              <input id="streak-reward-days" type="number" min="1" max="365" step="1" class="setting-input" value="${s.streakRewardDays}" />
              <span class="setting-unit">days</span>
            </div>
          </div>
          <div class="setting-row">
            <label class="setting-label" for="streak-reward-hours">Remove</label>
            <div class="setting-control">
              <input id="streak-reward-hours" type="number" min="0" max="72" step="0.5" class="setting-input" value="${s.streakRewardHours}" />
              <span class="setting-unit">hours</span>
              <button id="save-streak-reward" class="primary">Save</button>
            </div>
          </div>

          <p class="setting-section-label" style="margin-top:16px">Overnight wear</p>
          <div class="setting-row">
            <label class="setting-label toggle-label" for="overnight-reward-enabled">
              <span>Enabled</span>
              <span class="toggle-wrap">
                <input id="overnight-reward-enabled" type="checkbox" class="toggle-input" ${s.overnightRewardEnabled ? "checked" : ""} />
                <span class="toggle-track"><span class="toggle-thumb"></span></span>
              </span>
            </label>
          </div>
          <div class="setting-row">
            <label class="setting-label" for="overnight-reward-hours">Per night</label>
            <div class="setting-control">
              <input id="overnight-reward-hours" type="number" min="0" max="72" step="0.5" class="setting-input" value="${s.overnightRewardHours}" />
              <span class="setting-unit">hours</span>
              <button id="save-overnight-reward" class="primary">Save</button>
            </div>
          </div>

          <p class="setting-section-label" style="margin-top:16px">Streak milestone — day off</p>
          <div class="setting-row">
            <label class="setting-label toggle-label" for="milestone-enabled">
              <span>Enabled</span>
              <span class="toggle-wrap">
                <input id="milestone-enabled" type="checkbox" class="toggle-input" ${s.milestoneEnabled ? "checked" : ""} />
                <span class="toggle-track"><span class="toggle-thumb"></span></span>
              </span>
            </label>
          </div>
          <div class="setting-row">
            <label class="setting-label" for="milestone-days">Every N days</label>
            <div class="setting-control">
              <input id="milestone-days" type="number" min="1" max="365" step="1" class="setting-input" value="${s.milestoneDays}" />
              <span class="setting-unit">days</span>
            </div>
          </div>
          <div class="setting-row">
            <label class="setting-label" for="milestone-window-hours">Lock back up within</label>
            <div class="setting-control">
              <input id="milestone-window-hours" type="number" min="1" max="72" step="1" class="setting-input" value="${s.milestoneWindowHours}" />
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
              <input id="wday-start" type="time" class="setting-input" value="${s.overnightWeekdayStart}" />
              <span class="setting-unit">to</span>
              <input id="wday-end" type="time" class="setting-input" value="${s.overnightWeekdayEnd}" />
              <button id="save-wday-window" class="primary">Save</button>
            </div>
          </div>

          <p class="setting-section-label" style="margin-top:12px">Weekend (Sat–Sun)</p>
          <div class="setting-row">
            <label class="setting-label">From</label>
            <div class="setting-control">
              <input id="wend-start" type="time" class="setting-input" value="${s.overnightWeekendStart}" />
              <span class="setting-unit">to</span>
              <input id="wend-end" type="time" class="setting-input" value="${s.overnightWeekendEnd}" />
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
            <button id="retry-events-btn">Retry failed</button>
            <button id="clear-events-btn" class="danger">Clear log</button>
          </div>
          ${renderEventLogHtml(events)}
        </div>
      </div>

    </section>
  `;

  bindBack(app, navigate);

  const $  = <T extends HTMLElement = HTMLElement>(sel: string) => app.querySelector<T>(sel);
  const num = (sel: string) => parseFloat($<HTMLInputElement>(sel)!.value);
  const val = (sel: string) => $<HTMLInputElement>(sel)!.value;

  /** Save a settings patch from a button; flashes the result. */
  function onSave(btnSel: string, build: () => Partial<Settings> | null, after?: () => void) {
    const btn = $<HTMLButtonElement>(btnSel);
    btn?.addEventListener("click", async () => {
      const patch = build();
      if (!patch) { flash(btn, "Check the values"); return; }
      try {
        s = await api.saveSettings(patch);
        if (after) after(); else flash(btn, "Saved!");
      } catch (err) {
        flash(btn, errorText(err));
      }
    });
  }

  /** Toggle checkbox → boolean setting. */
  function onToggle(sel: string, key: keyof Settings, after?: (on: boolean) => void) {
    $<HTMLInputElement>(sel)?.addEventListener("change", async (e) => {
      const on = (e.target as HTMLInputElement).checked;
      await api.saveSettings({ [key]: on } as Partial<Settings>).catch(console.error);
      after?.(on);
    });
  }

  const ok = (...ns: number[]) => ns.every(n => Number.isFinite(n) && n >= 0);

  // ── Accounts ──
  $("#dstash-connect-btn")?.addEventListener("click", () => {
    startLogin("dstash", status.dsClientId).catch(err => alert(errorText(err)));
  });
  $("#dstash-disconnect-btn")?.addEventListener("click", async () => {
    if (!confirm("Disconnect DiapStash? Syncing stops until you connect again.")) return;
    await api.disconnect("dstash");
    rerender();
  });
  $("#logout-btn")?.addEventListener("click", async () => {
    await api.logout();
    navigate("/");
  });

  // ── Sync ──
  $<HTMLButtonElement>("#refresh-btn")!.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    btn.disabled = true; btn.textContent = "Syncing…";
    try {
      const r = await api.sync();
      btn.textContent = r.error ? "Problem — see above" : `Done — ${r.changeCount} changes`;
      setTimeout(rerender, 1200);
    } catch (err) {
      flash(btn, errorText(err));
    }
  });
  $<HTMLButtonElement>("#repull-btn")!.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    btn.disabled = true; btn.textContent = "Re-pulling…";
    try {
      const r = await api.sync(true);
      btn.textContent = r.error ? "Problem — see above" : `Done — ${r.changeCount} changes`;
      setTimeout(rerender, 1200);
    } catch (err) {
      flash(btn, errorText(err));
    }
  });
  onSave("#save-sync-interval", () => {
    const n = num("#sync-interval");
    return ok(n) && n >= 1 ? { syncIntervalMinutes: Math.round(n) } : null;
  });

  // ── Display / streak ──
  onSave("#save-display-count", () => {
    const n = num("#display-count");
    return ok(n) && n >= 1 ? { displayCount: Math.round(n) } : null;
  });
  onSave("#save-streak-break", () => {
    const n = num("#streak-break-value");
    return ok(n) ? { streakBreakValue: n, streakBreakUnit: val("#streak-break-unit") === "days" ? "days" : "hours" } : null;
  });
  onToggle("#show-longest-streak", "showLongestStreak");

  // ── Breaks ──
  onSave("#save-wolf-hours", () => {
    const n = num("#wolf-hours");
    return ok(n) ? { wolfHoursPerWeek: n } : null;
  }, rerender);
  onSave("#save-grace-hours", () => {
    const n = num("#grace-hours");
    return ok(n) ? { punishmentGraceHours: n } : null;
  });
  const addExcuse = async (btn: HTMLButtonElement, e: Parameters<typeof api.addExcuse>[0]) => {
    try { await api.addExcuse(e); rerender(); }
    catch (err) { flash(btn, errorText(err)); }
  };
  $<HTMLButtonElement>("#add-daycare-btn")?.addEventListener("click", (ev) => {
    const date = val("#daycare-date");
    if (date) void addExcuse(ev.currentTarget as HTMLButtonElement, { reason: "daycare", date });
  });
  $<HTMLButtonElement>("#add-excuse-btn")?.addEventListener("click", (ev) => {
    const start = new Date(val("#excuse-start")).getTime(), end = new Date(val("#excuse-end")).getTime();
    if (!(end > start)) { flash(ev.currentTarget as HTMLButtonElement, "Check the times"); return; }
    void addExcuse(ev.currentTarget as HTMLButtonElement,
      { reason: val("#excuse-reason") as ExcuseReason, start, end, note: val("#excuse-note") });
  });
  app.querySelectorAll<HTMLButtonElement>(".excuse-gap-btn").forEach(btn => btn.addEventListener("click", () => {
    const reason = app.querySelector<HTMLSelectElement>(`#gap-reason-${btn.dataset.i}`)!.value as ExcuseReason;
    void addExcuse(btn, { reason, start: Number(btn.dataset.start), end: Number(btn.dataset.end) });
  }));
  app.querySelectorAll<HTMLButtonElement>(".delete-excuse-btn").forEach(btn => btn.addEventListener("click", async () => {
    await api.deleteExcuse(btn.dataset.id!);
    rerender();
  }));

  // ── Chaster ──
  onToggle("#chaster-enabled", "chasterEnabled", (on) => {
    const section = $("#chaster-section");
    if (section) section.style.display = on ? "" : "none";
  });
  $("#chaster-connect-btn")?.addEventListener("click", () => {
    startLogin("chaster", status.chasterClientId).catch(err => alert(errorText(err)));
  });
  $("#chaster-disconnect-btn")?.addEventListener("click", async () => {
    await api.disconnect("chaster");
    rerender();
  });

  $("#load-locks-btn")?.addEventListener("click", async (e) => {
    const btn    = e.currentTarget as HTMLButtonElement;
    const lockStatus = $("#lock-status")!;
    const picker = $("#lock-picker")!;
    btn.disabled = true; btn.textContent = "Loading…";
    try {
      const locks = await api.locks();
      if (locks.length === 0) {
        lockStatus.textContent = "No locks found on your Chaster account.";
        return;
      }
      picker.style.display = "block";
      picker.innerHTML = `
        <select id="lock-select" class="setting-select" style="flex:1;min-width:180px">
          <option value="">— choose a lock —</option>
          ${locks.map(l => `<option value="${escapeHtml(l._id)}">${escapeHtml(l.title || l._id)} (${escapeHtml(l.status)})</option>`).join("")}
        </select>
        <button id="pick-lock-btn" class="primary" style="margin-left:8px">Select</button>
      `;
      picker.querySelector("#pick-lock-btn")!.addEventListener("click", async () => {
        const id = picker.querySelector<HTMLSelectElement>("#lock-select")!.value;
        if (!id) return;
        await api.saveSettings({ targetLockId: id });
        rerender();
      });
    } catch (err) {
      lockStatus.textContent = errorText(err);
    } finally {
      btn.disabled = false; btn.textContent = "Load my locks";
    }
  });

  $("#create-lock-btn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    if (!confirm("Create a new 1-hour self-lock on Chaster for the panel to steer?")) return;
    btn.disabled = true; btn.textContent = "Creating…";
    try {
      await api.createLock();
      rerender();
    } catch (err) {
      $("#lock-status")!.textContent = errorText(err);
      btn.disabled = false; btn.textContent = "Create new lock";
    }
  });

  $("#clear-lock-btn")?.addEventListener("click", async () => {
    await api.saveSettings({ targetLockId: null });
    rerender();
  });

  onSave("#save-lock-id-btn", () => {
    const id = val("#lock-id-input").trim();
    return id ? { targetLockId: id } : null;
  }, rerender);

  // ── Lookback ──
  onSave("#save-lookback-btn", () => {
    const v = val("#lookback-date");
    return v ? { lookbackStart: new Date(`${v}T00:00`).getTime() } : null;
  }, rerender);
  $("#clear-lookback-btn")?.addEventListener("click", async () => {
    await api.saveSettings({ lookbackStart: null });
    rerender();
  });

  // ── Punishments ──
  onSave("#save-punishment", () => {
    const n = num("#punishment-value");
    return ok(n) ? { punishmentValue: n, punishmentUnit: val("#punishment-unit") === "days" ? "days" : "hours" } : null;
  });
  onToggle("#overnight-punishment-enabled", "overnightPunishmentEnabled");
  onSave("#save-overnight-punishment", () => {
    const n = num("#overnight-punishment-hours");
    return ok(n) ? { overnightPunishmentHours: n } : null;
  });
  onSave("#save-milestone-miss", () => {
    const n = num("#milestone-miss-hours");
    return ok(n) ? { milestoneMissPunishmentHours: n } : null;
  });

  // ── Rewards ──
  onToggle("#streak-reward-enabled", "streakRewardEnabled");
  onSave("#save-streak-reward", () => {
    const days = num("#streak-reward-days"), hours = num("#streak-reward-hours");
    return ok(days, hours) && days >= 1 ? { streakRewardDays: Math.round(days), streakRewardHours: hours } : null;
  });
  onToggle("#overnight-reward-enabled", "overnightRewardEnabled");
  onSave("#save-overnight-reward", () => {
    const n = num("#overnight-reward-hours");
    return ok(n) ? { overnightRewardHours: n } : null;
  });
  onToggle("#milestone-enabled", "milestoneEnabled");
  onSave("#save-milestone", () => {
    const days = num("#milestone-days"), hours = num("#milestone-window-hours");
    return ok(days, hours) && days >= 1 ? { milestoneDays: Math.round(days), milestoneWindowHours: hours } : null;
  });

  // ── Overnight windows ──
  onSave("#save-wday-window", () => ({ overnightWeekdayStart: val("#wday-start"), overnightWeekdayEnd: val("#wday-end") }));
  onSave("#save-wend-window", () => ({ overnightWeekendStart: val("#wend-start"), overnightWeekendEnd: val("#wend-end") }));

  // ── Vacation ──
  onSave("#save-vacation-btn", () => {
    const start = val("#vacation-start"), end = val("#vacation-end");
    if (!start || !end) return null;
    const startMs = new Date(start).getTime(), endMs = new Date(end).getTime();
    return endMs > startMs ? { vacationStart: startMs, vacationEnd: endMs } : null;
  }, rerender);
  $("#clear-vacation-btn")?.addEventListener("click", async () => {
    await api.saveSettings({ vacationStart: null, vacationEnd: null });
    rerender();
  });

  // ── Event log ──
  $("#sync-events-btn")!.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    btn.disabled = true; btn.textContent = "Applying…";
    try {
      await api.sync();
      flash(btn, "Done!");
      setTimeout(rerender, 1000);
    } catch (err) {
      flash(btn, errorText(err));
    }
  });
  $("#retry-events-btn")!.addEventListener("click", async () => {
    await api.retryEvents();
    setTimeout(rerender, 1500);
  });
  $("#clear-events-btn")!.addEventListener("click", async () => {
    if (!confirm("Clear the event log? Events still inside the lookback window will be recalculated and applied again on the next sync.")) return;
    await api.clearEvents();
    rerender();
  });
}

// ── Event log HTML helper ─────────────────────────────────────────────────────

function renderEventLogHtml(events: PanelEvent[]): string {
  const log = [...events].sort((a, b) => b.triggeredAt - a.triggeredAt).slice(0, 50);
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

// ── Breaks card ───────────────────────────────────────────────────────────────

const reasonOptions = (selected?: ExcuseReason) => (Object.keys(EXCUSE_REASONS) as ExcuseReason[])
  .map(r => `<option value="${r}" ${r === selected ? "selected" : ""}>${EXCUSE_REASONS[r].emoji} ${EXCUSE_REASONS[r].label}</option>`)
  .join("");

const fmtRange = (a: number, b: number) => {
  const f = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  return `${f.format(new Date(a))} → ${f.format(new Date(b))}`;
};

/** Gaps over the streak threshold in the last 30 days (plus an ongoing one). */
function recentGaps(changes: Change[], thresholdMs: number, now: number): Array<{ start: number; end: number; ongoing: boolean }> {
  const out: Array<{ start: number; end: number; ongoing: boolean }> = [];
  const since = now - 30 * 86_400_000;
  const ms = (t: string | null) => (t ? new Date(t).getTime() : null);
  const latestEnd = changes.length ? ms(changes[0].endTime) : null;
  if (latestEnd && now - latestEnd >= thresholdMs) out.push({ start: latestEnd, end: now, ongoing: true });
  for (let i = 0; i < changes.length - 1; i++) {
    const end = ms(changes[i].startTime), start = ms(changes[i + 1].endTime);
    if (start == null || end == null || start < since) continue;
    if (end - start >= thresholdMs) out.push({ start, end, ongoing: false });
  }
  return out;
}

function breaksCardHtml(s: Settings, excuses: Excuse[], changes: Change[]): string {
  const now = Date.now();
  const iv = effectiveExcuses(excuses, s.wolfHoursPerWeek, now);
  const threshold = streakBreakMs(s);
  const gaps = recentGaps(changes, threshold, now);
  const used = wolfHoursUsed(excuses, s.wolfHoursPerWeek, now);
  const recent = [...excuses].filter(e => e.end > now - 30 * 86_400_000).sort((a, b) => b.start - a.start);

  const gapRows = gaps.map((g, i) => {
    const counts = longestUnexcused(g.start, g.end, iv) >= threshold;
    const reason = gapReason(g.start, g.end, iv);
    const hours = Math.round((g.end - g.start) / 3_600_000);
    // An ongoing break gets an excuse for the next 12h; add another if it runs longer
    const exEnd = g.ongoing ? now + 12 * 3_600_000 : g.end;
    return `<div class="event-log-row">
      <span class="event-desc">${escapeHtml(fmtRange(g.start, g.end))}${g.ongoing ? " (ongoing)" : ""} · ${hours}h</span>
      <span class="event-status ${counts ? "event-status--error" : "event-status--ok"}">${
        counts ? (reason ? "partly excused" : "counts as a break") : `${EXCUSE_REASONS[reason!].emoji} excused`}</span>
      ${counts ? `<select id="gap-reason-${i}" class="setting-select">${reasonOptions()}</select>
        <button class="primary excuse-gap-btn" data-i="${i}" data-start="${g.start}" data-end="${exEnd}">Excuse</button>` : ""}
    </div>`;
  }).join("");

  const excuseRows = recent.map(e => `<div class="event-log-row">
      <span class="event-icon">${EXCUSE_REASONS[e.reason].emoji}</span>
      <span class="event-desc">${escapeHtml(EXCUSE_REASONS[e.reason].label)}${e.note ? ` (${escapeHtml(e.note)})` : ""}</span>
      <span class="event-time">${escapeHtml(fmtRange(e.start, e.end))}</span>
      <button class="danger delete-excuse-btn" data-id="${escapeHtml(e.id)}">Remove</button>
    </div>`).join("");

  return `
      <div class="admin-card">
        <div class="admin-card-icon">🧸</div>
        <div class="admin-card-body">
          <h2>Breaks</h2>
          <p>Excused breaks pause your streak instead of breaking it, and aren't punished.</p>

          <p class="setting-section-label">Breaks in the last 30 days</p>
          ${gapRows ? `<div class="event-log">${gapRows}</div>` : `<p class="muted">No breaks over your streak threshold.</p>`}

          <p class="setting-section-label" style="margin-top:16px">Plan a daycare day</p>
          <p class="muted" style="font-size:0.8em">Covers 5 PM the evening before through noon the day after.</p>
          <div class="setting-row"><div class="setting-control">
            <input id="daycare-date" type="date" class="setting-input" />
            <button id="add-daycare-btn" class="primary">Add</button>
          </div></div>

          <p class="setting-section-label" style="margin-top:16px">Add a break</p>
          <div class="setting-row"><div class="setting-control" style="flex-wrap:wrap">
            <select id="excuse-reason" class="setting-select">${reasonOptions()}</select>
            <input id="excuse-start" type="datetime-local" class="setting-input" />
            <input id="excuse-end" type="datetime-local" class="setting-input" />
            <input id="excuse-note" type="text" class="setting-input" placeholder="note (private)" maxlength="200" />
            <button id="add-excuse-btn" class="primary">Add</button>
          </div></div>

          <p class="setting-section-label" style="margin-top:16px">🐺 Wolf mode allowance</p>
          <div class="setting-row">
            <label class="setting-label" for="wolf-hours">${used.toFixed(1)}h used this week, allowed</label>
            <div class="setting-control">
              <input id="wolf-hours" type="number" min="0" max="168" step="1" class="setting-input" value="${s.wolfHoursPerWeek}" />
              <span class="setting-unit">h/week</span>
              <button id="save-wolf-hours" class="primary">Save</button>
            </div>
          </div>

          <div class="setting-row">
            <label class="setting-label" for="grace-hours">Grace before punishing</label>
            <div class="setting-control">
              <input id="grace-hours" type="number" min="0" max="72" step="1" class="setting-input" value="${s.punishmentGraceHours}" />
              <span class="setting-unit">hours</span>
              <button id="save-grace-hours" class="primary">Save</button>
            </div>
          </div>

          ${excuseRows ? `<p class="setting-section-label" style="margin-top:16px">Recent and planned</p><div class="event-log">${excuseRows}</div>` : ""}
        </div>
      </div>`;
}
