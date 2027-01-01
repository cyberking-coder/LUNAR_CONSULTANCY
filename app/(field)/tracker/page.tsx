"use client";
import { useEffect, useRef, useState } from "react";
import { MapPin, Square } from "lucide-react";
import { api, q, useData, useNow } from "@/components/hooks";
import { Badge, Banner, Button, Card, Field, Select, Stat, Waiting } from "@/components/ui";
import { haversineKm } from "@/lib/domain";
import { fmtTime, shortDuration } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { Vehicle } from "@/lib/types";

const PING_MS = 5000;
type Fix = { lat: number; lng: number; accuracy: number; speedKmh: number; at: number };

export default function TrackerPage() {
  const now = useNow();
  const { data: vehicles, error, reload } = useData("tracker", () => q<Vehicle[]>(db().from("vehicles").select("*").order("plate")));
  const [choice, setChoice] = useState("");
  const [since, setSince] = useState<number | null>(null);
  const [fix, setFix] = useState<Fix | null>(null);
  const [sent, setSent] = useState({ count: 0, at: 0 });
  const [problem, setProblem] = useState("");
  const latest = useRef<Fix | null>(null);
  const vehicleId = choice || vehicles?.[0]?.id || "";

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
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3"><h1 className="text-3xl">GPS Tracker</h1><Badge tone={since && sent.count ? "ok" : "unknown"}>{since ? (sent.count ? "Sending" : "Starting") : "Stopped"}</Badge></div>
      <Card>
        <Field label="Vehicle you are driving"><Select value={vehicleId} disabled={!!since} onChange={(e) => setChoice(e.target.value)} options={vehicles.map((v) => ({ value: v.id, label: v.plate }))} /></Field>
        {since ? <Button kind="danger" className="mt-4 min-h-16 w-full text-lg" onClick={() => setSince(null)}><Square size={20} /> Stop tracking</Button>
          : <Button kind="primary" disabled={!vehicleId} className="mt-4 min-h-16 w-full text-lg" onClick={() => {
            if (!window.isSecureContext || !navigator.geolocation) return setProblem("GPS works only on https (or localhost). Open the https address of this app.");
            setProblem(""); setSent({ count: 0, at: 0 }); setFix(null); setSince(Date.now());
          }}><MapPin size={20} /> Start tracking</Button>}
      </Card>
      {problem && <Banner tone="warning">{problem}</Banner>}
      {since && <dl className="grid grid-cols-2 gap-3 [&>div]:bg-card">
        <Stat label="Speed" value={fix ? `${Math.round(now - fix.at > 15_000 ? 0 : fix.speedKmh)} km/h` : "–"} />
        <Stat label="GPS accuracy" value={fix ? `${Math.round(fix.accuracy)} m` : "–"} />
        <Stat label="Position" value={<span className="text-lg">{fix ? `${fix.lat.toFixed(5)}, ${fix.lng.toFixed(5)}` : "–"}</span>} />
        <Stat label="Updates sent" value={sent.count} note={sent.at ? `last at ${fmtTime(sent.at)}` : undefined} />
        <Stat label="Tracking for" value={shortDuration((now - since) / 1000)} />
      </dl>}
      <p className="text-sm text-muted">Keep this page open with the screen on while driving. Your position is sent every 5 seconds and shown to the office. It stops when you select Stop tracking or close the page.</p>
    </div>
  );
}
