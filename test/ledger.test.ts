import { describe, expect, it } from "vitest";
import { computeLedger, type Charge, type Credit } from "../src/core/ledger";
import type { Interval } from "../src/core/excuses";
import { normalizeSettings } from "../src/core/settings";
import { at, change, newestFirst } from "./helpers";

const H = 3_600_000;
const s = normalizeSettings({ lookbackStart: at("2026-11-01T00:00") });
const diaper = (id: string, when: string, hours = 12): Charge =>
  ({ id, kind: "diaper", at: at(when), ms: hours * H, description: id });
const cage = (id: string, when: string, hours = 24): Charge =>
  ({ id, kind: "cage", at: at(when), ms: hours * H, description: id });

function ledger(opts: {
  changes?: ReturnType<typeof change>[]; charges?: Charge[]; rewards?: Credit[];
  locks?: Array<[number, number]>; intervals?: Interval[]; now: string; settings?: Record<string, unknown>;
}) {
  return computeLedger({
    changes: newestFirst(opts.changes ?? []),
    settings: normalizeSettings({ ...s, ...opts.settings }),
    now: at(opts.now),
    intervals: opts.intervals ?? [],
    lockIntervals: opts.locks ?? [],
    charges: opts.charges ?? [],
    rewards: opts.rewards ?? [],
  });
}

describe("diaper debt", () => {
  it("12h of continuous padded time pays it", () => {
    const l = ledger({
      changes: [change("2026-11-02T08:00", "2026-11-02T21:00")],
      charges: [diaper("a", "2026-11-02T08:00")],
      now: "2026-11-02T22:00",
    });
    expect(l.items[0].status).toBe("paid");
    expect(l.diaperOwedMs).toBe(0);
  });

  it("an unexcused gap over 30 min resets progress", () => {
    const l = ledger({
      changes: [change("2026-11-02T08:00", "2026-11-02T14:00"), change("2026-11-02T16:00", "2026-11-02T23:00")],
      charges: [diaper("a", "2026-11-02T08:00")],
      now: "2026-11-02T23:30",
    });
    expect(l.items[0].status).toBe("open");
    expect(l.progressMs).toBe(7 * H);              // only the stretch since 16:00
  });

  it("a short gap or an excused gap only pauses it", () => {
    const changes = [change("2026-11-02T08:00", "2026-11-02T14:00"), change("2026-11-02T16:00", "2026-11-02T23:00")];
    const gym: Interval[] = [{ start: at("2026-11-02T13:55"), end: at("2026-11-02T16:05"), reason: "gym" }];
    const l = ledger({ changes, charges: [diaper("a", "2026-11-02T08:00")], intervals: gym, now: "2026-11-02T23:30" });
    expect(l.items[0].status).toBe("paid");        // 6h + 7h ≥ 12h
  });

  it("paid items stay paid after a later reset", () => {
    const l = ledger({
      changes: [change("2026-11-02T08:00", "2026-11-02T21:00"), change("2026-11-03T08:00", "2026-11-03T10:00")],
      charges: [diaper("a", "2026-11-02T08:00"), diaper("b", "2026-11-02T20:00")],
      now: "2026-11-03T11:00",
    });
    expect(l.items.map(i => i.status)).toEqual(["paid", "open"]);
    expect(l.progressMs).toBe(2 * H);
  });

  it("unpaid at the deadline escalates into cage debt, once", () => {
    const l = ledger({ charges: [diaper("a", "2026-11-02T08:00")], now: "2026-11-06T00:00" });
    expect(l.items[0].status).toBe("escalated");
    expect(l.escalations).toEqual([expect.objectContaining({ id: "escalate:a", at: at("2026-11-05T08:00"), ms: 24 * H })]);
    expect(l.cageOwedMs).toBe(24 * H);
    expect(l.diaperOwedMs).toBe(0);
  });

  it("doesn't escalate before the deadline", () => {
    const l = ledger({ charges: [diaper("a", "2026-11-02T08:00")], now: "2026-11-05T07:00" });
    expect(l.escalations).toEqual([]);
    expect(l.nextDeadline).toBe(at("2026-11-05T08:00"));
  });

  it("the cap drops debt over it, oldest first", () => {
    const l = ledger({
      charges: [diaper("a", "2026-11-02T08:00", 30), diaper("b", "2026-11-02T09:00", 30)],
      now: "2026-11-02T10:00",
    });
    expect(l.items.map(i => [i.status, i.owedMs / H])).toEqual([["open", 30], ["open", 18]]);
    expect(l.diaperOwedMs).toBe(48 * H);
  });
});

describe("cage debt", () => {
  it("stints in Chaster add up", () => {
    const l = ledger({
      charges: [cage("x", "2026-11-02T08:00", 10)],
      locks: [[at("2026-11-02T09:00"), at("2026-11-02T13:00")], [at("2026-11-03T09:00"), at("2026-11-03T12:00")]],
      now: "2026-11-04T00:00",
    });
    expect(l.cageOwedMs).toBe(3 * H);
  });

  it("lock time before the debt existed doesn't count", () => {
    const l = ledger({ charges: [cage("x", "2026-11-02T12:00", 10)], locks: [[at("2026-11-02T08:00"), at("2026-11-02T14:00")]], now: "2026-11-03T00:00" });
    expect(l.cageOwedMs).toBe(8 * H);
  });

  it("the cage cap drops what's over", () => {
    const l = ledger({ charges: [cage("x", "2026-11-02T08:00", 60), cage("y", "2026-11-02T09:00", 60)], now: "2026-11-02T10:00" });
    expect(l.cageOwedMs).toBe(72 * H);
    expect(l.items[1].owedMs).toBe(12 * H);
  });
});

describe("rewards", () => {
  it("pay diaper debt first, then cage debt; nothing is banked", () => {
    const l = ledger({
      charges: [diaper("a", "2026-11-02T08:00", 2), cage("x", "2026-11-02T08:00", 3)],
      rewards: [{ id: "r", at: at("2026-11-02T09:00"), ms: 4 * H, description: "reward" }],
      now: "2026-11-02T09:30",
    });
    expect(l.rewardUse.r).toEqual({ diaperMs: 2 * H, cageMs: 2 * H });
    expect(l.diaperOwedMs).toBe(0);
    expect(l.cageOwedMs).toBe(1 * H);
  });
});
