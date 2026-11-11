import { describe, expect, it } from "vitest";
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
