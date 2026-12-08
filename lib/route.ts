export type Mode = "car_cab" | "bus" | "train" | "flight" | "bike" | "walking";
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
