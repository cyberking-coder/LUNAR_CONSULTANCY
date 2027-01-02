"use client";
import { useState, useSyncExternalStore } from "react";
import { GpsScreen } from "@/components/gps-screen";
import { api, q, qWrite, useData } from "@/components/hooks";
import { Button, Empty, Field, Plate, Select, Waiting } from "@/components/ui";
import { gpsBlocked, useGps } from "@/components/use-gps";
import { db } from "@/lib/supabase/client";
import type { Vehicle } from "@/lib/types";

const never = () => () => {};
/** This phone's own ID. It is paired with one truck the first time GPS is started. */
function deviceId() {
  let id = localStorage.getItem("lunar-device");
  if (!id) { id = `PHONE-${Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase()}`; localStorage.setItem("lunar-device", id); }
  return id;
}

export default function TrackerPage() {
  const { data: vehicles, error, reload } = useData("tracker", () => q<Vehicle[]>(db().from("vehicles").select("*").order("plate")));
  const device = useSyncExternalStore(never, deviceId, () => "");
  const [choice, setChoice] = useState("");
  const [changing, setChanging] = useState(false);
  const [on, setOn] = useState(false);
  const paired = vehicles?.find((v) => !!device && v.tracker_device_id === device);
  const vehicle = vehicles?.find((v) => v.id === choice) ?? paired ?? vehicles?.[0];
  const gps = useGps(on, (p) => api("/api/tracking/ping", "POST", { vehicleId: vehicle?.id, ...p }));

  if (!vehicles) return <Waiting error={error} retry={reload} />;
  if (!vehicle) return <Empty>Add this truck under Vehicle Details first.</Empty>;
  async function begin(v: Vehicle) {
    const blocked = gpsBlocked();
    if (blocked) return gps.setProblem(blocked);
    if (v.tracker_device_id !== device) {
      if (v.tracker_device_id && !window.confirm(`${v.plate} is paired with another device. Use this phone instead?`)) return;
      try {
        if (paired) await qWrite(db().from("vehicles").update({ tracker_device_id: "" }).eq("id", paired.id).select("id"));
        await qWrite(db().from("vehicles").update({ tracker_device_id: device }).eq("id", v.id).select("id"));
        await reload();
      } catch (e) { return gps.setProblem((e as Error).message); }
    }
    setChoice(v.id); setChanging(false); gps.setProblem(""); setOn(true);
  }
  return <GpsScreen on={on} {...gps} onStart={() => void begin(vehicle)} onStop={() => setOn(false)}
    truck={on || (paired && !changing) ? <div className="text-center"><Plate big>{vehicle.plate}</Plate>{!on && <Button small kind="quiet" className="mx-auto mt-2 flex" onClick={() => setChanging(true)}>Change truck</Button>}</div>
      : <Field label="Vehicle"><Select value={vehicle.id} className="min-h-14 font-mono text-lg" onChange={(e) => setChoice(e.target.value)} options={vehicles.map((v) => ({ value: v.id, label: v.plate }))} /></Field>} />;
}
