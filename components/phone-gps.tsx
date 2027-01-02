"use client";
import { useState } from "react";
import { GpsScreen } from "./gps-screen";
import { api } from "./hooks";
import { gpsBlocked, useGps } from "./use-gps";

export function PhoneGps({ token, truck }: { token: string; truck: React.ReactNode }) {
  const [on, setOn] = useState(false);
  const gps = useGps(on, (p) => api(`/api/gps/${token}`, "POST", p), () => window.location.reload());
  return <>
    <GpsScreen on={on} {...gps} truck={truck} onStop={() => setOn(false)} onStart={() => { const blocked = gpsBlocked(); gps.setProblem(blocked); if (!blocked) setOn(true); }} />
    <p className="mt-4 text-center text-sm text-muted">Keep this page open and the screen on while driving.</p>
  </>;
}
