"use client";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect, useMemo, useRef } from "react";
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
  car_cab: "Car / Cab",
  bus: "Bus",
  train: "Train",
  flight: "Flight",
  bike: "Bike",
  walking: "Walking",
};

interface MappedStop {
  stop: StopRow & { lat: number; lng: number };
  order: number;
}

export default function RouteMap({ stops }: { stops: StopRow[] }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);

  const stopsSignature = useMemo(
    () => stops.map((stop) => [stop.id, stop.name, stop.lat ?? "", stop.lng ?? "", stop.modeToNext].join(":")).join("|"),
    [stops],
  );

  const mappedStopsRef = useRef<MappedStop[]>([]);
  const mappedStops = useMemo<MappedStop[]>(
    () =>
      stops
        .map((stop, idx) => ({ stop, order: idx + 1 }))
        .filter((item): item is MappedStop =>
          typeof item.stop.lat === "number" &&
          typeof item.stop.lng === "number" &&
          !Number.isNaN(item.stop.lat) &&
          !Number.isNaN(item.stop.lng),
        ),
    [stops],
  );
  mappedStopsRef.current = mappedStops;

  useEffect(() => {
    const activeStops = mappedStopsRef.current;
    if (!containerRef.current || activeStops.length === 0) return;

    if (mapInstanceRef.current) {
      mapInstanceRef.current.remove();
      mapInstanceRef.current = null;
    }

    const map = L.map(containerRef.current, { scrollWheelZoom: false });
    mapInstanceRef.current = map;

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 18,
    }).addTo(map);

    const coords: [number, number][] = [];

    for (let i = 0; i < activeStops.length; i++) {
      const { stop, order } = activeStops[i];
      const position: [number, number] = [stop.lat, stop.lng];
      coords.push(position);

      const pinIcon = L.divIcon({
        className: "",
        html:
          '<div style="width:26px;height:26px;border-radius:9999px;background:#1F4D3F;color:#fff;border:2px solid #F7F5F0;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;box-shadow:0 2px 6px rgba(0,0,0,0.28);">' +
          order +
          "</div>",
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });

      const legLabel =
        i < activeStops.length - 1
          ? "<br/>Next leg: " + (MODE_LABEL[stop.modeToNext] || stop.modeToNext)
          : "<br/>Final stop";

      L.marker(position, { icon: pinIcon })
        .addTo(map)
        .bindPopup("<strong>" + order + ". " + stop.name + "</strong>" + legLabel);

      if (i < activeStops.length - 1) {
        const nextStop = activeStops[i + 1].stop;
        const style = LEG_STYLE[stop.modeToNext] || LEG_STYLE.car_cab;
        L.polyline([position, [nextStop.lat, nextStop.lng]], {
          color: style.color,
          weight: 3.5,
          opacity: 0.9,
          dashArray: style.dashArray,
        }).addTo(map);
      }
    }

    if (coords.length === 1) {
      map.setView(coords[0], 10);
    } else {
      map.fitBounds(L.latLngBounds(coords), { padding: [32, 32] });
    }

    return () => {
      map.remove();
      mapInstanceRef.current = null;
    };
  }, [stopsSignature]);

  if (mappedStops.length === 0) {
    return (
      <div className="card text-sm text-ink/70">
        No coordinates mapped yet. Add or edit a stop with a recognizable city name to see it on the map.
      </div>
    );
  }

  return (
    <div className="card overflow-hidden p-0">
      <div ref={containerRef} className="z-0 h-64 w-full" role="region" aria-label="Interactive trip route map" />
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-paper/60 px-3 py-2 text-xs">
        <span>Showing {mappedStops.length} of {stops.length} stops on OpenStreetMap</span>
        <span className="font-mono text-ink/70">Solid: Train/Car | Dashed: Bus/Flight</span>
      </div>
    </div>
  );
}
