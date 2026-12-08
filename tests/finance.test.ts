import { describe, expect, it } from "vitest";
import { computeBalances, resolveParticipants, simplifyDebts, splitEqual, splitPercent, splitWeighted, toMinor, type Expense, type Member } from "../lib/finance";
import { applyEdit, insertStop, setLegMode, type Stop } from "../lib/route";

const m = (id: string, day = 1, left: number | null = null): Member => ({
  id, joinedAt: "2026-12-0" + day + "T10:00:00+05:30", leftAt: left ? "2026-12-0" + left + "T10:00:00+05:30" : null,
});
const at = (day: number) => "2026-12-0" + day + "T09:00:00+05:30";
const exp = (paidBy: string, amountMinor: number, ids: string[]): Expense => ({ paidBy, amountMinor, shares: splitEqual(amountMinor, ids) });
const net = (ids: string[], e: Expense[]) => Object.fromEntries(computeBalances(ids, e).map((b) => [b.id, b.net]));
const route: Stop[] = [
  { id: "a", name: "Delhi", modeToNext: "train" },
  { id: "b", name: "Jaipur", modeToNext: "car_cab" },
  { id: "c", name: "Pushkar", modeToNext: "bus" },
];

describe("mandatory edge cases", () => {
  it("1. late joiner is excluded unless admin includes them", () => {
    const people = [m("a"), m("n", 4)];
    expect(resolveParticipants(people, at(2))).toEqual(["a"]);
    expect(resolveParticipants(people, at(4))).toEqual(["a", "n"]);
    expect(resolveParticipants(people, at(2), ["n"])).toEqual(["a", "n"]);
  });
  it("2. early leaver is excluded afterwards", () => {
    const people = [m("a"), m("k", 1, 3)];
    expect(resolveParticipants(people, at(3))).toEqual(["a", "k"]);
    expect(resolveParticipants(people, at(4))).toEqual(["a"]);
  });
  it("3. subset split leaves others unaffected", () => {
    expect(net(["a", "b", "c"], [exp("a", 1000, ["a", "b"])])).toEqual({ a: 500, b: -500, c: 0 });
  });
  it("4. payer never owes themselves", () => {
    const b = computeBalances(["a", "b"], [exp("a", 900, ["a", "b"])]);
    expect(b[0].net).toBe(450);
    expect(simplifyDebts(b)).toEqual([{ from: "b", to: "a", amountMinor: 450 }]);
  });
  it("5. uneven amounts keep the exact total", () => {
    expect(splitEqual(10000, ["c", "a", "b"])).toEqual({ a: 3334, b: 3333, c: 3333 });
  });
  it("6. circular debts cancel or simplify", () => {
    const ids = ["a", "b", "c"];
    const equal = [exp("a", 100, ["b"]), exp("b", 100, ["c"]), exp("c", 100, ["a"])];
    expect(simplifyDebts(computeBalances(ids, equal))).toEqual([]);
    const unequal = [exp("a", 300, ["b"]), exp("b", 200, ["c"]), exp("c", 100, ["a"])];
    expect(simplifyDebts(computeBalances(ids, unequal))).toEqual([
      { from: "c", to: "a", amountMinor: 100 }, { from: "b", to: "a", amountMinor: 100 },
    ]);
  });
  it("7. stale concurrent edit is rejected and order survives", () => {
    const first = applyEdit({ version: 1, stops: route }, 1, (s) => setLegMode(s, "a", "flight"));
    expect(() => applyEdit(first, 1, (s) => s.slice(1))).toThrow("CONFLICT");
    expect(first.stops.map((s) => s.id)).toEqual(["a", "b", "c"]);
  });
  it("8. inserting between stops keeps order and leg modes", () => {
    const next = insertStop(route, 2, { id: "x", name: "Ajmer", modeToNext: "bus" });
    expect(next.map((s) => s.id)).toEqual(["a", "b", "x", "c"]);
    expect(next.map((s) => s.modeToNext)).toEqual(["train", "car_cab", "bus", "bus"]);
  });
  it("9. changing a mode updates only that leg", () => {
    expect(setLegMode(route, "b", "bike").map((s) => s.modeToNext)).toEqual(["train", "bike", "bus"]);
  });
  it("demo scenario settles to the exact figures", () => {
    const e = [exp("a", 900000, ["a", "r", "k"]), exp("r", 240000, ["a", "r", "k"]), exp("k", 120000, ["a", "r", "k", "n"])];
    expect(net(["a", "r", "k", "n"], e)).toEqual({ a: 490000, r: -170000, k: -290000, n: -30000 });
  });
  it("percentage and weighted share splits preserve exact minor totals", () => {
    expect(splitPercent(1000, { a: 3334, b: 3333, c: 3333 })).toEqual({ a: 334, b: 333, c: 333 });
    expect(splitWeighted(1000, { a: 2, b: 1, c: 1 })).toEqual({ a: 500, b: 250, c: 250 });
    expect(toMinor("1,234.5")).toBe(123450);
  });
});
