import { describe, expect, it } from "vitest";
import { calculatePunishment } from "../src/core/punishment";
import { calculateStreaks } from "../src/core/streak";
import { at, change, newestFirst } from "./helpers";

const H = 3_600_000;

describe("calculateStreaks", () => {
  it("is zero with no changes", () => {
    expect(calculateStreaks([], 8 * H).isActive).toBe(false);
  });

  it("counts an unbroken run as the current streak", () => {
    const changes = newestFirst([
      change("2026-11-01T08:00", "2026-11-01T14:00"),
      change("2026-11-01T14:30", "2026-11-02T07:00"),
      change("2026-11-02T07:30", null),
    ]);
    const s = calculateStreaks(changes, 8 * H, at("2026-11-02T12:00"));
    expect(s.isActive).toBe(true);
    expect(s.currentMs).toBe(at("2026-11-02T12:00") - at("2026-11-01T08:00"));
    expect(s.longestDays).toBeGreaterThanOrEqual(2);
  });

  it("a gap longer than the threshold breaks the streak", () => {
    const changes = newestFirst([
      change("2026-11-01T08:00", "2026-11-01T10:00"),
      change("2026-11-01T22:00", null), // 12h gap
    ]);
    const s = calculateStreaks(changes, 8 * H, at("2026-11-02T06:00"));
    expect(s.currentMs).toBe(8 * H);
  });

  it("not wearing once the last change ended past the threshold", () => {
    const changes = [change("2026-11-01T08:00", "2026-11-01T10:00")];
    expect(calculateStreaks(changes, 8 * H, at("2026-11-02T10:00")).isActive).toBe(false);
  });
});

describe("calculatePunishment", () => {
  const changes = newestFirst([
    change("2026-11-01T08:00", "2026-11-01T10:00"),
    change("2026-11-01T22:00", "2026-11-02T06:00"), // 12h gap before → 1 break
    change("2026-11-02T07:00", "2026-11-02T09:00"),
  ]);
  const now = at("2026-11-02T10:00");

  it("counts gaps over the threshold", () => {
    const r = calculatePunishment(changes, 8 * H, 24 * H, null, now);
    expect(r.infractions).toHaveLength(1);
    expect(r.totalOwedMs).toBe(24 * H);
    expect(r.chasterConnected).toBe(false);
  });

  it("subtracts lock time served after the first infraction", () => {
    const locks = [{
      _id: "l1", title: "", status: "unlocked" as const,
      startDate: new Date("2026-11-01T12:00").toISOString(),
      endDate: new Date("2026-11-01T22:00").toISOString(),
      totalDuration: 0,
    }];
    const r = calculatePunishment(changes, 8 * H, 24 * H, locks, now);
    expect(r.totalServedMs).toBe(10 * H);
    expect(r.remainingMs).toBe(14 * H);
  });
});
