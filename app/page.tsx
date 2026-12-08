"use client";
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
