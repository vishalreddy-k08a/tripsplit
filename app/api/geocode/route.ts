import { NextResponse } from "next/server";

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
