export interface Member {
  id: string;
  joinedAt: string;
  leftAt: string | null;
}

export type Shares = Record<string, number>;

export interface Expense {
  amountMinor: number;
  paidBy: string;
  shares: Shares;
}

export interface Transfer {
  from: string;
  to: string;
  amountMinor: number;
}

export interface Balance {
  id: string;
  paid: number;
  consumed: number;
  net: number;
}

const IST_OFFSET_MS = 330 * 60 * 1000;

/** Returns the YYYY-MM-DD calendar date in Asia/Kolkata (IST). */
export const istDay = (iso: string): string =>
  new Date(Date.parse(iso) + IST_OFFSET_MS).toISOString().slice(0, 10);

/** Checks whether a member was active on the trip on the given IST calendar day. */
export const isEligible = (member: Member, spentAtIso: string): boolean => {
  const expenseDay = istDay(spentAtIso);
  const joinedOnOrBefore = istDay(member.joinedAt) <= expenseDay;
  const notLeftBefore = member.leftAt === null || istDay(member.leftAt) >= expenseDay;
  return joinedOnOrBefore && notLeftBefore;
};

/** Resolves default eligible participants plus explicit admin include/exclude overrides in O(N). */
export function resolveParticipants(
  members: Member[],
  spentAtIso: string,
  include: string[] = [],
  exclude: string[] = [],
): string[] {
  const includeSet = new Set(include);
  const excludeSet = new Set(exclude);
  return members
    .filter((member) => !excludeSet.has(member.id) && (includeSet.has(member.id) || isEligible(member, spentAtIso)))
    .map((member) => member.id)
    .sort();
}

function assertMinor(amount: number): void {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new Error("Amount must be a non-negative integer in minor units");
  }
}

/** Proportional split in integer minor units. Remainder units go one each in ascending member ID order. */
export function splitWeighted(totalMinor: number, weights: Shares): Shares {
  assertMinor(totalMinor);
  const participantIds = Object.keys(weights)
    .filter((id) => weights[id] > 0)
    .sort();
  for (const id of participantIds) assertMinor(weights[id]);

  const weightSum = participantIds.reduce((sum, id) => sum + weights[id], 0);
  if (weightSum === 0) throw new Error("Pick at least one participant");

  const shares: Shares = {};
  let allocated = 0;
  const bigTotal = BigInt(totalMinor);
  const bigWeightSum = BigInt(weightSum);

  for (const id of participantIds) {
    const share = Number((bigTotal * BigInt(weights[id])) / bigWeightSum);
    shares[id] = share;
    allocated += share;
  }

  const remainder = totalMinor - allocated;
  for (let i = 0; i < remainder; i++) {
    shares[participantIds[i]] += 1;
  }
  return shares;
}

export const splitEqual = (totalMinor: number, participantIds: string[]): Shares =>
  splitWeighted(totalMinor, Object.fromEntries(participantIds.map((id) => [id, 1])));

export function splitExact(totalMinor: number, amounts: Shares): Shares {
  let sum = 0;
  for (const amount of Object.values(amounts)) {
    assertMinor(amount);
    sum += amount;
  }
  if (sum !== totalMinor) {
    throw new Error("Exact amounts must add up to the total");
  }
  return { ...amounts };
}

/** Percentages are provided in basis points where 100% = 10000. */
export function splitPercent(totalMinor: number, basisPoints: Shares): Shares {
  const totalBasisPoints = Object.values(basisPoints).reduce((sum, bp) => sum + bp, 0);
  if (totalBasisPoints !== 10000) {
    throw new Error("Percentages must add up to 100");
  }
  return splitWeighted(totalMinor, basisPoints);
}

/** Computes paid, consumed, and net balance per member in O(E * P + S). */
export function computeBalances(
  memberIds: string[],
  expenses: Expense[],
  settled: Transfer[] = [],
): Balance[] {
  const balanceMap = new Map<string, Balance>(
    memberIds.map((id) => [id, { id, paid: 0, consumed: 0, net: 0 }]),
  );

  const requireBalance = (id: string): Balance => {
    const entry = balanceMap.get(id);
    if (!entry) throw new Error("Unknown member " + id);
    return entry;
  };

  for (const expense of expenses) {
    const payer = requireBalance(expense.paidBy);
    payer.paid += expense.amountMinor;
    payer.net += expense.amountMinor;

    for (const [memberId, shareMinor] of Object.entries(expense.shares)) {
      const participant = requireBalance(memberId);
      participant.consumed += shareMinor;
      participant.net -= shareMinor;
    }
  }

  for (const transfer of settled) {
    requireBalance(transfer.from).net += transfer.amountMinor;
    requireBalance(transfer.to).net -= transfer.amountMinor;
  }

  return [...balanceMap.values()];
}

/**
 * Greedy debt simplification: repeatedly pairs the largest debtor with the largest creditor.
 * Eliminates circular debts in at most N - 1 transfers using O(K^2) linear scans without re-sorting.
 */
export function simplifyDebts(balances: { id: string; net: number }[]): Transfer[] {
  const creditors = balances.filter((b) => b.net > 0).map((b) => ({ id: b.id, net: b.net }));
  const debtors = balances.filter((b) => b.net < 0).map((b) => ({ id: b.id, net: b.net }));
  const transfers: Transfer[] = [];

  while (creditors.length > 0 && debtors.length > 0) {
    let bestCredIdx = 0;
    for (let i = 1; i < creditors.length; i++) {
      const curr = creditors[i];
      const best = creditors[bestCredIdx];
      if (curr.net > best.net || (curr.net === best.net && curr.id.localeCompare(best.id) < 0)) {
        bestCredIdx = i;
      }
    }

    let bestDebtIdx = 0;
    for (let i = 1; i < debtors.length; i++) {
      const curr = debtors[i];
      const best = debtors[bestDebtIdx];
      if (curr.net < best.net || (curr.net === best.net && curr.id.localeCompare(best.id) > 0)) {
        bestDebtIdx = i;
      }
    }

    const creditor = creditors[bestCredIdx];
    const debtor = debtors[bestDebtIdx];
    const amountMinor = Math.min(creditor.net, -debtor.net);

    transfers.push({ from: debtor.id, to: creditor.id, amountMinor });
    creditor.net -= amountMinor;
    debtor.net += amountMinor;

    if (creditor.net === 0) creditors.splice(bestCredIdx, 1);
    if (debtor.net === 0) debtors.splice(bestDebtIdx, 1);
  }

  return transfers;
}

/** Parses currency text like "1,234.5" into integer minor units (123450) without floating-point arithmetic. */
export function toMinor(input: string): number {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(input.trim().replace(/,/g, ""));
  if (!match) throw new Error("Enter a valid amount");
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

export const formatMoney = (minor: number, currency = "INR"): string =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(minor / 100);
