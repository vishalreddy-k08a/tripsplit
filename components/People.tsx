"use client";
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
