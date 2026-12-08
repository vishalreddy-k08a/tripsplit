"use client";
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
