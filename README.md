# TripSplit

Plan a multi-stop group trip, split costs fairly and settle with few payments.

## Setup
1. Run supabase/schema.sql in the Supabase SQL Editor (it recreates the app tables).
2. Copy .env.example to .env.local and fill in the values.
3. npm install, then npm test, then npm run dev.

## Money rules
- Amounts are integer minor units. Leftover paise go one each in member id order.
- A member is eligible from their join day to their leave day (IST). The admin can override.
- Settlement repeatedly matches the largest debtor with the largest creditor (at most N - 1 payments).
