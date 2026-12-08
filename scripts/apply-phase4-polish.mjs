import fs from "node:fs";
import path from "node:path";

const files = {
  "lib/finance.ts": `export interface Member {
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
  const match = /^(\\d+)(?:\\.(\\d{1,2}))?$/.exec(input.trim().replace(/,/g, ""));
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
`,

  "lib/data.ts": `"use client";
import { createClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Mode, Stop } from "./route";

export const db = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL || "http://localhost:54321",
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "missing",
);

export async function rpc<T = unknown>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (error) {
    throw new Error(
      error.message === "CONFLICT"
        ? "Someone else changed this first. Review and try again."
        : error.message,
    );
  }
  return data as T;
}

export interface Trip {
  id: string;
  code: string;
  name: string;
  origin: string;
  destination: string;
  start_date: string;
  end_date: string;
  currency: string;
  status: "open" | "closed";
  is_demo: boolean;
  route_version: number;
}

export interface Person {
  id: string;
  name: string;
  role: "admin" | "member";
  joined_at: string;
  left_at: string | null;
  upi_id: string | null;
}

export interface StopRow extends Stop {
  arrive_at: string | null;
  depart_at: string | null;
  notes: string;
  lat: number | null;
  lng: number | null;
}

export interface ExpenseRow {
  id: string;
  title: string;
  amount_minor: number;
  category: string;
  spent_at: string;
  is_fixed_cost: boolean;
  paid_by: string;
  split_type: string;
  version: number;
  original_currency: string | null;
  original_amount_minor: number | null;
  fx_rate: number | null;
  expense_splits: { member_id: string; share_minor: number; is_override: boolean }[];
}

export interface SettlementRow {
  id: string;
  from_member: string;
  to_member: string;
  amount_minor: number;
}

export interface TripData {
  trip: Trip;
  members: Person[];
  stops: StopRow[];
  expenses: ExpenseRow[];
  settlements: SettlementRow[];
}

export type Run = (fn: () => Promise<unknown>, ok: string) => Promise<boolean>;
export interface Session {
  memberId: string;
  token: string;
}

export const getSession = (code: string): Session | null => {
  try {
    return JSON.parse(localStorage.getItem("ts:" + code) || "null") as Session | null;
  } catch {
    return null;
  }
};

export const setSession = (code: string, session: Session) =>
  localStorage.setItem("ts:" + code, JSON.stringify(session));

const IST_OFFSET_MS = 330 * 60 * 1000;
export const toInput = (iso: string | null) =>
  iso ? new Date(Date.parse(iso) + IST_OFFSET_MS).toISOString().slice(0, 16) : "";
export const fromInput = (value: string) => (value ? value + ":00+05:30" : null);

const TRIP_SCOPED_TABLES = ["members", "stops", "expenses", "expense_splits", "settlements"] as const;

export function useTrip(code: string) {
  const [data, setData] = useState<TripData | null>(null);
  const [error, setError] = useState("");
  const [live, setLive] = useState(false);
  const requestSeqRef = useRef(0);

  const reload = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    const tripRes = await db.from("trips").select("*").eq("code", code).maybeSingle();
    if (seq !== requestSeqRef.current) return;
    if (tripRes.error || !tripRes.data) {
      setError(tripRes.error?.message ?? "No trip has that code.");
      return;
    }

    const trip = tripRes.data as Trip;
    const [membersRes, stopsRes, expensesRes, settlementsRes] = await Promise.all([
      db.from("members").select("*").eq("trip_id", trip.id).order("joined_at").order("name"),
      db.from("stops").select("*").eq("trip_id", trip.id).order("position"),
      db.from("expenses").select("*, expense_splits(*)").eq("trip_id", trip.id).order("spent_at"),
      db.from("settlements").select("*").eq("trip_id", trip.id).order("created_at"),
    ]);
    if (seq !== requestSeqRef.current) return;

    const failed = membersRes.error || stopsRes.error || expensesRes.error || settlementsRes.error;
    if (failed) {
      setError(failed.message);
      return;
    }

    setError("");
    setData({
      trip,
      members: membersRes.data as Person[],
      stops: (stopsRes.data ?? []).map((row) => ({ ...row, modeToNext: row.mode_to_next as Mode }) as StopRow),
      expenses: expensesRes.data as ExpenseRow[],
      settlements: settlementsRes.data as SettlementRow[],
    });
  }, [code]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const tripId = data?.trip.id;

  useEffect(() => {
    if (!tripId) return;
    let timer: ReturnType<typeof setTimeout>;
    const scheduleReload = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void reload(), 300);
    };

    let channel = db
      .channel("trip-" + tripId)
      .on("postgres_changes", { event: "*", schema: "public", table: "trips", filter: "id=eq." + tripId }, scheduleReload);

    for (const table of TRIP_SCOPED_TABLES) {
      channel = channel.on(
        "postgres_changes",
        { event: "*", schema: "public", table, filter: "trip_id=eq." + tripId },
        scheduleReload,
      );
    }

    channel.subscribe((status) => setLive(status === "SUBSCRIBED"));
    window.addEventListener("focus", scheduleReload);

    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", scheduleReload);
      void db.removeChannel(channel);
    };
  }, [tripId, reload]);

  return { data, error, live, reload };
}
`,

  "components/Analysis.tsx": `"use client";
import { useMemo } from "react";
import { Bar, BarChart, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { TripData } from "@/lib/data";
import { formatMoney, istDay, type Balance } from "@/lib/finance";

const CATEGORY_COLORS = ["#1F4D3F", "#A66A12", "#047857", "#B91C1C", "#44546A", "#8A7F6A"];
const MS_PER_DAY = 86_400_000;

export default function Analysis({ data, balances }: { data: TripData; balances: Balance[] }) {
  const { expenses, members, trip } = data;
  const formatCurrency = (minor: number) => formatMoney(minor, trip.currency);
  const formatTooltip = (value: unknown) => formatCurrency(Math.round(Number(value) * 100));

  const { totalMinor, categoryBreakdown, dailyTrend, memberComparison, summaryStats } = useMemo(() => {
    const memberNames = new Map(members.map((member) => [member.id, member.name]));
    const categoryTotals = new Map<string, number>();
    const dayTotals = new Map<string, number>();
    let total = 0;

    for (const expense of expenses) {
      total += expense.amount_minor;
      categoryTotals.set(expense.category, (categoryTotals.get(expense.category) ?? 0) + expense.amount_minor);
      const day = istDay(expense.spent_at);
      dayTotals.set(day, (dayTotals.get(day) ?? 0) + expense.amount_minor);
    }

    const categories = [...categoryTotals.entries()].map(([name, minor], index) => ({
      name,
      minor,
      value: minor / 100,
      fill: CATEGORY_COLORS[index % CATEGORY_COLORS.length],
    }));

    const dateSet = new Set(dayTotals.keys());
    const startMs = Date.parse(trip.start_date);
    const endMs = Date.parse(trip.end_date);
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs)) {
      for (let t = startMs; t <= endMs; t += MS_PER_DAY) {
        dateSet.add(new Date(t).toISOString().slice(0, 10));
      }
    }

    const days = [...dateSet].sort().map((date) => ({
      day: date.slice(5),
      spent: (dayTotals.get(date) ?? 0) / 100,
    }));

    const comparison = balances.map((balance) => ({
      id: balance.id,
      name: memberNames.get(balance.id) ?? "Unknown",
      paid: balance.paid,
      consumed: balance.consumed,
      Paid: balance.paid / 100,
      Consumed: balance.consumed / 100,
    }));

    const stats: [string, string][] = [
      ["Total cost", formatMoney(total, trip.currency)],
      ["Average per person", formatMoney(Math.round(total / Math.max(members.length, 1)), trip.currency)],
      ["Expenses", String(expenses.length)],
      ["Days with spending", String(dayTotals.size)],
    ];

    return {
      totalMinor: total,
      categoryBreakdown: categories,
      dailyTrend: days,
      memberComparison: comparison,
      summaryStats: stats,
    };
  }, [expenses, members, balances, trip.start_date, trip.end_date, trip.currency]);

  return (
    <div className="space-y-3" aria-label="End of trip spending analysis">
      <div className="grid grid-cols-2 gap-2">
        {summaryStats.map(([label, value]) => (
          <div key={label} className="card">
            <p className="text-sm">{label}</p>
            <p className="font-mono text-lg tabular-nums">{value}</p>
          </div>
        ))}
      </div>

      <section className="card" aria-label="Spending by category">
        <h2 className="font-display text-lg">By category</h2>
        <ResponsiveContainer width="100%" height={200}>
          <PieChart>
            <Pie data={categoryBreakdown} dataKey="value" nameKey="name" innerRadius={50} outerRadius={80} />
            <Tooltip formatter={formatTooltip} />
          </PieChart>
        </ResponsiveContainer>
        {categoryBreakdown.map((cat) => {
          const pct = totalMinor > 0 ? ((cat.minor * 100) / totalMinor).toFixed(1) : "0.0";
          return (
            <p key={cat.name} className="flex justify-between text-sm">
              <span style={{ color: cat.fill }}>{cat.name}</span>
              <span className="font-mono tabular-nums">{formatCurrency(cat.minor)} ({pct}%)</span>
            </p>
          );
        })}
      </section>

      <section className="card" aria-label="Day-wise spending trend">
        <h2 className="font-display text-lg">Day by day</h2>
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={dailyTrend}>
            <XAxis dataKey="day" fontSize={11} />
            <YAxis fontSize={11} />
            <Tooltip formatter={formatTooltip} />
            <Bar dataKey="spent" fill="#1F4D3F" />
          </BarChart>
        </ResponsiveContainer>
      </section>

      <section className="card" aria-label="Paid versus consumed per member">
        <h2 className="font-display text-lg">Paid vs consumed</h2>
        <ResponsiveContainer width="100%" height={220}>
          <BarChart data={memberComparison}>
            <XAxis dataKey="name" fontSize={11} />
            <YAxis fontSize={11} />
            <Tooltip formatter={formatTooltip} />
            <Legend />
            <Bar dataKey="Paid" fill="#1F4D3F" />
            <Bar dataKey="Consumed" fill="#A66A12" />
          </BarChart>
        </ResponsiveContainer>
        <table className="mt-2 w-full text-sm">
          <thead>
            <tr className="border-b border-line text-left">
              <th scope="col" className="py-1">Member</th>
              <th scope="col" className="py-1">Paid</th>
              <th scope="col" className="py-1">Consumed</th>
            </tr>
          </thead>
          <tbody>
            {memberComparison.map((person) => (
              <tr key={person.id} className="border-b border-line/50 last:border-0">
                <td className="py-1">{person.name}</td>
                <td className="py-1 font-mono tabular-nums">{formatCurrency(person.paid)}</td>
                <td className="py-1 font-mono tabular-nums">{formatCurrency(person.consumed)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
`,

  "components/MoneyTabs.tsx": `"use client";
import { useMemo, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { rpc, type Person, type Run, type TripData } from "@/lib/data";
import { computeBalances, formatMoney, simplifyDebts } from "@/lib/finance";
import type { Tab } from "@/app/trip/[code]/page";
import Expenses from "./Expenses";
import Analysis from "./Analysis";

export default function MoneyTabs({ data, me, token, tab, run }: { data: TripData; me?: Person; token: string; tab: Tab; run: Run }) {
  const [openQrKey, setOpenQrKey] = useState<string | null>(null);
  const { members, expenses, settlements, trip } = data;

  const memberById = useMemo(() => new Map(members.map((member) => [member.id, member])), [members]);

  const balances = useMemo(
    () =>
      computeBalances(
        members.map((member) => member.id),
        expenses.map((expense) => ({
          amountMinor: expense.amount_minor,
          paidBy: expense.paid_by,
          shares: Object.fromEntries(expense.expense_splits.map((split) => [split.member_id, split.share_minor])),
        })),
        settlements.map((item) => ({
          from: item.from_member,
          to: item.to_member,
          amountMinor: item.amount_minor,
        })),
      ),
    [members, expenses, settlements],
  );

  const settlementPlan = useMemo(() => simplifyDebts(balances), [balances]);

  if (tab === "Expenses") {
    return <Expenses data={data} me={me} token={token} run={run} />;
  }

  const getMemberName = (id: string) => memberById.get(id)?.name ?? "Unknown";
  const formatCurrency = (minor: number) => formatMoney(minor, trip.currency);

  if (tab === "Balances") {
    return (
      <ul className="space-y-2" aria-label="Live member balances">
        {balances.map((balance) => {
          const statusClass = balance.net > 0 ? "text-owed" : balance.net < 0 ? "text-owe" : "";
          const statusLabel = balance.net > 0 ? "is owed " : balance.net < 0 ? "owes " : "settled ";
          return (
            <li key={balance.id} className="card flex justify-between">
              <span>{getMemberName(balance.id)}</span>
              <span className={"font-mono tabular-nums " + statusClass}>
                {statusLabel}
                {formatCurrency(Math.abs(balance.net))}
              </span>
            </li>
          );
        })}
      </ul>
    );
  }

  const summaryText =
    [
      trip.name + " settlement",
      ...settlementPlan.map((transfer) => getMemberName(transfer.from) + " pays " + getMemberName(transfer.to) + ": " + formatCurrency(transfer.amountMinor)),
    ].join("\\n") + (settlementPlan.length ? "" : "\\nAll settled.");

  const recordSettlement = (from: string | null, to: string | null, amount: number | null, undoId: string | null) =>
    run(
      () => rpc("settle", { p_token: token, p_from: from, p_to: to, p_amount: amount, p_undo: undoId }),
      undoId ? "Payment undone" : "Marked as settled",
    );

  const canModifyTransfer = (fromId: string, toId: string) =>
    Boolean(me && (me.role === "admin" || me.id === fromId || me.id === toId));

  return (
    <section className="space-y-3">
      {me?.role === "admin" && (
        <button
          className="btn primary w-full"
          onClick={() =>
            run(
              () => rpc("admin_action", { p_token: token, p_action: "status", p: { status: trip.status === "open" ? "closed" : "open" } }),
              trip.status === "open" ? "Trip closed" : "Trip reopened",
            )
          }
        >
          {trip.status === "open" ? "Close Trip and see the analysis" : "Reopen trip"}
        </button>
      )}

      <h2 className="font-display text-xl">Settlement plan</h2>
      {settlementPlan.length === 0 && <p>Everyone is settled.</p>}

      {settlementPlan.map((transfer) => {
        const transferKey = transfer.from + "-" + transfer.to;
        const payee = memberById.get(transfer.to);
        const upiUrl =
          !trip.is_demo && trip.currency === "INR" && payee?.upi_id
            ? "upi://pay?pa=" + encodeURIComponent(payee.upi_id) + "&pn=" + encodeURIComponent(payee.name) + "&am=" + (transfer.amountMinor / 100).toFixed(2) + "&cu=INR"
            : null;
        return (
          <article key={transferKey} className="card space-y-2">
            <p>
              {getMemberName(transfer.from)} pays {getMemberName(transfer.to)}:{" "}
              <strong className="font-mono tabular-nums">{formatCurrency(transfer.amountMinor)}</strong>
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {canModifyTransfer(transfer.from, transfer.to) && (
                <button
                  className="btn"
                  onClick={() => recordSettlement(transfer.from, transfer.to, transfer.amountMinor, null)}
                >
                  Mark as settled
                </button>
              )}
              {upiUrl && (
                <a className="btn no-print inline-block" href={upiUrl}>
                  Pay by UPI
                </a>
              )}
              {upiUrl && (
                <button
                  type="button"
                  className="btn no-print"
                  aria-expanded={openQrKey === transferKey}
                  onClick={() => setOpenQrKey(openQrKey === transferKey ? null : transferKey)}
                >
                  {openQrKey === transferKey ? "Hide QR" : "UPI QR"}
                </button>
              )}
            </div>
            {upiUrl && openQrKey === transferKey && (
              <div className="no-print flex flex-col items-center gap-2 rounded-md border border-line bg-paper p-3">
                <QRCodeSVG value={upiUrl} size={156} bgColor="#F7F5F0" fgColor="#18181B" />
                <p className="font-mono text-xs">Scan to pay {payee?.name} ({payee?.upi_id})</p>
              </div>
            )}
          </article>
        );
      })}

      {trip.is_demo && trip.currency === "INR" && settlementPlan.length > 0 && (
        <p className="no-print text-xs text-ink/60">
          UPI payment links and scannable QR codes are disabled on demo data for safety, and activate automatically on real INR trips once a member saves their UPI ID.
        </p>
      )}

      {settlements.map((item) => (
        <p key={item.id} className="flex justify-between gap-2 text-sm">
          <span>
            Paid: {getMemberName(item.from_member)} to {getMemberName(item.to_member)}, {formatCurrency(item.amount_minor)}
          </span>
          {canModifyTransfer(item.from_member, item.to_member) && (
            <button
              className="underline"
              aria-label={"Undo payment from " + getMemberName(item.from_member)}
              onClick={() => recordSettlement(null, null, null, item.id)}
            >
              Undo
            </button>
          )}
        </p>
      ))}

      <div className="no-print flex flex-wrap gap-2">
        <button className="btn" onClick={() => run(() => navigator.clipboard.writeText(summaryText), "Summary copied")}>
          Copy summary
        </button>
        <a className="btn" target="_blank" rel="noreferrer" href={"https://wa.me/?text=" + encodeURIComponent(summaryText)}>
          Share on WhatsApp
        </a>
        <button className="btn" onClick={() => window.print()}>
          Print or save PDF
        </button>
      </div>

      {me && !trip.is_demo && (
        <form
          className="no-print flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const upiValue = String(new FormData(event.currentTarget).get("upi"));
            void run(() => rpc("set_upi", { p_token: token, p_upi: upiValue }), "UPI ID saved");
          }}
        >
          <input className="field" name="upi" aria-label="Your UPI ID" placeholder="Your UPI ID (for QR & pay link)" defaultValue={me.upi_id ?? ""} />
          <button className="btn">Save</button>
        </form>
      )}

      {trip.status === "closed" && (expenses.length ? <Analysis data={data} balances={balances} /> : <p>No expenses to analyse.</p>)}
    </section>
  );
}
`,

  "components/Expenses.tsx": `"use client";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { fromInput, rpc, toInput, type ExpenseRow, type Person, type Run, type TripData } from "@/lib/data";
import { formatMoney, isEligible, resolveParticipants, splitEqual, splitExact, splitPercent, splitWeighted, toMinor, type Shares } from "@/lib/finance";

const CATEGORIES = ["stay", "food", "transport", "activities", "shopping", "other"] as const;
const SPLIT_TYPES = { equal: "Equally", exact: "Exact amounts", percent: "Percentages", shares: "Shares (2:1:1)" } as const;
const CURRENCIES = ["INR", "USD", "EUR", "GBP", "JPY", "AED", "THB", "SGD", "AUD", "CAD"];

type SplitMode = keyof typeof SPLIT_TYPES;

const toFinanceMember = (person: Person) => ({ id: person.id, joinedAt: person.joined_at, leftAt: person.left_at });

function calculateSplitShares(mode: SplitMode, totalMinor: number, pickedIds: string[], rawValues: Record<string, string>): Shares {
  if (mode === "equal") return splitEqual(totalMinor, pickedIds);
  const parsedValues: Shares = Object.fromEntries(pickedIds.map((id) => [id, toMinor(rawValues[id] || "0")]));
  switch (mode) {
    case "exact":
      return splitExact(totalMinor, parsedValues);
    case "percent":
      return splitPercent(totalMinor, parsedValues);
    case "shares":
      return splitWeighted(totalMinor, parsedValues);
  }
}

function ExpenseFormModal({
  data,
  me,
  token,
  run,
  existing,
  onClose,
}: {
  data: TripData;
  me: Person;
  token: string;
  run: Run;
  existing: ExpenseRow | null;
  onClose: () => void;
}) {
  const { members, trip } = data;
  const financeMembers = useMemo(() => members.map(toFinanceMember), [members]);
  const getEligibleIds = (localInput: string) =>
    resolveParticipants(financeMembers, fromInput(localInput) ?? new Date().toISOString());

  const [spentAtInput, setSpentAtInput] = useState(toInput(existing?.spent_at ?? new Date().toISOString()));
  const [splitMode, setSplitMode] = useState<SplitMode>(existing ? (existing.split_type === "equal" ? "equal" : "exact") : "equal");
  const [isFixedCost, setIsFixedCost] = useState(existing?.is_fixed_cost ?? false);
  const [pickedIds, setPickedIds] = useState<string[]>(
    existing ? existing.expense_splits.map((split) => split.member_id) : getEligibleIds(spentAtInput),
  );
  const [splitInputs, setSplitInputs] = useState<Record<string, string>>(
    Object.fromEntries((existing?.expense_splits ?? []).map((split) => [split.member_id, (split.share_minor / 100).toFixed(2)])),
  );
  const [entryCurrency, setEntryCurrency] = useState(existing?.original_currency ?? trip.currency);
  const [amountInput, setAmountInput] = useState(
    existing ? ((existing.original_amount_minor ?? existing.amount_minor) / 100).toFixed(2) : "",
  );
  const [fxRates, setFxRates] = useState<Record<string, number> | null>(null);
  const [fxSource, setFxSource] = useState<"live" | "fallback">("live");
  const [formError, setFormError] = useState("");

  const isForeignCurrency = entryCurrency !== trip.currency;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (!isForeignCurrency || fxRates) return;
    let active = true;
    fetch("/api/fx?base=" + encodeURIComponent(trip.currency))
      .then((res) => res.json())
      .then((payload: { rates?: Record<string, number>; source?: "live" | "fallback" }) => {
        if (active && payload.rates) {
          setFxRates(payload.rates);
          setFxSource(payload.source === "fallback" ? "fallback" : "live");
        }
      })
      .catch(() => { /* fallback handled by rate default */ });
    return () => { active = false; };
  }, [isForeignCurrency, fxRates, trip.currency]);

  const rateToBase = isForeignCurrency && fxRates?.[entryCurrency] ? 1 / fxRates[entryCurrency] : 1;
  let previewBaseMinor: number | null = null;
  if (isForeignCurrency && amountInput.trim()) {
    try {
      previewBaseMinor = Math.round(toMinor(amountInput) * rateToBase);
    } catch {
      previewBaseMinor = null;
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    try {
      const enteredMinor = toMinor(amountInput);
      const baseTotalMinor = isForeignCurrency ? Math.round(enteredMinor * rateToBase) : enteredMinor;
      if (baseTotalMinor <= 0 || pickedIds.length === 0) {
        throw new Error("Enter an amount and pick at least one person.");
      }
      const shares = calculateSplitShares(splitMode, baseTotalMinor, pickedIds, splitInputs);
      setFormError("");
      const payload = {
        id: existing?.id,
        version: existing?.version,
        title: formData.title,
        amount_minor: baseTotalMinor,
        category: formData.category,
        spent_at: fromInput(spentAtInput),
        is_fixed_cost: isFixedCost,
        paid_by: formData.paid_by,
        split_type: splitMode,
        original_currency: isForeignCurrency ? entryCurrency : null,
        original_amount_minor: isForeignCurrency ? enteredMinor : null,
        fx_rate: isForeignCurrency ? Number(rateToBase.toFixed(6)) : null,
        splits: Object.entries(shares).map(([member_id, share_minor]) => ({ member_id, share_minor })),
      };
      if (await run(() => rpc("save_expense", { p_token: token, p: payload }), "Expense saved")) {
        onClose();
      }
    } catch (err) {
      setFormError((err as Error).message);
    }
  }

  const currencyChoices = CURRENCIES.includes(trip.currency) ? CURRENCIES : [trip.currency, ...CURRENCIES];

  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-ink/40" role="dialog" aria-modal="true" aria-labelledby="expense-modal-title">
      <form className="card max-h-[92vh] w-full max-w-xl space-y-2 overflow-y-auto" onSubmit={handleSubmit}>
        <h2 id="expense-modal-title" className="font-display text-lg">
          {existing ? "Edit expense" : "Add expense"}
        </h2>
        <div className="flex gap-2">
          <input
            className="field font-mono text-2xl flex-1"
            name="amount"
            aria-label="Expense amount"
            inputMode="decimal"
            placeholder={"Amount (" + entryCurrency + ")"}
            value={amountInput}
            onChange={(event) => setAmountInput(event.target.value)}
            required
            autoFocus
          />
          <select aria-label="Currency" className="field !w-24 font-mono" value={entryCurrency} onChange={(event) => setEntryCurrency(event.target.value)}>
            {currencyChoices.map((code) => <option key={code} value={code}>{code}</option>)}
          </select>
        </div>
        {isForeignCurrency && (
          <p className="rounded bg-paper px-2.5 py-1.5 font-mono text-xs text-pine">
            {previewBaseMinor !== null ? "= " + formatMoney(previewBaseMinor, trip.currency) + " " : ""}
            (1 {entryCurrency} = {rateToBase.toFixed(2)} {trip.currency}, {fxSource} rate)
          </p>
        )}
        <input className="field" name="title" aria-label="Expense title" placeholder="What was it for?" defaultValue={existing?.title} required />
        <div className="flex gap-2">
          <select className="field" name="category" aria-label="Category" defaultValue={existing?.category ?? "food"}>
            {CATEGORIES.map((category) => <option key={category}>{category}</option>)}
          </select>
          <select className="field" name="paid_by" aria-label="Paid by" defaultValue={existing?.paid_by ?? me.id}>
            {members.map((member) => <option key={member.id} value={member.id}>{"Paid by " + member.name}</option>)}
          </select>
        </div>
        <input
          className="field"
          type="datetime-local"
          aria-label="Date and time"
          value={spentAtInput}
          required
          onChange={(event) => {
            setSpentAtInput(event.target.value);
            if (!isFixedCost) setPickedIds(getEligibleIds(event.target.value));
          }}
        />
        <label className="flex gap-2 text-sm">
          <input
            type="checkbox"
            checked={isFixedCost}
            onChange={(event) => {
              setIsFixedCost(event.target.checked);
              if (!event.target.checked) setPickedIds(getEligibleIds(spentAtInput));
            }}
          />
          Fixed upfront cost (pick exactly who shares it)
        </label>
        <select
          className="field"
          aria-label="Split type"
          value={splitMode}
          onChange={(event) => {
            setSplitMode(event.target.value as SplitMode);
            setSplitInputs({});
          }}
        >
          {Object.entries(SPLIT_TYPES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        {members.map((member) => {
          const isOutsideDates = !isFixedCost && !isEligible(toFinanceMember(member), fromInput(spentAtInput) ?? new Date().toISOString());
          const isSelected = pickedIds.includes(member.id);
          return (
            <div key={member.id} className="flex items-center gap-2 text-sm">
              <label className="flex flex-1 gap-2">
                <input
                  type="checkbox"
                  checked={isSelected}
                  disabled={isOutsideDates && me.role !== "admin"}
                  onChange={() =>
                    setPickedIds(isSelected ? pickedIds.filter((id) => id !== member.id) : [...pickedIds, member.id])
                  }
                />
                {member.name}
                {isOutsideDates && (
                  <span className="text-ochre">{isSelected ? "Admin Override" : "not on trip that day"}</span>
                )}
              </label>
              {isSelected && splitMode !== "equal" && (
                <input
                  className="field !w-28 font-mono"
                  inputMode="decimal"
                  placeholder={splitMode === "percent" ? "%" : splitMode === "shares" ? "weight" : trip.currency}
                  aria-label={member.name + " split value"}
                  value={splitInputs[member.id] ?? ""}
                  onChange={(event) => setSplitInputs({ ...splitInputs, [member.id]: event.target.value })}
                />
              )}
            </div>
          );
        })}
        {formError && <p role="alert" className="text-owe">{formError}</p>}
        <div className="flex gap-2">
          <button className="btn primary flex-1">Save expense</button>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </div>
  );
}

export default function Expenses({ data, me, token, run }: { data: TripData; me?: Person; token: string; run: Run }) {
  const [modalState, setModalState] = useState<{ existing: ExpenseRow | null } | null>(null);
  const memberNameById = useMemo(() => new Map(data.members.map((member) => [member.id, member.name])), [data.members]);
  const getMemberName = (id: string) => memberNameById.get(id) ?? "Unknown";
  const canEditTrip = Boolean(me && data.trip.status === "open");

  return (
    <section className="space-y-3" aria-label="Trip expenses">
      {canEditTrip && (
        <button className="btn primary w-full" onClick={() => setModalState({ existing: null })}>
          Add expense
        </button>
      )}
      {data.expenses.length === 0 && <p>No expenses yet. Add the first booking or meal.</p>}
      {data.expenses.map((expense) => (
        <article key={expense.id} className="card">
          <div className="flex justify-between gap-2">
            <h2 className="font-display text-lg">{expense.title}</h2>
            <div className="text-right">
              <span className="font-mono tabular-nums">{formatMoney(expense.amount_minor, data.trip.currency)}</span>
              {expense.original_currency && expense.original_amount_minor !== null && expense.original_currency !== data.trip.currency && (
                <p className="font-mono text-[11px] text-ink/60">
                  {formatMoney(expense.original_amount_minor, expense.original_currency)}
                  {expense.fx_rate ? " @ " + Number(expense.fx_rate).toFixed(2) : ""}
                </p>
              )}
            </div>
          </div>
          <p className="text-sm">
            {toInput(expense.spent_at).slice(0, 10)}, {expense.category}, paid by {getMemberName(expense.paid_by)}
            {expense.is_fixed_cost ? ", fixed cost" : ""}
          </p>
          <p className="text-sm">
            {expense.expense_splits
              .map((split) => getMemberName(split.member_id) + " " + formatMoney(split.share_minor, data.trip.currency) + (split.is_override ? " (Admin Override)" : ""))
              .join(", ")}
          </p>
          {canEditTrip && me && (me.role === "admin" || me.id === expense.paid_by) && (
            <div className="mt-2 flex gap-2">
              <button className="btn" aria-label={"Edit " + expense.title} onClick={() => setModalState({ existing: expense })}>
                Edit
              </button>
              <button
                className="btn text-owe"
                aria-label={"Delete " + expense.title}
                onClick={() => {
                  if (confirm("Delete " + expense.title + "?")) {
                    void run(() => rpc("delete_expense", { p_token: token, p_id: expense.id }), "Expense deleted");
                  }
                }}
              >
                Delete
              </button>
            </div>
          )}
        </article>
      ))}
      {modalState && me && (
        <ExpenseFormModal
          data={data}
          me={me}
          token={token}
          run={run}
          existing={modalState.existing}
          onClose={() => setModalState(null)}
        />
      )}
    </section>
  );
}
`,

  "components/RouteMap.tsx": `"use client";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect, useMemo, useRef } from "react";
import type { StopRow } from "@/lib/data";

const LEG_STYLE: Record<string, { color: string; dashArray?: string }> = {
  train: { color: "#1F4D3F" },
  car_cab: { color: "#18181B" },
  bus: { color: "#A66A12", dashArray: "6 6" },
  flight: { color: "#B91C1C", dashArray: "3 8" },
  bike: { color: "#047857", dashArray: "4 4" },
  walking: { color: "#6B7280", dashArray: "2 5" },
};

const MODE_LABEL: Record<string, string> = {
  car_cab: "Car / Cab",
  bus: "Bus",
  train: "Train",
  flight: "Flight",
  bike: "Bike",
  walking: "Walking",
};

interface MappedStop {
  stop: StopRow & { lat: number; lng: number };
  order: number;
}

export default function RouteMap({ stops }: { stops: StopRow[] }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);

  const stopsSignature = useMemo(
    () => stops.map((stop) => [stop.id, stop.name, stop.lat ?? "", stop.lng ?? "", stop.modeToNext].join(":")).join("|"),
    [stops],
  );

  const mappedStopsRef = useRef<MappedStop[]>([]);
  const mappedStops = useMemo<MappedStop[]>(
    () =>
      stops
        .map((stop, idx) => ({ stop, order: idx + 1 }))
        .filter((item): item is MappedStop =>
          typeof item.stop.lat === "number" &&
          typeof item.stop.lng === "number" &&
          !Number.isNaN(item.stop.lat) &&
          !Number.isNaN(item.stop.lng),
        ),
    [stops],
  );
  mappedStopsRef.current = mappedStops;

  useEffect(() => {
    const activeStops = mappedStopsRef.current;
    if (!containerRef.current || activeStops.length === 0) return;

    if (mapInstanceRef.current) {
      mapInstanceRef.current.remove();
      mapInstanceRef.current = null;
    }

    const map = L.map(containerRef.current, { scrollWheelZoom: false });
    mapInstanceRef.current = map;

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 18,
    }).addTo(map);

    const coords: [number, number][] = [];

    for (let i = 0; i < activeStops.length; i++) {
      const { stop, order } = activeStops[i];
      const position: [number, number] = [stop.lat, stop.lng];
      coords.push(position);

      const pinIcon = L.divIcon({
        className: "",
        html:
          '<div style="width:26px;height:26px;border-radius:9999px;background:#1F4D3F;color:#fff;border:2px solid #F7F5F0;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;box-shadow:0 2px 6px rgba(0,0,0,0.28);">' +
          order +
          "</div>",
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });

      const legLabel =
        i < activeStops.length - 1
          ? "<br/>Next leg: " + (MODE_LABEL[stop.modeToNext] || stop.modeToNext)
          : "<br/>Final stop";

      L.marker(position, { icon: pinIcon })
        .addTo(map)
        .bindPopup("<strong>" + order + ". " + stop.name + "</strong>" + legLabel);

      if (i < activeStops.length - 1) {
        const nextStop = activeStops[i + 1].stop;
        const style = LEG_STYLE[stop.modeToNext] || LEG_STYLE.car_cab;
        L.polyline([position, [nextStop.lat, nextStop.lng]], {
          color: style.color,
          weight: 3.5,
          opacity: 0.9,
          dashArray: style.dashArray,
        }).addTo(map);
      }
    }

    if (coords.length === 1) {
      map.setView(coords[0], 10);
    } else {
      map.fitBounds(L.latLngBounds(coords), { padding: [32, 32] });
    }

    return () => {
      map.remove();
      mapInstanceRef.current = null;
    };
  }, [stopsSignature]);

  if (mappedStops.length === 0) {
    return (
      <div className="card text-sm text-ink/70">
        No coordinates mapped yet. Add or edit a stop with a recognizable city name to see it on the map.
      </div>
    );
  }

  return (
    <div className="card overflow-hidden p-0">
      <div ref={containerRef} className="z-0 h-64 w-full" role="region" aria-label="Interactive trip route map" />
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-paper/60 px-3 py-2 text-xs">
        <span>Showing {mappedStops.length} of {stops.length} stops on OpenStreetMap</span>
        <span className="font-mono text-ink/70">Solid: Train/Car | Dashed: Bus/Flight</span>
      </div>
    </div>
  );
}
`,

  "components/RoutePlanner.tsx": `"use client";
import dynamic from "next/dynamic";
import { Bike, Bus, Car, Footprints, MapPin, Plane, Sparkles, TrainFront } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { fromInput, rpc, toInput, type Run, type StopRow, type TripData } from "@/lib/data";
import { insertStop, moveStop, setLegMode, type Mode } from "@/lib/route";

const RouteMap = dynamic(() => import("./RouteMap"), {
  ssr: false,
  loading: () => <div className="card h-64 animate-pulse bg-line/30" />,
});

const TRAVEL_MODES = {
  car_cab: ["Car or cab", Car],
  bus: ["Bus", Bus],
  train: ["Train", TrainFront],
  flight: ["Flight", Plane],
  bike: ["Bike", Bike],
  walking: ["Walking", Footprints],
} as const;

interface StopTips {
  travelTime: string;
  places: string[];
  foods: string[];
  source: "gemini" | "fallback";
}

function formatStayDuration(stop: StopRow): string {
  if (!stop.arrive_at || !stop.depart_at) return "";
  const hours = Math.round((Date.parse(stop.depart_at) - Date.parse(stop.arrive_at)) / 3_600_000);
  return hours >= 24 ? Math.floor(hours / 24) + "d " + (hours % 24) + "h stay" : hours + "h stay";
}

const formatTimestamp = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
        timeZone: "Asia/Kolkata",
      })
    : "";

export default function RoutePlanner({ data, token, run }: { data: TripData; token: string | null; run: Run }) {
  const { stops, trip } = data;
  const [editState, setEditState] = useState<{ stop: StopRow; insertAt: number | null; version: number } | null>(null);
  const [showMap, setShowMap] = useState(true);
  const [tipsByStopId, setTipsByStopId] = useState<Record<string, StopTips>>({});
  const [loadingTipId, setLoadingTipId] = useState<string | null>(null);
  const isLocked = !token || trip.status === "closed";

  useEffect(() => {
    if (!editState) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setEditState(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editState]);

  const saveStops = (nextStops: StopRow[], okMessage: string, version = trip.route_version) =>
    run(
      () => rpc("save_stops", { p_token: token, p_version: version, p_stops: nextStops.map((stop) => ({ ...stop, mode_to_next: stop.modeToNext })) }),
      okMessage,
    );

  const openAddModal = (insertAt: number) =>
    setEditState({
      insertAt,
      version: trip.route_version,
      stop: {
        id: crypto.randomUUID(),
        name: "",
        modeToNext: stops[insertAt - 1]?.modeToNext ?? "car_cab",
        arrive_at: null,
        depart_at: null,
        notes: "",
        lat: null,
        lng: null,
      },
    });

  async function toggleStopTips(stop: StopRow, index: number) {
    if (tipsByStopId[stop.id]) {
      const updated = { ...tipsByStopId };
      delete updated[stop.id];
      setTipsByStopId(updated);
      return;
    }

    const prevStop = index > 0 ? stops[index - 1] : null;
    const cacheKey = "ts:tip:" + stop.name.trim().toLowerCase() + ":" + (prevStop ? prevStop.name.trim().toLowerCase() : "start");
    try {
      const cached = sessionStorage.getItem(cacheKey);
      if (cached) {
        setTipsByStopId((prev) => ({ ...prev, [stop.id]: JSON.parse(cached) as StopTips }));
        return;
      }
    } catch { /* ignore storage errors */ }

    setLoadingTipId(stop.id);
    try {
      const res = await fetch("/api/ai-advisor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stopName: stop.name, prevStop: prevStop?.name || "", mode: prevStop?.modeToNext || "" }),
      });
      if (res.ok) {
        const result = (await res.json()) as StopTips;
        setTipsByStopId((prev) => ({ ...prev, [stop.id]: result }));
        try { sessionStorage.setItem(cacheKey, JSON.stringify(result)); } catch { /* ignore */ }
      }
    } finally {
      setLoadingTipId(null);
    }
  }

  async function handleStopSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editState) return;
    const formData = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    const updatedStop: StopRow = {
      ...editState.stop,
      name: formData.name.trim(),
      notes: formData.notes,
      arrive_at: fromInput(formData.arrive),
      depart_at: fromInput(formData.depart),
    };

    const wasRenamed = updatedStop.name.toLowerCase() !== editState.stop.name.toLowerCase();
    if (wasRenamed || updatedStop.lat === null || updatedStop.lng === null) {
      try {
        const geoRes = await fetch("/api/geocode?q=" + encodeURIComponent(updatedStop.name));
        if (geoRes.ok) {
          const coords = (await geoRes.json()) as { lat: number | null; lng: number | null };
          updatedStop.lat = coords.lat;
          updatedStop.lng = coords.lng;
        }
      } catch { /* graceful fallback without coordinates */ }
    }

    if (updatedStop.arrive_at && updatedStop.depart_at && Date.parse(updatedStop.depart_at) < Date.parse(updatedStop.arrive_at)) {
      void run(async () => { throw new Error("Departure is before arrival"); }, "");
      return;
    }

    const nextStops =
      editState.insertAt === null
        ? stops.map((stop) => (stop.id === updatedStop.id ? updatedStop : stop))
        : insertStop(stops, editState.insertAt, updatedStop);

    if (await saveStops(nextStops, "Stop saved", editState.version)) {
      setEditState(null);
    }
  }

  return (
    <section className="space-y-3" aria-label="Trip route planner">
      {stops.length > 0 && (
        <div className="no-print space-y-2">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-sm font-medium text-pine">
              <MapPin size={16} aria-hidden="true" /> Route Map
            </span>
            <button className="btn py-1 text-xs" aria-expanded={showMap} onClick={() => setShowMap((visible) => !visible)}>
              {showMap ? "Hide map" : "Show map"}
            </button>
          </div>
          {showMap && <RouteMap stops={stops} />}
        </div>
      )}

      {stops.length === 0 && <p>No stops yet. Add your starting point.</p>}

      {stops.map((stop, index) => {
        const ModeIcon = TRAVEL_MODES[stop.modeToNext][1];
        const stopTips = tipsByStopId[stop.id];
        return (
          <div key={stop.id}>
            <article className="card space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg">
                    <span className="mr-1.5 font-mono text-sm text-ochre">{index + 1}.</span>
                    {stop.name}
                  </h2>
                  <p className="font-mono text-xs">
                    {[
                      formatTimestamp(stop.arrive_at) && "Arrive " + formatTimestamp(stop.arrive_at),
                      formatTimestamp(stop.depart_at) && "Leave " + formatTimestamp(stop.depart_at),
                      formatStayDuration(stop),
                    ]
                      .filter(Boolean)
                      .join(" | ")}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn no-print flex shrink-0 items-center gap-1 py-1 text-xs text-pine"
                  disabled={loadingTipId === stop.id}
                  aria-expanded={Boolean(stopTips)}
                  aria-label={"Local tips for " + stop.name}
                  onClick={() => void toggleStopTips(stop, index)}
                >
                  <Sparkles size={14} className="text-ochre" aria-hidden="true" />
                  {loadingTipId === stop.id ? "Loading..." : stopTips ? "Hide tips" : "Local tips"}
                </button>
              </div>

              {stop.notes && <p className="text-sm">{stop.notes}</p>}

              {stopTips && (
                <div className="space-y-1.5 rounded-md border border-line bg-paper p-3 text-xs" role="region" aria-label={"Travel tips for " + stop.name}>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-pine">Stop Advisor</span>
                    <span className="font-mono text-[10px] uppercase text-ink/60">
                      {stopTips.source === "gemini" ? "Gemini AI" : "Offline guide"}
                    </span>
                  </div>
                  <p><strong>Travel:</strong> {stopTips.travelTime}</p>
                  <p><strong>Visit:</strong> {stopTips.places.join(" • ")}</p>
                  <p><strong>Eat:</strong> {stopTips.foods.join(" • ")}</p>
                </div>
              )}

              {!isLocked && (
                <div className="no-print flex flex-wrap gap-2">
                  <button className="btn" aria-label={"Move " + stop.name + " up"} disabled={index === 0} onClick={() => saveStops(moveStop(stops, index, index - 1), "Route reordered")}>
                    Up
                  </button>
                  <button className="btn" aria-label={"Move " + stop.name + " down"} disabled={index === stops.length - 1} onClick={() => saveStops(moveStop(stops, index, index + 1), "Route reordered")}>
                    Down
                  </button>
                  <button className="btn" aria-label={"Edit " + stop.name} onClick={() => setEditState({ stop, insertAt: null, version: trip.route_version })}>
                    Edit
                  </button>
                  <button
                    className="btn text-owe"
                    aria-label={"Remove " + stop.name}
                    onClick={() => {
                      if (confirm("Remove " + stop.name + "?")) {
                        void saveStops(stops.filter((item) => item.id !== stop.id), "Stop removed");
                      }
                    }}
                  >
                    Remove
                  </button>
                </div>
              )}
            </article>

            {index < stops.length - 1 && (
              <div className="ml-6 flex items-center gap-2 border-l-2 border-dashed border-pine py-4 pl-4">
                <ModeIcon size={18} className="text-ochre" aria-hidden="true" />
                <select
                  aria-label={"Travel mode from " + stop.name + " to " + stops[index + 1].name}
                  className="btn"
                  disabled={isLocked}
                  value={stop.modeToNext}
                  onChange={(event) => saveStops(setLegMode(stops, stop.id, event.target.value as Mode), "Travel mode updated")}
                >
                  {Object.entries(TRAVEL_MODES).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
                </select>
                {!isLocked && (
                  <button className="btn no-print" onClick={() => openAddModal(index + 1)}>
                    + Add stop here
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}

      {!isLocked && (
        <button className="btn primary no-print mt-4 w-full" onClick={() => openAddModal(stops.length)}>
          Add stop at the end
        </button>
      )}

      {editState && (
        <div className="fixed inset-0 z-30 flex items-end justify-center bg-ink/40" role="dialog" aria-modal="true" aria-labelledby="stop-modal-title">
          <form className="card w-full max-w-xl space-y-2" onSubmit={handleStopSubmit}>
            <h2 id="stop-modal-title" className="font-display text-lg">
              {editState.insertAt === null ? "Edit stop" : "Add stop"}
            </h2>
            <input className="field" name="name" aria-label="Place name" placeholder="Place name (e.g. Jodhpur)" defaultValue={editState.stop.name} required autoFocus />
            <label className="block text-sm">
              Arrive (IST)
              <input className="field" type="datetime-local" name="arrive" defaultValue={toInput(editState.stop.arrive_at)} />
            </label>
            <label className="block text-sm">
              Leave (IST)
              <input className="field" type="datetime-local" name="depart" defaultValue={toInput(editState.stop.depart_at)} />
            </label>
            <textarea className="field" name="notes" aria-label="Stop notes" placeholder="Notes" defaultValue={editState.stop.notes} />
            <div className="flex gap-2">
              <button className="btn primary flex-1">Save stop</button>
              <button type="button" className="btn" onClick={() => setEditState(null)}>Cancel</button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
`,
};

for (const [rel, content] of Object.entries(files)) {
  const full = path.resolve(process.cwd(), rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, "utf8");
  console.log("Polished", rel);
}
console.log("Phase 4 efficiency, code quality & accessibility polish applied.");