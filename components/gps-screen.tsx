"use client";
import { useState } from "react";
import dynamic from "next/dynamic";
import { Navigation, Square } from "lucide-react";
import { haversineKm } from "@/lib/domain";
import { n1 } from "@/lib/format";
import type { LatLng } from "@/lib/types";
import { useNow } from "./hooks";
import { Banner, Button } from "./ui";
import type { Fix } from "./use-gps";

const RouteMap = dynamic(() => import("./route-map"), { ssr: false, loading: () => <div className="h-[52dvh] animate-pulse rounded-sm bg-line" /> });
type Driven = { path: LatLng[]; km: number };
const NO_AREAS: never[] = [];
const NONE: Driven = { path: [], km: 0 };

/** What the phone in the truck shows: state, speed, the map, and one large button. */
export function GpsScreen({ on, fix, sentAt, problem, truck, onStart, onStop }: { on: boolean; fix: Fix | null; sentAt: number; problem: string; truck: React.ReactNode; onStart: () => void; onStop: () => void }) {
  const now = useNow();
  // The path since Start. Less than 10 m (or the GPS error) is a parked phone wandering, not driving.
  const [driven, setDriven] = useState(NONE), [seen, setSeen] = useState(fix);
  if (fix !== seen) {
    setSeen(fix);
    if (!fix) setDriven(NONE);
    else if (fix.accuracy <= 60) {
      const at: LatLng = [fix.lat, fix.lng], last = driven.path.at(-1), km = last ? haversineKm(last, at) : 0;
      if (!last || km * 1000 >= Math.max(10, fix.accuracy * 0.8)) setDriven({ path: [...driven.path, at], km: driven.km + km });
    }
  }
  const speed = fix ? Math.round(now - fix.at > 15_000 ? 0 : fix.speedKmh) : null;
  const late = !!sentAt && now - sentAt > 12_000;
  const [tone, state] = !on ? ["text-muted", "Off"] : !fix ? ["text-warn", "Finding GPS"] : !sentAt ? ["text-warn", "Connecting"] : late ? ["text-crit", "Not sending"] : ["text-ok", "Live"];
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3"><h1 className="text-3xl">GPS Tracker</h1>
        <span role="status" className={`inline-flex items-center gap-2 font-semibold ${tone}`}>{state}<span className={`size-2.5 rounded-full bg-current ${state === "Live" ? "animate-pulse" : ""}`} /></span></div>
      {truck}
      {on && <>
        <div className="flex items-end justify-between gap-3 rounded-sm border border-line bg-card px-4 py-3">
          <p><span className="font-mono text-6xl leading-none font-semibold tabular-nums">{speed ?? "–"}</span> <span className="text-muted">km/h</span></p>
          <p className="text-right text-sm text-muted">Travelled<b className="block font-mono text-xl text-ink">{n1(driven.km)} km</b></p>
        </div>
        {fix && <RouteMap route={null} real crusher={null} site={null} crushers={NO_AREAS} truck={[fix.lat, fix.lng]} trail={driven.path} heading={null} halted={false} label="This truck" className="h-[52dvh] min-h-72" />}
        <dl className="grid grid-cols-3 gap-px overflow-hidden rounded-sm border border-line bg-line">
          {[["GPS accuracy", fix ? `${Math.round(fix.accuracy)} m` : "–"], ["Fuel Level", "–"], ["Engine", "–"]].map(([k, v]) => <div key={k} className="bg-card px-3 py-2"><dt className="text-xs text-muted">{k}</dt><dd className="font-mono text-lg font-semibold">{v}</dd></div>)}
        </dl>
      </>}
      {problem && <Banner tone="warning">{problem}</Banner>}
      {on ? <Button kind="danger" className="min-h-20 w-full text-xl" onClick={onStop}><Square size={22} /> Stop</Button>
        : <Button kind="primary" className="min-h-20 w-full text-xl" onClick={onStart}><Navigation size={22} /> Start</Button>}
    </div>
  );
}
