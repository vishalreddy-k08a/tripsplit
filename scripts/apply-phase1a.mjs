import fs from "node:fs";
import path from "node:path";
const files = {};

files["package.json"] = String.raw`{
  "name": "tripsplit",
  "version": "1.0.0",
  "private": true,
  "scripts": { "dev": "next dev", "build": "next build", "start": "next start", "test": "vitest run" },
  "dependencies": {
    "@supabase/supabase-js": "^2.80.0", "lucide-react": "^0.550.0", "next": "^16.0.7",
    "react": "^19.2.1", "react-dom": "^19.2.1", "react-is": "^19.2.1", "recharts": "^3.4.0"
  },
  "devDependencies": {
    "@tailwindcss/postcss": "^4.1.0", "@types/node": "^24.0.0", "@types/react": "^19.2.0",
    "@types/react-dom": "^19.2.0", "tailwindcss": "^4.1.0", "typescript": "^5.9.0", "vitest": "^4.0.0"
  }
}`;

files["tsconfig.json"] = String.raw`{
  "compilerOptions": {
    "target": "ES2022", "lib": ["dom", "dom.iterable", "esnext"], "strict": true, "noEmit": true,
    "module": "esnext", "moduleResolution": "bundler", "jsx": "react-jsx", "skipLibCheck": true,
    "allowJs": false, "esModuleInterop": true, "resolveJsonModule": true, "isolatedModules": true,
    "incremental": true, "plugins": [{ "name": "next" }], "paths": { "@/*": ["./*"] }
  },
  "include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
  "exclude": ["node_modules"]
}`;

files["postcss.config.mjs"] = String.raw`export default { plugins: { "@tailwindcss/postcss": {} } };`;

files["app/globals.css"] = String.raw`@import "tailwindcss";
@theme inline {
  --color-paper: #F7F5F0; --color-ink: #18181B; --color-line: #E5E0D8;
  --color-pine: #1F4D3F; --color-ochre: #A66A12; --color-owed: #047857; --color-owe: #B91C1C;
  --font-display: var(--f-display); --font-sans: var(--f-sans); --font-mono: var(--f-mono);
}
body { background: var(--color-paper); color: var(--color-ink); }
:focus-visible { outline: 2px solid var(--color-ochre); outline-offset: 2px; }
`;

files["app/layout.tsx"] = String.raw`import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Bricolage_Grotesque, Instrument_Sans, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";

const display = Bricolage_Grotesque({ subsets: ["latin"], variable: "--f-display" });
const sans = Instrument_Sans({ subsets: ["latin"], variable: "--f-sans" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "600"], variable: "--f-mono" });

export const metadata: Metadata = { title: "TripSplit", description: "Plan the route, split the costs." };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={[display.variable, sans.variable, mono.variable].join(" ")}>
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
`;

files["app/page.tsx"] = String.raw`export default function Home() {
  return (
    <main className="mx-auto max-w-md p-6">
      <h1 className="font-display text-4xl text-pine">TripSplit</h1>
      <p className="mt-2">Plan the route, split the costs, settle up fairly.</p>
    </main>
  );
}
`;

files["lib/finance.ts"] = String.raw`export interface Member { id: string; joinedAt: string; leftAt: string | null }
export type Shares = Record<string, number>;
export interface Expense { amountMinor: number; paidBy: string; shares: Shares }
export interface Transfer { from: string; to: string; amountMinor: number }
export interface Balance { id: string; paid: number; consumed: number; net: number }

export const istDay = (iso: string): string =>
  new Date(Date.parse(iso) + 330 * 60000).toISOString().slice(0, 10);

export const isEligible = (m: Member, at: string): boolean =>
  istDay(m.joinedAt) <= istDay(at) && (m.leftAt === null || istDay(m.leftAt) >= istDay(at));

/** include and exclude are the admin's explicit overrides. */
export function resolveParticipants(members: Member[], at: string, include: string[] = [], exclude: string[] = []): string[] {
  return members
    .filter((m) => !exclude.includes(m.id) && (include.includes(m.id) || isEligible(m, at)))
    .map((m) => m.id)
    .sort();
}

function assertMinor(n: number): void {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("Amount must be a non-negative integer in minor units");
}

/** Proportional split. Leftover units go one each in ascending member id order. */
export function splitWeighted(total: number, weights: Shares): Shares {
  assertMinor(total);
  const ids = Object.keys(weights).filter((id) => weights[id] > 0).sort();
  ids.forEach((id) => assertMinor(weights[id]));
  const sum = ids.reduce((a, id) => a + weights[id], 0);
  if (sum === 0) throw new Error("Pick at least one participant");
  const out: Shares = {};
  let used = 0;
  for (const id of ids) {
    out[id] = Number((BigInt(total) * BigInt(weights[id])) / BigInt(sum));
    used += out[id];
  }
  for (let i = 0; i < total - used; i++) out[ids[i]] += 1;
  return out;
}

export const splitEqual = (total: number, ids: string[]): Shares =>
  splitWeighted(total, Object.fromEntries(ids.map((id) => [id, 1])));

export function splitExact(total: number, amounts: Shares): Shares {
  Object.values(amounts).forEach(assertMinor);
  if (Object.values(amounts).reduce((a, b) => a + b, 0) !== total) throw new Error("Exact amounts must add up to the total");
  return { ...amounts };
}

/** Percentages are given in basis points: 100% = 10000. */
export function splitPercent(total: number, basisPoints: Shares): Shares {
  if (Object.values(basisPoints).reduce((a, b) => a + b, 0) !== 10000) throw new Error("Percentages must add up to 100");
  return splitWeighted(total, basisPoints);
}

export function computeBalances(memberIds: string[], expenses: Expense[], settled: Transfer[] = []): Balance[] {
  const map = new Map<string, Balance>(memberIds.map((id) => [id, { id, paid: 0, consumed: 0, net: 0 }]));
  const get = (id: string): Balance => {
    const b = map.get(id);
    if (!b) throw new Error("Unknown member " + id);
    return b;
  };
  for (const e of expenses) {
    get(e.paidBy).paid += e.amountMinor;
    get(e.paidBy).net += e.amountMinor;
    for (const [id, share] of Object.entries(e.shares)) {
      get(id).consumed += share;
      get(id).net -= share;
    }
  }
  for (const t of settled) {
    get(t.from).net += t.amountMinor;
    get(t.to).net -= t.amountMinor;
  }
  return [...map.values()];
}

/** Greedy: largest debtor pays largest creditor. At most N - 1 transfers. */
export function simplifyDebts(balances: { id: string; net: number }[]): Transfer[] {
  const open = balances.map((b) => ({ id: b.id, net: b.net }));
  const out: Transfer[] = [];
  for (;;) {
    open.sort((a, b) => b.net - a.net || a.id.localeCompare(b.id));
    const creditor = open[0];
    const debtor = open[open.length - 1];
    if (!creditor || creditor.net <= 0 || debtor.net >= 0) return out;
    const amountMinor = Math.min(creditor.net, -debtor.net);
    out.push({ from: debtor.id, to: creditor.id, amountMinor });
    creditor.net -= amountMinor;
    debtor.net += amountMinor;
  }
}

/** Parses "100.5" to 10050 without floating-point maths. */
export function toMinor(input: string): number {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(input.trim().replace(/,/g, ""));
  if (!m) throw new Error("Enter a valid amount");
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

export const formatMoney = (minor: number, currency = "INR"): string =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(minor / 100);
`;

files["lib/route.ts"] = String.raw`export type Mode = "car_cab" | "bus" | "train" | "flight" | "bike" | "walking";
export interface Stop { id: string; name: string; modeToNext: Mode }
export interface Route<T extends Stop = Stop> { version: number; stops: T[] }

/** Mirrors the database rule: a save against a stale version is rejected. */
export function applyEdit<T extends Stop>(route: Route<T>, baseVersion: number, edit: (s: T[]) => T[]): Route<T> {
  if (route.version !== baseVersion) throw new Error("CONFLICT");
  return { version: route.version + 1, stops: edit(route.stops) };
}

export const insertStop = <T extends Stop>(stops: T[], index: number, stop: T): T[] =>
  [...stops.slice(0, index), stop, ...stops.slice(index)];

export function moveStop<T extends Stop>(stops: T[], from: number, to: number): T[] {
  if (to < 0 || to >= stops.length) return stops;
  const next = [...stops];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export const setLegMode = <T extends Stop>(stops: T[], stopId: string, mode: Mode): T[] =>
  stops.map((s) => (s.id === stopId ? { ...s, modeToNext: mode } : s));
`;

files["tests/finance.test.ts"] = String.raw`import { describe, expect, it } from "vitest";
import { computeBalances, resolveParticipants, simplifyDebts, splitEqual, type Expense, type Member } from "../lib/finance";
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
      { from: "b", to: "a", amountMinor: 100 }, { from: "c", to: "a", amountMinor: 100 },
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
});
`;

files["supabase/schema.sql"] = String.raw`drop table if exists settlements, expense_splits, expenses, stops, member_tokens, members, trips cascade;

create table trips (id uuid primary key default gen_random_uuid(),
  code text unique not null default upper(substr(md5(gen_random_uuid()::text),1,6)),
  name text not null, origin text not null, destination text not null,
  start_date date not null, end_date date not null check (end_date >= start_date),
  currency text not null default 'INR', status text not null default 'open' check (status in ('open','closed')),
  is_demo boolean not null default false, route_version int not null default 1);
create table members (id uuid primary key default gen_random_uuid(), trip_id uuid not null references trips on delete cascade,
  name text not null check (length(trim(name)) > 0), role text not null default 'member' check (role in ('admin','member')),
  joined_at timestamptz not null default now(), left_at timestamptz, upi_id text);
create table member_tokens (member_id uuid primary key references members on delete cascade, token uuid unique not null default gen_random_uuid());
create table stops (id uuid primary key default gen_random_uuid(), trip_id uuid not null references trips on delete cascade,
  position int not null, name text not null, arrive_at timestamptz, depart_at timestamptz, notes text not null default '',
  lat double precision, lng double precision,
  mode_to_next text not null default 'car_cab' check (mode_to_next in ('car_cab','bus','train','flight','bike','walking')),
  unique (trip_id, position) deferrable initially deferred);
create table expenses (id uuid primary key default gen_random_uuid(), trip_id uuid not null references trips on delete cascade,
  title text not null, amount_minor bigint not null check (amount_minor > 0),
  category text not null check (category in ('stay','food','transport','activities','shopping','other')),
  spent_at timestamptz not null, is_fixed_cost boolean not null default false, paid_by uuid not null references members,
  split_type text not null default 'equal' check (split_type in ('equal','exact','percent','shares')),
  original_currency text, original_amount_minor bigint, fx_rate numeric, version int not null default 1);
create table expense_splits (expense_id uuid references expenses on delete cascade, member_id uuid references members on delete cascade,
  trip_id uuid not null references trips on delete cascade, share_minor bigint not null check (share_minor >= 0),
  is_override boolean not null default false, primary key (expense_id, member_id));
create table settlements (id uuid primary key default gen_random_uuid(), trip_id uuid not null references trips on delete cascade,
  from_member uuid not null references members, to_member uuid not null references members,
  amount_minor bigint not null check (amount_minor > 0), created_at timestamptz not null default now());
create index on members(trip_id); create index on expenses(trip_id); create index on expense_splits(trip_id); create index on settlements(trip_id);

do $$ declare t text; begin
  foreach t in array array['trips','members','stops','expenses','expense_splits','settlements'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy read_all on %I for select using (true)', t);
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('grant select on %I to anon, authenticated', t);
    execute format('alter publication supabase_realtime add table %I', t);
  end loop;
end $$;
alter table member_tokens enable row level security;
revoke all on member_tokens from anon, authenticated;

create or replace function _actor(p_token uuid) returns members language plpgsql security definer set search_path = public as $$
declare a members; begin
  select m.* into a from members m join member_tokens k on k.member_id = m.id where k.token = p_token;
  if a.id is null then raise exception 'Not a member of this trip'; end if;
  return a;
end $$;

create or replace function _add_member(p_trip uuid, p_name text, p_role text, p_joined timestamptz) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_token uuid; begin
  insert into members(trip_id,name,role,joined_at) values (p_trip, trim(p_name), p_role, p_joined) returning id into v_id;
  insert into member_tokens(member_id) values (v_id) returning token into v_token;
  return jsonb_build_object('member_id', v_id, 'token', v_token, 'code', (select code from trips where id = p_trip));
end $$;

create or replace function create_trip(p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare v uuid; begin
  insert into trips(name,origin,destination,start_date,end_date,currency)
  values (p->>'name', p->>'origin', p->>'destination', (p->>'start_date')::date, (p->>'end_date')::date, p->>'currency') returning id into v;
  insert into stops(trip_id,position,name) values (v,0,p->>'origin'), (v,1,p->>'destination');
  return _add_member(v, p->>'member_name', 'admin', (p->>'start_date')::date::timestamp at time zone 'Asia/Kolkata');
end $$;

create or replace function join_trip(p_code text, p_name text) returns jsonb language plpgsql security definer set search_path = public as $$
declare t trips; begin
  select * into t from trips where code = upper(trim(p_code));
  if t.id is null then raise exception 'No trip has that code'; end if;
  if t.status = 'closed' then raise exception 'This trip is closed'; end if;
  return _add_member(t.id, p_name, 'member', now());
end $$;

create or replace function demo_login(p_member uuid) returns uuid language sql security definer set search_path = public as $$
  select k.token from member_tokens k join members m on m.id = k.member_id join trips t on t.id = m.trip_id
  where m.id = p_member and t.is_demo $$;

create or replace function save_stops(p_token uuid, p_version int, p_stops jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare a members := _actor(p_token); t trips; begin
  select * into t from trips where id = a.trip_id for update;
  if t.status = 'closed' then raise exception 'This trip is closed'; end if;
  if t.route_version <> p_version then raise exception 'CONFLICT'; end if;
  delete from stops where trip_id = t.id;
  insert into stops(id,trip_id,position,name,arrive_at,depart_at,notes,lat,lng,mode_to_next)
  select coalesce((e->>'id')::uuid, gen_random_uuid()), t.id, n - 1, e->>'name', (e->>'arrive_at')::timestamptz,
    (e->>'depart_at')::timestamptz, coalesce(e->>'notes',''), (e->>'lat')::float8, (e->>'lng')::float8, coalesce(e->>'mode_to_next','car_cab')
  from jsonb_array_elements(p_stops) with ordinality as x(e,n);
  update trips set route_version = route_version + 1 where id = t.id;
  return t.route_version + 1;
end $$;

create or replace function save_expense(p_token uuid, p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare a members := _actor(p_token); v uuid := (p->>'id')::uuid; s jsonb; m members;
  v_total bigint := (p->>'amount_minor')::bigint; v_at timestamptz := (p->>'spent_at')::timestamptz;
  v_fixed boolean := coalesce((p->>'is_fixed_cost')::boolean, false); v_out boolean; begin
  if (select status from trips where id = a.trip_id) = 'closed' then raise exception 'This trip is closed'; end if;
  if not exists (select 1 from members where id = (p->>'paid_by')::uuid and trip_id = a.trip_id) then raise exception 'Unknown payer'; end if;
  if (select sum((e->>'share_minor')::bigint) from jsonb_array_elements(p->'splits') e) is distinct from v_total then
    raise exception 'Shares must add up to the total'; end if;
  if v is null then
    insert into expenses(trip_id,title,amount_minor,category,spent_at,paid_by) values
      (a.trip_id, p->>'title', v_total, p->>'category', v_at, (p->>'paid_by')::uuid) returning id into v;
  else
    update expenses set version = version + 1 where id = v and trip_id = a.trip_id and version = (p->>'version')::int
      and (a.role = 'admin' or paid_by = a.id);
    if not found then raise exception 'CONFLICT or not allowed'; end if;
    delete from expense_splits where expense_id = v;
  end if;
  update expenses set title = p->>'title', amount_minor = v_total, category = p->>'category', spent_at = v_at,
    is_fixed_cost = v_fixed, paid_by = (p->>'paid_by')::uuid, split_type = p->>'split_type',
    original_currency = p->>'original_currency', original_amount_minor = (p->>'original_amount_minor')::bigint,
    fx_rate = (p->>'fx_rate')::numeric where id = v;
  for s in select * from jsonb_array_elements(p->'splits') loop
    select * into m from members where id = (s->>'member_id')::uuid and trip_id = a.trip_id;
    if m.id is null then raise exception 'Unknown participant'; end if;
    v_out := not v_fixed and ((m.joined_at at time zone 'Asia/Kolkata')::date > (v_at at time zone 'Asia/Kolkata')::date
      or coalesce((m.left_at at time zone 'Asia/Kolkata')::date < (v_at at time zone 'Asia/Kolkata')::date, false));
    if v_out and a.role <> 'admin' then raise exception 'Only the admin can include % on this date', m.name; end if;
    insert into expense_splits values (v, m.id, a.trip_id, (s->>'share_minor')::bigint, v_out);
  end loop;
  return v;
end $$;

create or replace function delete_expense(p_token uuid, p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare a members := _actor(p_token); begin
  delete from expenses where id = p_id and trip_id = a.trip_id and (a.role = 'admin' or paid_by = a.id)
    and (select status from trips where id = a.trip_id) = 'open';
  if not found then raise exception 'Not allowed to delete this expense'; end if;
end $$;

create or replace function admin_action(p_token uuid, p_action text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a members := _actor(p_token); begin
  if a.role <> 'admin' then raise exception 'Only the trip admin can do that'; end if;
  if p_action = 'status' then update trips set status = p->>'status' where id = a.trip_id;
  elsif p_action = 'trip' then update trips set name = p->>'name', origin = p->>'origin', destination = p->>'destination',
    start_date = (p->>'start_date')::date, end_date = (p->>'end_date')::date where id = a.trip_id;
  elsif p_action = 'member' then update members set joined_at = coalesce((p->>'joined_at')::timestamptz, joined_at),
    left_at = case when p ? 'left_at' then (p->>'left_at')::timestamptz else left_at end
    where id = (p->>'id')::uuid and trip_id = a.trip_id;
  elsif p_action = 'add_member' then return _add_member(a.trip_id, p->>'name', 'member', coalesce((p->>'joined_at')::timestamptz, now()));
  else raise exception 'Unknown action'; end if;
  return '{}'::jsonb;
end $$;

create or replace function settle(p_token uuid, p_from uuid, p_to uuid, p_amount bigint, p_undo uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare a members := _actor(p_token); begin
  if p_undo is not null then
    delete from settlements where id = p_undo and trip_id = a.trip_id and (a.role = 'admin' or a.id in (from_member, to_member));
  else
    if a.role <> 'admin' and a.id not in (p_from, p_to) then raise exception 'Only the payer, payee or admin can mark this'; end if;
    if (select count(*) from members where trip_id = a.trip_id and id in (p_from, p_to)) <> 2 then raise exception 'Unknown member'; end if;
    insert into settlements(trip_id,from_member,to_member,amount_minor) values (a.trip_id, p_from, p_to, p_amount);
  end if;
end $$;

create or replace function set_upi(p_token uuid, p_upi text) returns void language plpgsql security definer set search_path = public as $$
declare a members := _actor(p_token); begin
  update members set upi_id = nullif(trim(p_upi),'') where id = a.id and not (select is_demo from trips where id = a.trip_id);
end $$;

create or replace function reset_demo() returns text language plpgsql security definer set search_path = public as $$
declare v uuid; am uuid; ri uuid; ka uuid; ne uuid; e uuid; begin
  delete from trips where is_demo;
  insert into trips(code,name,origin,destination,start_date,end_date,is_demo)
  values ('RAJA26','Rajasthan Trip (Demo)','Delhi','Udaipur','2026-12-01','2026-12-06',true) returning id into v;
  am := (_add_member(v,'Aman','admin','2026-12-01 05:00+05:30')->>'member_id')::uuid;
  ri := (_add_member(v,'Riya','member','2026-12-01 05:00+05:30')->>'member_id')::uuid;
  ka := (_add_member(v,'Karan','member','2026-12-01 05:00+05:30')->>'member_id')::uuid;
  ne := (_add_member(v,'Neha','member','2026-12-04 09:00+05:30')->>'member_id')::uuid;
  insert into stops(trip_id,position,name,arrive_at,depart_at,mode_to_next,lat,lng) values
    (v,0,'Delhi',null,'2026-12-01 06:00+05:30','train',28.6139,77.2090),
    (v,1,'Jaipur','2026-12-01 11:00+05:30','2026-12-03 09:00+05:30','car_cab',26.9124,75.7873),
    (v,2,'Ajmer','2026-12-03 11:30+05:30','2026-12-03 15:00+05:30','bus',26.4499,74.6399),
    (v,3,'Pushkar','2026-12-03 16:00+05:30','2026-12-04 10:00+05:30','bus',26.4897,74.5511),
    (v,4,'Udaipur','2026-12-04 17:00+05:30','2026-12-06 18:00+05:30','car_cab',24.5854,73.7125);
  insert into expenses(trip_id,title,amount_minor,category,spent_at,is_fixed_cost,paid_by)
  values (v,'Jaipur hotel',900000,'stay','2026-12-01 12:00+05:30',true,am) returning id into e;
  insert into expense_splits select e, x, v, 300000, false from unnest(array[am,ri,ka]) x;
  insert into expenses(trip_id,title,amount_minor,category,spent_at,paid_by)
  values (v,'Jaipur dinner',240000,'food','2026-12-02 20:00+05:30',ri) returning id into e;
  insert into expense_splits select e, x, v, 80000, false from unnest(array[am,ri,ka]) x;
  insert into expenses(trip_id,title,amount_minor,category,spent_at,paid_by)
  values (v,'Scooter rental',120000,'transport','2026-12-04 18:00+05:30',ka) returning id into e;
  insert into expense_splits select e, x, v, 30000, false from unnest(array[am,ri,ka,ne]) x;
  return 'RAJA26';
end $$;

revoke execute on function _actor(uuid), _add_member(uuid,text,text,timestamptz) from public, anon, authenticated;
select reset_demo();
`;

files[".env.example"] = String.raw`NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.8-flash
`;

files["README.md"] = String.raw`# TripSplit

Plan a multi-stop group trip, split costs fairly and settle with few payments.

## Setup
1. Run supabase/schema.sql in the Supabase SQL Editor (it recreates the app tables).
2. Copy .env.example to .env.local and fill in the values.
3. npm install, then npm test, then npm run dev.

## Money rules
- Amounts are integer minor units. Leftover paise go one each in member id order.
- A member is eligible from their join day to their leave day (IST). The admin can override.
- Settlement repeatedly matches the largest debtor with the largest creditor (at most N - 1 payments).
`;

for (const [name, body] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(name), { recursive: true });
  fs.writeFileSync(name, body.trimStart().replace(/\n?$/, "\n"));
  console.log("wrote " + name);
}
