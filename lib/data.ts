"use client";
import { createClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";
import type { Mode, Stop } from "./route";

export const db = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL || "http://localhost:54321",
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "missing",
);

export async function rpc<T = unknown>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (error) throw new Error(error.message === "CONFLICT" ? "Someone else changed this first. Review and try again." : error.message);
  return data as T;
}

export interface Trip { id: string; code: string; name: string; origin: string; destination: string; start_date: string; end_date: string; currency: string; status: "open" | "closed"; is_demo: boolean; route_version: number }
export interface Person { id: string; name: string; role: "admin" | "member"; joined_at: string; left_at: string | null; upi_id: string | null }
export interface StopRow extends Stop { arrive_at: string | null; depart_at: string | null; notes: string; lat: number | null; lng: number | null }
export interface ExpenseRow { id: string; title: string; amount_minor: number; category: string; spent_at: string; is_fixed_cost: boolean; paid_by: string; split_type: string; version: number; original_currency: string | null; original_amount_minor: number | null; fx_rate: number | null; expense_splits: { member_id: string; share_minor: number; is_override: boolean }[] }
export interface SettlementRow { id: string; from_member: string; to_member: string; amount_minor: number }
export interface TripData { trip: Trip; members: Person[]; stops: StopRow[]; expenses: ExpenseRow[]; settlements: SettlementRow[] }
export type Run = (fn: () => Promise<unknown>, ok: string) => Promise<boolean>;
export interface Session { memberId: string; token: string }

export const getSession = (code: string): Session | null => {
  try { return JSON.parse(localStorage.getItem("ts:" + code) || "null") as Session | null; } catch { return null; }
};
export const setSession = (code: string, s: Session) => localStorage.setItem("ts:" + code, JSON.stringify(s));

export const toInput = (iso: string | null) => (iso ? new Date(Date.parse(iso) + 330 * 60000).toISOString().slice(0, 16) : "");
export const fromInput = (v: string) => (v ? v + ":00+05:30" : null);

export function useTrip(code: string) {
  const [data, setData] = useState<TripData | null>(null);
  const [error, setError] = useState("");
  const [live, setLive] = useState(false);

  const reload = useCallback(async () => {
    const t = await db.from("trips").select("*").eq("code", code).maybeSingle();
    if (t.error || !t.data) return setError(t.error?.message ?? "No trip has that code.");
    const id = (t.data as Trip).id;
    const [m, s, e, p] = await Promise.all([
      db.from("members").select("*").eq("trip_id", id).order("joined_at").order("name"),
      db.from("stops").select("*").eq("trip_id", id).order("position"),
      db.from("expenses").select("*, expense_splits(*)").eq("trip_id", id).order("spent_at"),
      db.from("settlements").select("*").eq("trip_id", id).order("created_at"),
    ]);
    const failed = m.error || s.error || e.error || p.error;
    if (failed) return setError(failed.message);
    setError("");
    setData({
      trip: t.data as Trip,
      members: m.data as Person[],
      stops: (s.data ?? []).map((r) => ({ ...r, modeToNext: r.mode_to_next as Mode }) as StopRow),
      expenses: e.data as ExpenseRow[],
      settlements: p.data as SettlementRow[],
    });
  }, [code]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const later = () => { clearTimeout(timer); timer = setTimeout(reload, 300); };
    void reload();
    const channel = db.channel("trip-" + code)
      .on("postgres_changes", { event: "*", schema: "public" }, later)
      .subscribe((status) => setLive(status === "SUBSCRIBED"));
    window.addEventListener("focus", later);
    return () => { clearTimeout(timer); window.removeEventListener("focus", later); void db.removeChannel(channel); };
  }, [code, reload]);

  return { data, error, live, reload };
}
