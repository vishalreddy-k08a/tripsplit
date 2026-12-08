import fs from "node:fs";
import path from "node:path";
const files = {};

fs.appendFileSync("app/globals.css", String.raw`
@layer components {
  .btn { @apply rounded-md border border-line bg-white px-3 py-2 text-sm font-medium disabled:opacity-40; }
  .primary { @apply border-pine bg-pine text-white; }
  .field { @apply w-full rounded-md border border-line bg-white px-3 py-2 text-sm; }
  .card { @apply rounded-lg border border-line bg-white p-4; }
}
`);

files["lib/data.ts"] = String.raw`"use client";
import { createClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";
import type { Mode, Stop } from "./route";

export const db = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL || "http://localhost:54321",
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "missing",
);

export async function rpc<T = unknown>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (error) throw new Error(error.message === "CONFLICT" ? "Someone else changed this first. Review and try again." : error.message);
  return data as T;
}

export interface Trip { id: string; code: string; name: string; origin: string; destination: string; start_date: string; end_date: string; currency: string; status: "open" | "closed"; is_demo: boolean; route_version: number }
export interface Person { id: string; name: string; role: "admin" | "member"; joined_at: string; left_at: string | null; upi_id: string | null }
export interface StopRow extends Stop { arrive_at: string | null; depart_at: string | null; notes: string; lat: number | null; lng: number | null }
export interface ExpenseRow { id: string; title: string; amount_minor: number; category: string; spent_at: string; is_fixed_cost: boolean; paid_by: string; split_type: string; version: number; original_currency: string | null; original_amount_minor: number | null; fx_rate: number | null; expense_splits: { member_id: string; share_minor: number; is_override: boolean }[] }
export interface SettlementRow { id: string; from_member: string; to_member: string; amount_minor: number }
export interface TripData { trip: Trip; members: Person[]; stops: StopRow[]; expenses: ExpenseRow[]; settlements: SettlementRow[] }
export type Run = (fn: () => Promise<unknown>, ok: string) => Promise<boolean>;
export interface Session { memberId: string; token: string }

export const getSession = (code: string): Session | null => {
  try { return JSON.parse(localStorage.getItem("ts:" + code) || "null") as Session | null; } catch { return null; }
};
export const setSession = (code: string, s: Session) => localStorage.setItem("ts:" + code, JSON.stringify(s));

export const toInput = (iso: string | null) => (iso ? new Date(Date.parse(iso) + 330 * 60000).toISOString().slice(0, 16) : "");
export const fromInput = (v: string) => (v ? v + ":00+05:30" : null);

export function useTrip(code: string) {
  const [data, setData] = useState<TripData | null>(null);
  const [error, setError] = useState("");
  const [live, setLive] = useState(false);

  const reload = useCallback(async () => {
    const t = await db.from("trips").select("*").eq("code", code).maybeSingle();
    if (t.error || !t.data) return setError(t.error?.message ?? "No trip has that code.");
    const id = (t.data as Trip).id;
    const [m, s, e, p] = await Promise.all([
      db.from("members").select("*").eq("trip_id", id).order("joined_at").order("name"),
      db.from("stops").select("*").eq("trip_id", id).order("position"),
      db.from("expenses").select("*, expense_splits(*)").eq("trip_id", id).order("spent_at"),
      db.from("settlements").select("*").eq("trip_id", id).order("created_at"),
    ]);
    const failed = m.error || s.error || e.error || p.error;
    if (failed) return setError(failed.message);
    setError("");
    setData({
      trip: t.data as Trip,
      members: m.data as Person[],
      stops: (s.data ?? []).map((r) => ({ ...r, modeToNext: r.mode_to_next as Mode }) as StopRow),
      expenses: e.data as ExpenseRow[],
      settlements: p.data as SettlementRow[],
    });
  }, [code]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const later = () => { clearTimeout(timer); timer = setTimeout(reload, 300); };
    void reload();
    const channel = db.channel("trip-" + code)
      .on("postgres_changes", { event: "*", schema: "public" }, later)
      .subscribe((status) => setLive(status === "SUBSCRIBED"));
    window.addEventListener("focus", later);
    return () => { clearTimeout(timer); window.removeEventListener("focus", later); void db.removeChannel(channel); };
  }, [code, reload]);

  return { data, error, live, reload };
}
`;

files["app/page.tsx"] = String.raw`"use client";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { rpc, setSession } from "@/lib/data";

export default function Home() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const p = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    if (p.end_date < p.start_date) return setError("The end date is before the start date.");
    setBusy(true);
    try {
      const r = await rpc<{ code: string; member_id: string; token: string }>("create_trip", { p });
      setSession(r.code, { memberId: r.member_id, token: r.token });
      router.push("/trip/" + r.code);
    } catch (err) { setError((err as Error).message); setBusy(false); }
  }

  return (
    <main className="mx-auto max-w-md space-y-6 p-5">
      <header>
        <h1 className="font-display text-4xl font-bold text-pine">TripSplit</h1>
        <p>Plan the route, split the costs, settle up fairly.</p>
      </header>
      <button className="btn primary w-full" onClick={() => router.push("/trip/RAJA26")}>Open the Rajasthan Trip (Demo)</button>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (code.trim().length === 6) router.push("/join/" + code.trim().toUpperCase()); else setError("Join codes have 6 characters."); }}>
        <input className="field font-mono uppercase" placeholder="Join code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} />
        <button className="btn">Join</button>
      </form>
      <form className="card space-y-2" onSubmit={create}>
        <h2 className="font-display text-xl">New trip</h2>
        <input className="field" name="member_name" placeholder="Your name" required />
        <input className="field" name="name" placeholder="Trip name" required />
        <input className="field" name="origin" placeholder="Starting from" required />
        <input className="field" name="destination" placeholder="Destination" required />
        <label className="block text-sm">Starts<input className="field" type="date" name="start_date" required /></label>
        <label className="block text-sm">Ends<input className="field" type="date" name="end_date" required /></label>
        <select className="field" name="currency">{["INR", "USD", "EUR", "GBP", "JPY"].map((c) => <option key={c}>{c}</option>)}</select>
        <button className="btn primary w-full" disabled={busy}>{busy ? "Creating..." : "Create trip"}</button>
      </form>
      {error && <p role="alert" className="text-owe">{error}</p>}
    </main>
  );
}
`;

files["app/join/[code]/page.tsx"] = String.raw`"use client";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { rpc, setSession } from "@/lib/data";

export default function Join() {
  const code = useParams<{ code: string }>().code.toUpperCase();
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <main className="mx-auto max-w-md p-5">
      <form className="card space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          const r = await rpc<{ member_id: string; token: string }>("join_trip", { p_code: code, p_name: name });
          setSession(code, { memberId: r.member_id, token: r.token });
          router.push("/trip/" + code);
        } catch (err) { setError((err as Error).message); setBusy(false); }
      }}>
        <h1 className="font-display text-2xl">Join trip <span className="font-mono">{code}</span></h1>
        <input className="field" placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} required />
        <button className="btn primary w-full" disabled={busy}>Join trip</button>
        {error && <p role="alert" className="text-owe">{error}</p>}
      </form>
    </main>
  );
}
`;

files["app/trip/[code]/page.tsx"] = String.raw`"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { getSession, rpc, setSession, useTrip, type Run, type Session } from "@/lib/data";
import RoutePlanner from "@/components/RoutePlanner";
import People from "@/components/People";
import MoneyTabs from "@/components/MoneyTabs";

const TABS = ["Route", "Expenses", "Balances", "Settle", "People"] as const;
export type Tab = (typeof TABS)[number];

export default function TripPage() {
  const code = useParams<{ code: string }>().code.toUpperCase();
  const { data, error, live, reload } = useTrip(code);
  const [tab, setTab] = useState<Tab>("Route");
  const [session, setLocal] = useState<Session | null>(null);
  const [toast, setToast] = useState("");

  const actAs = useCallback(async (memberId: string) => {
    const token = await rpc<string>("demo_login", { p_member: memberId });
    setSession(code, { memberId, token });
    setLocal({ memberId, token });
  }, [code]);

  useEffect(() => { setLocal(getSession(code)); }, [code]);
  useEffect(() => {
    if (!data?.trip.is_demo || data.members.some((m) => m.id === getSession(code)?.memberId)) return;
    const admin = data.members.find((m) => m.role === "admin");
    if (admin) actAs(admin.id).catch((e: Error) => setToast(e.message));
  }, [data, code, actAs]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const run: Run = async (fn, ok) => {
    try { await fn(); setToast(ok); await reload(); return true; }
    catch (e) { setToast((e as Error).message); await reload(); return false; }
  };

  if (error) return <main className="p-6"><p>{error}</p><Link className="underline" href="/">Back to start</Link></main>;
  if (!data) return <main className="mx-auto max-w-xl space-y-3 p-5">{[1, 2, 3].map((i) => <div key={i} className="h-20 animate-pulse rounded-lg bg-line" />)}</main>;

  const { trip, members } = data;
  const me = members.find((m) => m.id === session?.memberId);
  return (
    <div className="mx-auto max-w-xl pb-24">
      <header className="sticky top-0 z-10 space-y-2 border-b border-line bg-paper p-4">
        <div className="flex items-center justify-between gap-2">
          <Link href="/" className="font-display text-xl font-bold text-pine">{trip.name}</Link>
          <span className="text-xs">{live ? "Live" : "Connecting"}{trip.status === "closed" ? ", trip closed" : ""}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn font-mono" onClick={() => navigator.clipboard.writeText(location.origin + "/join/" + trip.code).then(() => setToast("Invite link copied"))}>{trip.code} (copy link)</button>
          {trip.is_demo ? (
            <>
              <select aria-label="Acting as" className="btn" value={me?.id ?? ""} onChange={(e) => run(() => actAs(e.target.value), "Switched member")}>
                {members.map((m) => <option key={m.id} value={m.id}>{"Acting as " + m.name + (m.role === "admin" ? " (admin)" : "")}</option>)}
              </select>
              <button className="btn" onClick={() => run(() => rpc("reset_demo"), "Demo data reset")}>Reset Demo Data</button>
            </>
          ) : me ? <span className="text-sm">{me.name}, {me.role}</span> : <Link className="btn primary" href={"/join/" + trip.code}>Join this trip</Link>}
        </div>
      </header>
      <main className="p-4">
        {tab === "Route" ? <RoutePlanner data={data} token={me ? session!.token : null} run={run} />
          : tab === "People" ? <People data={data} me={me} token={session?.token ?? ""} run={run} />
          : <MoneyTabs data={data} me={me} token={session?.token ?? ""} tab={tab} run={run} />}
      </main>
      {toast && <p role="status" className="fixed inset-x-4 bottom-20 z-30 mx-auto max-w-sm rounded-md bg-ink p-3 text-sm text-white">{toast}</p>}
      <nav className="fixed inset-x-0 bottom-0 z-20 flex justify-center border-t border-line bg-white">
        {TABS.map((t) => <button key={t} onClick={() => setTab(t)} className={"flex-1 max-w-28 py-4 text-sm " + (t === tab ? "font-bold text-pine" : "")}>{t}</button>)}
      </nav>
    </div>
  );
}
`;

files["components/RoutePlanner.tsx"] = String.raw`"use client";
import { Bike, Bus, Car, Footprints, Plane, TrainFront } from "lucide-react";
import { useState, type FormEvent } from "react";
import { fromInput, rpc, toInput, type Run, type StopRow, type TripData } from "@/lib/data";
import { insertStop, moveStop, setLegMode, type Mode } from "@/lib/route";

const MODES = { car_cab: ["Car or cab", Car], bus: ["Bus", Bus], train: ["Train", TrainFront], flight: ["Flight", Plane], bike: ["Bike", Bike], walking: ["Walking", Footprints] } as const;

function stay(s: StopRow): string {
  if (!s.arrive_at || !s.depart_at) return "";
  const h = Math.round((Date.parse(s.depart_at) - Date.parse(s.arrive_at)) / 3600000);
  return h >= 24 ? Math.floor(h / 24) + "d " + (h % 24) + "h stay" : h + "h stay";
}
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "");

export default function RoutePlanner({ data, token, run }: { data: TripData; token: string | null; run: Run }) {
  const { stops, trip } = data;
  const [edit, setEdit] = useState<{ stop: StopRow; at: number | null; version: number } | null>(null);
  const locked = !token || trip.status === "closed";

  const save = (next: StopRow[], ok: string, version = trip.route_version) =>
    run(() => rpc("save_stops", { p_token: token, p_version: version, p_stops: next.map((s) => ({ ...s, mode_to_next: s.modeToNext })) }), ok);

  const add = (at: number) => setEdit({ at, version: trip.route_version, stop: { id: crypto.randomUUID(), name: "", modeToNext: stops[at - 1]?.modeToNext ?? "car_cab", arrive_at: null, depart_at: null, notes: "", lat: null, lng: null } });

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!edit) return;
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const stop: StopRow = { ...edit.stop, name: f.name.trim(), notes: f.notes, arrive_at: fromInput(f.arrive), depart_at: fromInput(f.depart) };
    if (stop.name !== edit.stop.name) { stop.lat = edit.at === null ? null : stop.lat; stop.lng = edit.at === null ? null : stop.lng; }
    if (stop.arrive_at && stop.depart_at && Date.parse(stop.depart_at) < Date.parse(stop.arrive_at)) return void run(async () => { throw new Error("Departure is before arrival"); }, "");
    const next = edit.at === null ? stops.map((s) => (s.id === stop.id ? stop : s)) : insertStop(stops, edit.at, stop);
    if (await save(next, "Stop saved", edit.version)) setEdit(null);
  }

  return (
    <section>
      {stops.length === 0 && <p>No stops yet. Add your starting point.</p>}
      {stops.map((s, i) => {
        const Icon = MODES[s.modeToNext][1];
        return (
          <div key={s.id}>
            <article className="card">
              <h2 className="font-display text-lg">{s.name}</h2>
              <p className="font-mono text-xs">{[when(s.arrive_at) && "Arrive " + when(s.arrive_at), when(s.depart_at) && "Leave " + when(s.depart_at), stay(s)].filter(Boolean).join(" | ")}</p>
              {s.notes && <p className="text-sm">{s.notes}</p>}
              {!locked && (
                <div className="mt-2 flex gap-2">
                  <button className="btn" aria-label="Move up" disabled={i === 0} onClick={() => save(moveStop(stops, i, i - 1), "Route reordered")}>Up</button>
                  <button className="btn" aria-label="Move down" disabled={i === stops.length - 1} onClick={() => save(moveStop(stops, i, i + 1), "Route reordered")}>Down</button>
                  <button className="btn" onClick={() => setEdit({ stop: s, at: null, version: trip.route_version })}>Edit</button>
                  <button className="btn text-owe" onClick={() => { if (confirm("Remove " + s.name + "?")) void save(stops.filter((x) => x.id !== s.id), "Stop removed"); }}>Remove</button>
                </div>
              )}
            </article>
            {i < stops.length - 1 && (
              <div className="ml-6 flex items-center gap-2 border-l-2 border-dashed border-pine py-4 pl-4">
                <Icon size={18} className="text-ochre" />
                <select aria-label="Travel mode" className="btn" disabled={locked} value={s.modeToNext} onChange={(e) => save(setLegMode(stops, s.id, e.target.value as Mode), "Travel mode updated")}>
                  {Object.entries(MODES).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}
                </select>
                {!locked && <button className="btn" onClick={() => add(i + 1)}>+ Add stop here</button>}
              </div>
            )}
          </div>
        );
      })}
      {!locked && <button className="btn primary mt-4 w-full" onClick={() => add(stops.length)}>Add stop at the end</button>}
      {edit && (
        <div className="fixed inset-0 z-30 flex items-end justify-center bg-ink/40">
          <form className="card w-full max-w-xl space-y-2" onSubmit={submit}>
            <input className="field" name="name" placeholder="Place name" defaultValue={edit.stop.name} required autoFocus />
            <label className="block text-sm">Arrive (IST)<input className="field" type="datetime-local" name="arrive" defaultValue={toInput(edit.stop.arrive_at)} /></label>
            <label className="block text-sm">Leave (IST)<input className="field" type="datetime-local" name="depart" defaultValue={toInput(edit.stop.depart_at)} /></label>
            <textarea className="field" name="notes" placeholder="Notes" defaultValue={edit.stop.notes} />
            <div className="flex gap-2"><button className="btn primary flex-1">Save stop</button><button type="button" className="btn" onClick={() => setEdit(null)}>Cancel</button></div>
          </form>
        </div>
      )}
    </section>
  );
}
`;

files["components/People.tsx"] = String.raw`"use client";
import { rpc, toInput, type Person, type Run, type TripData } from "@/lib/data";

export default function People({ data, me, token, run }: { data: TripData; me?: Person; token: string; run: Run }) {
  const { trip, members } = data;
  const admin = me?.role === "admin";
  const act = (action: string, p: Record<string, unknown>, ok: string) => run(() => rpc("admin_action", { p_token: token, p_action: action, p }), ok);
  const day = (iso: string | null) => toInput(iso).slice(0, 10);
  return (
    <section className="space-y-3">
      {members.map((m) => (
        <article key={m.id} className="card space-y-2">
          <h2 className="font-display text-lg">{m.name} <span className="text-sm">{m.role}{m.left_at ? ", left " + day(m.left_at) : ""}</span></h2>
          <label className="block text-sm">Joined
            <input className="field" type="date" disabled={!admin} value={day(m.joined_at)} onChange={(e) => e.target.value && act("member", { id: m.id, joined_at: e.target.value + "T00:00:00+05:30" }, "Join date updated")} />
          </label>
          {admin && m.role !== "admin" && (
            <label className="block text-sm">Left on (clear to reactivate)
              <input className="field" type="date" value={day(m.left_at)} onChange={(e) => act("member", { id: m.id, left_at: e.target.value ? e.target.value + "T23:59:00+05:30" : null }, e.target.value ? "Marked as left" : "Reactivated")} />
            </label>
          )}
          {admin && m.role !== "admin" && !m.left_at && <button className="btn" onClick={() => act("member", { id: m.id, left_at: new Date().toISOString() }, "Marked as left")}>Mark left now</button>}
        </article>
      ))}
      {admin && (
        <>
          <form className="card space-y-2" onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const f = new FormData(form);
            const d = String(f.get("joined"));
            if (await act("add_member", { name: f.get("name"), joined_at: d ? d + "T00:00:00+05:30" : null }, "Member added")) form.reset();
          }}>
            <input className="field" name="name" placeholder="New member name" required />
            <label className="block text-sm">Join date (blank means today)<input className="field" type="date" name="joined" /></label>
            <button className="btn primary">Add member</button>
          </form>
          <form key={trip.name + trip.start_date + trip.end_date} className="card space-y-2" onSubmit={(e) => { e.preventDefault(); void act("trip", Object.fromEntries(new FormData(e.currentTarget)), "Trip updated"); }}>
            <input className="field" name="name" defaultValue={trip.name} required />
            <input className="field" name="origin" defaultValue={trip.origin} required />
            <input className="field" name="destination" defaultValue={trip.destination} required />
            <input className="field" type="date" name="start_date" defaultValue={trip.start_date} required />
            <input className="field" type="date" name="end_date" defaultValue={trip.end_date} required />
            <button className="btn">Save trip settings</button>
          </form>
          <button className="btn primary w-full" onClick={() => act("status", { status: trip.status === "open" ? "closed" : "open" }, trip.status === "open" ? "Trip closed" : "Trip reopened")}>{trip.status === "open" ? "Close Trip" : "Reopen trip"}</button>
        </>
      )}
    </section>
  );
}
`;

files["components/MoneyTabs.tsx"] = String.raw`"use client";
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
`;

for (const [name, body] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(name), { recursive: true });
  fs.writeFileSync(name, body.trimStart().replace(/\n?$/, "\n"));
  console.log("wrote " + name);
}
