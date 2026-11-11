// Link previews: Telegram, iMessage, Discord etc. read Open Graph tags from the
// HTML when a link is sent (they don't run JavaScript), so the server fills them
// in per request with what's being worn right now.
import { allIntervals, EXCUSE_REASONS } from "../src/core/excuses";
import { streakBreakMs } from "../src/core/settings";
import { calculateStreaks, formatStreakDuration } from "../src/core/streak";
import type { Change, Excuse, Settings, TypeRef } from "../src/core/types";

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

function hoursText(ms: number): string {
  const h = Math.floor(ms / 3_600_000);
  return h >= 48 ? `${Math.floor(h / 24)} days` : h >= 1 ? `${h}h` : `${Math.max(1, Math.floor(ms / 60_000))} min`;
}

export interface PreviewData {
  changes: Change[];
  types: Record<number, TypeRef | null>;
  excuses: Excuse[];
  settings: Settings;
  pageUrl: string;
  /** Share links (from the share button) get the live "what I'm wearing" preview; the plain link stays generic. */
  live: boolean;
}

const GENERIC = { title: "🌟 Goldstar", description: "A gold-star chart for good behaviour." };

/** The <meta> tags for the public page. */
export function previewTags(d: PreviewData, now = Date.now()): string {
  if (!d.live) return tagsHtml(d.pageUrl, GENERIC.title, GENERIC.description);
  const latest  = d.changes[0];
  const wearing = latest && !latest.endTime;
  const iv      = allIntervals(d.excuses, d.settings, d.changes, now);
  const streak  = calculateStreaks(d.changes, streakBreakMs(d.settings), now, iv);
  const streakText = streak.isActive && streak.currentMs > 0
    ? `🔥 ${formatStreakDuration(streak.currentMs, streak.currentDays)} streak` : "";

  let title = "🌟 Goldstar";
  let description: string;
  let image: string | undefined;
  let imageAlt = "";

  if (wearing) {
    const [main, ...extra] = (latest.diapers ?? []).slice().sort((a, b) => a.order - b.order);
    const type = main ? d.types[main.typeId] : null;
    const name = type ? type.name : "a diaper";
    const boosters = extra.length ? ` + ${extra.length} booster${extra.length > 1 ? "s" : ""}` : "";
    const since = hoursText(now - new Date(latest.startTime!).getTime());
    title = `🌟 Wearing ${name}${boosters}`;
    description = [`${since} so far`, streakText].filter(Boolean).join(" · ");
    image = type?.imageUrl ?? extra.map(x => d.types[x.typeId]?.imageUrl).find(Boolean) ?? undefined;
    imageAlt = `${name}${boosters}`;
  } else if (streak.onBreak) {
    const r = EXCUSE_REASONS[streak.onBreak];
    description = [`${r.emoji} ${r.label}, streak paused`, streakText].filter(Boolean).join(" · ");
  } else {
    description = ["Not padded right now", streakText].filter(Boolean).join(" · ");
  }

  return tagsHtml(d.pageUrl, title, description, image, imageAlt);
}

function tagsHtml(pageUrl: string, title: string, description: string, image?: string, imageAlt = ""): string {
  const tags = [
    ["og:type", "website"], ["og:site_name", "Goldstar"], ["og:url", pageUrl],
    ["og:title", title], ["og:description", description],
    ...(image ? [["og:image", image], ["og:image:alt", imageAlt]] : []),
    ["twitter:card", image ? "summary_large_image" : "summary"],
    ["twitter:title", title], ["twitter:description", description],
    ...(image ? [["twitter:image", image]] : []),
  ];
  return [
    `<meta name="description" content="${esc(description)}" />`,
    ...tags.map(([k, v]) => `<meta ${k.startsWith("og:") ? "property" : "name"}="${k}" content="${esc(v)}" />`),
  ].join("\n    ");
}
