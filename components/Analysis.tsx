"use client";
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
