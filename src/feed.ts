import type { Change, ChangeDiaper, TypeRef } from "./api";
import { resolveType } from "./api";

const GAP_MIN_PX = 20;
const GAP_MAX_PX = 100;
const NO_DIAPER_THRESHOLD_MS = 30 * 60 * 1000; // 30 min

export interface FeedOptions {
  punishmentPerInfractionMs?: number;
  streakBreakThresholdMs?: number;
}

export async function renderFeed(container: HTMLElement, changes: Change[], opts: FeedOptions = {}): Promise<void> {
  if (changes.length === 0) {
    container.innerHTML = `<div class="empty">No changes to show.</div>`;
    return;
  }

  const typeIds = new Set<number>();
  for (const c of changes) for (const d of c.diapers ?? []) typeIds.add(d.typeId);
  const typeMap = new Map<number, TypeRef | null>();
  await Promise.all(
    [...typeIds].map(async (id) => {
      typeMap.set(id, await resolveType(id));
    }),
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

  const timeline = document.createElement("div");
  timeline.className = "timeline";

  // If the most recent change has already ended, show an ongoing no-diaper at the top
  const latestEnd = changes[0].endTime ? new Date(changes[0].endTime).getTime() : null;
  if (latestEnd != null && latestEnd < Date.now()) {
    const ongoingMs = Date.now() - latestEnd;
    const infPunishment = (punishmentMs && ongoingMs >= breakThresholdMs) ? punishmentMs : undefined;
    timeline.appendChild(renderNoDiaperItem(ongoingMs, true, infPunishment));
    timeline.appendChild(renderConnector(GAP_MIN_PX));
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

    if (!isLast) {
      const nextGap = segments[i + 1].noDiaperAfterMs;
      if (nextGap > NO_DIAPER_THRESHOLD_MS) {
        const infPunishment = (punishmentMs && nextGap >= breakThresholdMs) ? punishmentMs : undefined;
        timeline.appendChild(renderConnector(GAP_MIN_PX));
        timeline.appendChild(renderNoDiaperItem(nextGap, false, infPunishment));
        timeline.appendChild(renderConnector(GAP_MIN_PX));
      } else {
        timeline.appendChild(renderConnector(gapHeight(nextGap)));
      }
    }
  }

  container.replaceChildren(timeline);
}

function renderConnector(heightPx: number): HTMLElement {
  const el = document.createElement("div");
  el.className = "tl-connector";
  el.style.height = `${heightPx}px`;
  return el;
}

function renderNoDiaperItem(ms: number, ongoing = false, punishmentMs?: number): HTMLElement {
  const item = document.createElement("div");
  item.className = "tl-item";

  const dot = document.createElement("span");
  dot.className = "tl-dot tl-dot--none";
  item.appendChild(dot);

  const card = document.createElement("article");
  card.className = `entry entry--none${ongoing ? " entry--ongoing" : ""}${punishmentMs ? " entry--infraction" : ""}`;
  const durLabel = ongoing ? `${formatDuration(ms)} and counting` : formatDuration(ms);
  const punishmentTag = punishmentMs
    ? `<span class="punishment-tag">+${formatDuration(punishmentMs)} punishment</span>`
    : "";
  card.innerHTML = `<span class="no-diaper-label">😢 Taking a break!</span><span class="no-diaper-dur">${durLabel}</span>${punishmentTag}`;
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
