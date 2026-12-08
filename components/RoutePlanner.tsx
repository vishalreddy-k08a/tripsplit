"use client";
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
