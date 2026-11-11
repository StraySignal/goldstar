import { describe, expect, it } from "vitest";
import { computeEvents, computeStatus } from "../src/core/events";
import { normalizeSettings } from "../src/core/settings";
import { at, change, newestFirst } from "./helpers";

const H = 3_600_000;

describe("computeEvents", () => {
  it("does nothing without a lookback date", () => {
    const changes = [change("2026-11-01T08:00", "2026-11-01T10:00")];
    expect(computeEvents(changes, normalizeSettings({}), at("2026-11-03T00:00")).events).toEqual([]);
  });

  it("a streak break becomes diaper debt starting when back in padding", () => {
    const s = normalizeSettings({ lookbackStart: at("2026-11-01T00:00") });
    const changes = newestFirst([
      change("2026-11-01T08:00", "2026-11-01T10:00"),
      change("2026-11-01T22:00", "2026-11-02T06:00"),
    ]);
    const { events, charges } = computeEvents(changes, s, at("2026-11-02T08:00"));
    const breaks = events.filter(e => e.type === "punishment_streak_break");
    expect(breaks).toHaveLength(1);
    expect(breaks[0]).toMatchObject({ triggeredAt: at("2026-11-01T10:00"), debtMs: 12 * H, debtKind: "diaper" });
    expect(charges).toEqual([expect.objectContaining({ kind: "diaper", at: at("2026-11-01T22:00"), ms: 12 * H })]);
  });

  it("cage-type breaks charge cage debt", () => {
    const s = normalizeSettings({ lookbackStart: at("2026-11-01T00:00"), breakPenalty: "cage", punishmentValue: 24 });
    const changes = newestFirst([
      change("2026-11-01T08:00", "2026-11-01T10:00"),
      change("2026-11-01T22:00", "2026-11-02T06:00"),
    ]);
    expect(computeEvents(changes, s, at("2026-11-02T08:00")).charges[0]).toMatchObject({ kind: "cage", ms: 24 * H });
  });

  it("ignores breaks during vacation", () => {
    const s = normalizeSettings({
      lookbackStart: at("2026-11-01T00:00"),
      vacationStart: at("2026-11-01T09:00"), vacationEnd: at("2026-11-01T23:00"),
    });
    const changes = newestFirst([
      change("2026-11-01T08:00", "2026-11-01T10:00"),
      change("2026-11-01T22:00", "2026-11-02T06:00"),
    ]);
    expect(computeEvents(changes, s, at("2026-11-02T08:00")).events).toEqual([]);
  });

  it("uses local time for overnight windows", () => {
    // Tue 2026-11-03: weekday window is Mon 22:00 → Tue 06:00 local
    const s = normalizeSettings({
      lookbackStart: at("2026-11-02T12:00"),
      overnightRewardEnabled: true, overnightRewardHours: 1,
      overnightPunishmentEnabled: true, overnightPunishmentHours: 2,
      diaperDebtHours: 0,
    });
    const wornOvernight = [change("2026-11-02T21:00", "2026-11-03T07:00")];
    const ev = computeEvents(wornOvernight, s, at("2026-11-03T12:00")).events;
    expect(ev.map(e => e.type)).toEqual(["reward_overnight_wear"]);
    expect(ev[0].debtMs).toBe(-1 * H);
    expect(ev[0].triggeredAt).toBe(at("2026-11-03T06:00"));

    const daytimeOnly = [change("2026-11-03T08:00", "2026-11-03T11:00")];
    const miss = computeEvents(daytimeOnly, s, at("2026-11-03T12:00")).events;
    expect(miss.map(e => e.type)).toEqual(["punishment_overnight_miss"]);
  });

  it("gives event ids that stay stable between runs", () => {
    const s = normalizeSettings({ lookbackStart: at("2026-11-01T00:00") });
    const changes = newestFirst([
      change("2026-11-01T08:00", "2026-11-01T10:00"),
      change("2026-11-01T22:00", "2026-11-02T06:00"),
    ]);
    const a = computeEvents(changes, s, at("2026-11-02T08:00")).events.map(e => e.id);
    const b = computeEvents(changes, s, at("2026-11-02T09:00")).events.map(e => e.id);
    expect(a).toEqual(b);
  });

  it("counts an open change as covering the night", () => {
    const s = normalizeSettings({ lookbackStart: at("2026-11-02T12:00"), overnightPunishmentEnabled: true, diaperDebtHours: 0 });
    const stillWearing = [change("2026-11-02T21:00", null)];
    const ev = computeEvents(stillWearing, s, at("2026-11-03T12:00")).events;
    expect(ev.filter(e => e.type === "punishment_overnight_miss")).toEqual([]);
  });
});

describe("computeStatus", () => {
  it("has no ledger while lookback is off", () => {
    const changes = [change("2026-11-01T08:00", "2026-11-01T10:00")];
    expect(computeStatus(changes, normalizeSettings({}), at("2026-11-05T00:00"), [], []).ledger).toBeNull();
  });

  it("past events don't change as time moves on", () => {
    const s = normalizeSettings({ lookbackStart: at("2026-11-01T00:00") });
    const changes = newestFirst([
      change("2026-11-01T08:00", "2026-11-01T10:00"),
      change("2026-11-01T22:00", "2026-11-02T06:00"),
    ]);
    // Amounts and timing must not drift (an ongoing break's description may say how long it's been)
    const pick = (now: string) => computeStatus(changes, s, at(now), [], []).events
      .filter(e => e.triggeredAt < at("2026-11-06T00:00"))
      .map(({ id, type, triggeredAt, debtMs, debtKind }) => ({ id, type, triggeredAt, debtMs, debtKind }));
    const early = pick("2026-11-06T00:00");
    const later = pick("2026-11-09T00:00");
    expect(later).toEqual(early);
  });
});
