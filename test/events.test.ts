import { describe, expect, it } from "vitest";
import { computeEvents, mergeEventLog, pendingEvents } from "../src/core/events";
import type { PanelEvent } from "../src/core/types";
import { normalizeSettings } from "../src/core/settings";
import { at, change, newestFirst } from "./helpers";

const H = 3_600_000;

describe("computeEvents", () => {
  it("does nothing without a lookback date", () => {
    const changes = [change("2026-11-01T08:00", "2026-11-01T10:00")];
    expect(computeEvents(changes, normalizeSettings({}), at("2026-11-03T00:00"))).toEqual([]);
  });

  it("flags a streak break after the lookback date", () => {
    const s = normalizeSettings({ lookbackStart: at("2026-11-01T00:00") });
    const changes = newestFirst([
      change("2026-11-01T08:00", "2026-11-01T10:00"),
      change("2026-11-01T22:00", "2026-11-02T06:00"),
    ]);
    const events = computeEvents(changes, s, at("2026-11-02T08:00"));
    const breaks = events.filter(e => e.type === "punishment_streak_break");
    expect(breaks).toHaveLength(1);
    expect(breaks[0].deltaMs).toBe(24 * H);
    expect(breaks[0].triggeredAt).toBe(at("2026-11-01T10:00"));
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
    expect(computeEvents(changes, s, at("2026-11-02T08:00"))).toEqual([]);
  });

  it("uses local time for overnight windows", () => {
    // Tue 2026-11-03: weekday window is Mon 22:00 → Tue 06:00 local
    const s = normalizeSettings({
      lookbackStart: at("2026-11-02T12:00"),
      overnightRewardEnabled: true, overnightRewardHours: 1,
      overnightPunishmentEnabled: true, overnightPunishmentHours: 2,
      punishmentValue: 0,
    });
    const wornOvernight = [change("2026-11-02T21:00", "2026-11-03T07:00")];
    const ev = computeEvents(wornOvernight, s, at("2026-11-03T12:00"));
    expect(ev.map(e => e.type)).toEqual(["reward_overnight_wear"]);
    expect(ev[0].deltaMs).toBe(-1 * H);
    expect(ev[0].triggeredAt).toBe(at("2026-11-03T06:00"));

    const daytimeOnly = [change("2026-11-03T08:00", "2026-11-03T11:00")];
    const miss = computeEvents(daytimeOnly, s, at("2026-11-03T12:00"));
    expect(miss.map(e => e.type)).toEqual(["punishment_overnight_miss"]);
  });

  it("gives event ids that stay stable between runs", () => {
    const s = normalizeSettings({ lookbackStart: at("2026-11-01T00:00") });
    const changes = newestFirst([
      change("2026-11-01T08:00", "2026-11-01T10:00"),
      change("2026-11-01T22:00", "2026-11-02T06:00"),
    ]);
    const a = computeEvents(changes, s, at("2026-11-02T08:00")).map(e => e.id);
    const b = computeEvents(changes, s, at("2026-11-02T09:00")).map(e => e.id);
    expect(a).toEqual(b);
  });
});

describe("mergeEventLog", () => {
  it("never replaces an event already in the log", () => {
    const applied = { id: "x", type: "punishment_streak_break" as const, triggeredAt: 1, description: "", deltaMs: H, applied: true };
    const fresh   = { ...applied, applied: false };
    const merged  = mergeEventLog([applied], [fresh, { ...fresh, id: "y" }]);
    expect(merged).toHaveLength(2);
    expect(merged.find(e => e.id === "x")!.applied).toBe(true);
    expect(pendingEvents(merged).map(e => e.id)).toEqual(["y"]);
  });
});

describe("overnight with a change still being worn", () => {
  it("counts an open change as covering the night", () => {
    const s = normalizeSettings({
      lookbackStart: at("2026-11-02T12:00"),
      overnightPunishmentEnabled: true, punishmentValue: 0,
    });
    const stillWearing = [change("2026-11-02T21:00", null)];
    const ev = computeEvents(stillWearing, s, at("2026-11-03T12:00"));
    expect(ev.filter(e => e.type === "punishment_overnight_miss")).toEqual([]);
  });
});

describe("grace period and cancellation", () => {
  const ev = (id: string, extra: Partial<PanelEvent> = {}): PanelEvent =>
    ({ id, type: "punishment_streak_break", triggeredAt: 1, description: "", deltaMs: H, applied: false, ...extra });

  it("new events wait out the grace period", () => {
    const log = mergeEventLog([], [ev("a")], 1000);
    expect(pendingEvents(log, 1000 + 11 * H, 12 * H)).toHaveLength(0);
    expect(pendingEvents(log, 1000 + 12 * H, 12 * H)).toHaveLength(1);
  });

  it("unapplied events that stop computing (excused) are dropped, applied ones kept", () => {
    const log = mergeEventLog([ev("gone"), ev("done", { applied: true })], [], 0);
    expect(log.map(e => e.id)).toEqual(["done"]);
  });
});
