import { NextResponse } from "next/server";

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
