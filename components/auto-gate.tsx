"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Camera, CircleCheck, Eye, ScanLine, Square, TriangleAlert } from "lucide-react";
import { fmtTime, n1 } from "@/lib/format";
import { classify, squares, type Sample } from "@/lib/material-vision";
import { PlateReader, type PlateRead } from "@/lib/plate-reader";
import { db } from "@/lib/supabase/client";
import type { Site, Vehicle } from "@/lib/types";
import { api, ApiError, q, useData } from "./hooks";
import { useMaterials } from "./materials";
import { ConfirmScan, type Capture } from "./confirm-scan";
import { useDemoMode, useToast } from "./providers";
import { onPhone, useCamera, type CameraSource } from "./use-camera";
import { Badge, Banner, btnClass, Button, Card, Field, Plate, Select, Waiting } from "./ui";

const SURE = 0.6; // lowest reading confidence accepted
const READS = 2; // matching reads needed
const READ_WINDOW_MS = 10_000;
const GONE_MS = 20_000; // a truck must be out of sight this long before it can be booked again
const MATERIAL_FRAMES = 3; // frames that must agree on the material

type Entry = { id: number; at: number; plate: string; ok: boolean; text: string; loadId?: string; seen?: boolean };
type Visit = { site: string; camera?: string; plate: string; confidence: number; since: number; photo: HTMLCanvasElement; votes: Record<string, number>; loadPhoto?: HTMLCanvasElement };
type Scan = { loadId: string; challanNo: string; plateNumber: string; material: string; brass: number; warnings: string[] };
let entryId = 1;

/** When each plate was last booked. Kept in the browser so reloading the page can't book a truck twice. */
const booked = {
  get: (plate: string): number => { try { return JSON.parse(localStorage.getItem("lunar-booked") ?? "{}")[plate] ?? 0; } catch { return 0; } },
  set: (plate: string, at: number) => {
    let all: Record<string, number> = {};
    try { all = JSON.parse(localStorage.getItem("lunar-booked") ?? "{}"); } catch { /* start again */ }
    localStorage.setItem("lunar-booked", JSON.stringify({ ...Object.fromEntries(Object.entries(all).filter(([, t]) => at - t < 86_400_000)), [plate]: at }));
  },
};

type View = HTMLVideoElement | HTMLImageElement;
const sizeOf = (v: View) => (v instanceof HTMLVideoElement ? (v.readyState < 2 ? [0, 0] : [v.videoWidth, v.videoHeight]) : [v.naturalWidth, v.naturalHeight]);
/** The current picture, or null while there is none yet. */
const grab = (v: View | null) => {
  if (!v) return null;
  const [w, h] = sizeOf(v);
  if (!w || !h) return null;
  const c = document.createElement("canvas"), s = Math.min(1, 1280 / Math.max(w, h));
  c.width = Math.round(w * s); c.height = Math.round(h * s);
  c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height);
  return c;
};
const SOURCES: { id: CameraSource; label: string; note: string }[] = [
  { id: "cctv", label: "Site CCTV Stream", note: "The camera saved on the site" },
  { id: "phone", label: "Phone Camera", note: "Rear camera of this phone" },
  { id: "laptop", label: "Laptop Webcam", note: "This computer's webcam" },
];
/** One evidence photo: the plate, and next to it the material if that was seen in a later frame. */
function evidence(visit: Visit): string {
  const a = visit.photo, b = visit.loadPhoto;
  if (!b) return a.toDataURL("image/jpeg", 0.82);
  const c = document.createElement("canvas");
  c.width = a.width + b.width; c.height = Math.max(a.height, b.height);
  const x = c.getContext("2d")!;
  x.drawImage(a, 0, 0); x.drawImage(b, a.width, 0);
  return c.toDataURL("image/jpeg", 0.8);
}

export function AutoGate({ siteParam }: { siteParam?: string }) {
  const toast = useToast();
  const { supply } = useMaterials();
  const { attach, stream, cameras, current, error: camError, start, stop } = useCamera();
  const view = useRef<View | null>(null);
  const [chosen, setChosen] = useState<CameraSource | null>(null);
  const [cctv, setCctv] = useState<{ site: string; try: number } | null>(null);
  const [cctvError, setCctvError] = useState("");
  const [capture, setCapture] = useState<Capture | null>(null);
  const [scanning, setScanning] = useState(false);
  const readerRef = useRef<PlateReader | null>(null);
  const paused = useRef(false);
  const { data, error, reload } = useData("auto-gate", async () => {
    const [sites, vehicles, samples] = await Promise.all([
      q<Site[]>(db().from("sites").select("*").eq("status", "Active").order("created_at")),
      q<Vehicle[]>(db().from("vehicles").select("*")),
      q<Sample[]>(db().from("material_samples").select("material, features")),
    ]);
    return { sites, vehicles, samples };
  }, 30_000);
  const [siteId, setSiteId] = useState(() => siteParam ?? (typeof window === "undefined" ? "" : localStorage.getItem("lunar-gate-site") ?? ""));
  const [wait, setWait] = useState(20);
  const [demo] = useDemoMode();
  const [gapChoice, setGap] = useState(10);
  const gap = demo ? 1 : gapChoice; // minutes
  const [status, setStatus] = useState("Watching for trucks");
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState("");
  const [read, setRead] = useState<PlateRead | null>(null);
  const [frame, setFrame] = useState({ w: 16, h: 9 });
  const [log, setLog] = useState<Entry[]>([]);

  const siteRow = data?.sites.find((s) => s.id === siteId) ?? data?.sites[0];
  const site = siteRow?.id ?? "", camera = siteRow?.camera_id ?? undefined, url = siteRow?.camera_stream_url ?? "";
  const webStream = /^https?:\/\//i.test(url);
  const source: CameraSource = chosen ?? (onPhone() ? "phone" : webStream ? "cctv" : "laptop");
  const samples = data?.samples.filter((s) => s.material === null || supply.includes(s.material)) ?? [];
  const trained = new Set(samples.map((s) => s.material).filter(Boolean)).size;
  const live = useRef({ site, camera, samples, trained, vehicles: data?.vehicles ?? [], wait, gap });
  useEffect(() => { live.current = { site, camera, samples, trained, vehicles: data?.vehicles ?? [], wait, gap }; });
  const add = useCallback((e: Omit<Entry, "id" | "at">) => setLog((l) => [{ ...e, id: entryId++, at: Date.now() }, ...l].slice(0, 30)), []);

  const showCctv = source === "cctv" && cctv?.site === site;
  const on = !!stream || showCctv;
  const running = on && !!site;
  const halt = () => { stop(); setCctv(null); setCctvError(""); };
  const open = (deviceId?: string) => {
    setProblem(""); setCctvError("");
    if (source === "cctv") setCctv((c) => ({ site, try: (c?.try ?? 0) + 1 })); else void start(source, deviceId);
  };
  const setVideo = useCallback((el: HTMLVideoElement | null) => { view.current = el; attach(el); }, [attach]);
  const setImage = useCallback((el: HTMLImageElement | null) => { view.current = el; }, []);

  /** One tap: read the picture on screen now, then let the person check it before the challan is made. */
  async function captureNow() {
    const shot = grab(view.current), reader = readerRef.current;
    if (!shot || !reader) return toast("The camera is still starting. Try again in a second.", "error");
    setScanning(true);
    paused.current = true; // so the same truck isn't booked by itself meanwhile
    try {
      const hit = await reader.read(shot);
      const m = trained ? classify(squares(shot, 0, 0, shot.width, shot.height, shot.width), samples) : null;
      setCapture({ photo: shot.toDataURL("image/jpeg", 0.82), plate: hit?.plate ?? "", confidence: hit?.confidence ?? null, material: m?.material ?? "", bookedAt: hit ? booked.get(hit.plate) : 0 });
    } catch (e) { paused.current = false; toast((e as Error).message, "error"); } finally { setScanning(false); }
  }

  useEffect(() => {
    if (!running) return;
    let stopped = false;
    const reader = new PlateReader();
    readerRef.current = reader;
    const reads: { plate: string; at: number }[] = [];
    const lastSeen = new Map<string, number>(); // booked or reported plates -> last time in view
    const queue: Visit[] = [];
    let visit: Visit | null = null, sending = false;
    let lock: WakeLockSentinel | undefined;
    const keepAwake = async () => { try { if (!document.hidden) { lock = await navigator.wakeLock?.request("screen"); if (stopped) void lock?.release(); } } catch { /* optional */ } };
    void keepAwake();
    document.addEventListener("visibilitychange", keepAwake);

    async function save(v: Visit) {
      if (Date.now() - booked.get(v.plate) < live.current.gap * 60_000) return; // booked by Capture meanwhile
      const top = Object.entries(v.votes).sort((a, b) => b[1] - a[1])[0];
      const material = top && top[1] >= MATERIAL_FRAMES ? top[0] : undefined;
      if (!material) v.loadPhoto = undefined;
      for (let attempt = 1; ; attempt++) {
        try {
          const r = await api<Scan>("/api/anpr/scan", "POST", { plateNumber: v.plate, confidence: Math.min(1, v.confidence), materialType: material, siteId: v.site, cameraId: v.camera, source: "auto-camera", snapshotBase64: evidence(v) });
          booked.set(v.plate, Date.now()); // only once it is really saved, so a failed save can be tried again
          add({ plate: r.plateNumber, ok: true, loadId: r.loadId, seen: !!material, text: `${r.challanNo}: ${n1(r.brass)} brass of ${r.material}${r.warnings.length ? `. ${r.warnings.join(". ")}` : ""}` });
          return;
        } catch (e) {
          // The server refuses a repeat within 60 seconds, so trying again can't book a truck twice.
          const retry = !(e instanceof ApiError) || (e.status ?? 0) >= 500;
          if (!retry || attempt >= 4 || stopped) { add({ plate: v.plate, ok: false, text: (e as Error).message }); return; }
          await new Promise((f) => setTimeout(f, 3000 * attempt));
        }
      }
    }
    const finish = () => { if (visit) { queue.push(visit); visit = null; } void drain(); };
    async function drain() {
      if (sending) return;
      sending = true;
      while (queue.length) await save(queue.shift()!);
      sending = false;
    }

    async function loop() {
      try { await reader.warmUp(); if (stopped) return; setReady(true); setProblem(""); } catch (e) { if (!stopped) setProblem((e as Error).message); return; }
      while (!stopped) {
        const shot = paused.current ? null : grab(view.current);
        if (!shot) { await new Promise((f) => setTimeout(f, 200)); continue; }
        try {
          const hit = await reader.read(shot);
          if (stopped) return;
          const now = Date.now();
          setFrame({ w: shot.width, h: shot.height });
          setRead(hit);
          if (hit && hit.confidence >= SURE) {
            reads.push({ plate: hit.plate, at: now });
            while (reads.length && now - reads[0].at > READ_WINDOW_MS) reads.shift();
            const last = lastSeen.get(hit.plate);
            const blocked = (last !== undefined && now - last < GONE_MS) || now - booked.get(hit.plate) < live.current.gap * 60_000;
            if (blocked) lastSeen.set(hit.plate, now); // still here: keep ignoring it until it leaves
            if (!blocked && visit?.plate !== hit.plate && reads.filter((r) => r.plate === hit.plate).length >= READS) {
              if (visit) finish(); // the next truck is here: book the previous one now
              lastSeen.set(hit.plate, now); reads.length = 0;
              if (live.current.vehicles.some((x) => x.plate === hit.plate)) visit = { site: live.current.site, camera: live.current.camera, plate: hit.plate, confidence: hit.confidence, since: now, photo: shot, votes: {} };
              else add({ plate: hit.plate, ok: false, text: "Not in Vehicle Master, so nothing was booked. Add this truck under Vehicle Details." });
            }
          }
          if (visit) {
            const { samples, trained, wait } = live.current;
            if (trained) {
              const m = classify(squares(shot, 0, 0, shot.width, shot.height, shot.width), samples);
              if (m) { visit.votes[m.material] = (visit.votes[m.material] ?? 0) + 1; if (shot !== visit.photo) visit.loadPhoto = shot; }
            }
            const best = Math.max(0, ...Object.values(visit.votes));
            if (!trained || best >= MATERIAL_FRAMES || now - visit.since > wait * 1000) finish();
            else setStatus(`${visit.plate} found. Looking at the material`);
          }
          if (!visit) setStatus(hit ? `${hit.plate} in view` : "Watching for trucks");
        } catch (e) { if (!stopped) setProblem((e as Error).message); await new Promise((f) => setTimeout(f, 2000)); }
        await new Promise((f) => setTimeout(f, 120));
      }
    }
    void loop();
    return () => {
      stopped = true;
      finish(); // don't lose a truck that was already read
      reader.close(); readerRef.current = null; setReady(false); setRead(null);
      document.removeEventListener("visibilitychange", keepAwake); void lock?.release();
    };
  }, [running, add]);

  if (!data) return <Waiting error={error} retry={reload} />;
  if (!data.sites.length) return <Banner tone="warning">There is no active site. Add one under Ongoing Sites first.</Banner>;
  return (
    <div className="space-y-4">
      <Field label="Site this camera is at"><Select value={site} onChange={(e) => { halt(); setSiteId(e.target.value); localStorage.setItem("lunar-gate-site", e.target.value); }} options={data.sites.map((s) => ({ value: s.id, label: `${s.name}${s.camera_id ? ` (${s.camera_id})` : ""}` }))} /></Field>
      <fieldset>
        <legend className="mb-1 text-sm font-medium">Camera</legend>
        <div className="grid gap-2 sm:grid-cols-3">{SOURCES.map((o) => (
          <label key={o.id} className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-sm border px-3 py-2 focus-within:outline-2 focus-within:outline-accent sm:flex-col sm:items-start sm:gap-0 ${source === o.id ? "border-accent bg-sunk" : "border-edge"}`}>
            <input type="radio" name="camera-source" className="sr-only" checked={source === o.id} onChange={() => { halt(); setChosen(o.id); }} />
            <span className="font-medium">{o.label}</span><span className="ml-auto text-sm text-muted sm:ml-0">{o.note}</span>
          </label>))}</div>
      </fieldset>
      {capture ? <ConfirmScan capture={capture} site={siteRow!} vehicles={data.vehicles} onClose={(saved) => {
        if (saved) { booked.set(saved.plateNumber, Date.now()); add({ plate: saved.plateNumber, ok: true, loadId: saved.loadId, text: `${saved.challanNo}: ${n1(saved.brass)} brass of ${saved.material}` }); }
        setCapture(null); paused.current = false;
      }} /> : source === "cctv" && !webStream ? (
        <Banner tone="warning" action={<Link href={`/sites/${site}`} className={btnClass("plain", true)}>Open site</Link>}>{url
          ? <>A browser can&apos;t play this camera&apos;s RTSP address. Read it with the camera bridge instead: <code className="font-mono text-sm break-all">python anpr_server.py --site &quot;{siteRow!.code}&quot; --camera &quot;{camera}&quot; --source &quot;RTSP address&quot;</code></>
          : <>{siteRow!.name} has no camera stream address yet. Add it with Edit site, for example http://phone-ip:8080/video.</>}</Banner>
      ) : source === "phone" && !onPhone() ? (
        <Banner tone="unknown"><b className="text-ink">Use the phone&apos;s camera in one of two ways.</b><br />Open this page on the phone and tap Start camera there. Or run the IP Webcam app on the phone, save its address on the site, and choose Site CCTV Stream here.</Banner>
      ) : (
        <div className="bracket relative overflow-hidden rounded-sm border border-line bg-black text-white" style={{ aspectRatio: `${frame.w} / ${frame.h}` }}>
          {source === "cctv"
            // eslint-disable-next-line @next/next/no-img-element -- live camera stream
            ? showCctv && <img key={cctv!.try} ref={setImage} src={`/api/cameras/${site}/stream?n=${cctv!.try}`} alt={`Live view of ${siteRow!.name} gate`} className="absolute inset-0 size-full object-contain" onError={() => {
              setCctv(null);
              api(`/api/cameras/${site}/stream`).catch((e: Error) => setCctvError(e.message));
            }} />
            : <video ref={setVideo} autoPlay playsInline muted className="absolute inset-0 size-full object-contain" />}
          {!on && <div className="absolute inset-0 grid place-items-center p-6"><Button kind="primary" className="min-h-14 px-6 text-lg" onClick={() => open()}><Camera size={22} /> Start camera</Button></div>}
          {on && read && <div className="absolute border-2 border-accent" style={{ left: `${(read.box.x / frame.w) * 100}%`, top: `${(read.box.y / frame.h) * 100}%`, width: `${(read.box.w / frame.w) * 100}%`, height: `${(read.box.h / frame.h) * 100}%` }} />}
          {on && <p role="status" className="absolute bottom-2 left-2 rounded-sm bg-black/80 px-2 py-1 font-mono text-sm">{ready ? status : "Loading the plate reader"}</p>}
        </div>
      )}
      {(camError || cctvError || problem) && <Banner tone="critical">{camError || cctvError || problem}</Banner>}
      {on && !capture && <>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <Button kind="primary" className="min-h-14 text-lg" busy={scanning} disabled={!ready} onClick={() => void captureNow()}><ScanLine size={20} /> {scanning ? "Reading plate…" : "Capture & Scan Plate"}</Button>
          <Button className="min-h-14" onClick={halt}><Square size={16} /> Stop</Button>
        </div>
        <p className="text-sm text-muted">Trucks are also booked by themselves while the camera is on.</p>
      </>}
      {!trained && <Banner tone="warning">Materials can&apos;t be recognised yet, so each truck is booked with its usual material. Add a few photos of each one in <Link href="/settings" className="font-medium underline">Settings</Link>.</Banner>}
      <Card title="Booked trucks">
        {!log.length ? <p className="text-muted">Nothing yet. Trucks appear here as they pass the camera. Keep this page open.</p> : (
          <ul aria-live="polite" className="divide-y divide-line">{log.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
              <Plate>{e.plate}</Plate><span className="ml-auto text-sm text-muted">{fmtTime(e.at)}</span>
              <span className="flex basis-full items-start gap-2">{e.ok ? <CircleCheck size={17} className="mt-0.5 shrink-0 text-ok" /> : <TriangleAlert size={17} className="mt-0.5 shrink-0 text-warn" />}<span className="min-w-0 flex-1">{e.text}{e.ok && e.seen !== undefined && <span className="mt-1 block"><Badge tone={e.seen ? "ok" : "unknown"}>{e.seen ? "Material recognised" : "Usual material used"}</Badge></span>}</span>
                {e.loadId && <a href={`/api/loads/${e.loadId}/challan`} target="_blank" rel="noreferrer" className={btnClass("plain", true)}><Eye size={16} /> Challan</a>}</span>
            </li>))}</ul>
        )}
      </Card>
      <Card title="Gate settings">
        <div className="grid gap-4">
          {stream && cameras.length > 1 && <Field label="Switch camera"><Select value={current} onChange={(e) => void start(source, e.target.value)} options={cameras.map((c, i) => ({ value: c.deviceId, label: c.label || `Camera ${i + 1}` }))} /></Field>}
          {trained > 0 && <Field label="Wait for the material to be visible" hint="If it isn't recognised in this time, the truck's usual material is used."><Select value={String(wait)} onChange={(e) => setWait(Number(e.target.value))} options={[{ value: "10", label: "10 seconds" }, { value: "20", label: "20 seconds" }, { value: "60", label: "1 minute" }, { value: "180", label: "3 minutes" }]} /></Field>}
          <Field label="Same truck can be booked again after" hint={demo ? "Demo Mode is on, so this is 1 minute." : "Stops a truck being booked twice when it drives back out past this camera."}><Select value={String(gap)} disabled={demo} onChange={(e) => setGap(Number(e.target.value))} options={[1, 5, 10, 20, 30, 60].map((m) => ({ value: String(m), label: m === 1 ? "1 minute" : `${m} minutes` }))} /></Field>
        </div>
      </Card>
    </div>
  );
}
