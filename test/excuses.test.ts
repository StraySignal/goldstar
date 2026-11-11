import { describe, expect, it } from "vitest";
import { computeEvents } from "../src/core/events";
import { daycareWindow, effectiveExcuses, gapReason, longestUnexcused, wolfHoursUsed } from "../src/core/excuses";
import { normalizeSettings } from "../src/core/settings";
import { calculateStreaks } from "../src/core/streak";
import type { Excuse } from "../src/core/types";
import { at, change, newestFirst } from "./helpers";

const H = 3_600_000;
let n = 0;
const ex = (reason: Excuse["reason"], start: string, end: string): Excuse =>
  ({ id: String(++n), reason, start: at(start), end: at(end), createdAt: 0 });

// Worn Mon morning to evening, off overnight + office day, back on Tue evening (24h gap)
const changes = newestFirst([
  change("2026-11-02T08:00", "2026-11-02T18:00"),
  change("2026-11-03T18:00", "2026-11-04T08:00"),
]);

describe("daycareWindow", () => {
  it("covers 17:00 the evening before to noon the day after", () => {
    const w = daycareWindow("2026-11-03");
    expect(w.start).toBe(at("2026-11-02T17:00"));
    expect(w.end).toBe(at("2026-11-04T12:00"));
  });
});

describe("gap logic", () => {
  const office = effectiveExcuses([{ id: "d", reason: "daycare", ...daycareWindow("2026-11-03"), createdAt: 0 }], 8);

  it("a fully excused gap has no unexcused stretch", () => {
    expect(longestUnexcused(at("2026-11-02T18:00"), at("2026-11-03T18:00"), office)).toBe(0);
    expect(gapReason(at("2026-11-02T18:00"), at("2026-11-03T18:00"), office)).toBe("daycare");
  });

  it("a short excuse inside a long gap doesn't save it", () => {
    const gym = effectiveExcuses([ex("gym", "2026-11-03T07:00", "2026-11-03T08:00")], 8);
    expect(longestUnexcused(at("2026-11-02T18:00"), at("2026-11-03T18:00"), gym)).toBe(13 * H);
  });

  it("excused breaks pause the streak instead of breaking it", () => {
    const now = at("2026-11-04T08:00");
    const plain = calculateStreaks(changes, 8 * H, now);
    expect(plain.isActive).toBe(true);
    expect(plain.currentMs).toBe(14 * H);                  // only since Tue 18:00
    const paused = calculateStreaks(changes, 8 * H, now, office);
    expect(paused.currentMs).toBe((48 - 24) * H);          // Mon 08:00 → Wed 08:00 minus the 24h break
  });

  it("the event engine skips excused breaks", () => {
    const s = normalizeSettings({ lookbackStart: at("2026-11-01T00:00") });
    const now = at("2026-11-04T08:00");
    expect(computeEvents(changes, s, now).events.filter(e => e.type === "punishment_streak_break")).toHaveLength(1);
    expect(computeEvents(changes, s, now, office).events.filter(e => e.type === "punishment_streak_break")).toHaveLength(0);
  });
});

describe("wolf mode allowance", () => {
  it("only the weekly allowance is excused", () => {
    const iv = effectiveExcuses([ex("wolf", "2026-11-03T08:00", "2026-11-03T20:00")], 8, at("2026-11-10T00:00"));
    expect(iv).toHaveLength(1);
    expect(iv[0].end - iv[0].start).toBe(8 * H);
  });

  it("the allowance resets each Monday", () => {
    const iv = effectiveExcuses([
      ex("wolf", "2026-11-03T08:00", "2026-11-03T16:00"),   // Tue: uses this week's 8h
      ex("wolf", "2026-11-05T08:00", "2026-11-05T12:00"),   // Thu: nothing left
      ex("wolf", "2026-11-09T08:00", "2026-11-09T12:00"),   // next Mon: fresh allowance
    ], 8, at("2026-11-10T00:00"));
    expect(iv.map(i => (i.end - i.start) / H)).toEqual([8, 4]);
    expect(wolfHoursUsed([ex("wolf", "2026-11-09T08:00", "2026-11-09T12:00")], 8, at("2026-11-10T00:00"))).toBe(4);
  });

  it("future time doesn't use up allowance", () => {
    const iv = effectiveExcuses([ex("wolf", "2026-11-03T08:00", "2026-11-03T20:00")], 8, at("2026-11-03T10:00"));
    expect((iv[0].end - iv[0].start) / H).toBe(2);
  });
});

describe("until back and office days", () => {
  it("an until-back excuse ends when the next change starts", async () => {
    const iv = effectiveExcuses([{ id: "u", reason: "wolf", start: at("2026-11-02T18:00"), end: at("2026-11-09T18:00"), createdAt: 0, untilBack: true }],
      100, at("2026-11-05T00:00"), changes);
    expect(iv[0].end).toBe(at("2026-11-03T18:00"));
  });

  it("regular office days count unless padded during work hours", async () => {
    const { officeIntervals } = await import("../src/core/excuses");
    const s = normalizeSettings({ officeWeekdays: [2], officeSince: "2026-11-01" });   // Tuesdays
    const iv = officeIntervals(s, changes, at("2026-11-11T20:00"));
    expect(iv.map(i => i.start)).toEqual([daycareWindow("2026-11-03").start, daycareWindow("2026-11-10").start]);
    const paddedTue = [...changes, change("2026-11-10T09:00", "2026-11-10T13:00")];
    expect(officeIntervals(s, paddedTue, at("2026-11-11T20:00"))).toHaveLength(1);
  });
});
