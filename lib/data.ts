"use client";
import { createClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Mode, Stop } from "./route";

export const db = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL || "http://localhost:54321",
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "missing",
);

export async function rpc<T = unknown>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (error) {
    throw new Error(
      error.message === "CONFLICT"
        ? "Someone else changed this first. Review and try again."
        : error.message,
    );
  }
  return data as T;
}

export interface Trip {
  id: string;
  code: string;
  name: string;
  origin: string;
  destination: string;
  start_date: string;
  end_date: string;
  currency: string;
  status: "open" | "closed";
  is_demo: boolean;
  route_version: number;
}

export interface Person {
  id: string;
  name: string;
  role: "admin" | "member";
  joined_at: string;
  left_at: string | null;
  upi_id: string | null;
}

export interface StopRow extends Stop {
  arrive_at: string | null;
  depart_at: string | null;
  notes: string;
  lat: number | null;
  lng: number | null;
}

export interface ExpenseRow {
  id: string;
  title: string;
  amount_minor: number;
  category: string;
  spent_at: string;
  is_fixed_cost: boolean;
  paid_by: string;
  split_type: string;
  version: number;
  original_currency: string | null;
  original_amount_minor: number | null;
  fx_rate: number | null;
  expense_splits: { member_id: string; share_minor: number; is_override: boolean }[];
}

export interface SettlementRow {
  id: string;
  from_member: string;
  to_member: string;
  amount_minor: number;
}

export interface TripData {
  trip: Trip;
  members: Person[];
  stops: StopRow[];
  expenses: ExpenseRow[];
  settlements: SettlementRow[];
}

export type Run = (fn: () => Promise<unknown>, ok: string) => Promise<boolean>;
export interface Session {
  memberId: string;
  token: string;
}

export const getSession = (code: string): Session | null => {
  try {
    return JSON.parse(localStorage.getItem("ts:" + code) || "null") as Session | null;
  } catch {
    return null;
  }
};

export const setSession = (code: string, session: Session) =>
  localStorage.setItem("ts:" + code, JSON.stringify(session));

const IST_OFFSET_MS = 330 * 60 * 1000;
export const toInput = (iso: string | null) =>
  iso ? new Date(Date.parse(iso) + IST_OFFSET_MS).toISOString().slice(0, 16) : "";
export const fromInput = (value: string) => (value ? value + ":00+05:30" : null);

const TRIP_SCOPED_TABLES = ["members", "stops", "expenses", "expense_splits", "settlements"] as const;

export function useTrip(code: string) {
  const [data, setData] = useState<TripData | null>(null);
  const [error, setError] = useState("");
  const [live, setLive] = useState(false);
  const requestSeqRef = useRef(0);

  const reload = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    const tripRes = await db.from("trips").select("*").eq("code", code).maybeSingle();
    if (seq !== requestSeqRef.current) return;
    if (tripRes.error || !tripRes.data) {
      setError(tripRes.error?.message ?? "No trip has that code.");
      return;
    }

    const trip = tripRes.data as Trip;
    const [membersRes, stopsRes, expensesRes, settlementsRes] = await Promise.all([
      db.from("members").select("*").eq("trip_id", trip.id).order("joined_at").order("name"),
      db.from("stops").select("*").eq("trip_id", trip.id).order("position"),
      db.from("expenses").select("*, expense_splits(*)").eq("trip_id", trip.id).order("spent_at"),
      db.from("settlements").select("*").eq("trip_id", trip.id).order("created_at"),
    ]);
    if (seq !== requestSeqRef.current) return;

    const failed = membersRes.error || stopsRes.error || expensesRes.error || settlementsRes.error;
    if (failed) {
      setError(failed.message);
      return;
    }

    setError("");
    setData({
      trip,
      members: membersRes.data as Person[],
      stops: (stopsRes.data ?? []).map((row) => ({ ...row, modeToNext: row.mode_to_next as Mode }) as StopRow),
      expenses: expensesRes.data as ExpenseRow[],
      settlements: settlementsRes.data as SettlementRow[],
    });
  }, [code]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const tripId = data?.trip.id;

  useEffect(() => {
    if (!tripId) return;
    let timer: ReturnType<typeof setTimeout>;
    const scheduleReload = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void reload(), 300);
    };

    let channel = db
      .channel("trip-" + tripId)
      .on("postgres_changes", { event: "*", schema: "public", table: "trips", filter: "id=eq." + tripId }, scheduleReload);

    for (const table of TRIP_SCOPED_TABLES) {
      channel = channel.on(
        "postgres_changes",
        { event: "*", schema: "public", table, filter: "trip_id=eq." + tripId },
        scheduleReload,
      );
    }

    channel.subscribe((status) => setLive(status === "SUBSCRIBED"));
    window.addEventListener("focus", scheduleReload);

    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", scheduleReload);
      void db.removeChannel(channel);
    };
  }, [tripId, reload]);

  return { data, error, live, reload };
}
