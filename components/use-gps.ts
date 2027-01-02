"use client";
import { useEffect, useRef, useState } from "react";
import { haversineKm } from "@/lib/domain";
import { ApiError } from "./hooks";

const PING_MS = 2000;
export type Fix = { lat: number; lng: number; accuracy: number; speedKmh: number; at: number };
export type Position = { lat: number; lng: number; accuracy: number; speedKmh: number };

/** While `on`, reads this phone's GPS, keeps the screen awake and sends the position every 2 seconds. */
export function useGps(on: boolean, send: (p: Position) => Promise<unknown>, onRefused?: () => void) {
  const [fix, setFix] = useState<Fix | null>(null);
  const [sentAt, setSentAt] = useState(0);
  const [problem, setProblem] = useState("");
  const latest = useRef<Fix | null>(null);
  const calls = useRef({ send, onRefused });
  useEffect(() => { calls.current = { send, onRefused }; });
  useEffect(() => {
    if (!on) return;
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
        await calls.current.send({ lat: f.lat, lng: f.lng, accuracy: f.accuracy, speedKmh: Date.now() - f.at > 15_000 ? 0 : f.speedKmh });
        if (!stopped) { setSentAt(Date.now()); setProblem(""); }
      } catch (e) {
        if (stopped) return;
        if (e instanceof ApiError && e.status === 410) { calls.current.onRefused?.(); return; }
        setProblem(`Position not sent: ${(e as Error).message}. Trying again.`);
      } finally { sending = false; }
    };
    const first = setTimeout(ping, 1200);
    const timer = setInterval(ping, PING_MS);
    return () => { stopped = true; clearTimeout(first); clearInterval(timer); navigator.geolocation.clearWatch(watch); document.removeEventListener("visibilitychange", keepAwake); void lock?.release(); latest.current = null; setFix(null); setSentAt(0); };
  }, [on]);
  return { fix, sentAt, problem, setProblem };
}

/** Why GPS can't start here, or "" when it can. */
export const gpsBlocked = () => (!window.isSecureContext || !navigator.geolocation ? "GPS works only on an https address (or localhost). Open the https address of this app." : "");
