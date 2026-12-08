# TripSplit

Plan a multi-stop group trip, split costs fairly and settle with few payments. Built for the GDG IIT Patna / Hack2Skill hackathon.

**Live URL:** https://tripsplit-nine-mu.vercel.app

## Try it in 2 minutes
1. Open the Rajasthan Trip demo. Change a travel mode and add a stop between two others.
2. Expenses: Neha joined on Day 4, so earlier costs exclude her. Add an expense dated Day 2 to see this.
3. Settle: Karan pays Aman 2,900, Riya 1,700 and Neha 300 (INR, untouched demo data).
4. Close the trip for the analysis charts. Reset Demo Data restores everything.

## Features
- Create a trip, or join by 6-character code or invite link. Admin and member roles.
- Route planner: insert, edit, remove and reorder stops, with a travel mode per leg.
- Equal, exact, percentage and share splits, fixed costs and admin overrides.
- Live balances, mark-as-settled, category, daily and paid-vs-consumed charts.
- Live sync (Supabase Realtime), WhatsApp or clipboard summary, print to PDF, UPI links for INR.

## Stack
Next.js, TypeScript, Tailwind CSS, Supabase (Postgres and Realtime), Recharts, Vitest, Vercel.

## Setup
1. Run supabase/schema.sql in the Supabase SQL Editor. It drops and recreates the app tables.
2. Create .env.local from .env.example.
3. Run npm install, npm test, npm run dev.

| Variable | Purpose |
|---|---|
| NEXT_PUBLIC_SUPABASE_URL | Supabase project URL |
| NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY | Public browser key |
| GEMINI_API_KEY, GEMINI_MODEL | Reserved for a planned advisor; not used yet |

## How the money works
- All amounts are integers in minor units. Splits round down, then hand out leftover paise one each in member id order, so shares always equal the total.
- Net balance = paid - consumed, adjusted for recorded payments. All balances sum to zero.
- A member is eligible for an expense from their join day to their leave day (IST calendar days). The admin can override; fixed costs let you pick people freely.
- Debt simplification: repeatedly match the largest debtor with the largest creditor. This removes circular debts and needs at most N - 1 payments. It is a greedy method, not a proven global minimum.

## Tests
tests/finance.test.ts covers the nine required edge cases and the demo figures. The concurrency test checks the TypeScript mirror of the database version check.

## Security and limits
- Writes go through database functions that check a member token and role.
- There is no login: trip data is readable with the public key. Demo member switching is open by design.
- Not built yet: route map, multi-currency entry, UPI QR codes, AI stop advisor.

