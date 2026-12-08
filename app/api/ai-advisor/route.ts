import { NextResponse } from "next/server";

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
