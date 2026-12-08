"use client";
import { useEffect, useState, type FormEvent } from "react";
import { fromInput, rpc, toInput, type ExpenseRow, type Person, type Run, type TripData } from "@/lib/data";
import { formatMoney, isEligible, resolveParticipants, splitEqual, splitExact, splitPercent, splitWeighted, toMinor, type Shares } from "@/lib/finance";

const CATS = ["stay", "food", "transport", "activities", "shopping", "other"];
const TYPES = { equal: "Equally", exact: "Exact amounts", percent: "Percentages", shares: "Shares (2:1:1)" };
const CURRENCIES = ["INR", "USD", "EUR", "GBP", "JPY", "AED", "THB", "SGD", "AUD", "CAD"];
const asMember = (m: Person) => ({ id: m.id, joinedAt: m.joined_at, leftAt: m.left_at });

function Form({ data, me, token, run, old, close }: { data: TripData; me: Person; token: string; run: Run; old: ExpenseRow | null; close: () => void }) {
  const { members, trip } = data;
  const eligibleAt = (v: string) => resolveParticipants(members.map(asMember), fromInput(v) ?? new Date().toISOString());
  const [at, setAt] = useState(toInput(old?.spent_at ?? new Date().toISOString()));
  const [type, setType] = useState(old ? (old.split_type === "equal" ? "equal" : "exact") : "equal");
  const [fixed, setFixed] = useState(old?.is_fixed_cost ?? false);
  const [picked, setPicked] = useState<string[]>(old ? old.expense_splits.map((s) => s.member_id) : eligibleAt(at));
  const [values, setValues] = useState<Record<string, string>>(Object.fromEntries((old?.expense_splits ?? []).map((s) => [s.member_id, (s.share_minor / 100).toFixed(2)])));
  const [entryCurrency, setEntryCurrency] = useState(old?.original_currency ?? trip.currency);
  const [amountInput, setAmountInput] = useState(old ? ((old.original_amount_minor ?? old.amount_minor) / 100).toFixed(2) : "");
  const [fxRates, setFxRates] = useState<Record<string, number> | null>(null);
  const [fxSource, setFxSource] = useState<"live" | "fallback">("live");
  const [error, setError] = useState("");

  const isForeign = entryCurrency !== trip.currency;

  useEffect(() => {
    if (!isForeign || fxRates) return;
    let active = true;
    fetch("/api/fx?base=" + encodeURIComponent(trip.currency))
      .then((r) => r.json())
      .then((d: { rates?: Record<string, number>; source?: "live" | "fallback" }) => {
        if (active && d.rates) {
          setFxRates(d.rates);
          setFxSource(d.source === "fallback" ? "fallback" : "live");
        }
      })
      .catch(() => { /* handled cleanly */ });
    return () => { active = false; };
  }, [isForeign, fxRates, trip.currency]);

  const rateToBase = isForeign && fxRates?.[entryCurrency] ? 1 / fxRates[entryCurrency] : 1;
  let previewBaseMinor: number | null = null;
  if (isForeign && amountInput.trim()) {
    try {
      previewBaseMinor = Math.round(toMinor(amountInput) * rateToBase);
    } catch {
      previewBaseMinor = null;
    }
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    try {
      const enteredMinor = toMinor(amountInput);
      const total = isForeign ? Math.round(enteredMinor * rateToBase) : enteredMinor;
      if (total <= 0 || picked.length === 0) throw new Error("Enter an amount and pick at least one person.");
      const typed: Shares = Object.fromEntries(picked.map((id) => [id, toMinor(values[id] || "0")]));
      const shares = type === "equal" ? splitEqual(total, picked) : type === "exact" ? splitExact(total, typed) : type === "percent" ? splitPercent(total, typed) : splitWeighted(total, typed);
      setError("");
      const p = {
        id: old?.id,
        version: old?.version,
        title: f.title,
        amount_minor: total,
        category: f.category,
        spent_at: fromInput(at),
        is_fixed_cost: fixed,
        paid_by: f.paid_by,
        split_type: type,
        original_currency: isForeign ? entryCurrency : null,
        original_amount_minor: isForeign ? enteredMinor : null,
        fx_rate: isForeign ? Number(rateToBase.toFixed(6)) : null,
        splits: Object.entries(shares).map(([member_id, share_minor]) => ({ member_id, share_minor })),
      };
      if (await run(() => rpc("save_expense", { p_token: token, p }), "Expense saved")) close();
    } catch (err) { setError((err as Error).message); }
  }

  const currencyChoices = CURRENCIES.includes(trip.currency) ? CURRENCIES : [trip.currency, ...CURRENCIES];

  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-ink/40">
      <form className="card max-h-[92vh] w-full max-w-xl space-y-2 overflow-y-auto" onSubmit={submit}>
        <div className="flex gap-2">
          <input
            className="field font-mono text-2xl flex-1"
            name="amount"
            inputMode="decimal"
            placeholder={"Amount (" + entryCurrency + ")"}
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            required
            autoFocus
          />
          <select aria-label="Currency" className="field !w-24 font-mono" value={entryCurrency} onChange={(e) => setEntryCurrency(e.target.value)}>
            {currencyChoices.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        {isForeign && (
          <p className="rounded bg-paper px-2.5 py-1.5 font-mono text-xs text-pine">
            {previewBaseMinor !== null ? "= " + formatMoney(previewBaseMinor, trip.currency) + " " : ""}
            (1 {entryCurrency} = {rateToBase.toFixed(2)} {trip.currency}, {fxSource} rate)
          </p>
        )}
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
              {on && type !== "equal" && (
                <input
                  className="field !w-28 font-mono"
                  inputMode="decimal"
                  placeholder={type === "percent" ? "%" : type === "shares" ? "weight" : trip.currency}
                  aria-label={m.name + " value"}
                  value={values[m.id] ?? ""}
                  onChange={(e) => setValues({ ...values, [m.id]: e.target.value })}
                />
              )}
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
          <div className="flex justify-between gap-2">
            <h2 className="font-display text-lg">{e.title}</h2>
            <div className="text-right">
              <span className="font-mono tabular-nums">{formatMoney(e.amount_minor, data.trip.currency)}</span>
              {e.original_currency && e.original_amount_minor !== null && e.original_currency !== data.trip.currency && (
                <p className="font-mono text-[11px] text-ink/60">
                  {formatMoney(e.original_amount_minor, e.original_currency)}{e.fx_rate ? " @ " + Number(e.fx_rate).toFixed(2) : ""}
                </p>
              )}
            </div>
          </div>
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
