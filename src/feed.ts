import type { Change, ChangeDiaper, PanelEvent, TypeRef } from "./core/types";
import { formatEventDelta } from "./core/events";
import { EXCUSE_REASONS, gapReason, longestUnexcused, type Interval } from "./core/excuses";

const GAP_MIN_PX = 20;
const GAP_MAX_PX = 100;
const NO_DIAPER_THRESHOLD_MS = 30 * 60 * 1000; // 30 min

export interface FeedOptions {
  punishmentPerInfractionMs?: number;
  /** What each counted break costs, for the tag text. */
  penaltyKind?: "diaper" | "cage";
  /** Breaks before this time (the lookback date) never show a punishment tag; null = none do. */
  countFrom?: number | null;
  streakBreakThresholdMs?: number;
  events?: PanelEvent[];
  types?: Record<number, TypeRef | null>;
  /** Effective excused breaks: shown with their reason and never marked as punishment. */
  intervals?: Interval[];
}

export function renderFeed(container: HTMLElement, changes: Change[], opts: FeedOptions = {}): void {
  if (changes.length === 0) {
    container.innerHTML = `<div class="empty">No changes to show.</div>`;
    return;
  }

  const typeMap = new Map<number, TypeRef | null>(
    Object.entries(opts.types ?? {}).map(([id, ref]) => [Number(id), ref]),
  );

  // Build segments: for each consecutive pair, compute the no-diaper gap
  // changes sorted newest-first; between changes[i] and changes[i+1]:
  //   no-diaper = startTime[i] - endTime[i+1]  (if endTime[i+1] exists and is before startTime[i])
  interface Segment {
    change: Change;
    noDiaperAfterMs: number; // gap between endTime of this change and startTime of the one above it
  }
  const segments: Segment[] = changes.map((c, i) => {
    if (i === 0) return { change: c, noDiaperAfterMs: 0 };
    const newerStart = changes[i - 1].startTime ? new Date(changes[i - 1].startTime!).getTime() : null;
    const thisEnd = c.endTime ? new Date(c.endTime).getTime() : null;
    const gap = newerStart != null && thisEnd != null ? Math.max(newerStart - thisEnd, 0) : 0;
    return { change: c, noDiaperAfterMs: gap };
  });

  // Collect all no-diaper durations > threshold for log scaling
  const noDiaperGaps = segments.slice(1).map((s) => s.noDiaperAfterMs).filter((ms) => ms > NO_DIAPER_THRESHOLD_MS);
  const logVals = noDiaperGaps.map((ms) => Math.log(ms));
  const logMin = logVals.length ? Math.min(...logVals) : 0;
  const logMax = logVals.length ? Math.max(...logVals) : 0;

  function gapHeight(ms: number): number {
    if (!ms || ms <= NO_DIAPER_THRESHOLD_MS) return GAP_MIN_PX;
    if (logMin === logMax) return (GAP_MIN_PX + GAP_MAX_PX) / 2;
    const t = (Math.log(ms) - logMin) / (logMax - logMin);
    return GAP_MIN_PX + t * (GAP_MAX_PX - GAP_MIN_PX);
  }

  const breakThresholdMs = opts.streakBreakThresholdMs ?? NO_DIAPER_THRESHOLD_MS;
  const punishmentMs = opts.punishmentPerInfractionMs;
  const intervals    = opts.intervals ?? [];
  // Punishment tag (if any) and excuse label for a gap
  function gapInfo(start: number, end: number): { punish?: number; reason: ReturnType<typeof gapReason> } {
    const reason = gapReason(start, end, intervals);
    const counts = opts.countFrom != null && start >= opts.countFrom
      && longestUnexcused(start, end, intervals) >= breakThresholdMs;
    return { punish: punishmentMs && counts ? punishmentMs : undefined, reason };
  }

  // Sort events newest-first; each will be injected once at its natural position.
  const allEvents = [...(opts.events ?? [])].sort((a, b) => b.triggeredAt - a.triggeredAt);
  const usedEventIds = new Set<string>();

  function appendEventsInRange(parent: HTMLElement, startMs: number, endMs: number) {
    for (const ev of allEvents) {
      if (usedEventIds.has(ev.id)) continue;
      if (ev.triggeredAt >= startMs && ev.triggeredAt <= endMs) {
        parent.appendChild(renderConnector(GAP_MIN_PX));
        parent.appendChild(renderEventItem(ev));
        usedEventIds.add(ev.id);
      }
    }
  }

  const timeline = document.createElement("div");
  timeline.className = "timeline";

  // Events newer than the most recent displayed change go at the top.
  const latestStart = changes[0].startTime ? new Date(changes[0].startTime).getTime() : Date.now();
  appendEventsInRange(timeline, latestStart, Date.now());

  // If the most recent change has already ended, show an ongoing no-diaper at the top
  const latestEnd = changes[0].endTime ? new Date(changes[0].endTime).getTime() : null;
  if (latestEnd != null && latestEnd < Date.now()) {
    const ongoingMs = Date.now() - latestEnd;
    const g = gapInfo(latestEnd, Date.now());
    timeline.appendChild(renderNoDiaperItem(ongoingMs, true, g.punish, g.reason, opts.penaltyKind));
    timeline.appendChild(renderConnector(GAP_MIN_PX));
    // Events between latestEnd and latestStart (i.e. during the current gap)
    appendEventsInRange(timeline, latestEnd, latestStart - 1);
  }

  for (let i = 0; i < segments.length; i++) {
    const { change } = segments[i];
    const isLast = i === segments.length - 1;
    const nextGapForDot = isLast ? 0 : segments[i + 1].noDiaperAfterMs;

    try {
      timeline.appendChild(renderTimelineItem(change, typeMap, isLast && nextGapForDot <= NO_DIAPER_THRESHOLD_MS));
    } catch (e) {
      console.warn("Failed to render entry", change, e);
      const fallback = document.createElement("div");
      fallback.className = "tl-item";
      const dot = document.createElement("span"); dot.className = "tl-dot";
      fallback.appendChild(dot);
      const err = document.createElement("article");
      err.className = "entry entry--error";
      err.textContent = "(entry could not be displayed)";
      fallback.appendChild(err);
      timeline.appendChild(fallback);
    }

    // Events that triggered during this change's wearing window
    if (change.startTime && change.endTime) {
      const cStart = new Date(change.startTime).getTime();
      const cEnd   = new Date(change.endTime).getTime();
      appendEventsInRange(timeline, cStart, cEnd);
    }

    if (!isLast) {
      const nextGap  = segments[i + 1].noDiaperAfterMs;
      const olderEnd = changes[i + 1].endTime ? new Date(changes[i + 1].endTime!).getTime() : null;
      const thiStart = change.startTime ? new Date(change.startTime).getTime() : null;

      if (nextGap > NO_DIAPER_THRESHOLD_MS) {
        const g = olderEnd !== null && thiStart !== null ? gapInfo(olderEnd, thiStart) : { punish: undefined, reason: null };
        timeline.appendChild(renderConnector(GAP_MIN_PX));
        timeline.appendChild(renderNoDiaperItem(nextGap, false, g.punish, g.reason, opts.penaltyKind));
        timeline.appendChild(renderConnector(GAP_MIN_PX));
      } else {
        timeline.appendChild(renderConnector(gapHeight(nextGap)));
      }

      // Events in the gap between this (newer) and the next (older) change
      if (olderEnd !== null && thiStart !== null) {
        appendEventsInRange(timeline, olderEnd, thiStart);
      }
    }
  }

  // Any remaining events (older than the oldest displayed change) go at the bottom
  for (const ev of allEvents) {
    if (usedEventIds.has(ev.id)) continue;
    timeline.appendChild(renderConnector(GAP_MIN_PX));
    timeline.appendChild(renderEventItem(ev));
    usedEventIds.add(ev.id);
  }

  container.replaceChildren(timeline);
}

function renderEventItem(ev: PanelEvent): HTMLElement {
  const item = document.createElement("div");
  item.className = "tl-item tl-item--event";

  const dot = document.createElement("span");
  const isPunishment = ev.type.startsWith("punishment_");
  const isInfo       = ev.debtMs === 0;
  dot.className = `tl-dot tl-dot--event${isPunishment ? " tl-dot--punishment" : isInfo ? " tl-dot--info" : " tl-dot--reward"}`;
  item.appendChild(dot);

  const card = document.createElement("article");
  card.className = `event-card${isPunishment ? " event-card--punishment" : isInfo ? " event-card--info" : " event-card--reward"}`;

  const icon = isPunishment ? (ev.debtKind === "cage" ? "🔒" : "🍼") : isInfo ? "🏆" : "✨";
  const delta = formatEventDelta(ev.debtMs, ev.debtKind);
  const d = new Date(ev.triggeredAt);
  const dateStr = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(d);

  card.innerHTML = `
    <span class="event-icon">${icon}</span>
    <div class="event-body">
      <span class="event-desc">${escape(ev.description)}</span>
      ${delta ? `<span class="event-delta">${escape(delta)}</span>` : ""}
    </div>
    <div class="event-meta">
      <span class="event-time">${dateStr}</span>
    </div>
  `;
  item.appendChild(card);
  return item;
}

function renderConnector(heightPx: number): HTMLElement {
  const el = document.createElement("div");
  el.className = "tl-connector";
  el.style.height = `${heightPx}px`;
  return el;
}

function renderNoDiaperItem(ms: number, ongoing = false, punishmentMs?: number, reason: keyof typeof EXCUSE_REASONS | null = null, penaltyKind: "diaper" | "cage" = "diaper"): HTMLElement {
  const item = document.createElement("div");
  item.className = "tl-item";

  const dot = document.createElement("span");
  dot.className = "tl-dot tl-dot--none";
  item.appendChild(dot);

  const card = document.createElement("article");
  card.className = `entry entry--none${ongoing ? " entry--ongoing" : ""}${punishmentMs ? " entry--infraction" : ""}`;
  const durLabel = ongoing ? `${formatDuration(ms)} and counting` : formatDuration(ms);
  const punishmentTag = punishmentMs
    ? `<span class="punishment-tag">+${formatDuration(punishmentMs)} ${penaltyKind === "cage" ? "cage" : "diaper"} debt</span>`
    : "";
  const label = reason ? `${EXCUSE_REASONS[reason].emoji} ${EXCUSE_REASONS[reason].label}` : "😢 Taking a break!";
  if (reason) card.classList.add("entry--excused");
  card.innerHTML = `<span class="no-diaper-label">${label}</span><span class="no-diaper-dur">${durLabel}</span>${punishmentTag}`;
  item.appendChild(card);

  return item;
}

function renderTimelineItem(c: Change, typeMap: Map<number, TypeRef | null>, isLast: boolean): HTMLElement {
  const item = document.createElement("div");
  item.className = "tl-item";

  const dot = document.createElement("span");
  dot.className = `tl-dot${c.state ? ` dot-${c.state}` : ""}`;
  item.appendChild(dot);

  item.appendChild(renderEntry(c, typeMap, isLast));
  return item;
}

function renderEntry(c: Change, typeMap: Map<number, TypeRef | null>, _isLast: boolean): HTMLElement {
  const el = document.createElement("article");
  el.className = "entry";

  const head = document.createElement("div");
  head.className = "entry-head";
  const timeGroup = document.createElement("span");
  timeGroup.className = "time-group";
  timeGroup.appendChild(timeEl(c.startTime ?? c.createdAt));
  if (c.startTime && c.endTime) {
    const wornMs = new Date(c.endTime).getTime() - new Date(c.startTime).getTime();
    if (wornMs > 0) {
      const dur = document.createElement("span");
      dur.className = "worn-dur";
      dur.textContent = formatDuration(wornMs);
      timeGroup.appendChild(dur);
    }
  }
  head.appendChild(timeGroup);
  head.appendChild(badgesEl(c));
  el.appendChild(head);

  const body = document.createElement("div");
  body.className = "entry-body";

  const diapers = c.diapers ?? [];
  if (diapers.length === 0) {
    const empty = document.createElement("div");
    empty.className = "diaper diaper--none";
    empty.textContent = "Taking a break!";
    body.appendChild(empty);
  } else {
    body.appendChild(renderDiapers(diapers, typeMap));
  }

  if (c.wetness != null || c.messyLevel != null) {
    const lv = document.createElement("div");
    lv.className = "levels";
    if (c.wetness != null) lv.appendChild(levelEl("wet", c.wetness));
    if (c.messyLevel != null) lv.appendChild(levelEl("messy", c.messyLevel));
    body.appendChild(lv);
  }

  if (c.note) {
    const n = document.createElement("div");
    n.className = "note";
    n.textContent = c.note;
    body.appendChild(n);
  }

  if (c.tags != null) {
    const tags = parseTags(c.tags as unknown);
    if (tags.length) {
      const wrap = document.createElement("div");
      wrap.className = "tags";
      for (const t of tags) {
        const s = document.createElement("span");
        s.className = "tag";
        s.textContent = t;
        wrap.appendChild(s);
      }
      body.appendChild(wrap);
    }
  }

  el.appendChild(body);
  return el;
}

function renderDiapers(diapers: ChangeDiaper[], typeMap: Map<number, TypeRef | null>): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "diapers-row";

  const [main, ...layers] = diapers;

  const mainEl = document.createElement("div");
  mainEl.className = "diaper diaper--main";
  const mainType = typeMap.get(main.typeId) ?? null;
  const mainName = mainType?.name ?? `Type #${main.typeId}`;
  const mainBrand = mainType?.brand_code ?? null;
  const mainImg = mainType?.imageUrl
    ? `<img class="type-img type-img--main" src="${escape(mainType.imageUrl)}" alt="${escape(mainName)}" loading="lazy" />`
    : `<span class="type-img type-img--main type-img-placeholder"></span>`;
  mainEl.innerHTML = `
    ${mainImg}
    <span class="diaper-info">
      <span class="name">${escape(mainName)}</span>
      ${mainBrand ? `<span class="brand">${escape(mainBrand)}</span>` : ""}
      ${main.size ? `<span class="size">${escape(main.size)}</span>` : ""}
    </span>
  `;
  wrap.appendChild(mainEl);

  if (layers.length > 0) {
    const layersEl = document.createElement("div");
    layersEl.className = "diapers-layers";
    for (const d of layers) {
      const t = typeMap.get(d.typeId) ?? null;
      const name = t?.name ?? `Type #${d.typeId}`;
      const img = t?.imageUrl
        ? `<img class="type-img type-img--layer" src="${escape(t.imageUrl)}" alt="${escape(name)}" loading="lazy" />`
        : `<span class="type-img type-img--layer type-img-placeholder"></span>`;
      const row = document.createElement("div");
      row.className = "diaper diaper--layer";
      row.innerHTML = `${img}<span class="name">${escape(name)}</span>`;
      layersEl.appendChild(row);
    }
    wrap.appendChild(layersEl);
  }

  return wrap;
}

function timeEl(iso: string | null): HTMLElement {
  const el = document.createElement("span");
  el.className = "time";
  if (!iso) {
    el.innerHTML = `<span class="relative">unknown time</span>`;
    return el;
  }
  const d = new Date(iso);
  if (isNaN(d.getTime())) {
    el.innerHTML = `<span class="relative">unknown time</span>`;
    return el;
  }
  el.innerHTML = `${formatTime(d)}<span class="relative">${escape(relative(d))}</span>`;
  return el;
}

function badgesEl(c: Change): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "badges";
  if (c.state) wrap.appendChild(badge(`badge state-${c.state}`, c.state.replace("_", " + ").toLowerCase()));
  if (c.leak) wrap.appendChild(badge("badge leak", "leak"));
  if (c.messyOverflow) wrap.appendChild(badge("badge overflow", "overflow"));
  if (c.changePeriod) wrap.appendChild(badge("badge period", c.changePeriod.toLowerCase()));
  return wrap;
}

function badge(cls: string, text: string): HTMLElement {
  const el = document.createElement("span");
  el.className = cls;
  el.textContent = text;
  return el;
}

function levelEl(label: "wet" | "messy", value: number): HTMLElement {
  const el = document.createElement("span");
  const filled = "●".repeat(Math.round(value));
  const empty = "○".repeat(Math.max(0, 5 - Math.round(value)));
  el.innerHTML = `${label}: <span class="dots">${filled}${empty}</span>`;
  return el;
}

function formatTime(d: Date): string {
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const opts: Intl.DateTimeFormatOptions = sameDay
    ? { hour: "2-digit", minute: "2-digit" }
    : { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" };
  return new Intl.DateTimeFormat(undefined, opts).format(d);
}

function relative(d: Date): string {
  const diffMs = Date.now() - d.getTime();
  const mins = Math.round(diffMs / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return "";
}

function formatDuration(ms: number): string {
  const totalMins = Math.round(ms / 60000);
  if (totalMins < 60) return `${totalMins}m`;
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs < 24) return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
  const days = Math.floor(hrs / 24);
  const remHrs = hrs % 24;
  if (days < 7) return remHrs > 0 ? `${days}d ${remHrs}h` : `${days}d`;
  return `${days}d`;
}

function parseTags(raw: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
  if (typeof raw !== "string") return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[")) {
    try {
      const arr = JSON.parse(trimmed);
      if (Array.isArray(arr)) return arr.map(String);
    } catch {
      // fall through
    }
  }
  return trimmed.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
}

function escape(s: string): string {
  return s.replace(/[&<>"']/g, (c) => {
    switch (c) {
      case "&": return "&amp;";
      case "<": return "&lt;";
      case ">": return "&gt;";
      case '"': return "&quot;";
      case "'": return "&#39;";
      default: return c;
    }
  });
}
