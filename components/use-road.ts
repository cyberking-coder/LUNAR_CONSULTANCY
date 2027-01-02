"use client";
import { useEffect, useState } from "react";
import type { LatLng } from "@/lib/types";

export type Road = { route: LatLng[]; km: number };
const KEY = "lunar-roads";
const read = (): Record<string, Road> => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}"); } catch { return {}; } };

/**
 * Real road between two points from the free OSRM server, kept in this browser so it also works offline later.
 * Only the coordinates are sent. null while loading or while a point is missing, "failed" when there is no connection.
 */
export function useRoad(from: LatLng | null, to: LatLng | null): Road | "failed" | null {
  const key = from && to ? [from, to].map(([lat, lng]) => `${lng.toFixed(5)},${lat.toFixed(5)}`).join(";") : "";
  const [found, setFound] = useState<{ key: string; road: Road | "failed" } | null>(null);
  useEffect(() => {
    if (!key) return;
    const abort = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const saved = read()[key];
        if (saved) { setFound({ key, road: saved }); return; }
        const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${key}?overview=full&geometries=geojson`, { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)]) });
        const best = (await r.json()).routes?.[0];
        if (!r.ok || !(best?.geometry?.coordinates?.length > 1)) throw new Error("No road found");
        const road = { route: best.geometry.coordinates.map(([lng, lat]: LatLng) => [lat, lng] as LatLng), km: best.distance / 1000 };
        try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries([...Object.entries(read()).slice(-9), [key, road]]))); } catch { /* storage full */ }
        if (!abort.signal.aborted) setFound({ key, road });
      } catch {
        if (abort.signal.aborted) return;
        setFound({ key, road: "failed" });
        retry = setTimeout(load, 60_000);
      }
    };
    void load();
    return () => { abort.abort(); clearTimeout(retry); };
  }, [key]);
  return key && found?.key === key ? found.road : null;
}
