"use client";
import { useEffect, useRef, useState } from "react";
import { Camera, ImageUp, RefreshCw, Send } from "lucide-react";
import { api, ApiError, q, useData } from "@/components/hooks";
import { useMaterials } from "@/components/materials";
import { useDemoMode, useToast } from "@/components/providers";
import { Banner, Button, Card, Field, Input, NumberInput, Plate, Select, Waiting } from "@/components/ui";
import { normalizePlate } from "@/lib/domain";
import { n1 } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { Site, Vehicle } from "@/lib/types";

const MAX_SIDE = 1280;
function toJpeg(src: CanvasImageSource, w: number, h: number): string {
  const s = Math.min(1, MAX_SIDE / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.round(w * s); c.height = Math.round(h * s);
  c.getContext("2d")!.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.82);
}

/** Take one photo and confirm the plate by hand. */
export function ManualGate() {
  const { supply } = useMaterials();
  const toast = useToast();
  const [demo] = useDemoMode();
  const video = useRef<HTMLVideoElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [camError, setCamError] = useState("");
  const [photo, setPhoto] = useState("");
  const [plate, setPlate] = useState("");
  const [material, setMaterial] = useState("");
  const [brass, setBrass] = useState("");
  const [siteId, setSiteId] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ challanNo: string; plateNumber: string; brass: number; material: string } | null>(null);
  const { data, error, reload } = useData("gate-camera", async () => {
    const [sites, vehicles] = await Promise.all([q<Site[]>(db().from("sites").select("*").eq("status", "Active").order("created_at")), q<Vehicle[]>(db().from("vehicles").select("*").order("created_at"))]);
    return { sites, vehicles };
  });
  useEffect(() => { if (video.current) video.current.srcObject = stream; }, [stream, photo, data]);
  useEffect(() => () => { stream?.getTracks().forEach((t) => t.stop()); }, [stream]);

  async function start() {
    setCamError("");
    if (!navigator.mediaDevices) return setCamError("Live camera needs https. Use “Take or choose a photo” instead, or open the https address.");
    try { setStream(await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 } } })); }
    catch { setCamError("Camera access was blocked or no camera was found. Allow it in the browser's site settings, or choose a photo."); }
  }
  function capture() {
    const v = video.current;
    if (!v?.videoWidth) return toast("The camera is still starting. Try again in a second.", "error");
    setPhoto(toJpeg(v, v.videoWidth, v.videoHeight)); setDone(null);
  }
  async function pick(file?: File) {
    if (!file) return;
    try { const b = await createImageBitmap(file); setPhoto(toJpeg(b, b.width, b.height)); setDone(null); } catch { toast("That file isn't a photo this browser can read.", "error"); }
  }
  if (!data) return <Waiting error={error} retry={reload} />;
  const normal = normalizePlate(plate);
  const vehicle = data.vehicles.find((v) => v.plate === normal);
  const site = siteId || data.sites[0]?.id;

  return (
    <div className="space-y-4">
      {done && <Banner tone="ok"><b>{done.challanNo} saved.</b> {done.plateNumber}, {n1(done.brass)} brass of {done.material}.</Banner>}
      <div className="relative aspect-[4/3] overflow-hidden rounded-xl bg-[#17191c] text-white">
        {/* eslint-disable-next-line @next/next/no-img-element -- local data URL */}
        {photo ? <img src={photo} alt="Captured truck" className="size-full object-contain" /> : stream ? <video ref={video} autoPlay playsInline muted className="size-full object-cover" />
          : <div className="grid size-full place-items-center p-6 text-center"><button onClick={start} className="inline-flex min-h-12 items-center gap-2 rounded-lg bg-accent px-5 font-semibold text-[#17191c]"><Camera size={20} /> Start camera</button></div>}
      </div>
      {camError && <p role="alert" className="text-sm text-crit">{camError}</p>}
      <div className="flex gap-2">
        {photo ? <Button className="flex-1" onClick={() => setPhoto("")}><RefreshCw size={18} /> Retake</Button> : stream && <Button kind="primary" className="flex-1" onClick={capture}><Camera size={18} /> Capture</Button>}
        {!photo && <label className="inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border border-line bg-card px-3 text-center font-medium focus-within:outline-2 focus-within:outline-accent"><ImageUp size={18} className="shrink-0" /> Take or choose a photo<input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} /></label>}
      </div>
      <Card>
        {!data.sites.length ? <p className="text-muted">There is no active site to record this truck against.</p> : (
          <form className="space-y-4" onSubmit={async (e) => {
            e.preventDefault(); setBusy(true); setDone(null);
            try {
              const r = await api<{ challanNo: string; plateNumber: string; brass: number; material: string; warnings: string[] }>("/api/anpr/scan", "POST", { plateNumber: plate, materialType: material || undefined, brass: vehicle ? undefined : Number(brass) || undefined, siteId: site, source: "gate-camera", snapshotBase64: photo || undefined, demoMode: demo });
              setDone(r); setPhoto(""); setPlate(""); setMaterial(""); setBrass("");
              r.warnings.forEach((w) => toast(w, "error"));
              window.scrollTo({ top: 0, behavior: "smooth" });
            } catch (err) { toast(err instanceof ApiError && err.code === "UNKNOWN_VEHICLE" ? "This truck isn't registered. Enter its load in brass." : (err as Error).message, "error"); } finally { setBusy(false); }
          }}>
            <div><p className="mb-2 text-sm font-medium">Confirm the number plate</p><div className="flex flex-wrap gap-2">{data.vehicles.slice(0, 12).map((v) => <button type="button" key={v.id} aria-pressed={v.plate === normal} onClick={() => { setPlate(v.plate); setMaterial(""); }} className={`min-h-11 rounded p-1 ${v.plate === normal ? "bg-ink/15 ring-2 ring-ink" : ""}`}><Plate>{v.plate}</Plate></button>)}</div></div>
            <Field label="Or type it" hint={plate && !normal ? "Enter a full plate, for example MH 12 CT 0705" : undefined}><Input value={plate} onChange={(e) => setPlate(e.target.value)} required autoCapitalize="characters" autoComplete="off" spellCheck={false} /></Field>
            {normal && !vehicle && <Field label="Load (brass)" hint="Not in Vehicle Master, so its capacity isn't known."><NumberInput required min={0.1} max={50} value={brass} onChange={(e) => setBrass(e.target.value)} /></Field>}
            <Field label="Material"><Select value={material} onChange={(e) => setMaterial(e.target.value)} options={[{ value: "", label: vehicle ? `${vehicle.default_material} (vehicle default)` : "Vehicle default" }, ...supply.map((m) => ({ value: m, label: m }))]} /></Field>
            <Field label="Site"><Select value={site} onChange={(e) => setSiteId(e.target.value)} options={data.sites.map((s) => ({ value: s.id, label: s.name }))} /></Field>
            <Button type="submit" kind="primary" busy={busy} disabled={!normal} className="w-full"><Send size={18} /> {busy ? "Saving…" : photo ? "Submit truck and photo" : "Submit without photo"}</Button>
          </form>
        )}
      </Card>
    </div>
  );
}
