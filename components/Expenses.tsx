"use client";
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
