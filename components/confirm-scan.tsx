"use client";
import { useState } from "react";
import { FileCheck2, RefreshCw } from "lucide-react";
import { normalizePlate } from "@/lib/domain";
import { fmtTime, n1 } from "@/lib/format";
import type { Site, Vehicle } from "@/lib/types";
import { api } from "./hooks";
import { useMaterials } from "./materials";
import { useDemoMode, useToast } from "./providers";
import { Banner, Button, Card, Field, Input, NumberInput, Select } from "./ui";

export type Capture = { photo: string; plate: string; confidence: number | null; material: string; bookedAt: number };
export type Saved = { loadId: string; challanNo: string; plateNumber: string; material: string; brass: number; warnings: string[] };

/** Check what the camera read in one captured picture, correct it if needed, and make the challan. */
export function ConfirmScan({ capture, site, vehicles, onClose }: { capture: Capture; site: Site; vehicles: Vehicle[]; onClose: (saved?: Saved) => void }) {
  const toast = useToast();
  const [demo] = useDemoMode();
  const { supply } = useMaterials();
  const [plate, setPlate] = useState(capture.plate);
  const [material, setMaterial] = useState(capture.material);
  const [brass, setBrass] = useState("");
  const [openedAt] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const normal = normalizePlate(plate);
  const vehicle = vehicles.find((v) => v.plate === normal);
  return (
    <Card>
      {/* eslint-disable-next-line @next/next/no-img-element -- picture just taken */}
      <img src={capture.photo} alt="Captured truck" className="mb-4 max-h-72 w-full rounded-sm bg-black object-contain" />
      <div className="mb-4">{capture.plate
        ? <Banner tone="ok">Read <b className="font-mono">{capture.plate}</b> with {Math.round((capture.confidence ?? 0) * 100)}% match.</Banner>
        : <Banner tone="warning">No plate could be read. Move closer and retake it, or type the plate.</Banner>}</div>
      {capture.bookedAt > openedAt - 3_600_000 && <div className="mb-4"><Banner tone="warning">This truck was already booked at {fmtTime(capture.bookedAt)}. Create another challan only if it has come back with a new load.</Banner></div>}
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true);
        try {
          const r = await api<Saved>("/api/anpr/scan", "POST", {
            plateNumber: plate, materialType: material || undefined, brass: vehicle ? undefined : Number(brass) || undefined, siteId: site.id, cameraId: site.camera_id ?? undefined,
            // A corrected plate is no longer the camera's reading.
            confidence: capture.plate && normal === capture.plate ? Math.min(1, capture.confidence ?? 0) : undefined,
            source: "gate-camera", snapshotBase64: capture.photo, demoMode: demo,
          });
          toast(`${r.challanNo} saved for ${site.name}`);
          r.warnings.forEach((w) => toast(w, "error"));
          onClose(r);
        } catch (err) { toast((err as Error).message, "error"); setBusy(false); }
      }}>
        <Field label="Number plate" hint={plate && !normal ? "Enter a full plate, for example MH 12 CT 0705" : undefined}><Input value={plate} onChange={(e) => setPlate(e.target.value)} required autoCapitalize="characters" autoComplete="off" spellCheck={false} className="font-mono" /></Field>
        {vehicle || !normal ? <Field label="Capacity"><Input readOnly value={vehicle ? `${n1(vehicle.capacity_brass)} brass` : ""} className="font-mono" /></Field>
          : <Field label="Load (brass)" hint="This truck isn't in Vehicle Details."><NumberInput required min={0.1} max={50} value={brass} onChange={(e) => setBrass(e.target.value)} /></Field>}
        <Field label="Material" wide><Select value={material} onChange={(e) => setMaterial(e.target.value)} options={[{ value: "", label: vehicle ? `${vehicle.default_material} (usual material)` : "First in the list" }, ...supply.map((m) => ({ value: m, label: m }))]} /></Field>
        <p className="text-sm text-muted sm:col-span-2">Site: {site.name}{site.camera_id && `, camera ${site.camera_id}`}</p>
        <div className="flex flex-wrap gap-2 sm:col-span-2"><Button type="submit" kind="primary" busy={busy} disabled={!normal} className="flex-1"><FileCheck2 size={18} /> {busy ? "Saving…" : "Create challan"}</Button><Button onClick={() => onClose()}><RefreshCw size={17} /> Retake</Button></div>
      </form>
    </Card>
  );
}
