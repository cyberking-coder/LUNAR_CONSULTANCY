"use client";
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { Hand, Pause, Play, RotateCcw } from "lucide-react";
import { bearing, haversineKm, pointAlong, siteRoute, thresholds } from "@/lib/domain";
import { fmtTime, n1, shortDuration } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { LatLng, Site, Vehicle, VehicleStatus } from "@/lib/types";
import { q, useData, useNow } from "./hooks";
import { useDemoMode } from "./providers";
import { useRoad } from "./use-road";
import { Badge, Banner, Button, Card, Empty, Field, Plate, Select, Waiting } from "./ui";

const RouteMap = dynamic(() => import("./route-map"), { ssr: false, loading: () => <div className="h-96 animate-pulse rounded-sm bg-line sm:h-[30rem]" /> });

const TIME_LAPSE = 30; // simulator runs 30x faster than real time
const QUEUE_SECONDS = 360; // simulated wait at the crusher
const AVG_KMPH = 38;
const OFFLINE_MS = 5 * 60_000;

type Sim = { playing: boolean; km: number; queue: number; haltedAt: number | null; speed: number; outAt: number | null };
const START: Sim = { playing: false, km: 0, queue: 0, haltedAt: null, speed: 0, outAt: null };

export function TrackingTab({ vehicles }: { vehicles: Vehicle[] }) {
  const { data: sites, error, reload } = useData("tracking-sites", async () => (await q<Site[]>(db().from("sites").select("*").eq("status", "Active").order("created_at"))).filter((s) => siteRoute(s)), 30_000);
  const live = useData("tracking", () => q<VehicleStatus[]>(db().from("vehicle_status").select("*")), 1500);
  const [vehicleId, setVehicleId] = useState("");
  const [siteId, setSiteId] = useState("");
  const [choice, setMode] = useState<"sim" | "live" | null>(null);
  const now = useNow(5000);
  if (!sites || !live.data) return <Waiting error={error ?? live.error} retry={reload} />;
  const data = { sites, status: live.data };
  // Until something is chosen, follow a truck whose phone is sending, if there is one.
  const sending = data.status.filter((s) => now - Date.parse(s.updated_at) < 6 * OFFLINE_MS).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
  const vehicle = vehicles.find((v) => v.id === (vehicleId || sending[0]?.vehicle_id)) ?? vehicles[0];
  const site = data.sites.find((s) => s.id === siteId) ?? data.sites[0];
  if (!vehicle) return <Empty>Add a vehicle first, then track it here.</Empty>;
  if (!site) return <Empty>No active site has map coordinates. Edit a site and fill in its crusher and site coordinates.</Empty>;
  const mode = choice ?? (sending.some((s) => s.vehicle_id === vehicle.id) ? "live" : "sim");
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
  const drawn = siteRoute(site)!;
  const road = useRoad(drawn[0], drawn[drawn.length - 1]);
  const real = !!road && road !== "failed";
  const route = real ? road.route : drawn;
  const lineKm = route.slice(1).reduce((a, p, i) => a + haversineKm(route[i], p), 0);
  const totalKm = (real ? road.km : site.distance_km) || lineKm * 1.3 || 1;
  const [sim, setSim] = useState<Sim>(START);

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
  const done = sim.km / totalKm;
  const heading = isSim ? bearing(pointAlong(route, Math.max(0, done - 0.004)), pointAlong(route, Math.min(1, done + 0.004))) : null;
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

  const kpis: [string, string, string?][] = [
    ["Distance left", leftKm === null ? "–" : `${n1(leftKm)} km`, `of ${n1(totalKm)} km`],
    ["Est. fuel", `${n1(totalKm / vehicle.mileage_kmpl)} L`, "one way"],
    ["ETA", isSim && arrived ? "Arrived" : etaMin === null ? "–" : shortDuration(etaMin * 60)],
    ["Speed", speed === null ? "–" : `${Math.round(speed)} km/h`],
    ["Fuel level", `${n1(fuelLevel)}%`, `${n1((fuelLevel / 100) * vehicle.tank_litres)} L, estimate`],
    ["Crusher queue", queue === null ? "–" : shortDuration(queue)],
  ];

  return (
    <>
      {alerts.map((a) => <Banner key={a.plate + a.sim} tone="critical" action={a.sim && <Button small onClick={halt}>Resume truck</Button>}><b>Halt Alert.</b> {a.plate} has been stopped for {shortDuration(a.secs)}, {a.where}. The limit is {shortDuration(haltMs / 1000)}.{a.sim && " (Simulated)"}</Banner>)}
      <Card title="Crusher to site" action={<span className="flex flex-wrap items-center gap-2"><Plate>{vehicle.plate}</Plate><Badge tone={state === "Halted" ? "critical" : state === "On the way" || state === "Arrived" ? "ok" : "unknown"}>{state}</Badge></span>}>
        {isSim && <div className="mb-3 flex flex-wrap gap-2">
            <Button kind="primary" onClick={sim.playing && !arrived ? pause : play}>{sim.playing && !arrived ? <><Pause size={18} /> Pause</> : <><Play size={18} /> {arrived ? "Play again" : "Play route"}</>}</Button>
            <Button onClick={halt} disabled={arrived}><Hand size={18} /> {sim.haltedAt ? "Resume truck" : "Trigger halt"}</Button>
            <Button onClick={() => setSim(START)}><RotateCcw size={18} /> Restart</Button>
        </div>}
        <Telemetry items={kpis} />
        <RouteMap route={route} real={real} crusher={site.crusher_name} site={site.name} truck={position} heading={heading} halted={!!haltedSince} label={vehicle.plate} />
        <p className="mt-2 text-sm text-muted">{isSim ? `Simulated trip at ${TIME_LAPSE}× speed.` : !live ? "No position received. Open GPS Tracker on the driver's phone, choose this vehicle and start tracking." : `Last position ${fmtTime(live.updated_at)}.${online ? "" : " The phone has stopped sending."}`} {road === "failed" && "Couldn't load the real road, so the dashed line is approximate. "}{outAt && `Out from crusher at ${fmtTime(outAt)}. `}Mileage {n1(vehicle.mileage_kmpl)} km/L.</p>
      </Card>
    </>
  );
}

/** One compact strip of numbers directly above the map. */
const Telemetry = ({ items }: { items: [string, string, string?][] }) => (
  <dl className="mb-2 grid grid-cols-3 gap-px overflow-hidden rounded-sm border border-line bg-line lg:grid-cols-6">
    {items.map(([label, value, note]) => (
      <div key={label} className="min-w-0 bg-sunk px-2.5 py-2"><dt className="truncate text-xs text-muted">{label}</dt><dd className="font-mono text-base font-semibold tabular-nums sm:text-lg">{value}</dd>{note && <dd className="truncate text-xs text-muted">{note}</dd>}</div>
    ))}
  </dl>
);
