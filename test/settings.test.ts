import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, normalizeSettings, punishmentMs, streakBreakMs } from "../src/core/settings";

describe("normalizeSettings", () => {
  it("fills defaults for missing or junk input", () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({ displayCount: "lots", punishmentUnit: "weeks" })).toEqual(DEFAULT_SETTINGS);
  });

  it("reads the old dstash:* localStorage export", () => {
    const s = normalizeSettings({
      "dstash:streakBreakValue": "12",
      "dstash:streakBreakUnit": "hours",
      "dstash:chasterEnabled": "false",
      "dstash:lookbackStart": "1761980400000",
      "dstash:targetLockId": "abc123",
      "dstash:overnightRewardEnabled": "true",
    });
    expect(s.streakBreakValue).toBe(12);
    expect(s.chasterEnabled).toBe(false);
    expect(s.lookbackStart).toBe(1761980400000);
    expect(s.targetLockId).toBe("abc123");
    expect(s.overnightRewardEnabled).toBe(true);
  });

  it("rejects negative numbers and bad times", () => {
    const s = normalizeSettings({ punishmentValue: -5, overnightWeekdayStart: "late", displayCount: 0 });
    expect(s.punishmentValue).toBe(DEFAULT_SETTINGS.punishmentValue);
    expect(s.overnightWeekdayStart).toBe("22:00");
    expect(s.displayCount).toBe(DEFAULT_SETTINGS.displayCount);
  });

  it("drops unknown keys", () => {
    expect(normalizeSettings({ evil: "x" })).not.toHaveProperty("evil");
  });

  it("converts units", () => {
    const s = normalizeSettings({ streakBreakValue: 2, streakBreakUnit: "days", punishmentValue: 3, punishmentUnit: "hours" });
    expect(streakBreakMs(s)).toBe(48 * 3_600_000);
    expect(punishmentMs(s)).toBe(3 * 3_600_000);
  });
});
