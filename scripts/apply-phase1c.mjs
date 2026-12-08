import fs from "node:fs";
import path from "node:path";
const files = {};

if (!fs.readFileSync("app/globals.css", "utf8").includes("@media print")) {
  fs.appendFileSync("app/globals.css", "\n@media print { nav, button, select, .no-print { display: none !important; } header { position: static !important; } }\n");
}

files["components/Expenses.tsx"] = String.raw`"use client";
import { useState, type FormEvent } from "react";
import { fromInput, rpc, toInput, type ExpenseRow, type Person, type Run, type TripData } from "@/lib/data";
import { formatMoney, isEligible, resolveParticipants, splitEqual, splitExact, splitPercent, splitWeighted, toMinor, type Shares } from "@/lib/finance";

const CATS = ["stay", "food", "transport", "activities", "shopping", "other"];
const TYPES = { equal: "Equally", exact: "Exact amounts", percent: "Percentages", shares: "Shares (2:1:1)" };
const asMember = (m: Person) => ({ id: m.id, joinedAt: m.joined_at, leftAt: m.left_at });

function Form({ data, me, token, run, old, close }: { data: TripData; me: Person; token: string; run: Run; old: ExpenseRow | null; close: () => void }) {
  const { members, trip } = data;
  const eligibleAt = (v: string) => resolveParticipants(members.map(asMember), fromInput(v) ?? new Date().toISOString());
  const [at, setAt] = useState(toInput(old?.spent_at ?? new Date().toISOString()));
  const [type, setType] = useState(old ? (old.split_type === "equal" ? "equal" : "exact") : "equal");
  const [fixed, setFixed] = useState(old?.is_fixed_cost ?? false);
  const [picked, setPicked] = useState<string[]>(old ? old.expense_splits.map((s) => s.member_id) : eligibleAt(at));
  const [values, setValues] = useState<Record<string, string>>(Object.fromEntries((old?.expense_splits ?? []).map((s) => [s.member_id, (s.share_minor / 100).toFixed(2)])));
  const [error, setError] = useState("");

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    try {
      const total = toMinor(f.amount);
      if (total === 0 || picked.length === 0) throw new Error("Enter an amount and pick at least one person.");
      const typed: Shares = Object.fromEntries(picked.map((id) => [id, toMinor(values[id] || "0")]));
      const shares = type === "equal" ? splitEqual(total, picked) : type === "exact" ? splitExact(total, typed) : type === "percent" ? splitPercent(total, typed) : splitWeighted(total, typed);
      setError("");
      const p = { id: old?.id, version: old?.version, title: f.title, amount_minor: total, category: f.category, spent_at: fromInput(at), is_fixed_cost: fixed, paid_by: f.paid_by, split_type: type,
        splits: Object.entries(shares).map(([member_id, share_minor]) => ({ member_id, share_minor })) };
      if (await run(() => rpc("save_expense", { p_token: token, p }), "Expense saved")) close();
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-ink/40">
      <form className="card max-h-[92vh] w-full max-w-xl space-y-2 overflow-y-auto" onSubmit={submit}>
        <input className="field font-mono text-2xl" name="amount" inputMode="decimal" placeholder={"Amount (" + trip.currency + ")"} defaultValue={old ? (old.amount_minor / 100).toFixed(2) : ""} required autoFocus />
        <input className="field" name="title" placeholder="What was it for?" defaultValue={old?.title} required />
        <div className="flex gap-2">
          <select className="field" name="category" aria-label="Category" defaultValue={old?.category ?? "food"}>{CATS.map((c) => <option key={c}>{c}</option>)}</select>
          <select className="field" name="paid_by" aria-label="Paid by" defaultValue={old?.paid_by ?? me.id}>{members.map((m) => <option key={m.id} value={m.id}>{"Paid by " + m.name}</option>)}</select>
        </div>
        <input className="field" type="datetime-local" aria-label="Date and time" value={at} required onChange={(e) => { setAt(e.target.value); setPicked(eligibleAt(e.target.value)); }} />
        <label className="flex gap-2 text-sm"><input type="checkbox" checked={fixed} onChange={(e) => { setFixed(e.target.checked); if (!e.target.checked) setPicked(eligibleAt(at)); }} />Fixed upfront cost (pick exactly who shares it)</label>
        <select className="field" aria-label="Split type" value={type} onChange={(e) => { setType(e.target.value); setValues({}); }}>{Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        {members.map((m) => {
          const out = !fixed && !isEligible(asMember(m), fromInput(at) ?? new Date().toISOString());
          const on = picked.includes(m.id);
          return (
            <div key={m.id} className="flex items-center gap-2 text-sm">
              <label className="flex flex-1 gap-2">
                <input type="checkbox" checked={on} disabled={out && me.role !== "admin"} onChange={() => setPicked(on ? picked.filter((x) => x !== m.id) : [...picked, m.id])} />
                {m.name}
                {out && <span className="text-ochre">{on ? "Admin Override" : "not on trip that day"}</span>}
              </label>
              {on && type !== "equal" && <input className="field !w-28 font-mono" inputMode="decimal" aria-label={m.name + " value"} value={values[m.id] ?? ""} onChange={(e) => setValues({ ...values, [m.id]: e.target.value })} />}
            </div>
          );
        })}
        {error && <p role="alert" className="text-owe">{error}</p>}
        <div className="flex gap-2"><button className="btn primary flex-1">Save expense</button><button type="button" className="btn" onClick={close}>Cancel</button></div>
      </form>
    </div>
  );
}

export default function Expenses({ data, me, token, run }: { data: TripData; me?: Person; token: string; run: Run }) {
  const [open, setOpen] = useState<{ old: ExpenseRow | null } | null>(null);
  const name = (id: string) => data.members.find((m) => m.id === id)?.name ?? "?";
  const canAdd = me && data.trip.status === "open";
  return (
    <section className="space-y-3">
      {canAdd && <button className="btn primary w-full" onClick={() => setOpen({ old: null })}>Add expense</button>}
      {data.expenses.length === 0 && <p>No expenses yet. Add the first booking or meal.</p>}
      {data.expenses.map((e) => (
        <article key={e.id} className="card">
          <div className="flex justify-between gap-2"><h2 className="font-display text-lg">{e.title}</h2><span className="font-mono tabular-nums">{formatMoney(e.amount_minor, data.trip.currency)}</span></div>
          <p className="text-sm">{toInput(e.spent_at).slice(0, 10)}, {e.category}, paid by {name(e.paid_by)}{e.is_fixed_cost ? ", fixed cost" : ""}</p>
          <p className="text-sm">{e.expense_splits.map((s) => name(s.member_id) + " " + formatMoney(s.share_minor, data.trip.currency) + (s.is_override ? " (Admin Override)" : "")).join(", ")}</p>
          {canAdd && (me.role === "admin" || me.id === e.paid_by) && (
            <div className="mt-2 flex gap-2">
              <button className="btn" onClick={() => setOpen({ old: e })}>Edit</button>
              <button className="btn text-owe" onClick={() => { if (confirm("Delete " + e.title + "?")) void run(() => rpc("delete_expense", { p_token: token, p_id: e.id }), "Expense deleted"); }}>Delete</button>
            </div>
          )}
        </article>
      ))}
      {open && me && <Form data={data} me={me} token={token} run={run} old={open.old} close={() => setOpen(null)} />}
    </section>
  );
}
`;

files["components/Analysis.tsx"] = String.raw`"use client";
import { Bar, BarChart, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { TripData } from "@/lib/data";
import { formatMoney, istDay, type Balance } from "@/lib/finance";

const COLORS = ["#1F4D3F", "#A66A12", "#047857", "#B91C1C", "#44546A", "#8A7F6A"];

export default function Analysis({ data, balances }: { data: TripData; balances: Balance[] }) {
  const { expenses, members, trip } = data;
  const money = (n: number) => formatMoney(n, trip.currency);
  const tip = (v: unknown) => money(Math.round(Number(v) * 100));
  const total = expenses.reduce((a, e) => a + e.amount_minor, 0);
  const group = (key: (i: number) => string) => expenses.reduce<Record<string, number>>((acc, e, i) => ({ ...acc, [key(i)]: (acc[key(i)] ?? 0) + e.amount_minor }), {});
  const cats = Object.entries(group((i) => expenses[i].category)).map(([name, minor], i) => ({ name, minor, value: minor / 100, fill: COLORS[i % COLORS.length] }));
  const byDay = group((i) => istDay(expenses[i].spent_at));
  const dates = new Set(Object.keys(byDay));
  for (let t = Date.parse(trip.start_date); t <= Date.parse(trip.end_date); t += 86400000) dates.add(new Date(t).toISOString().slice(0, 10));
  const days = [...dates].sort().map((d) => ({ day: d.slice(5), spent: (byDay[d] ?? 0) / 100 }));
  const people = balances.map((b) => ({ name: members.find((m) => m.id === b.id)?.name ?? "?", paid: b.paid, consumed: b.consumed }));
  const stats = [["Total cost", money(total)], ["Average per person", money(Math.round(total / Math.max(members.length, 1)))], ["Expenses", String(expenses.length)], ["Days with spending", String(Object.keys(byDay).length)]];
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">{stats.map(([k, v]) => <div key={k} className="card"><p className="text-sm">{k}</p><p className="font-mono text-lg tabular-nums">{v}</p></div>)}</div>
      <div className="card">
        <h2 className="font-display text-lg">By category</h2>
        <ResponsiveContainer width="100%" height={200}><PieChart><Pie data={cats} dataKey="value" nameKey="name" innerRadius={50} outerRadius={80} /><Tooltip formatter={tip} /></PieChart></ResponsiveContainer>
        {cats.map((c) => <p key={c.name} className="flex justify-between text-sm"><span style={{ color: c.fill }}>{c.name}</span><span className="font-mono">{money(c.minor)} ({((c.minor * 100) / total).toFixed(1)}%)</span></p>)}
      </div>
      <div className="card">
        <h2 className="font-display text-lg">Day by day</h2>
        <ResponsiveContainer width="100%" height={200}><BarChart data={days}><XAxis dataKey="day" fontSize={11} /><YAxis fontSize={11} /><Tooltip formatter={tip} /><Bar dataKey="spent" fill="#1F4D3F" /></BarChart></ResponsiveContainer>
      </div>
      <div className="card">
        <h2 className="font-display text-lg">Paid vs consumed</h2>
        <ResponsiveContainer width="100%" height={220}>
          <BarChart data={people.map((p) => ({ name: p.name, Paid: p.paid / 100, Consumed: p.consumed / 100 }))}><XAxis dataKey="name" fontSize={11} /><YAxis fontSize={11} /><Tooltip formatter={tip} /><Legend /><Bar dataKey="Paid" fill="#1F4D3F" /><Bar dataKey="Consumed" fill="#A66A12" /></BarChart>
        </ResponsiveContainer>
        <table className="w-full text-sm"><thead><tr className="text-left"><th>Member</th><th>Paid</th><th>Consumed</th></tr></thead>
          <tbody>{people.map((p, i) => <tr key={i}><td>{p.name}</td><td className="font-mono">{money(p.paid)}</td><td className="font-mono">{money(p.consumed)}</td></tr>)}</tbody></table>
      </div>
    </div>
  );
}
`;

files["components/MoneyTabs.tsx"] = String.raw`"use client";
import { rpc, type Person, type Run, type TripData } from "@/lib/data";
import { computeBalances, formatMoney, simplifyDebts } from "@/lib/finance";
import type { Tab } from "@/app/trip/[code]/page";
import Expenses from "./Expenses";
import Analysis from "./Analysis";

export default function MoneyTabs({ data, me, token, tab, run }: { data: TripData; me?: Person; token: string; tab: Tab; run: Run }) {
  const { members, expenses, settlements, trip } = data;
  if (tab === "Expenses") return <Expenses data={data} me={me} token={token} run={run} />;
  const name = (id: string) => members.find((m) => m.id === id)?.name ?? "?";
  const money = (n: number) => formatMoney(n, trip.currency);
  const balances = computeBalances(
    members.map((m) => m.id),
    expenses.map((e) => ({ amountMinor: e.amount_minor, paidBy: e.paid_by, shares: Object.fromEntries(e.expense_splits.map((s) => [s.member_id, s.share_minor])) })),
    settlements.map((s) => ({ from: s.from_member, to: s.to_member, amountMinor: s.amount_minor })),
  );

  if (tab === "Balances") return (
    <ul className="space-y-2">
      {balances.map((b) => (
        <li key={b.id} className="card flex justify-between">
          <span>{name(b.id)}</span>
          <span className={"font-mono tabular-nums " + (b.net > 0 ? "text-owed" : b.net < 0 ? "text-owe" : "")}>{b.net > 0 ? "is owed " : b.net < 0 ? "owes " : "settled "}{money(Math.abs(b.net))}</span>
        </li>
      ))}
    </ul>
  );

  const plan = simplifyDebts(balances);
  const summary = [trip.name + " settlement", ...plan.map((t) => name(t.from) + " pays " + name(t.to) + ": " + money(t.amountMinor))].join("\n") + (plan.length ? "" : "\nAll settled.");
  const mark = (from: string | null, to: string | null, amount: number | null, undo: string | null) =>
    run(() => rpc("settle", { p_token: token, p_from: from, p_to: to, p_amount: amount, p_undo: undo }), undo ? "Payment undone" : "Marked as settled");
  const may = (a: string, b: string) => me && (me.role === "admin" || me.id === a || me.id === b);

  return (
    <section className="space-y-3">
      {me?.role === "admin" && <button className="btn primary w-full" onClick={() => run(() => rpc("admin_action", { p_token: token, p_action: "status", p: { status: trip.status === "open" ? "closed" : "open" } }), trip.status === "open" ? "Trip closed" : "Trip reopened")}>{trip.status === "open" ? "Close Trip and see the analysis" : "Reopen trip"}</button>}
      <h2 className="font-display text-xl">Settlement plan</h2>
      {plan.length === 0 && <p>Everyone is settled.</p>}
      {plan.map((t) => {
        const payee = members.find((m) => m.id === t.to);
        return (
          <article key={t.from + t.to} className="card space-y-2">
            <p>{name(t.from)} pays {name(t.to)}: <strong className="font-mono tabular-nums">{money(t.amountMinor)}</strong></p>
            {may(t.from, t.to) && <button className="btn" onClick={() => mark(t.from, t.to, t.amountMinor, null)}>Mark as settled</button>}
            {!trip.is_demo && trip.currency === "INR" && payee?.upi_id && <a className="btn no-print ml-2 inline-block" href={"upi://pay?pa=" + encodeURIComponent(payee.upi_id) + "&pn=" + encodeURIComponent(payee.name) + "&am=" + (t.amountMinor / 100).toFixed(2) + "&cu=INR"}>Pay by UPI</a>}
          </article>
        );
      })}
      {settlements.map((s) => (
        <p key={s.id} className="flex justify-between gap-2 text-sm">
          <span>Paid: {name(s.from_member)} to {name(s.to_member)}, {money(s.amount_minor)}</span>
          {may(s.from_member, s.to_member) && <button className="underline" onClick={() => mark(null, null, null, s.id)}>Undo</button>}
        </p>
      ))}
      <div className="no-print flex flex-wrap gap-2">
        <button className="btn" onClick={() => run(() => navigator.clipboard.writeText(summary), "Summary copied")}>Copy summary</button>
        <a className="btn" target="_blank" rel="noreferrer" href={"https://wa.me/?text=" + encodeURIComponent(summary)}>Share on WhatsApp</a>
        <button className="btn" onClick={() => window.print()}>Print or save PDF</button>
      </div>
      {me && !trip.is_demo && (
        <form className="no-print flex gap-2" onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get("upi")); void run(() => rpc("set_upi", { p_token: token, p_upi: v }), "UPI ID saved"); }}>
          <input className="field" name="upi" placeholder="Your UPI ID" defaultValue={me.upi_id ?? ""} />
          <button className="btn">Save</button>
        </form>
      )}
      {trip.status === "closed" && (expenses.length ? <Analysis data={data} balances={balances} /> : <p>No expenses to analyse.</p>)}
    </section>
  );
}
`;

files["README.md"] = String.raw`# TripSplit

Plan a multi-stop group trip, split costs fairly and settle with few payments. Built for the GDG IIT Patna / Hack2Skill hackathon.

**Live URL:** LIVE_URL

## Try it in 2 minutes
1. Open the Rajasthan Trip demo. Change a travel mode and add a stop between two others.
2. Expenses: Neha joined on Day 4, so earlier costs exclude her. Add an expense dated Day 2 to see this.
3. Settle: Karan pays Aman 2,900, Riya 1,700 and Neha 300 (INR, untouched demo data).
4. Close the trip for the analysis charts. Reset Demo Data restores everything.

## Features
- Create a trip, or join by 6-character code or invite link. Admin and member roles.
- Route planner: insert, edit, remove and reorder stops, with a travel mode per leg.
- Equal, exact, percentage and share splits, fixed costs and admin overrides.
- Live balances, mark-as-settled, category, daily and paid-vs-consumed charts.
- Live sync (Supabase Realtime), WhatsApp or clipboard summary, print to PDF, UPI links for INR.

## Stack
Next.js, TypeScript, Tailwind CSS, Supabase (Postgres and Realtime), Recharts, Vitest, Vercel.

## Setup
1. Run supabase/schema.sql in the Supabase SQL Editor. It drops and recreates the app tables.
2. Create .env.local from .env.example.
3. Run npm install, npm test, npm run dev.

| Variable | Purpose |
|---|---|
| NEXT_PUBLIC_SUPABASE_URL | Supabase project URL |
| NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY | Public browser key |
| GEMINI_API_KEY, GEMINI_MODEL | Reserved for a planned advisor; not used yet |

## How the money works
- All amounts are integers in minor units. Splits round down, then hand out leftover paise one each in member id order, so shares always equal the total.
- Net balance = paid - consumed, adjusted for recorded payments. All balances sum to zero.
- A member is eligible for an expense from their join day to their leave day (IST calendar days). The admin can override; fixed costs let you pick people freely.
- Debt simplification: repeatedly match the largest debtor with the largest creditor. This removes circular debts and needs at most N - 1 payments. It is a greedy method, not a proven global minimum.

## Tests
tests/finance.test.ts covers the nine required edge cases and the demo figures. The concurrency test checks the TypeScript mirror of the database version check.

## Security and limits
- Writes go through database functions that check a member token and role.
- There is no login: trip data is readable with the public key. Demo member switching is open by design.
- Not built yet: route map, multi-currency entry, UPI QR codes, AI stop advisor.
`;

for (const [name, body] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(name), { recursive: true });
  fs.writeFileSync(name, body.trimStart().replace(/\n?$/, "\n"));
  console.log("wrote " + name);
}
