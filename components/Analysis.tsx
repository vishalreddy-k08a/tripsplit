"use client";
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
