"use client";
import dynamic from "next/dynamic";
import { Bike, Bus, Car, Footprints, MapPin, Plane, Sparkles, TrainFront } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { fromInput, rpc, toInput, type Run, type StopRow, type TripData } from "@/lib/data";
import { insertStop, moveStop, setLegMode, type Mode } from "@/lib/route";

const RouteMap = dynamic(() => import("./RouteMap"), {
  ssr: false,
  loading: () => <div className="card h-64 animate-pulse bg-line/30" />,
});

const TRAVEL_MODES = {
  car_cab: ["Car or cab", Car],
  bus: ["Bus", Bus],
  train: ["Train", TrainFront],
  flight: ["Flight", Plane],
  bike: ["Bike", Bike],
  walking: ["Walking", Footprints],
} as const;

interface StopTips {
  travelTime: string;
  places: string[];
  foods: string[];
  source: "gemini" | "fallback";
}

function formatStayDuration(stop: StopRow): string {
  if (!stop.arrive_at || !stop.depart_at) return "";
  const hours = Math.round((Date.parse(stop.depart_at) - Date.parse(stop.arrive_at)) / 3_600_000);
  return hours >= 24 ? Math.floor(hours / 24) + "d " + (hours % 24) + "h stay" : hours + "h stay";
}

const formatTimestamp = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
        timeZone: "Asia/Kolkata",
      })
    : "";

export default function RoutePlanner({ data, token, run }: { data: TripData; token: string | null; run: Run }) {
  const { stops, trip } = data;
  const [editState, setEditState] = useState<{ stop: StopRow; insertAt: number | null; version: number } | null>(null);
  const [showMap, setShowMap] = useState(true);
  const [tipsByStopId, setTipsByStopId] = useState<Record<string, StopTips>>({});
  const [loadingTipId, setLoadingTipId] = useState<string | null>(null);
  const isLocked = !token || trip.status === "closed";

  useEffect(() => {
    if (!editState) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setEditState(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editState]);

  const saveStops = (nextStops: StopRow[], okMessage: string, version = trip.route_version) =>
    run(
      () => rpc("save_stops", { p_token: token, p_version: version, p_stops: nextStops.map((stop) => ({ ...stop, mode_to_next: stop.modeToNext })) }),
      okMessage,
    );

  const openAddModal = (insertAt: number) =>
    setEditState({
      insertAt,
      version: trip.route_version,
      stop: {
        id: crypto.randomUUID(),
        name: "",
        modeToNext: stops[insertAt - 1]?.modeToNext ?? "car_cab",
        arrive_at: null,
        depart_at: null,
        notes: "",
        lat: null,
        lng: null,
      },
    });

  async function toggleStopTips(stop: StopRow, index: number) {
    if (tipsByStopId[stop.id]) {
      const updated = { ...tipsByStopId };
      delete updated[stop.id];
      setTipsByStopId(updated);
      return;
    }

    const prevStop = index > 0 ? stops[index - 1] : null;
    const cacheKey = "ts:tip:" + stop.name.trim().toLowerCase() + ":" + (prevStop ? prevStop.name.trim().toLowerCase() : "start");
    try {
      const cached = sessionStorage.getItem(cacheKey);
      if (cached) {
        setTipsByStopId((prev) => ({ ...prev, [stop.id]: JSON.parse(cached) as StopTips }));
        return;
      }
    } catch { /* ignore storage errors */ }

    setLoadingTipId(stop.id);
    try {
      const res = await fetch("/api/ai-advisor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stopName: stop.name, prevStop: prevStop?.name || "", mode: prevStop?.modeToNext || "" }),
      });
      if (res.ok) {
        const result = (await res.json()) as StopTips;
        setTipsByStopId((prev) => ({ ...prev, [stop.id]: result }));
        try { sessionStorage.setItem(cacheKey, JSON.stringify(result)); } catch { /* ignore */ }
      }
    } finally {
      setLoadingTipId(null);
    }
  }

  async function handleStopSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editState) return;
    const formData = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    const updatedStop: StopRow = {
      ...editState.stop,
      name: formData.name.trim(),
      notes: formData.notes,
      arrive_at: fromInput(formData.arrive),
      depart_at: fromInput(formData.depart),
    };

    const wasRenamed = updatedStop.name.toLowerCase() !== editState.stop.name.toLowerCase();
    if (wasRenamed || updatedStop.lat === null || updatedStop.lng === null) {
      try {
        const geoRes = await fetch("/api/geocode?q=" + encodeURIComponent(updatedStop.name));
        if (geoRes.ok) {
          const coords = (await geoRes.json()) as { lat: number | null; lng: number | null };
          updatedStop.lat = coords.lat;
          updatedStop.lng = coords.lng;
        }
      } catch { /* graceful fallback without coordinates */ }
    }

    if (updatedStop.arrive_at && updatedStop.depart_at && Date.parse(updatedStop.depart_at) < Date.parse(updatedStop.arrive_at)) {
      void run(async () => { throw new Error("Departure is before arrival"); }, "");
      return;
    }

    const nextStops =
      editState.insertAt === null
        ? stops.map((stop) => (stop.id === updatedStop.id ? updatedStop : stop))
        : insertStop(stops, editState.insertAt, updatedStop);

    if (await saveStops(nextStops, "Stop saved", editState.version)) {
      setEditState(null);
    }
  }

  return (
    <section className="space-y-3" aria-label="Trip route planner">
      {stops.length > 0 && (
        <div className="no-print space-y-2">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-sm font-medium text-pine">
              <MapPin size={16} aria-hidden="true" /> Route Map
            </span>
            <button className="btn py-1 text-xs" aria-expanded={showMap} onClick={() => setShowMap((visible) => !visible)}>
              {showMap ? "Hide map" : "Show map"}
            </button>
          </div>
          {showMap && <RouteMap stops={stops} />}
        </div>
      )}

      {stops.length === 0 && <p>No stops yet. Add your starting point.</p>}

      {stops.map((stop, index) => {
        const ModeIcon = TRAVEL_MODES[stop.modeToNext][1];
        const stopTips = tipsByStopId[stop.id];
        return (
          <div key={stop.id}>
            <article className="card space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg">
                    <span className="mr-1.5 font-mono text-sm text-ochre">{index + 1}.</span>
                    {stop.name}
                  </h2>
                  <p className="font-mono text-xs">
                    {[
                      formatTimestamp(stop.arrive_at) && "Arrive " + formatTimestamp(stop.arrive_at),
                      formatTimestamp(stop.depart_at) && "Leave " + formatTimestamp(stop.depart_at),
                      formatStayDuration(stop),
                    ]
                      .filter(Boolean)
                      .join(" | ")}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn no-print flex shrink-0 items-center gap-1 py-1 text-xs text-pine"
                  disabled={loadingTipId === stop.id}
                  aria-expanded={Boolean(stopTips)}
                  aria-label={"Local tips for " + stop.name}
                  onClick={() => void toggleStopTips(stop, index)}
                >
                  <Sparkles size={14} className="text-ochre" aria-hidden="true" />
                  {loadingTipId === stop.id ? "Loading..." : stopTips ? "Hide tips" : "Local tips"}
                </button>
              </div>

              {stop.notes && <p className="text-sm">{stop.notes}</p>}

              {stopTips && (
                <div className="space-y-1.5 rounded-md border border-line bg-paper p-3 text-xs" role="region" aria-label={"Travel tips for " + stop.name}>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-pine">Stop Advisor</span>
                    <span className="font-mono text-[10px] uppercase text-ink/60">
                      {stopTips.source === "gemini" ? "Gemini AI" : "Offline guide"}
                    </span>
                  </div>
                  <p><strong>Travel:</strong> {stopTips.travelTime}</p>
                  <p><strong>Visit:</strong> {stopTips.places.join(" • ")}</p>
                  <p><strong>Eat:</strong> {stopTips.foods.join(" • ")}</p>
                </div>
              )}

              {!isLocked && (
                <div className="no-print flex flex-wrap gap-2">
                  <button className="btn" aria-label={"Move " + stop.name + " up"} disabled={index === 0} onClick={() => saveStops(moveStop(stops, index, index - 1), "Route reordered")}>
                    Up
                  </button>
                  <button className="btn" aria-label={"Move " + stop.name + " down"} disabled={index === stops.length - 1} onClick={() => saveStops(moveStop(stops, index, index + 1), "Route reordered")}>
                    Down
                  </button>
                  <button className="btn" aria-label={"Edit " + stop.name} onClick={() => setEditState({ stop, insertAt: null, version: trip.route_version })}>
                    Edit
                  </button>
                  <button
                    className="btn text-owe"
                    aria-label={"Remove " + stop.name}
                    onClick={() => {
                      if (confirm("Remove " + stop.name + "?")) {
                        void saveStops(stops.filter((item) => item.id !== stop.id), "Stop removed");
                      }
                    }}
                  >
                    Remove
                  </button>
                </div>
              )}
            </article>

            {index < stops.length - 1 && (
              <div className="ml-6 flex items-center gap-2 border-l-2 border-dashed border-pine py-4 pl-4">
                <ModeIcon size={18} className="text-ochre" aria-hidden="true" />
                <select
                  aria-label={"Travel mode from " + stop.name + " to " + stops[index + 1].name}
                  className="btn"
                  disabled={isLocked}
                  value={stop.modeToNext}
                  onChange={(event) => saveStops(setLegMode(stops, stop.id, event.target.value as Mode), "Travel mode updated")}
                >
                  {Object.entries(TRAVEL_MODES).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
                </select>
                {!isLocked && (
                  <button className="btn no-print" onClick={() => openAddModal(index + 1)}>
                    + Add stop here
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}

      {!isLocked && (
        <button className="btn primary no-print mt-4 w-full" onClick={() => openAddModal(stops.length)}>
          Add stop at the end
        </button>
      )}

      {editState && (
        <div className="fixed inset-0 z-30 flex items-end justify-center bg-ink/40" role="dialog" aria-modal="true" aria-labelledby="stop-modal-title">
          <form className="card w-full max-w-xl space-y-2" onSubmit={handleStopSubmit}>
            <h2 id="stop-modal-title" className="font-display text-lg">
              {editState.insertAt === null ? "Edit stop" : "Add stop"}
            </h2>
            <input className="field" name="name" aria-label="Place name" placeholder="Place name (e.g. Jodhpur)" defaultValue={editState.stop.name} required autoFocus />
            <label className="block text-sm">
              Arrive (IST)
              <input className="field" type="datetime-local" name="arrive" defaultValue={toInput(editState.stop.arrive_at)} />
            </label>
            <label className="block text-sm">
              Leave (IST)
              <input className="field" type="datetime-local" name="depart" defaultValue={toInput(editState.stop.depart_at)} />
            </label>
            <textarea className="field" name="notes" aria-label="Stop notes" placeholder="Notes" defaultValue={editState.stop.notes} />
            <div className="flex gap-2">
              <button className="btn primary flex-1">Save stop</button>
              <button type="button" className="btn" onClick={() => setEditState(null)}>Cancel</button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
