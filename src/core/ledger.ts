// Debt ledger: what Sig owes and how it gets paid. Always derived from history
// (changes, excuses, lock sessions, settings), never stored, so excusing a break
// later simply removes its debt.
//
// - Diaper debt: paid by continuous padded time. Out of padding for more than
//   30 min (unexcused) resets progress on the current item; excused time pauses it.
//   Paid items stay paid.
// - Cage debt: paid by any time locked in Chaster; short stints add up.
// - A diaper item still unpaid at its deadline escalates into cage debt.
// - Rewards pay diaper debt first, then cage debt. Nothing is banked.
// - Caps limit how much of each can be outstanding; anything over is dropped.
import { longestUnexcused, type Interval } from "./excuses";
import type { Change, Settings } from "./types";

const HOUR = 3_600_000;
const RESET_GAP_MS = 30 * 60_000;

export type DebtKind = "diaper" | "cage";

export interface Charge {
  id: string;          // stable, e.g. "break:<gapStart>"
  kind: DebtKind;
  at: number;          // when the debt starts (a break: when back in padding)
  ms: number;
  description: string;
}

export interface Credit { id: string; at: number; ms: number; description: string }

export interface DebtItem extends Charge {
  owedMs: number;      // after caps
  paidMs: number;
  status: "open" | "paid" | "escalated" | "capped";
  deadline?: number;   // diaper items
  closedAt?: number;
}

export interface Ledger {
  items: DebtItem[];
  diaperOwedMs: number;
  cageOwedMs: number;
  /** Continuous padded time already counted toward the oldest open diaper item. */
  progressMs: number;
  nextDeadline: number | null;
  /** Escalations that have happened (deadline passed with the item unpaid). */
  escalations: Array<{ id: string; from: string; at: number; ms: number }>;
  /** How each reward was used. */
  rewardUse: Record<string, { diaperMs: number; cageMs: number }>;
}

export interface LedgerInput {
  changes: Change[];
  settings: Settings;
  now: number;
  intervals: Interval[];          // effective excuses
  lockIntervals: Array<[number, number]>;
  charges: Charge[];
  rewards: Credit[];
}

type Point =
  | { t: number; order: 0; kind: "deadline"; item: DebtItem }
  | { t: number; order: 1; kind: "charge"; charge: Charge }
  | { t: number; order: 2; kind: "reward"; credit: Credit };

function paddedSegments(changes: Change[], now: number, from: number): Array<[number, number]> {
  const raw = changes
    .filter(c => c.startTime)
    .map(c => [new Date(c.startTime!).getTime(), c.endTime ? new Date(c.endTime).getTime() : now] as [number, number])
    .filter(([s, e]) => e > from && e > s)
    .sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const [s, e] of raw) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([Math.max(s, from), e]);
  }
  return out;
}

export function computeLedger(input: LedgerInput): Ledger {
  const { settings: s, now, intervals } = input;
  const from = s.lookbackStart ?? now;
  const caps: Record<DebtKind, number> = { diaper: s.diaperDebtCapHours * HOUR, cage: s.cageDebtCapHours * HOUR };
  const items: DebtItem[] = [];
  const escalations: Ledger["escalations"] = [];
  const rewardUse: Ledger["rewardUse"] = {};
  let progress = 0;

  const open = (k: DebtKind) => items.filter(i => i.kind === k && i.status === "open");
  const outstanding = (k: DebtKind) => open(k).reduce((sum, i) => sum + i.owedMs - i.paidMs, 0);

  const points: Point[] = [
    ...input.charges.filter(c => c.at >= from && c.at <= now).map(c => ({ t: c.at, order: 1 as const, kind: "charge" as const, charge: c })),
    ...input.rewards.filter(r => r.at >= from && r.at <= now).map(r => ({ t: r.at, order: 2 as const, kind: "reward" as const, credit: r })),
  ];
  const queue = () => points.sort((a, b) => a.t - b.t || a.order - b.order);

  const addItem = (c: Charge, at: number) => {
    const room = Math.max(caps[c.kind] - outstanding(c.kind), 0);
    const owed = Math.min(c.ms, room);
    const item: DebtItem = { ...c, at, owedMs: owed, paidMs: 0, status: owed > 0 ? "open" : "capped" };
    if (owed <= 0) item.closedAt = at;
    if (c.kind === "diaper" && owed > 0) {
      item.deadline = at + s.debtDeadlineDays * 24 * HOUR;
      if (item.deadline <= now) { points.push({ t: item.deadline, order: 0, kind: "deadline", item }); queue(); }
    }
    items.push(item);
  };

  // Pay open items of one kind, oldest first; returns what was left over
  const pay = (k: DebtKind, ms: number, at: number): number => {
    for (const i of open(k)) {
      if (ms <= 0) break;
      const take = Math.min(i.owedMs - i.paidMs, ms);
      i.paidMs += take; ms -= take;
      if (i.paidMs >= i.owedMs) { i.status = "paid"; i.closedAt = at; }
    }
    return ms;
  };

  // Diaper progress: continuous padded time pays the oldest open item once it covers it
  const applyProgress = (at: number) => {
    for (const i of open("diaper")) {
      const need = i.owedMs - i.paidMs;
      if (progress < need) break;
      progress -= need; i.paidMs = i.owedMs; i.status = "paid"; i.closedAt = at;
    }
  };

  // Time accrual between points
  const padded = paddedSegments(input.changes, now, from);
  const locked = input.lockIntervals
    .map(([a, b]) => [Math.max(a, from), Math.min(b, now)] as [number, number])
    .filter(([a, b]) => b > a);
  let lastPaddedEnd: number | null = null;
  const advance = (a: number, b: number) => {
    if (b <= a) return;
    for (const [ps, pe] of padded) {
      if (pe <= a || ps >= b) continue;
      const s0 = Math.max(ps, a), e0 = Math.min(pe, b);
      if (ps >= a && lastPaddedEnd !== null && ps > lastPaddedEnd) {
        const gap = ps - lastPaddedEnd;
        if (gap > RESET_GAP_MS && longestUnexcused(lastPaddedEnd, ps, intervals) > RESET_GAP_MS) progress = 0;
      }
      if (open("diaper").length) { progress += e0 - s0; applyProgress(e0); } else progress = 0;
      lastPaddedEnd = Math.max(lastPaddedEnd ?? 0, e0);
    }
    for (const [ls, le] of locked) {
      if (le <= a || ls >= b) continue;
      pay("cage", Math.min(le, b) - Math.max(ls, a), Math.min(le, b));
    }
  };

  let cursor = from;
  queue();
  while (points.length) {
    const p = points.shift()!;
    advance(cursor, p.t);
    cursor = Math.max(cursor, p.t);
    if (p.kind === "charge") addItem(p.charge, p.t);
    else if (p.kind === "reward") {
      const left = pay("diaper", p.credit.ms, p.t);
      const after = pay("cage", left, p.t);
      rewardUse[p.credit.id] = { diaperMs: p.credit.ms - left, cageMs: left - after };
    } else if (p.item.status === "open") {
      // Unpaid at the deadline: the rest of the diaper debt becomes cage debt
      p.item.status = "escalated"; p.item.closedAt = p.t;
      progress = 0;
      const ms = s.escalationCageHours * HOUR;
      escalations.push({ id: `escalate:${p.item.id}`, from: p.item.id, at: p.t, ms });
      addItem({ id: `escalate:${p.item.id}`, kind: "cage", at: p.t, ms, description: `Unpaid diaper debt (${p.item.description})` }, p.t);
    }
  }
  advance(cursor, now);

  const pendingDeadlines = open("diaper").map(i => i.deadline!).filter(Boolean);
  return {
    items,
    diaperOwedMs: outstanding("diaper"),
    cageOwedMs: outstanding("cage"),
    progressMs: open("diaper").length ? progress : 0,
    nextDeadline: pendingDeadlines.length ? Math.min(...pendingDeadlines) : null,
    escalations,
    rewardUse,
  };
}
