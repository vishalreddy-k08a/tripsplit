import fs from "node:fs";
import path from "node:path";

const files = {
  "app/api/geocode/route.ts": `import { NextResponse } from "next/server";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q")?.trim();
  if (!q || q.length < 2) return NextResponse.json({ lat: null, lng: null });
  try {
    const url = "https://nominatim.openstreetmap.org/search?format=json&limit=1&q=" + encodeURIComponent(q);
    const res = await fetch(url, {
      headers: { "User-Agent": "TripSplit-Hackathon/1.0 (GDG-IIT-Patna)" },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return NextResponse.json({ lat: null, lng: null });
    const rows = (await res.json()) as { lat?: string; lon?: string }[];
    if (!rows[0]?.lat || !rows[0]?.lon) return NextResponse.json({ lat: null, lng: null });
    return NextResponse.json({ lat: Number(rows[0].lat), lng: Number(rows[0].lon) });
  } catch {
    return NextResponse.json({ lat: null, lng: null });
  }
}
`,

  "app/api/fx/route.ts": `import { NextResponse } from "next/server";

const FALLBACK_USD: Record<string, number> = {
  USD: 1, INR: 84.5, EUR: 0.92, GBP: 0.79, JPY: 152, AED: 3.67, THB: 34.5, SGD: 1.34, AUD: 1.54, CAD: 1.39,
};

const cache = new Map<string, { at: number; rates: Record<string, number>; source: "live" | "fallback" }>();

function fallbackRates(base: string): Record<string, number> {
  const b = FALLBACK_USD[base] ?? 1;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(FALLBACK_USD)) out[k] = Number((v / b).toFixed(6));
  return out;
}

export async function GET(req: Request) {
  const base = (new URL(req.url).searchParams.get("base") || "INR").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3) || "INR";
  const hit = cache.get(base);
  if (hit && Date.now() - hit.at < 3600000) {
    return NextResponse.json({ base, rates: hit.rates, source: hit.source });
  }
  try {
    const res = await fetch("https://open.er-api.com/v6/latest/" + base, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error("FX fetch failed");
    const json = (await res.json()) as { rates?: Record<string, number> };
    if (!json.rates) throw new Error("Missing rates");
    cache.set(base, { at: Date.now(), rates: json.rates, source: "live" });
    return NextResponse.json({ base, rates: json.rates, source: "live" });
  } catch {
    const rates = fallbackRates(base);
    cache.set(base, { at: Date.now(), rates, source: "fallback" });
    return NextResponse.json({ base, rates, source: "fallback" });
  }
}
`,

  "app/api/ai-advisor/route.ts": `import { NextResponse } from "next/server";

interface TipResult {
  travelTime: string;
  places: string[];
  foods: string[];
  source: "gemini" | "fallback";
}

const CURATED: Record<string, Omit<TipResult, "source">> = {
  delhi: {
    travelTime: "Starting hub (allow 45-60 mins buffer for station/airport traffic)",
    places: ["Humayun's Tomb", "Qutub Minar", "Chandni Chowk & Red Fort"],
    foods: ["Chole Bhature", "Paranthe Wali Gali Parathas", "Old Delhi Jalebi & Chaat"],
  },
  jaipur: {
    travelTime: "Approx. 4.5 to 5.5 hours from Delhi by train or expressway",
    places: ["Amber Fort", "Hawa Mahal", "Nahargarh Fort sunset point"],
    foods: ["Pyaaz Kachori at Rawat", "Dal Baati Churma", "Lassi at Lassiwala"],
  },
  ajmer: {
    travelTime: "Approx. 2 to 2.5 hours from Jaipur by cab or train",
    places: ["Ajmer Sharif Dargah", "Ana Sagar Lake", "Adhai Din Ka Jhonpra"],
    foods: ["Kadhi Kachori", "Sohan Halwa", "Mawa Kachori"],
  },
  pushkar: {
    travelTime: "Approx. 30 to 45 minutes from Ajmer via Ghat road",
    places: ["Pushkar Lake & Ghats", "Brahma Temple", "Savitri Mata Temple ropeway"],
    foods: ["Malpua with Rabri", "Laal Maas / Rajasthani Thali", "Street Falafel wraps"],
  },
  udaipur: {
    travelTime: "Approx. 5 to 6 hours from Pushkar by bus or cab",
    places: ["City Palace", "Lake Pichola boat ride", "Fateh Sagar & Sajjangarh"],
    foods: ["Dal Baati Churma", "Mirchi Bada", "Kachori & Kulhad Chai by the lake"],
  },
};

function getFallback(stopName: string, prevStop?: string, mode?: string): TipResult {
  const key = stopName.trim().toLowerCase();
  for (const [city, data] of Object.entries(CURATED)) {
    if (key.includes(city)) return { ...data, source: "fallback" };
  }
  const leg = prevStop ? "Check live maps for " + prevStop + " to " + stopName + (mode ? " by " + mode.replace("_", "/") : "") : "Starting stop of your itinerary";
  return {
    travelTime: leg,
    places: ["Historic old town / main landmark of " + stopName, "Local market & sunset viewpoint", "Top-rated museum or park"],
    foods: ["Regional traditional thali", "Popular local street snack", "Signature local dessert or chai"],
    source: "fallback",
  };
}

export async function POST(req: Request) {
  let stopName = "";
  let prevStop = "";
  let mode = "";
  try {
    const body = (await req.json()) as { stopName?: string; prevStop?: string; mode?: string };
    stopName = (body.stopName || "").trim();
    prevStop = (body.prevStop || "").trim();
    mode = (body.mode || "").trim();
    if (!stopName) return NextResponse.json({ error: "Missing stopName" }, { status: 400 });

    const apiKey = process.env.GEMINI_API_KEY;
    const model = process.env.GEMINI_MODEL || "gemini-3.8-flash";
    if (!apiKey) return NextResponse.json(getFallback(stopName, prevStop, mode));

    const prompt =
      "You are a concise travel assistant. Give practical non-financial travel tips for stop: " + stopName +
      (prevStop ? " (arriving from " + prevStop + (mode ? " via " + mode.replace("_", "/") : "") + ")" : " (trip origin)") +
      ". Return strict JSON with keys: travelTime (short string estimate), places (array of 3 concise must-visit spots), foods (array of 3 concise local dishes). Do not include prices or currency.";

    const url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(apiKey);
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.3 },
      }),
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return NextResponse.json(getFallback(stopName, prevStop, mode));
    const json = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return NextResponse.json(getFallback(stopName, prevStop, mode));
    const parsed = JSON.parse(text) as { travelTime?: string; places?: string[]; foods?: string[] };
    if (!Array.isArray(parsed.places) || !Array.isArray(parsed.foods)) {
      return NextResponse.json(getFallback(stopName, prevStop, mode));
    }
    return NextResponse.json({
      travelTime: String(parsed.travelTime || "See route details"),
      places: parsed.places.slice(0, 3).map(String),
      foods: parsed.foods.slice(0, 3).map(String),
      source: "gemini",
    } satisfies TipResult);
  } catch {
    return NextResponse.json(getFallback(stopName || "Destination", prevStop, mode));
  }
}
`,

  "components/RouteMap.tsx": `"use client";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect, useRef } from "react";
import type { StopRow } from "@/lib/data";

const LEG_STYLE: Record<string, { color: string; dashArray?: string }> = {
  train: { color: "#1F4D3F" },
  car_cab: { color: "#18181B" },
  bus: { color: "#A66A12", dashArray: "6 6" },
  flight: { color: "#B91C1C", dashArray: "3 8" },
  bike: { color: "#047857", dashArray: "4 4" },
  walking: { color: "#6B7280", dashArray: "2 5" },
};

const MODE_LABEL: Record<string, string> = {
  car_cab: "Car / Cab", bus: "Bus", train: "Train", flight: "Flight", bike: "Bike", walking: "Walking",
};

export default function RouteMap({ stops }: { stops: StopRow[] }) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);

  const mapped = stops
    .map((s, idx) => ({ stop: s, num: idx + 1 }))
    .filter((x): x is { stop: StopRow & { lat: number; lng: number }; num: number } =>
      typeof x.stop.lat === "number" && typeof x.stop.lng === "number" && !Number.isNaN(x.stop.lat) && !Number.isNaN(x.stop.lng),
    );

  useEffect(() => {
    if (!boxRef.current || mapped.length === 0) return;
    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
    }

    const map = L.map(boxRef.current, { scrollWheelZoom: false });
    mapRef.current = map;

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 18,
    }).addTo(map);

    const points: [number, number][] = [];

    for (let i = 0; i < mapped.length; i++) {
      const { stop, num } = mapped[i];
      const pos: [number, number] = [stop.lat, stop.lng];
      points.push(pos);

      const icon = L.divIcon({
        className: "",
        html:
          '<div style="width:26px;height:26px;border-radius:9999px;background:#1F4D3F;color:#fff;border:2px solid #F7F5F0;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;box-shadow:0 2px 6px rgba(0,0,0,0.28);">' +
          num +
          "</div>",
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });

      const nextInfo = i < mapped.length - 1 ? "<br/>Next leg: " + (MODE_LABEL[stop.modeToNext] || stop.modeToNext) : "<br/>Final stop";
      L.marker(pos, { icon }).addTo(map).bindPopup("<strong>" + num + ". " + stop.name + "</strong>" + nextInfo);

      if (i < mapped.length - 1) {
        const nextStop = mapped[i + 1].stop;
        const style = LEG_STYLE[stop.modeToNext] || LEG_STYLE.car_cab;
        L.polyline([pos, [nextStop.lat, nextStop.lng]], {
          color: style.color,
          weight: 3.5,
          opacity: 0.9,
          dashArray: style.dashArray,
        }).addTo(map);
      }
    }

    if (points.length === 1) {
      map.setView(points[0], 10);
    } else {
      map.fitBounds(L.latLngBounds(points), { padding: [32, 32] });
    }

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [stops]);

  if (mapped.length === 0) {
    return (
      <div className="card text-sm text-ink/70">
        No coordinates mapped yet. Add or edit a stop with a recognizable city name to see it on the map.
      </div>
    );
  }

  return (
    <div className="card overflow-hidden p-0">
      <div ref={boxRef} className="h-64 w-full z-0" />
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-paper/60 px-3 py-2 text-xs">
        <span>Showing {mapped.length} of {stops.length} stops on OpenStreetMap</span>
        <span className="font-mono text-ink/70">Solid: Train/Car | Dashed: Bus/Flight</span>
      </div>
    </div>
  );
}
`,

  "components/RoutePlanner.tsx": `"use client";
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
`,

  "components/Expenses.tsx": `"use client";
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
`,

  "components/MoneyTabs.tsx": `"use client";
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
  const summary = [trip.name + " settlement", ...plan.map((t) => name(t.from) + " pays " + name(t.to) + ": " + money(t.amountMinor))].join("\\n") + (plan.length ? "" : "\\nAll settled.");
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
`,

  "tests/finance.test.ts": `import { describe, expect, it } from "vitest";
import { computeBalances, resolveParticipants, simplifyDebts, splitEqual, splitPercent, splitWeighted, toMinor, type Expense, type Member } from "../lib/finance";
import { applyEdit, insertStop, setLegMode, type Stop } from "../lib/route";

const m = (id: string, day = 1, left: number | null = null): Member => ({
  id, joinedAt: "2026-12-0" + day + "T10:00:00+05:30", leftAt: left ? "2026-12-0" + left + "T10:00:00+05:30" : null,
});
const at = (day: number) => "2026-12-0" + day + "T09:00:00+05:30";
const exp = (paidBy: string, amountMinor: number, ids: string[]): Expense => ({ paidBy, amountMinor, shares: splitEqual(amountMinor, ids) });
const net = (ids: string[], e: Expense[]) => Object.fromEntries(computeBalances(ids, e).map((b) => [b.id, b.net]));
const route: Stop[] = [
  { id: "a", name: "Delhi", modeToNext: "train" },
  { id: "b", name: "Jaipur", modeToNext: "car_cab" },
  { id: "c", name: "Pushkar", modeToNext: "bus" },
];

describe("mandatory edge cases", () => {
  it("1. late joiner is excluded unless admin includes them", () => {
    const people = [m("a"), m("n", 4)];
    expect(resolveParticipants(people, at(2))).toEqual(["a"]);
    expect(resolveParticipants(people, at(4))).toEqual(["a", "n"]);
    expect(resolveParticipants(people, at(2), ["n"])).toEqual(["a", "n"]);
  });
  it("2. early leaver is excluded afterwards", () => {
    const people = [m("a"), m("k", 1, 3)];
    expect(resolveParticipants(people, at(3))).toEqual(["a", "k"]);
    expect(resolveParticipants(people, at(4))).toEqual(["a"]);
  });
  it("3. subset split leaves others unaffected", () => {
    expect(net(["a", "b", "c"], [exp("a", 1000, ["a", "b"])])).toEqual({ a: 500, b: -500, c: 0 });
  });
  it("4. payer never owes themselves", () => {
    const b = computeBalances(["a", "b"], [exp("a", 900, ["a", "b"])]);
    expect(b[0].net).toBe(450);
    expect(simplifyDebts(b)).toEqual([{ from: "b", to: "a", amountMinor: 450 }]);
  });
  it("5. uneven amounts keep the exact total", () => {
    expect(splitEqual(10000, ["c", "a", "b"])).toEqual({ a: 3334, b: 3333, c: 3333 });
  });
  it("6. circular debts cancel or simplify", () => {
    const ids = ["a", "b", "c"];
    const equal = [exp("a", 100, ["b"]), exp("b", 100, ["c"]), exp("c", 100, ["a"])];
    expect(simplifyDebts(computeBalances(ids, equal))).toEqual([]);
    const unequal = [exp("a", 300, ["b"]), exp("b", 200, ["c"]), exp("c", 100, ["a"])];
    expect(simplifyDebts(computeBalances(ids, unequal))).toEqual([
      { from: "c", to: "a", amountMinor: 100 }, { from: "b", to: "a", amountMinor: 100 },
    ]);
  });
  it("7. stale concurrent edit is rejected and order survives", () => {
    const first = applyEdit({ version: 1, stops: route }, 1, (s) => setLegMode(s, "a", "flight"));
    expect(() => applyEdit(first, 1, (s) => s.slice(1))).toThrow("CONFLICT");
    expect(first.stops.map((s) => s.id)).toEqual(["a", "b", "c"]);
  });
  it("8. inserting between stops keeps order and leg modes", () => {
    const next = insertStop(route, 2, { id: "x", name: "Ajmer", modeToNext: "bus" });
    expect(next.map((s) => s.id)).toEqual(["a", "b", "x", "c"]);
    expect(next.map((s) => s.modeToNext)).toEqual(["train", "car_cab", "bus", "bus"]);
  });
  it("9. changing a mode updates only that leg", () => {
    expect(setLegMode(route, "b", "bike").map((s) => s.modeToNext)).toEqual(["train", "bike", "bus"]);
  });
  it("demo scenario settles to the exact figures", () => {
    const e = [exp("a", 900000, ["a", "r", "k"]), exp("r", 240000, ["a", "r", "k"]), exp("k", 120000, ["a", "r", "k", "n"])];
    expect(net(["a", "r", "k", "n"], e)).toEqual({ a: 490000, r: -170000, k: -290000, n: -30000 });
  });
  it("percentage and weighted share splits preserve exact minor totals", () => {
    expect(splitPercent(1000, { a: 3334, b: 3333, c: 3333 })).toEqual({ a: 334, b: 333, c: 333 });
    expect(splitWeighted(1000, { a: 2, b: 1, c: 1 })).toEqual({ a: 500, b: 250, c: 250 });
    expect(toMinor("1,234.5")).toBe(123450);
  });
});
`,

  "README.md": `# TripSplit

Plan a multi-stop group trip, split costs fairly and settle with minimal payments. Built for the GDG IIT Patna / Hack2Skill hackathon.

**Live URL:** https://tripsplit-nine-mu.vercel.app

## Try it in 2 minutes
1. Open the **Rajasthan Trip (Demo)** to see the interactive OpenStreetMap route with 5 stops, mode-styled legs, and numbered pins.
2. Click **Local tips** on any stop (e.g. Jaipur or Pushkar) to get Gemini AI travel time, sightseeing, and local food recommendations.
3. Change a travel mode and insert a new stop (e.g. Jodhpur) between two stops — it auto-geocodes onto the live map and syncs in real time across tabs.
4. Go to **Expenses**: Neha joined on Day 4, so Day 1–3 expenses automatically exclude her unless an Admin overrides. Try adding a foreign currency expense (e.g. USD) or a Percentage / Shares split.
5. Go to **Settle**: Karan pays Aman ₹2,900, Riya ₹1,700 and Neha ₹300 (untouched demo data). Close the trip to view category, daily, and paid-vs-consumed charts, then press **Reset Demo Data** to restore everything cleanly.

## Core Features
- Create a trip, or join by 6-character code or shareable invite link, with **Trip Admin** and **Member** roles.
- Multi-stop route planner: insert, edit, remove, and reorder stops with per-leg travel modes (car/cab, bus, train, flight, bike, walking) and optimistic concurrency protection.
- Deterministic expense tracking with late-joiner/early-leaver rules, upfront fixed costs, and Admin overrides.
- Live net balances, mark-as-settled tracking with undo, and end-of-trip analysis charts (category-wise, day-wise, paid vs. consumed) plus simplified settlement plan.

## Extra Features Implemented (Working Live)
- **Interactive Multi-Stop Route Map (Leaflet + OpenStreetMap):** Plots numbered stop pins and mode-styled polylines, with automatic Nominatim geocoding for newly added stops and graceful fallback.
- **AI Stop Advisor (Gemini API):** Server-side /api/ai-advisor endpoint powered by Gemini (gemini-3.8-flash) providing travel time estimates, must-visit spots, and local foods per stop, with session caching and curated offline fallback. Strictly non-financial — never touches money calculations.
- **Multi-Currency Expense Entry:** Enter expenses in 10 currencies (INR, USD, EUR, GBP, JPY, AED, THB, SGD, AUD, CAD) with live exchange rate conversion (open.er-api.com + offline fallback) locked deterministically in base currency minor units.
- **Extra Split Modes:** Equal, Exact amounts, Percentages, and Shares/Ratios (e.g., 2:1:1).
- **Real-Time Live Sync:** Instant updates across open tabs and devices via Supabase Realtime.
- **Smart Settlement Exports & UPI QR Codes:** One-click WhatsApp share, clipboard summary, print/PDF trip report, and UPI payment deep-links + scannable SVG QR codes for real INR trips (safely disabled on demo data).

## Stack
Next.js (App Router), TypeScript, Tailwind CSS, Supabase (Postgres + Realtime), Recharts, Leaflet + OpenStreetMap, Gemini API, Vitest, Vercel.

## Setup
1. Run supabase/schema.sql in the Supabase SQL Editor.
2. Create .env.local from .env.example.
3. Run npm install, npm test, npm run dev.

| Variable | Purpose |
|---|---|
| NEXT_PUBLIC_SUPABASE_URL | Supabase project URL |
| NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY | Public browser key |
| GEMINI_API_KEY | Server-side key for AI Stop Advisor (optional; falls back offline) |
| GEMINI_MODEL | Gemini model ID (defaults to gemini-3.8-flash) |

## How the Money Works
- All amounts are stored as integers in minor units (paise/cents) in pure deterministic TypeScript (lib/finance.ts). Splits round down and distribute leftover minor units one each in ascending member ID order so shares always sum exactly to the total.
- Net balance = total paid - total consumed, adjusted for recorded settlements. All net balances always sum to zero.
- Eligibility is evaluated on IST calendar days (joined_at <= spent_at <= left_at). Admins can override inclusion; fixed upfront costs allow explicit participant selection.
- Debt simplification repeatedly matches the largest debtor with the largest creditor, eliminating circular debts in at most N - 1 transfers.

## Tests
tests/finance.test.ts verifies all 9 mandatory edge cases, the Rajasthan demo settlement figures, and percentage/weighted share rounding invariants (11 passing tests).

## Security
- All database writes execute through SECURITY DEFINER Postgres RPCs that validate member tokens and roles; no secret Supabase key is exposed to the browser.
- API keys are kept strictly in environment variables (GEMINI_API_KEY is server-only).
`,
};

for (const [rel, content] of Object.entries(files)) {
  const full = path.resolve(process.cwd(), rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, "utf8");
  console.log("Wrote", rel);
}
console.log("Phase 3 files applied successfully.");