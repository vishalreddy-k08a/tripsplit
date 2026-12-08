"use client";
import dynamic from "next/dynamic";
import { Bike, Bus, Car, Footprints, MapPin, Plane, Sparkles, TrainFront } from "lucide-react";
import { useState, type FormEvent } from "react";
import { fromInput, rpc, toInput, type Run, type StopRow, type TripData } from "@/lib/data";
import { insertStop, moveStop, setLegMode, type Mode } from "@/lib/route";

const RouteMap = dynamic(() => import("./RouteMap"), {
  ssr: false,
  loading: () => <div className="card h-64 animate-pulse bg-line/30" />,
});

const MODES = { car_cab: ["Car or cab", Car], bus: ["Bus", Bus], train: ["Train", TrainFront], flight: ["Flight", Plane], bike: ["Bike", Bike], walking: ["Walking", Footprints] } as const;

interface StopTips {
  travelTime: string;
  places: string[];
  foods: string[];
  source: "gemini" | "fallback";
}

function stay(s: StopRow): string {
  if (!s.arrive_at || !s.depart_at) return "";
  const h = Math.round((Date.parse(s.depart_at) - Date.parse(s.arrive_at)) / 3600000);
  return h >= 24 ? Math.floor(h / 24) + "d " + (h % 24) + "h stay" : h + "h stay";
}
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "");

export default function RoutePlanner({ data, token, run }: { data: TripData; token: string | null; run: Run }) {
  const { stops, trip } = data;
  const [edit, setEdit] = useState<{ stop: StopRow; at: number | null; version: number } | null>(null);
  const [showMap, setShowMap] = useState(true);
  const [tips, setTips] = useState<Record<string, StopTips>>({});
  const [loadingTip, setLoadingTip] = useState<string | null>(null);
  const locked = !token || trip.status === "closed";

  const save = (next: StopRow[], ok: string, version = trip.route_version) =>
    run(() => rpc("save_stops", { p_token: token, p_version: version, p_stops: next.map((s) => ({ ...s, mode_to_next: s.modeToNext })) }), ok);

  const add = (at: number) => setEdit({ at, version: trip.route_version, stop: { id: crypto.randomUUID(), name: "", modeToNext: stops[at - 1]?.modeToNext ?? "car_cab", arrive_at: null, depart_at: null, notes: "", lat: null, lng: null } });

  async function fetchTips(s: StopRow, idx: number) {
    if (tips[s.id]) {
      const next = { ...tips };
      delete next[s.id];
      setTips(next);
      return;
    }
    const cacheKey = "ts:tip:" + s.name.trim().toLowerCase() + ":" + (idx > 0 ? stops[idx - 1].name.trim().toLowerCase() : "start");
    try {
      const cached = sessionStorage.getItem(cacheKey);
      if (cached) {
        setTips((prev) => ({ ...prev, [s.id]: JSON.parse(cached) as StopTips }));
        return;
      }
    } catch { /* ignore storage errors */ }

    setLoadingTip(s.id);
    try {
      const prev = idx > 0 ? stops[idx - 1] : null;
      const res = await fetch("/api/ai-advisor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stopName: s.name, prevStop: prev?.name || "", mode: prev?.modeToNext || "" }),
      });
      if (res.ok) {
        const result = (await res.json()) as StopTips;
        setTips((p) => ({ ...p, [s.id]: result }));
        try { sessionStorage.setItem(cacheKey, JSON.stringify(result)); } catch { /* ignore */ }
      }
    } finally {
      setLoadingTip(null);
    }
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!edit) return;
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const stop: StopRow = { ...edit.stop, name: f.name.trim(), notes: f.notes, arrive_at: fromInput(f.arrive), depart_at: fromInput(f.depart) };
    const renamed = stop.name.toLowerCase() !== edit.stop.name.toLowerCase();
    if (renamed || stop.lat === null || stop.lng === null) {
      try {
        const geo = await fetch("/api/geocode?q=" + encodeURIComponent(stop.name));
        if (geo.ok) {
          const coords = (await geo.json()) as { lat: number | null; lng: number | null };
          stop.lat = coords.lat;
          stop.lng = coords.lng;
        }
      } catch { /* graceful fallback without coordinates */ }
    }
    if (stop.arrive_at && stop.depart_at && Date.parse(stop.depart_at) < Date.parse(stop.arrive_at)) return void run(async () => { throw new Error("Departure is before arrival"); }, "");
    const next = edit.at === null ? stops.map((s) => (s.id === stop.id ? stop : s)) : insertStop(stops, edit.at, stop);
    if (await save(next, "Stop saved", edit.version)) setEdit(null);
  }

  return (
    <section className="space-y-3">
      {stops.length > 0 && (
        <div className="no-print space-y-2">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-sm font-medium text-pine"><MapPin size={16} /> Route Map</span>
            <button className="btn py-1 text-xs" onClick={() => setShowMap((v) => !v)}>{showMap ? "Hide map" : "Show map"}</button>
          </div>
          {showMap && <RouteMap stops={stops} />}
        </div>
      )}

      {stops.length === 0 && <p>No stops yet. Add your starting point.</p>}
      {stops.map((s, i) => {
        const Icon = MODES[s.modeToNext][1];
        const tip = tips[s.id];
        return (
          <div key={s.id}>
            <article className="card space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg"><span className="mr-1.5 font-mono text-sm text-ochre">{i + 1}.</span>{s.name}</h2>
                  <p className="font-mono text-xs">{[when(s.arrive_at) && "Arrive " + when(s.arrive_at), when(s.depart_at) && "Leave " + when(s.depart_at), stay(s)].filter(Boolean).join(" | ")}</p>
                </div>
                <button
                  type="button"
                  className="btn no-print flex shrink-0 items-center gap-1 py-1 text-xs text-pine"
                  disabled={loadingTip === s.id}
                  onClick={() => void fetchTips(s, i)}
                >
                  <Sparkles size={14} className="text-ochre" />
                  {loadingTip === s.id ? "Loading..." : tip ? "Hide tips" : "Local tips"}
                </button>
              </div>
              {s.notes && <p className="text-sm">{s.notes}</p>}
              {tip && (
                <div className="rounded-md border border-line bg-paper p-3 text-xs space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-pine">Stop Advisor</span>
                    <span className="font-mono text-[10px] uppercase text-ink/60">{tip.source === "gemini" ? "Gemini AI" : "Offline guide"}</span>
                  </div>
                  <p><strong>Travel:</strong> {tip.travelTime}</p>
                  <p><strong>Visit:</strong> {tip.places.join(" • ")}</p>
                  <p><strong>Eat:</strong> {tip.foods.join(" • ")}</p>
                </div>
              )}
              {!locked && (
                <div className="no-print flex flex-wrap gap-2">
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
                {!locked && <button className="btn no-print" onClick={() => add(i + 1)}>+ Add stop here</button>}
              </div>
            )}
          </div>
        );
      })}
      {!locked && <button className="btn primary no-print mt-4 w-full" onClick={() => add(stops.length)}>Add stop at the end</button>}
      {edit && (
        <div className="fixed inset-0 z-30 flex items-end justify-center bg-ink/40">
          <form className="card w-full max-w-xl space-y-2" onSubmit={submit}>
            <input className="field" name="name" placeholder="Place name (e.g. Jodhpur)" defaultValue={edit.stop.name} required autoFocus />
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
