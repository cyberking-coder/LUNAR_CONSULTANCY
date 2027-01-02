"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Navigation, Square } from "lucide-react";
import { api, q, qWrite, useData, useNow } from "@/components/hooks";
import { Banner, Button, Card, Empty, Field, Plate, Select, Waiting } from "@/components/ui";
import { haversineKm } from "@/lib/domain";
import { duration } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { Vehicle } from "@/lib/types";

const PING_MS = 2000;
const never = () => () => {};
/** This phone's own ID. It is paired with one truck the first time GPS is started. */
function deviceId() {
  let id = localStorage.getItem("lunar-device");
  if (!id) { id = `PHONE-${Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase()}`; localStorage.setItem("lunar-device", id); }
  return id;
}
type Fix = { lat: number; lng: number; accuracy: number; speedKmh: number; at: number };

export default function TrackerPage() {
  const now = useNow();
  const { data: vehicles, error, reload } = useData("tracker", () => q<Vehicle[]>(db().from("vehicles").select("*").order("plate")));
  const device = useSyncExternalStore(never, deviceId, () => "");
  const [choice, setChoice] = useState("");
  const [changing, setChanging] = useState(false);
  const [since, setSince] = useState<number | null>(null);
  const [fix, setFix] = useState<Fix | null>(null);
  const [sentAt, setSentAt] = useState(0);
  const [problem, setProblem] = useState("");
  const latest = useRef<Fix | null>(null);
  const paired = vehicles?.find((v) => !!device && v.tracker_device_id === device);
  const vehicle = vehicles?.find((v) => v.id === choice) ?? paired ?? vehicles?.[0];
  const vehicleId = vehicle?.id ?? "";

  useEffect(() => {
    if (!since) return;
    let lock: WakeLockSentinel | undefined;
    let stopped = false, sending = false;
    const keepAwake = async () => { try { if (!document.hidden) { lock = await navigator.wakeLock?.request("screen"); if (stopped) void lock?.release(); } } catch { /* optional */ } };
    void keepAwake();
    document.addEventListener("visibilitychange", keepAwake);
    const watch = navigator.geolocation.watchPosition((p) => {
      const prev = latest.current;
      let speed = p.coords.speed === null ? 0 : p.coords.speed * 3.6;
      // Some phones never report speed: work it out from the distance moved, ignoring GPS jitter.
      if (p.coords.speed === null && prev) {
        const km = haversineKm([prev.lat, prev.lng], [p.coords.latitude, p.coords.longitude]);
        const h = (p.timestamp - prev.at) / 3_600_000;
        if (h > 0 && km * 1000 > Math.max(8, p.coords.accuracy / 2)) speed = Math.min(120, km / h);
      }
      const f = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, speedKmh: speed, at: p.timestamp };
      latest.current = f; setFix(f); setProblem("");
    }, (e) => setProblem(e.code === e.PERMISSION_DENIED ? "Location is blocked. Allow it for this site in your browser settings, then start again." : "Waiting for a GPS signal. Move to open sky if this continues."),
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
    // Send on a timer: phones stop calling watchPosition while parked, and the halt alert needs to know.
    const ping = async () => {
      const f = latest.current;
      if (!f || sending) return;
      sending = true;
      try {
        await api("/api/tracking/ping", "POST", { vehicleId, lat: f.lat, lng: f.lng, accuracy: f.accuracy, speedKmh: Date.now() - f.at > 15_000 ? 0 : f.speedKmh });
        if (!stopped) { setSentAt(Date.now()); setProblem(""); }
      } catch (e) { if (!stopped) setProblem(`Position not sent: ${(e as Error).message}. Trying again.`); } finally { sending = false; }
    };
    const first = setTimeout(ping, 1200);
    const timer = setInterval(ping, PING_MS);
    return () => { stopped = true; clearTimeout(first); clearInterval(timer); navigator.geolocation.clearWatch(watch); document.removeEventListener("visibilitychange", keepAwake); void lock?.release(); latest.current = null; };
  }, [since, vehicleId]);

  if (!vehicles) return <Waiting error={error} retry={reload} />;
  if (!vehicle) return <Empty>Add this truck under Vehicle Details first.</Empty>;
  const speed = fix ? Math.round(now - fix.at > 15_000 ? 0 : fix.speedKmh) : null;
  const late = !!sentAt && now - sentAt > 12_000;
  const [tone, state] = !since ? ["text-muted", "Off"] : !fix ? ["text-warn", "Finding GPS"] : !sentAt ? ["text-warn", "Connecting"] : late ? ["text-crit", "Not sending"] : ["text-ok", "Live"];

  async function begin(v: Vehicle) {
    if (!window.isSecureContext || !navigator.geolocation) return setProblem("GPS works only on https (or localhost). Open the https address of this app.");
    if (v.tracker_device_id !== device) {
      if (v.tracker_device_id && !window.confirm(`${v.plate} is paired with another device. Use this phone instead?`)) return;
      try {
        if (paired) await qWrite(db().from("vehicles").update({ tracker_device_id: "" }).eq("id", paired.id).select("id"));
        await qWrite(db().from("vehicles").update({ tracker_device_id: device }).eq("id", v.id).select("id"));
        await reload();
      } catch (e) { return setProblem((e as Error).message); }
    }
    setChoice(v.id); setChanging(false);
    setProblem(""); setSentAt(0); setFix(null); setSince(Date.now());
  }
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3"><h1 className="text-3xl">GPS Tracker</h1>
        <span role="status" className={`inline-flex items-center gap-2 font-semibold ${tone}`}>{state}<span className={`size-2.5 rounded-full bg-current ${state === "Live" ? "animate-pulse" : ""}`} /></span></div>
      {since || (paired && !changing) ? <div className="text-center"><Plate big>{vehicle.plate}</Plate>{!since && <Button small kind="quiet" className="mx-auto mt-2 flex" onClick={() => setChanging(true)}>Change truck</Button>}</div>
        : <Field label="Vehicle"><Select value={vehicleId} className="min-h-14 font-mono text-lg" onChange={(e) => setChoice(e.target.value)} options={vehicles.map((v) => ({ value: v.id, label: v.plate }))} /></Field>}
      {since && <Card className="text-center">
        <p className="font-mono text-8xl leading-none font-semibold tabular-nums">{speed ?? "–"}</p>
        <p className="mt-1 text-muted">km/h</p>
        <div className="mt-5 border-t border-line pt-4"><p className="text-sm text-muted">Trip Duration</p><p role="timer" className="font-mono text-3xl font-semibold tabular-nums">{duration(Math.max(0, now - since) / 1000)}</p></div>
      </Card>}
      {problem && <Banner tone="warning">{problem}</Banner>}
      {since ? <Button kind="danger" className="min-h-20 w-full text-xl" onClick={() => setSince(null)}><Square size={22} /> Stop</Button>
        : <Button kind="primary" className="min-h-20 w-full text-xl" onClick={() => void begin(vehicle)}><Navigation size={22} /> Start</Button>}
    </div>
  );
}
