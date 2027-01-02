"use client";
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { Hand, Pause, Play, Smartphone } from "lucide-react";
import { alongRoute, bearing, haversineKm, pointAlong, thresholds } from "@/lib/domain";
import { fmtClock, n1, shortDuration } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { Crusher, LatLng, Site, Vehicle, VehicleStatus } from "@/lib/types";
import { q, useData, useNow } from "./hooks";
import { useIsDemo } from "./providers";
import { ConnectGps } from "./connect-gps";
import { useRoad, type Road } from "./use-road";
import { useTrail } from "./use-trail";
import { Banner, Button, Empty, Field, Select, Waiting } from "./ui";

const RouteMap = dynamic(() => import("./route-map"), { ssr: false, loading: () => <div className="h-[62dvh] min-h-80 animate-pulse rounded-sm bg-line" /> });

const TIME_LAPSE = 30; // the demo truck runs 30x faster than real time
const AVG_KMPH = 38;
const OFFLINE_MS = 5 * 60_000;
const TRIP_MS = 12 * 3_600_000; // a crusher left longer ago is not where this trip started
const AT_SITE_KM = 0.4;
const OFF_ROUTE_KM = 0.6;

const at = (p: { lat: number | null; lng: number | null } | undefined): LatLng | null => (p?.lat != null && p.lng != null ? [p.lat, p.lng] : null);
const crusherLabel = (name: string) => (/crusher|quarry/i.test(name) ? name : `${name} Crusher`);

type Origin = { name: string; pos: LatLng; leftAt: number | null };
const COMPASS = ["North", "North-East", "East", "South-East", "South", "South-West", "West", "North-West"];
/** Everything the screen shows, whether it comes from a phone or from the demo truck. */
type Trip = { pos: LatLng | null; speed: number | null; origin: Origin | null; queueing: number | null; halted: boolean; online: boolean; heading: number | null; path?: LatLng[]; drivenKm: number };

export function TrackingTab({ vehicles, onChange }: { vehicles: Vehicle[]; onChange: () => void }) {
  const demo = useIsDemo();
  const now = useNow();
  const { data: places, error, reload } = useData("tracking-places", async () => {
    const [sites, crushers] = await Promise.all([
      q<Site[]>(db().from("sites").select("*").eq("status", "Active").order("created_at")), q<Crusher[]>(db().from("crushers").select("*").order("name")),
    ]);
    return { sites: sites.filter((s) => at(s)), crushers };
  }, 30_000);
  const live = useData("tracking", () => q<VehicleStatus[]>(db().from("vehicle_status").select("*")), 2000);
  const [connecting, setConnecting] = useState(false);
  const [vehicleId, setVehicleId] = useState("");
  const [siteId, setSiteId] = useState<Record<string, string>>({});
  // Until a truck is chosen, follow one whose phone is sending.
  const sending = (live.data ?? []).filter((s) => now - Date.parse(s.updated_at) < OFFLINE_MS).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
  const [first, setFirst] = useState("");
  if (live.data && !first) setFirst(sending[0]?.vehicle_id ?? vehicles[0]?.id ?? "none");
  const vehicle = vehicles.find((v) => v.id === (vehicleId || first)) ?? vehicles[0];
  // A truck usually goes back to the site it delivered to last.
  const last = useData(`last-site-${vehicle?.id}`, async () => (vehicle ? (await q<{ site_id: string }[]>(db().from("material_loads").select("site_id").eq("vehicle_id", vehicle.id).order("entry_at", { ascending: false }).limit(1)))[0]?.site_id ?? "" : ""));
  if (!vehicle) return <Empty>Add a vehicle first, then track it here.</Empty>;
  if (!places || !live.data || last.data === undefined) return <Waiting error={error ?? live.error ?? last.error} retry={reload} />;
  const site = places.sites.find((s) => s.id === (siteId[vehicle.id] ?? last.data)) ?? places.sites[0];
  const status = live.data.find((s) => s.vehicle_id === vehicle.id);
  const { haltMs } = thresholds(demo);
  const halts = sending.filter((s) => s.halted_since && now - Date.parse(s.halted_since) >= haltMs);
  const props = { vehicle, site, crushers: places.crushers, now };
  return (
    <div className="space-y-3">
      {halts.map((s) => <Banner key={s.vehicle_id} tone="critical"><b>Halt Alert.</b> {vehicles.find((v) => v.id === s.vehicle_id)?.plate ?? "A truck"} has been stopped for {shortDuration((now - Date.parse(s.halted_since!)) / 1000)}{s.queue_started_at && s.crusher_name ? `, at ${crusherLabel(s.crusher_name)}` : ""}.</Banner>)}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Truck"><Select value={vehicle.id} onChange={(e) => setVehicleId(e.target.value)} options={vehicles.map((v) => ({ value: v.id, label: v.plate }))} className="font-mono font-semibold" /></Field>
        <Field label="Going to" hint={site ? undefined : "Add a location to an active site to see distance and time."}><Select value={site?.id ?? ""} disabled={!site} onChange={(e) => setSiteId({ ...siteId, [vehicle.id]: e.target.value })} options={site ? places.sites.map((s) => ({ value: s.id, label: s.name })) : ["No site with a location"]} /></Field>
      </div>
      {/* A truck with a phone never falls back to the sample trip, also while the phone has no signal. */}
      {demo && site && !vehicle.tracker_device_id && !sending.some((s) => s.vehicle_id === vehicle.id)
        ? <DemoTruck key={`${vehicle.id}-${site.id}`} {...props} site={site} onConnect={() => setConnecting(true)} />
        : <LiveTruck key={vehicle.id} {...props} status={status} onConnect={() => setConnecting(true)} />}
      {connecting && <ConnectGps vehicle={vehicle} onClose={() => setConnecting(false)} onChange={onChange} />}
    </div>
  );
}

type Props = { vehicle: Vehicle; site: Site | undefined; crushers: Crusher[]; now: number };

function LiveTruck({ status: s, onConnect, ...props }: Props & { status: VehicleStatus | undefined; onConnect: () => void }) {
  const { now } = props;
  const trail = useTrail(props.vehicle.id);
  const online = !!s && now - Date.parse(s.updated_at) < OFFLINE_MS;
  const leftAt = s?.crusher_out_at ? Date.parse(s.crusher_out_at) : null, queueing = s?.queue_started_at ? (now - Date.parse(s.queue_started_at)) / 1000 : null;
  const crusher = s && at({ lat: s.crusher_lat, lng: s.crusher_lng });
  const trip: Trip = {
    pos: s ? [s.lat, s.lng] : null, speed: online ? s.speed_kmh : null, online, heading: null, queueing,
    path: trail.path, drivenKm: trail.km,
    origin: crusher && s.crusher_name && (queueing !== null || (leftAt && now - leftAt < TRIP_MS)) ? { name: s.crusher_name, pos: crusher, leftAt: queueing === null ? leftAt : null } : null,
    halted: online && !!s.halted_since && now - Date.parse(s.halted_since) > 60_000,
  };
  return <Screen {...props} trip={trip} note={!s ? "No position yet. Connect a phone to this truck." : online ? "" : `No position since ${fmtClock(s.updated_at)}. This is the last one.`}>
    <Button small onClick={onConnect}><Smartphone size={16} /> Connect phone GPS</Button>
  </Screen>;
}

function Screen({ vehicle, site, crushers, trip, note, road: given, children }: Props & { trip: Trip; note?: string; road?: Road | "failed" | null; children?: React.ReactNode }) {
  const { pos, origin } = trip, end = at(site);
  // The road from the crusher. A truck that is on another road (or has no crusher) gets its own road from where it is.
  const found = useRoad(given === undefined ? origin?.pos ?? null : null, end);
  const main = given === undefined ? found : given;
  const [anchor, setAnchor] = useState<LatLng | null>(null);
  const own = useRoad(anchor, end);
  const straight = (a: LatLng): Road => ({ route: [a, end!], km: haversineKm(a, end!) * 1.3 });
  const mainRoad = main === "failed" && origin && end ? straight(origin.pos) : main === "failed" ? null : main;
  const ownRoad = own === "failed" && anchor && end ? straight(anchor) : own === "failed" ? null : own;
  const waitMain = !!origin && !!end && !main;
  const onMain = !!pos && !!mainRoad && (main === "failed" || alongRoute(mainRoad.route, pos).offKm < OFF_ROUTE_KM);
  const needOwn = !!pos && !!end && !waitMain && !onMain;
  const offOwn = !!pos && !!anchor && haversineKm(pos, anchor) > OFF_ROUTE_KM && !!ownRoad && own !== "failed" && alongRoute(ownRoad.route, pos).offKm > OFF_ROUTE_KM;
  if (needOwn && (!anchor || offOwn)) setAnchor(pos);

  const active = onMain ? mainRoad : needOwn ? ownRoad : mainRoad;
  const leg = active && pos ? alongRoute(active.route, pos) : null;
  const leftKm = active && leg && leg.totalKm > 0 ? (leg.leftKm / leg.totalKm) * active.km : null;
  const reached = !!pos && !!end && haversineKm(pos, end) < AT_SITE_KM;
  const totalKm = origin ? mainRoad?.km ?? null : null, fuelKm = totalKm ?? leftKm;
  const path = trip.path, n = path?.length ?? 0;
  const facing = trip.heading ?? (path && n > 1 ? bearing(path[n - 2], path[n - 1]) : null);
  const atCrusher = trip.queueing !== null && !!origin;
  const state = !pos ? "No GPS yet" : !trip.online ? "Offline" : atCrusher ? `At ${crusherLabel(origin.name)}` : reached ? "Reached Site" : trip.halted ? "Halted" : "On Road";

  const values: [string, string, string?][] = [
    ["Status", state, atCrusher ? `${shortDuration(trip.queueing!)} in queue` : undefined],
    ["Speed", trip.speed === null ? "–" : `${Math.round(trip.speed)} km/h`],
    ["Direction", facing === null || !trip.online ? "–" : COMPASS[Math.round(facing / 45) % 8]],
    ["Distance to Site", reached ? "Reached" : leftKm === null ? "–" : `${n1(leftKm)} km`, totalKm === null ? undefined : `${n1(totalKm)} km crusher to site`],
    ["Time to Site", reached ? "Reached" : leftKm === null || !trip.online ? "–" : shortDuration((leftKm / AVG_KMPH) * 3600)],
    ["Travelled", `${n1(trip.drivenKm)} km`],
    ["Left Crusher At", !atCrusher && origin?.leftAt ? fmtClock(origin.leftAt) : "–"],
    ["Fuel Required", fuelKm === null ? "–" : `${n1(fuelKm / vehicle.mileage_kmpl)} L`, "estimate for the trip"],
    // Filled in once a tracking device with these sensors is fitted in the truck.
    ["Fuel Level", "–", "no device fitted"],
    ["Engine", "–", "no device fitted"],
  ];
  const tone = state === "Halted" ? "text-crit" : state === "On Road" || state === "Reached Site" ? "text-ok" : atCrusher ? "text-warn" : "text-muted";
  const approximate = active && ((onMain && main === "failed") || (!onMain && own === "failed"));
  return (
    <section aria-label={`Live tracking of ${vehicle.plate}`}>
      <dl className="mb-2 grid grid-cols-2 gap-px overflow-hidden rounded-sm border border-line bg-line sm:grid-cols-5">
        {values.map(([label, value, small], i) => (
          <div key={label} className="min-w-0 bg-card px-3 py-2"><dt className="truncate text-xs text-muted">{label}</dt>
            <dd className={`truncate text-lg leading-snug font-semibold tabular-nums ${i ? "font-mono" : tone}`} title={value}>{value}</dd>{small && <dd className="truncate text-xs text-muted">{small}</dd>}</div>
        ))}
      </dl>
      <RouteMap route={active?.route ?? null} real={!approximate} crusher={origin ? { name: crusherLabel(origin.name), pos: origin.pos } : null} site={site && end ? { name: site.name, pos: end } : null}
        crushers={crushers} truck={pos} trail={trip.path} heading={trip.heading} halted={trip.halted} label={vehicle.plate} />
      {(note || approximate || children) && <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted"><p className="mr-auto">{[note, approximate && "The road couldn't be loaded, so the dashed line is approximate."].filter(Boolean).join(" ")}</p>{children}</div>}
    </section>
  );
}

// ------------------------------------------------------ demo workspace only
type Sim = { playing: boolean; km: number; queue: number; haltedAt: number | null; speed: number; outAt: number | null };
const START: Sim = { playing: true, km: 0, queue: 0, haltedAt: null, speed: 0, outAt: null };
const QUEUE_SECONDS = 180;

/** Live Demo has no driver's phone, so a sample truck drives the real road from the nearest crusher. */
function DemoTruck({ onConnect, ...props }: Props & { site: Site; onConnect: () => void }) {
  const { site, crushers, now, vehicle } = props;
  const { haltMs } = thresholds(true);
  const end = at(site)!;
  const start = at({ lat: site.crusher_lat, lng: site.crusher_lng });
  const from = [...crushers].sort((a, b) => haversineKm([a.lat, a.lng], start ?? end) - haversineKm([b.lat, b.lng], start ?? end))[0];
  const origin: LatLng = from ? [from.lat, from.lng] : start ?? [end[0] - 0.06, end[1] + 0.05];
  const road = useRoad(origin, end);
  const route = road && road !== "failed" ? road.route : site.route && site.route.length > 1 ? site.route : [origin, end];
  const totalKm = road && road !== "failed" ? road.km : alongRoute(route, end).totalKm * 1.15;
  const [sim, setSim] = useState<Sim>(START);
  const arrived = sim.km >= totalKm, moving = sim.playing && !arrived;
  useEffect(() => {
    if (!moving) return;
    let last = Date.now();
    const t = setInterval(() => {
      const n = Date.now(), dt = ((n - last) / 1000) * TIME_LAPSE;
      last = n;
      setSim((s) => {
        if (s.haltedAt) return s;
        if (s.queue < QUEUE_SECONDS) return { ...s, queue: Math.min(QUEUE_SECONDS, s.queue + dt) };
        const speed = AVG_KMPH + 8 * Math.sin(s.km * 1.7), km = Math.min(totalKm, s.km + (speed * dt) / 3600);
        return { ...s, km, speed: km >= totalKm ? 0 : speed, outAt: s.outAt ?? n };
      });
    }, 200);
    return () => clearInterval(t);
  }, [moving, totalKm]);
  const done = sim.km / totalKm, queueing = sim.queue < QUEUE_SECONDS;
  const trip: Trip = {
    pos: pointAlong(route, done), online: true, halted: !!sim.haltedAt, speed: moving && !sim.haltedAt && !queueing ? sim.speed : 0, queueing: queueing ? sim.queue : null, drivenKm: sim.km,
    heading: bearing(pointAlong(route, Math.max(0, done - 0.004)), pointAlong(route, Math.min(1, done + 0.004))),
    origin: { name: from?.name ?? site.crusher_name, pos: origin, leftAt: sim.outAt },
  };
  const halt = () => setSim((s) => (s.haltedAt ? { ...s, haltedAt: null } : { ...s, haltedAt: Date.now(), speed: 0, playing: true, queue: QUEUE_SECONDS, outAt: s.outAt ?? Date.now() }));
  return (
    <>
      {sim.haltedAt && now - sim.haltedAt >= haltMs && <Banner tone="critical" action={<Button small onClick={halt}>Resume truck</Button>}><b>Halt Alert.</b> {vehicle.plate} has been stopped for {shortDuration((now - sim.haltedAt) / 1000)}. In the demo this shows after 10 seconds, normally after 10 minutes.</Banner>}
      <Screen {...props} trip={trip} road={{ route, km: totalKm }} note={`Sample trip at ${TIME_LAPSE}× speed.`}>
        <Button small onClick={() => setSim((s) => (arrived ? START : { ...s, playing: !s.playing, haltedAt: null }))}>{moving ? <><Pause size={16} /> Pause</> : <><Play size={16} /> {arrived ? "Play again" : "Play"}</>}</Button>
        <Button small onClick={halt} disabled={arrived}><Hand size={16} /> {sim.haltedAt ? "Resume truck" : "Stop truck"}</Button>
        <Button small onClick={onConnect}><Smartphone size={16} /> Connect phone GPS</Button>
      </Screen>
    </>
  );
}
