export interface Member { id: string; joinedAt: string; leftAt: string | null }
export type Shares = Record<string, number>;
export interface Expense { amountMinor: number; paidBy: string; shares: Shares }
export interface Transfer { from: string; to: string; amountMinor: number }
export interface Balance { id: string; paid: number; consumed: number; net: number }

export const istDay = (iso: string): string =>
  new Date(Date.parse(iso) + 330 * 60000).toISOString().slice(0, 10);

export const isEligible = (m: Member, at: string): boolean =>
  istDay(m.joinedAt) <= istDay(at) && (m.leftAt === null || istDay(m.leftAt) >= istDay(at));

/** include and exclude are the admin's explicit overrides. */
export function resolveParticipants(members: Member[], at: string, include: string[] = [], exclude: string[] = []): string[] {
  return members
    .filter((m) => !exclude.includes(m.id) && (include.includes(m.id) || isEligible(m, at)))
    .map((m) => m.id)
    .sort();
}

function assertMinor(n: number): void {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("Amount must be a non-negative integer in minor units");
}

/** Proportional split. Leftover units go one each in ascending member id order. */
export function splitWeighted(total: number, weights: Shares): Shares {
  assertMinor(total);
  const ids = Object.keys(weights).filter((id) => weights[id] > 0).sort();
  ids.forEach((id) => assertMinor(weights[id]));
  const sum = ids.reduce((a, id) => a + weights[id], 0);
  if (sum === 0) throw new Error("Pick at least one participant");
  const out: Shares = {};
  let used = 0;
  for (const id of ids) {
    out[id] = Number((BigInt(total) * BigInt(weights[id])) / BigInt(sum));
    used += out[id];
  }
  for (let i = 0; i < total - used; i++) out[ids[i]] += 1;
  return out;
}

export const splitEqual = (total: number, ids: string[]): Shares =>
  splitWeighted(total, Object.fromEntries(ids.map((id) => [id, 1])));

export function splitExact(total: number, amounts: Shares): Shares {
  Object.values(amounts).forEach(assertMinor);
  if (Object.values(amounts).reduce((a, b) => a + b, 0) !== total) throw new Error("Exact amounts must add up to the total");
  return { ...amounts };
}

/** Percentages are given in basis points: 100% = 10000. */
export function splitPercent(total: number, basisPoints: Shares): Shares {
  if (Object.values(basisPoints).reduce((a, b) => a + b, 0) !== 10000) throw new Error("Percentages must add up to 100");
  return splitWeighted(total, basisPoints);
}

export function computeBalances(memberIds: string[], expenses: Expense[], settled: Transfer[] = []): Balance[] {
  const map = new Map<string, Balance>(memberIds.map((id) => [id, { id, paid: 0, consumed: 0, net: 0 }]));
  const get = (id: string): Balance => {
    const b = map.get(id);
    if (!b) throw new Error("Unknown member " + id);
    return b;
  };
  for (const e of expenses) {
    get(e.paidBy).paid += e.amountMinor;
    get(e.paidBy).net += e.amountMinor;
    for (const [id, share] of Object.entries(e.shares)) {
      get(id).consumed += share;
      get(id).net -= share;
    }
  }
  for (const t of settled) {
    get(t.from).net += t.amountMinor;
    get(t.to).net -= t.amountMinor;
  }
  return [...map.values()];
}

/** Greedy: largest debtor pays largest creditor. At most N - 1 transfers. */
export function simplifyDebts(balances: { id: string; net: number }[]): Transfer[] {
  const open = balances.map((b) => ({ id: b.id, net: b.net }));
  const out: Transfer[] = [];
  for (;;) {
    open.sort((a, b) => b.net - a.net || a.id.localeCompare(b.id));
    const creditor = open[0];
    const debtor = open[open.length - 1];
    if (!creditor || creditor.net <= 0 || debtor.net >= 0) return out;
    const amountMinor = Math.min(creditor.net, -debtor.net);
    out.push({ from: debtor.id, to: creditor.id, amountMinor });
    creditor.net -= amountMinor;
    debtor.net += amountMinor;
  }
}

/** Parses "100.5" to 10050 without floating-point maths. */
export function toMinor(input: string): number {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(input.trim().replace(/,/g, ""));
  if (!m) throw new Error("Enter a valid amount");
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

export const formatMoney = (minor: number, currency = "INR"): string =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(minor / 100);
