"use client";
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
