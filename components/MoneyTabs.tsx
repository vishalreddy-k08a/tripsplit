"use client";
import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { rpc, type Person, type Run, type TripData } from "@/lib/data";
import { computeBalances, formatMoney, simplifyDebts } from "@/lib/finance";
import type { Tab } from "@/app/trip/[code]/page";
import Expenses from "./Expenses";
import Analysis from "./Analysis";

export default function MoneyTabs({ data, me, token, tab, run }: { data: TripData; me?: Person; token: string; tab: Tab; run: Run }) {
  const [openQr, setOpenQr] = useState<string | null>(null);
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
        const key = t.from + t.to;
        const payee = members.find((m) => m.id === t.to);
        const upiUrl = !trip.is_demo && trip.currency === "INR" && payee?.upi_id
          ? "upi://pay?pa=" + encodeURIComponent(payee.upi_id) + "&pn=" + encodeURIComponent(payee.name) + "&am=" + (t.amountMinor / 100).toFixed(2) + "&cu=INR"
          : null;
        return (
          <article key={key} className="card space-y-2">
            <p>{name(t.from)} pays {name(t.to)}: <strong className="font-mono tabular-nums">{money(t.amountMinor)}</strong></p>
            <div className="flex flex-wrap items-center gap-2">
              {may(t.from, t.to) && <button className="btn" onClick={() => mark(t.from, t.to, t.amountMinor, null)}>Mark as settled</button>}
              {upiUrl && <a className="btn no-print inline-block" href={upiUrl}>Pay by UPI</a>}
              {upiUrl && <button type="button" className="btn no-print" onClick={() => setOpenQr(openQr === key ? null : key)}>{openQr === key ? "Hide QR" : "UPI QR"}</button>}
            </div>
            {upiUrl && openQr === key && (
              <div className="no-print flex flex-col items-center gap-2 rounded-md border border-line bg-paper p-3">
                <QRCodeSVG value={upiUrl} size={156} bgColor="#F7F5F0" fgColor="#18181B" />
                <p className="font-mono text-xs">Scan to pay {payee?.name} ({payee?.upi_id})</p>
              </div>
            )}
          </article>
        );
      })}
      {trip.is_demo && trip.currency === "INR" && plan.length > 0 && (
        <p className="no-print text-xs text-ink/60">UPI payment links and scannable QR codes are disabled on demo data for safety, and activate automatically on real INR trips once a member saves their UPI ID.</p>
      )}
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
          <input className="field" name="upi" placeholder="Your UPI ID (for QR & pay link)" defaultValue={me.upi_id ?? ""} />
          <button className="btn">Save</button>
        </form>
      )}
      {trip.status === "closed" && (expenses.length ? <Analysis data={data} balances={balances} /> : <p>No expenses to analyse.</p>)}
    </section>
  );
}
