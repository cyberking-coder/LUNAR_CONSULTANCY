"use client";
import { useState } from "react";
import { areaToBrass, m3ToBrass, pitVolumeM3, siteRoute } from "@/lib/domain";
import { n1 } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { Client, Site } from "@/lib/types";
import { q, qWrite } from "./hooks";
import { Field, Form, Input, NumberInput, Select } from "./ui";

const round = (v: number) => Math.round(v * 10) / 10;

export function SiteForm({ site, clients, onSaved }: { site?: Site; clients: Client[]; onSaved: () => void }) {
  const [area, setArea] = useState(String(site?.area_sqft ?? ""));
  const [thick, setThick] = useState(String(site?.layer_thickness_in ?? 6));
  const [manual, setManual] = useState(site?.target_is_manual ?? false);
  const [target, setTarget] = useState(String(site?.target_brass ?? ""));
  const [pit, setPit] = useState({ l: String(site?.exc_length_m ?? ""), b: String(site?.exc_breadth_m ?? ""), d: String(site?.exc_depth_m ?? "") });
  const auto = round(areaToBrass(Number(area), Number(thick)));
  const volume = pitVolumeM3({ exc_length_m: Number(pit.l), exc_breadth_m: Number(pit.b), exc_depth_m: Number(pit.d) });

  return (
    <Form submit={site ? "Save changes" : "Create site"} onSubmit={async (f) => {
      const s = (k: string) => String(f.get(k) ?? "").trim();
      const num = (k: string) => (s(k) === "" ? null : Number(s(k)));
      const row: Record<string, unknown> = {
        name: s("name"), client_id: s("client_id") || null, location: s("location"), status: s("status"),
        area_sqft: Number(area) || 0, layer_thickness_in: Number(thick) || 0,
        target_brass: manual ? Number(target) || 0 : auto, target_is_manual: manual,
        exc_length_m: Number(pit.l) || 0, exc_breadth_m: Number(pit.b) || 0, exc_depth_m: Number(pit.d) || 0, exc_target_date: s("exc_target_date") || null,
        crusher_name: s("crusher_name") || "Crusher", crusher_lat: num("crusher_lat"), crusher_lng: num("crusher_lng"), lat: num("lat"), lng: num("lng"),
        distance_km: num("distance_km") ?? 0,
      };
      // The gate camera ID is what links a scan to this site, so it is never left empty.
      const stream = s("camera_stream_url");
      if (stream && !/^(https?|rtsp):\/\/\S+$/i.test(stream)) throw new Error("The camera stream address must start with http://, https:// or rtsp://");
      row.camera_id = s("camera_id") || (site ? `${site.code}-GATE` : null);
      row.camera_stream_url = stream;
      // A saved route drawn between old points is wrong once either end moves.
      if (site && (["lat", "lng", "crusher_lat", "crusher_lng"] as const).some((k) => row[k] !== site[k])) row.route = null;
      try {
        if (site) await qWrite(db().from("sites").update(row).eq("id", site.id).select("id"));
        else await q(db().from("sites").insert(row));
      } catch (e) { throw /already exists/.test((e as Error).message) ? new Error("Another site already uses that camera ID.") : e; }
      onSaved();
    }}>
      <Field label="Site name" wide><Input name="name" required defaultValue={site?.name} /></Field>
      <Field label="Client"><Select name="client_id" defaultValue={site?.client_id ?? ""} options={[{ value: "", label: "No client yet" }, ...clients.map((c) => ({ value: c.id, label: c.name }))]} /></Field>
      <Field label="Status"><Select name="status" defaultValue={site?.status ?? "Active"} options={["Active", "On Hold", "Completed"]} /></Field>
      <Field label="Location" wide><Input name="location" defaultValue={site?.location} /></Field>

      <h3 className="text-lg sm:col-span-2">Gate camera</h3>
      <Field label="Camera ID" wide hint="Every truck this camera reads is booked to this site. Leave empty to get one automatically."><Input name="camera_id" maxLength={60} defaultValue={site?.camera_id ?? ""} placeholder="GATE-A" spellCheck={false} className="font-mono" /></Field>
      <Field label="Camera stream address" wide hint="CCTV or phone camera app. IP Webcam on Android uses http://phone-ip:8080/video"><Input name="camera_stream_url" defaultValue={site?.camera_stream_url} placeholder="http://192.168.1.20:8080/video" inputMode="url" spellCheck={false} className="font-mono" /></Field>

      <h3 className="text-lg sm:col-span-2">Material target</h3>
      <Field label="Site area (sq ft)"><NumberInput value={area} onChange={(e) => setArea(e.target.value)} /></Field>
      <Field label="Layer thickness (inches)"><NumberInput value={thick} onChange={(e) => setThick(e.target.value)} /></Field>
      <Field label="Target (brass)" wide hint={manual ? `Entered by hand. The area works out to ${n1(auto)} brass.` : "Area × thickness ÷ 100 cu ft. Type a number to set it by hand."}>
        <NumberInput value={manual ? target : String(auto)} onChange={(e) => { setManual(true); setTarget(e.target.value); }} />
      </Field>
      {manual && <button type="button" onClick={() => setManual(false)} className="justify-self-start text-sm font-medium underline sm:col-span-2">Use the calculated target</button>}

      <h3 className="text-lg sm:col-span-2">Excavation pit</h3>
      <div className="grid grid-cols-3 gap-3 sm:col-span-2">
        <Field label="Length (m)"><NumberInput value={pit.l} onChange={(e) => setPit({ ...pit, l: e.target.value })} /></Field>
        <Field label="Breadth (m)"><NumberInput value={pit.b} onChange={(e) => setPit({ ...pit, b: e.target.value })} /></Field>
        <Field label="Depth (m)"><NumberInput value={pit.d} onChange={(e) => setPit({ ...pit, d: e.target.value })} /></Field>
      </div>
      <p className="text-sm text-muted sm:col-span-2">Total volume: {n1(volume)} m³ = {n1(m3ToBrass(volume))} brass</p>
      <Field label="Finish excavation by" wide><Input type="date" name="exc_target_date" defaultValue={site?.exc_target_date ?? ""} /></Field>

      <h3 className="text-lg sm:col-span-2">Haul route</h3>
      <Field label="Crusher name"><Input name="crusher_name" defaultValue={site?.crusher_name} /></Field>
      <Field label="Road distance (km)"><NumberInput name="distance_km" defaultValue={site?.distance_km} /></Field>
      <Field label="Crusher latitude"><NumberInput name="crusher_lat" min={-90} max={90} defaultValue={site?.crusher_lat ?? ""} /></Field>
      <Field label="Crusher longitude"><NumberInput name="crusher_lng" min={-180} max={180} defaultValue={site?.crusher_lng ?? ""} /></Field>
      <Field label="Site latitude"><NumberInput name="lat" min={-90} max={90} defaultValue={site?.lat ?? ""} /></Field>
      <Field label="Site longitude"><NumberInput name="lng" min={-180} max={180} defaultValue={site?.lng ?? ""} /></Field>
      {site && !siteRoute(site) && <p className="text-sm text-muted sm:col-span-2">Add both sets of coordinates to show this site on the tracking map.</p>}
    </Form>
  );
}
