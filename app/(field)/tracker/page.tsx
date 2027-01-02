"use client";
import { useEffect, useRef, useState } from "react";
import { Navigation, Square } from "lucide-react";
import { api, q, useData, useNow } from "@/components/hooks";
import { Badge, Banner, Button, Card, Empty, Field, Plate, Select, Waiting } from "@/components/ui";
import { haversineKm } from "@/lib/domain";
import { shortDuration } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { Vehicle } from "@/lib/types";

const PING_MS = 2000;
type Fix = { lat: number; lng: number; accuracy: number; speedKmh: number; at: number };

export default function TrackerPage() {
  const now = useNow();
  const { data: vehicles, error, reload } = useData("tracker", () => q<Vehicle[]>(db().from("vehicles").select("*").order("plate")));
  const [choice, setChoice] = useState(() => (typeof window === "undefined" ? "" : localStorage.getItem("lunar-tracker-vehicle") ?? ""));
  const [since, setSince] = useState<number | null>(null);
  const [fix, setFix] = useState<Fix | null>(null);
  const [sent, setSent] = useState({ count: 0, at: 0 });
  const [problem, setProblem] = useState("");
  const latest = useRef<Fix | null>(null);
  const vehicle = vehicles?.find((v) => v.id === choice) ?? vehicles?.[0];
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
        if (!stopped) { setSent((s) => ({ count: s.count + 1, at: Date.now() })); setProblem(""); }
      } catch (e) { if (!stopped) setProblem(`Position not sent: ${(e as Error).message}. Trying again.`); } finally { sending = false; }
    };
    const first = setTimeout(ping, 1200);
    const timer = setInterval(ping, PING_MS);
    return () => { stopped = true; clearTimeout(first); clearInterval(timer); navigator.geolocation.clearWatch(watch); document.removeEventListener("visibilitychange", keepAwake); void lock?.release(); latest.current = null; };
  }, [since, vehicleId]);

  if (!vehicles) return <Waiting error={error} retry={reload} />;
  if (!vehicle) return <Empty>Add this truck under Vehicle Details first.</Empty>;
  const speed = fix ? Math.round(now - fix.at > 15_000 ? 0 : fix.speedKmh) : null;
  const late = !!sent.at && now - sent.at > 12_000;
  const [tone, state] = !since ? (["unknown", "GPS is off"] as const) : !fix ? (["warning", "Finding GPS"] as const) : !sent.count ? (["warning", "Connecting"] as const) : late ? (["critical", "Not sending"] as const) : (["ok", "Live"] as const);
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3"><h1 className="text-3xl">GPS Tracker</h1><Badge tone={tone}>{state}</Badge></div>
      {since ? <div className="text-center"><Plate big>{vehicle.plate}</Plate></div>
        : <Field label="Vehicle"><Select value={vehicleId} className="min-h-14 font-mono text-lg" onChange={(e) => { setChoice(e.target.value); localStorage.setItem("lunar-tracker-vehicle", e.target.value); }} options={vehicles.map((v) => ({ value: v.id, label: v.plate }))} /></Field>}
      {since && <Card className="text-center">
        <p className="font-mono text-8xl leading-none font-semibold tabular-nums">{speed ?? "–"}</p>
        <p className="mt-1 text-muted">km/h</p>
        <dl className="mt-5 grid grid-cols-3 gap-2 border-t border-line pt-4">
          <div><dt className="text-sm text-muted">Pings sent</dt><dd className="font-mono text-2xl font-semibold tabular-nums">{sent.count}</dd></div>
          <div><dt className="text-sm text-muted">Accuracy</dt><dd className="font-mono text-2xl font-semibold tabular-nums">{fix ? `${Math.round(fix.accuracy)} m` : "–"}</dd></div>
          <div><dt className="text-sm text-muted">Time</dt><dd className="font-mono text-2xl font-semibold tabular-nums">{shortDuration(Math.max(0, now - since) / 1000)}</dd></div>
        </dl>
      </Card>}
      {problem && <Banner tone="warning">{problem}</Banner>}
      {since ? <Button kind="danger" className="min-h-20 w-full text-xl" onClick={() => setSince(null)}><Square size={22} /> Stop GPS</Button>
        : <Button kind="primary" className="min-h-20 w-full text-xl" onClick={() => {
          if (!window.isSecureContext || !navigator.geolocation) return setProblem("GPS works only on https (or localhost). Open the https address of this app.");
          setProblem(""); setSent({ count: 0, at: 0 }); setFix(null); setSince(Date.now());
        }}><Navigation size={22} /> Start Live GPS</Button>}
      <p className="text-sm text-muted">Start before you ride, then put the phone in a holder with this page open and the screen on. The position goes to the map under Vehicle Details every 2 seconds.</p>
    </div>
  );
}
