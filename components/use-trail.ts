"use client";
import { useEffect, useMemo, useState } from "react";
import { haversineKm } from "@/lib/domain";
import { db } from "@/lib/supabase/client";
import type { LatLng } from "@/lib/types";
import { q } from "./hooks";

type Ping = { id: number; lat: number; lng: number; accuracy_m: number | null; recorded_at: string };
const PAGE = 1000, MAX_PAGES = 8, GAP_MS = 30 * 60_000;
const COLUMNS = "id, lat, lng, accuracy_m, recorded_at";

/** The path a truck has driven on its current trip, and its length. A break of 30 minutes starts a new trip. */
export function useTrail(vehicleId: string): { path: LatLng[]; km: number } {
  const [pings, setPings] = useState<Ping[]>([]);
  useEffect(() => {
    let stopped = false, last = 0, busy = false;
    const table = () => db().from("gps_pings").select(COLUMNS).eq("vehicle_id", vehicleId);
    const trip = (rows: Ping[]) => { // oldest first
      let from = 0;
      for (let i = 1; i < rows.length; i++) if (Date.parse(rows[i].recorded_at) - Date.parse(rows[i - 1].recorded_at) > GAP_MS) from = i;
      return { rows: rows.slice(from), whole: from > 0 };
    };
    async function load() {
      let rows: Ping[] = [];
      for (let p = 0; p < MAX_PAGES; p++) {
        let query = table().order("id", { ascending: false }).limit(PAGE);
        if (rows.length) query = query.lt("id", rows[0].id);
        const more = await q<Ping[]>(query);
        const t = trip([...more.reverse(), ...rows]);
        rows = t.rows;
        if (t.whole || more.length < PAGE) break;
      }
      last = rows.at(-1)?.id ?? 0;
      if (!stopped) setPings(rows);
    }
    let ready = load().catch(() => {});
    const timer = setInterval(async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        await ready;
        if (!last) { ready = load(); await ready; return; }
        const fresh = await q<Ping[]>(table().gt("id", last).order("id").limit(PAGE));
        if (fresh.length && !stopped) { last = fresh.at(-1)!.id; setPings((old) => trip([...old, ...fresh]).rows); }
      } catch { /* the next round tries again */ } finally { busy = false; }
    }, 3000);
    return () => { stopped = true; clearInterval(timer); };
  }, [vehicleId]);
  return useMemo(() => {
    const path: LatLng[] = [];
    let km = 0;
    for (const p of pings) {
      const at: LatLng = [p.lat, p.lng], accuracy = p.accuracy_m ?? 10;
      if (accuracy > 60) continue;
      const step = path.length ? haversineKm(path[path.length - 1], at) : 0;
      // A parked phone wanders by a few metres: that isn't driving.
      if (path.length && step * 1000 < Math.max(10, accuracy * 0.8)) continue;
      km += step; path.push(at);
    }
    return { path, km };
  }, [pings]);
}
