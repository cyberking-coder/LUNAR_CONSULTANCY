"use client";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Columns2, Film, Hand, Pause, Play, RotateCcw } from "lucide-react";
import { haversineKm, pointAlong, siteRoute, thresholds } from "@/lib/domain";
import { fmtTime, n1, shortDuration } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { LatLng, Site, Vehicle, VehicleStatus } from "@/lib/types";
import { q, useData, useNow } from "./hooks";
import { useDemoMode } from "./providers";
import { Badge, Banner, Button, Card, Empty, Field, Plate, Select, Stat, Waiting } from "./ui";

const RouteMap = dynamic(() => import("./route-map"), { ssr: false, loading: () => <div className="h-80 animate-pulse rounded-lg bg-line sm:h-[26rem]" /> });

const TIME_LAPSE = 30; // simulator runs 30x faster than real time
const QUEUE_SECONDS = 360; // simulated wait at the crusher
const AVG_KMPH = 38;
const OFFLINE_MS = 5 * 60_000;

type Sim = { playing: boolean; km: number; queue: number; haltedAt: number | null; speed: number; outAt: number | null };
const START: Sim = { playing: false, km: 0, queue: 0, haltedAt: null, speed: 0, outAt: null };

export function TrackingTab({ vehicles }: { vehicles: Vehicle[] }) {
  const { data, error, reload } = useData("tracking", async () => {
    const [sites, status] = await Promise.all([
      q<Site[]>(db().from("sites").select("*").eq("status", "Active").order("created_at")),
      q<VehicleStatus[]>(db().from("vehicle_status").select("*")),
    ]);
    return { sites: sites.filter((s) => siteRoute(s)), status };
  }, 3000);
  const [vehicleId, setVehicleId] = useState(vehicles[0]?.id ?? "");
  const [siteId, setSiteId] = useState("");
  const [mode, setMode] = useState<"sim" | "live">("sim");
  if (!data) return <Waiting error={error} retry={reload} />;
  const vehicle = vehicles.find((v) => v.id === vehicleId) ?? vehicles[0];
  const site = data.sites.find((s) => s.id === siteId) ?? data.sites[0];
  if (!vehicle) return <Empty>Add a vehicle first, then track it here.</Empty>;
  if (!site) return <Empty>No active site has map coordinates. Edit a site and fill in its crusher and site coordinates.</Empty>;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Vehicle"><Select value={vehicle.id} onChange={(e) => setVehicleId(e.target.value)} options={vehicles.map((v) => ({ value: v.id, label: v.plate }))} /></Field>
        <Field label="Destination"><Select value={site.id} onChange={(e) => setSiteId(e.target.value)} options={data.sites.map((s) => ({ value: s.id, label: s.name }))} /></Field>
        <Field label="Position from"><Select value={mode} onChange={(e) => setMode(e.target.value as "sim" | "live")} options={[{ value: "sim", label: "Route simulator" }, { value: "live", label: "Live phone GPS" }]} /></Field>
      </div>
      <Tracker key={`${vehicle.id}-${site.id}`} vehicle={vehicle} site={site} mode={mode} status={data.status} vehicles={vehicles} />
    </div>
  );
}

function Tracker({ vehicle, site, mode, status, vehicles }: { vehicle: Vehicle; site: Site; mode: "sim" | "live"; status: VehicleStatus[]; vehicles: Vehicle[] }) {
  const [demo] = useDemoMode();
  const now = useNow();
  const { haltMs } = thresholds(demo);
  const route = siteRoute(site)!;
  const lineKm = route.slice(1).reduce((a, p, i) => a + haversineKm(route[i], p), 0);
  const totalKm = site.distance_km || lineKm * 1.3 || 1;
  const [sim, setSim] = useState<Sim>(START);
  const [split, setSplit] = useState(false);
  const [clip, setClip] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => () => { if (clip) URL.revokeObjectURL(clip); }, [clip]);

  const arrived = sim.km >= totalKm;
  const moving = sim.playing && !arrived && mode === "sim";
  useEffect(() => {
    if (!moving) return;
    let last = Date.now();
    const t = setInterval(() => {
      const n = Date.now();
      const dt = ((n - last) / 1000) * TIME_LAPSE;
      last = n;
      setSim((s) => {
        if (s.haltedAt) return s;
        if (s.queue < QUEUE_SECONDS) return { ...s, queue: Math.min(QUEUE_SECONDS, s.queue + dt) };
        const speed = AVG_KMPH + 8 * Math.sin(s.km * 1.7);
        const km = Math.min(totalKm, s.km + (speed * dt) / 3600);
        return { ...s, km, speed: km >= totalKm ? 0 : speed, outAt: s.outAt ?? n };
      });
    }, 200);
    return () => clearInterval(t);
  }, [moving, totalKm]);

  const play = () => setSim((s) => (s.km >= totalKm ? { ...START, playing: true } : { ...s, playing: true, haltedAt: null }));
  const pause = () => setSim((s) => ({ ...s, playing: false }));
  const halt = () => setSim((s) => (s.haltedAt ? { ...s, haltedAt: null } : { ...s, haltedAt: Date.now(), speed: 0, playing: true, queue: QUEUE_SECONDS, outAt: s.outAt ?? Date.now() }));

  // ---- one set of numbers for both sources
  const live = status.find((s) => s.vehicle_id === vehicle.id);
  const online = !!live && now - Date.parse(live.updated_at) < OFFLINE_MS;
  const isSim = mode === "sim";
  const end = route[route.length - 1];
  const roadFactor = lineKm > 0 ? totalKm / lineKm : 1;
  const position: LatLng | null = isSim ? pointAlong(route, sim.km / totalKm) : live ? [live.lat, live.lng] : null;
  const leftKm = isSim ? totalKm - sim.km : live ? haversineKm([live.lat, live.lng], end) * Math.max(1, roadFactor) : null;
  const speed = isSim ? (moving && !sim.haltedAt ? sim.speed : 0) : online ? live!.speed_kmh : null;
  const etaMin = leftKm === null ? null : (leftKm / AVG_KMPH) * 60;
  const haltedSince = isSim ? sim.haltedAt : online && live!.halted_since ? Date.parse(live!.halted_since) : null;
  const queue = isSim ? sim.queue : live?.queue_started_at && online ? (now - Date.parse(live.queue_started_at)) / 1000 : live?.queue_seconds ?? null;
  const outAt = isSim ? sim.outAt : live?.crusher_out_at ? Date.parse(live.crusher_out_at) : null;
  const fuelLevel = Math.max(0, vehicle.fuel_level_pct - (isSim ? (sim.km / vehicle.mileage_kmpl / vehicle.tank_litres) * 100 : 0));
  const state = isSim ? (arrived ? "Arrived" : sim.haltedAt ? "Halted" : !sim.playing ? (sim.km || sim.queue ? "Paused" : "Ready") : sim.queue < QUEUE_SECONDS ? "In crusher queue" : "On the way")
    : !live ? "No GPS yet" : !online ? "Offline" : live.queue_started_at ? "At crusher" : haltedSince ? "Halted" : "On the way";

  // ---- halt alerts: the simulated truck plus every truck reporting live
  const alerts = status.filter((s) => s.halted_since && now - Date.parse(s.updated_at) < OFFLINE_MS && now - Date.parse(s.halted_since) >= haltMs)
    .map((s) => ({ plate: vehicles.find((v) => v.id === s.vehicle_id)?.plate ?? "Unknown vehicle", secs: (now - Date.parse(s.halted_since!)) / 1000, where: s.queue_started_at ? "at the crusher" : "on the road", sim: false }));
  if (isSim && sim.haltedAt && now - sim.haltedAt >= haltMs) alerts.unshift({ plate: vehicle.plate, secs: (now - sim.haltedAt) / 1000, where: `${n1(leftKm ?? 0)} km from site`, sim: true });

  return (
    <>
      {alerts.map((a) => <Banner key={a.plate + a.sim} tone="critical" action={a.sim && <Button small onClick={halt}>Resume truck</Button>}><b>Halt Alert.</b> {a.plate} has been stopped for {shortDuration(a.secs)}, {a.where}. The limit is {shortDuration(haltMs / 1000)}.{a.sim && " (Simulated)"}</Banner>)}
      <Card title="Crusher to site" action={<span className="flex flex-wrap items-center gap-2"><Plate>{vehicle.plate}</Plate><Badge tone={state === "Halted" ? "critical" : state === "On the way" || state === "Arrived" ? "ok" : "unknown"}>{state}</Badge></span>}>
        <div className="mb-3 flex flex-wrap gap-2">
          {isSim && <>
            <Button kind="primary" onClick={sim.playing && !arrived ? pause : play}>{sim.playing && !arrived ? <><Pause size={18} /> Pause</> : <><Play size={18} /> {arrived ? "Play again" : "Play route"}</>}</Button>
            <Button onClick={halt} disabled={arrived}><Hand size={18} /> {sim.haltedAt ? "Resume truck" : "Trigger halt"}</Button>
            <Button onClick={() => setSim(START)}><RotateCcw size={18} /> Restart</Button>
          </>}
          <Button onClick={() => setSplit(!split)} aria-pressed={split} className="sm:ml-auto"><Columns2 size={18} /> {split ? "Close split screen" : "Split screen"}</Button>
        </div>
        <div className={split ? "grid gap-3 md:grid-cols-2" : ""}>
          {split && (
            <div className="relative grid h-80 place-items-center overflow-hidden rounded-lg bg-[#17191c] sm:h-[26rem]">
              {clip && <video ref={video} src={clip} controls playsInline muted className="absolute inset-0 size-full object-contain" onPlay={() => { if (isSim && !sim.haltedAt) play(); }} onPause={() => { if (isSim && !video.current?.ended) pause(); }} />}
              <label className={`z-1 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-[#eceeed] px-4 font-medium text-[#17191c] focus-within:outline-2 focus-within:outline-accent ${clip ? "absolute top-2 left-2" : ""}`}><Film size={18} /> {clip ? "Change video" : "Load ride video (MP4)"}
                <input type="file" accept="video/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) setClip(URL.createObjectURL(f)); }} /></label>
            </div>
          )}
          <RouteMap route={route} crusher={site.crusher_name} site={site.name} truck={position} halted={!!haltedSince} label={vehicle.plate} />
        </div>
        <p className="mt-2 text-sm text-muted">{isSim ? `Simulated trip at ${TIME_LAPSE}× speed. ${split ? "Playing the video also plays the route. " : ""}The line is an approximate route.` : !live ? "No position received. Open GPS Tracker on the driver's phone, choose this vehicle and start tracking." : `Last position ${fmtTime(live.updated_at)}${online ? "" : ". The phone has stopped sending."}`}</p>
      </Card>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Distance left" value={leftKm === null ? "–" : `${n1(leftKm)} km`} note={`${n1(totalKm)} km route`} />
        <Stat label="Fuel required (est.)" value={`${n1(totalKm / vehicle.mileage_kmpl)} L`} note="one way" />
        <Stat label="Approx. ETA" value={isSim && arrived ? "Arrived" : etaMin === null ? "–" : shortDuration(etaMin * 60)} note={etaMin !== null && !(isSim && arrived) ? `at ${AVG_KMPH} km/h average` : undefined} />
        <Stat label="Speed" value={speed === null ? "–" : `${Math.round(speed)} km/h`} />
        <Stat label="Fuel level" value={`${n1(fuelLevel)}%`} note={`${n1((fuelLevel / 100) * vehicle.tank_litres)} L, from last entry`} />
        <Stat label="Mileage" value={`${n1(vehicle.mileage_kmpl)} km/L`} />
        <Stat label="Time in crusher queue" value={queue === null ? "–" : shortDuration(queue)} />
        <Stat label="Time out from crusher" value={outAt ? fmtTime(outAt) : "–"} />
      </dl>
    </>
  );
}
