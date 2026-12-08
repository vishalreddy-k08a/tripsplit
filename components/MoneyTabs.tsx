"use client";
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
    ].join("\n") + (settlementPlan.length ? "" : "\nAll settled.");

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
