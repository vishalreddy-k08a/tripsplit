"use client";
import type { Person, Run, TripData } from "@/lib/data";
import { computeBalances, formatMoney, simplifyDebts } from "@/lib/finance";
import type { Tab } from "@/app/trip/[code]/page";

export default function MoneyTabs({ data, tab }: { data: TripData; me?: Person; token: string; tab: Tab; run: Run }) {
  const { members, expenses, settlements, trip } = data;
  const name = (id: string) => members.find((m) => m.id === id)?.name ?? "?";
  const money = (n: number) => formatMoney(n, trip.currency);
  const balances = computeBalances(
    members.map((m) => m.id),
    expenses.map((e) => ({ amountMinor: e.amount_minor, paidBy: e.paid_by, shares: Object.fromEntries(e.expense_splits.map((s) => [s.member_id, s.share_minor])) })),
    settlements.map((s) => ({ from: s.from_member, to: s.to_member, amountMinor: s.amount_minor })),
  );
  const rows: [string, string][] =
    tab === "Expenses" ? expenses.map((e) => [e.title + ", paid by " + name(e.paid_by), money(e.amount_minor)])
    : tab === "Balances" ? balances.map((b) => [name(b.id) + (b.net < 0 ? " owes" : b.net > 0 ? " is owed" : " is settled"), money(Math.abs(b.net))])
    : simplifyDebts(balances).map((t) => [name(t.from) + " pays " + name(t.to), money(t.amountMinor)]);
  return (
    <ul className="space-y-2">
      {rows.length === 0 && <li>Nothing here yet.</li>}
      {rows.map(([label, value], i) => <li key={i} className="card flex justify-between gap-3"><span>{label}</span><span className="font-mono tabular-nums">{value}</span></li>)}
    </ul>
  );
}
