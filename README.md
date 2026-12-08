# TripSplit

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
