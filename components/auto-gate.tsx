"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Camera, CircleCheck, Eye, Square, TriangleAlert } from "lucide-react";
import { fmtTime, n1 } from "@/lib/format";
import { classify, squares, type Sample } from "@/lib/material-vision";
import { PlateReader, type PlateRead } from "@/lib/plate-reader";
import { db } from "@/lib/supabase/client";
import type { Site, Vehicle } from "@/lib/types";
import { api, ApiError, q, useData } from "./hooks";
import { useMaterials } from "./materials";
import { useDemoMode, useProfile } from "./providers";
import { useCamera } from "./use-camera";
import { Badge, Banner, btnClass, Button, Card, Field, Plate, Select, Waiting } from "./ui";

const SURE = 0.6; // lowest reading confidence accepted
const READS = 2; // matching reads needed
const READ_WINDOW_MS = 10_000;
const GONE_MS = 20_000; // a truck must be out of sight this long before it can be booked again
const MATERIAL_FRAMES = 3; // frames that must agree on the material

type Entry = { id: number; at: number; plate: string; ok: boolean; text: string; loadId?: string; seen?: boolean };
type Visit = { plate: string; confidence: number; since: number; photo: HTMLCanvasElement; votes: Record<string, number>; loadPhoto?: HTMLCanvasElement };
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

const grab = (v: HTMLVideoElement) => {
  const c = document.createElement("canvas"), s = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight));
  c.width = Math.round(v.videoWidth * s); c.height = Math.round(v.videoHeight * s);
  c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height);
  return c;
};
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

export function AutoGate() {
  const { role } = useProfile();
  const { supply } = useMaterials();
  const { video, attach, stream, cameras, current, error: camError, start, stop } = useCamera();
  const { data, error, reload } = useData("auto-gate", async () => {
    const [sites, vehicles, samples] = await Promise.all([
      q<Site[]>(db().from("sites").select("*").eq("status", "Active").order("created_at")),
      q<Vehicle[]>(db().from("vehicles").select("*")),
      q<Sample[]>(db().from("material_samples").select("material, features")),
    ]);
    return { sites, vehicles, samples };
  }, 30_000);
  const [siteId, setSiteId] = useState(() => (typeof window === "undefined" ? "" : localStorage.getItem("lunar-gate-site") ?? ""));
  const [wait, setWait] = useState(20);
  const [demo] = useDemoMode();
  const [gapChoice, setGap] = useState(10);
  const gap = demo ? 1 : gapChoice; // minutes
  const [status, setStatus] = useState("Starting the camera");
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState("");
  const [read, setRead] = useState<PlateRead | null>(null);
  const [frame, setFrame] = useState({ w: 16, h: 9 });
  const [log, setLog] = useState<Entry[]>([]);

  const site = data?.sites.find((s) => s.id === siteId)?.id ?? data?.sites[0]?.id ?? "";
  const samples = data?.samples.filter((s) => s.material === null || supply.includes(s.material)) ?? [];
  const trained = new Set(samples.map((s) => s.material).filter(Boolean)).size;
  const live = useRef({ site, samples, trained, vehicles: data?.vehicles ?? [], wait, gap });
  useEffect(() => { live.current = { site, samples, trained, vehicles: data?.vehicles ?? [], wait, gap }; });
  const add = useCallback((e: Omit<Entry, "id" | "at">) => setLog((l) => [{ ...e, id: entryId++, at: Date.now() }, ...l].slice(0, 30)), []);

  // Start by itself when this browser has already been allowed to use the camera.
  useEffect(() => {
    navigator.permissions?.query({ name: "camera" as PermissionName }).then((p) => { if (p.state === "granted") void start(); }).catch(() => {});
  }, [start]);

  const running = !!stream && !!site;
  useEffect(() => {
    if (!running) return;
    let stopped = false;
    const reader = new PlateReader();
    const reads: { plate: string; at: number }[] = [];
    const lastSeen = new Map<string, number>(); // booked or reported plates -> last time in view
    const queue: Visit[] = [];
    let visit: Visit | null = null, sending = false;
    let lock: WakeLockSentinel | undefined;
    const keepAwake = async () => { try { if (!document.hidden) { lock = await navigator.wakeLock?.request("screen"); if (stopped) void lock?.release(); } } catch { /* optional */ } };
    void keepAwake();
    document.addEventListener("visibilitychange", keepAwake);

    async function save(v: Visit) {
      const top = Object.entries(v.votes).sort((a, b) => b[1] - a[1])[0];
      const material = top && top[1] >= MATERIAL_FRAMES ? top[0] : undefined;
      if (!material) v.loadPhoto = undefined;
      for (let attempt = 1; ; attempt++) {
        try {
          const r = await api<Scan>("/api/anpr/scan", "POST", { plateNumber: v.plate, confidence: Math.min(1, v.confidence), materialType: material, siteId: live.current.site, source: "auto-camera", snapshotBase64: evidence(v) });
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
        const v = video.current;
        if (!v || v.readyState < 2 || !v.videoWidth) { await new Promise((f) => setTimeout(f, 200)); continue; }
        try {
          const shot = grab(v);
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
              if (live.current.vehicles.some((x) => x.plate === hit.plate)) visit = { plate: hit.plate, confidence: hit.confidence, since: now, photo: shot, votes: {} };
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
      reader.close(); setReady(false); setRead(null);
      document.removeEventListener("visibilitychange", keepAwake); void lock?.release();
    };
  }, [running, video, add]);

  if (!data) return <Waiting error={error} retry={reload} />;
  if (!data.sites.length) return <Banner tone="warning">There is no active site. Add one under Ongoing Sites first.</Banner>;
  return (
    <div className="space-y-4">
      <div className="relative overflow-hidden rounded-xl bg-[#17191c] text-white" style={{ aspectRatio: `${frame.w} / ${frame.h}` }}>
        <video ref={attach} autoPlay playsInline muted className="absolute inset-0 size-full object-contain" />
        {!stream && <div className="absolute inset-0 grid place-items-center p-6"><button onClick={() => void start()} className="inline-flex min-h-12 items-center gap-2 rounded-lg bg-accent px-5 font-semibold text-[#17191c]"><Camera size={20} /> Start automatic gate</button></div>}
        {stream && read && <div className="absolute rounded border-3 border-accent" style={{ left: `${(read.box.x / frame.w) * 100}%`, top: `${(read.box.y / frame.h) * 100}%`, width: `${(read.box.w / frame.w) * 100}%`, height: `${(read.box.h / frame.h) * 100}%` }} />}
        {stream && <p role="status" className="absolute bottom-2 left-2 rounded bg-black/75 px-2 py-1 text-sm">{ready ? status : "Loading the plate reader"}</p>}
      </div>
      {(camError || problem) && <Banner tone="critical">{camError || problem}</Banner>}
      {stream && <Button className="w-full" onClick={stop}><Square size={16} /> Stop camera</Button>}
      {!trained && <Banner tone="warning">Materials can&apos;t be recognised yet, so each truck is booked with its usual material. {role === "Operator" ? "Ask an Admin to add material photos in Settings." : <>Add a few photos of each one in <Link href="/settings" className="font-medium underline">Settings</Link>.</>}</Banner>}
      <Card title="Booked automatically">
        {!log.length ? <p className="text-muted">Nothing yet. Trucks appear here as they pass the camera. Keep this page open.</p> : (
          <ul aria-live="polite" className="divide-y divide-line">{log.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
              <Plate>{e.plate}</Plate><span className="ml-auto text-sm text-muted">{fmtTime(e.at)}</span>
              <span className="flex basis-full items-start gap-2">{e.ok ? <CircleCheck size={17} className="mt-0.5 shrink-0 text-ok" /> : <TriangleAlert size={17} className="mt-0.5 shrink-0 text-warn" />}<span className="min-w-0 flex-1">{e.text}{e.ok && <span className="mt-1 block"><Badge tone={e.seen ? "ok" : "unknown"}>{e.seen ? "Material recognised" : "Usual material used"}</Badge></span>}</span>
                {e.loadId && role !== "Operator" && <a href={`/api/loads/${e.loadId}/challan`} target="_blank" rel="noreferrer" className={btnClass("plain", true)}><Eye size={16} /> Challan</a>}</span>
            </li>))}</ul>
        )}
      </Card>
      <Card title="Gate settings">
        <div className="grid gap-4">
          <Field label="Site this camera is at"><Select value={site} onChange={(e) => { setSiteId(e.target.value); localStorage.setItem("lunar-gate-site", e.target.value); }} options={data.sites.map((s) => ({ value: s.id, label: s.name }))} /></Field>
          {cameras.length > 1 && <Field label="Camera"><Select value={current} onChange={(e) => void start(e.target.value)} options={cameras.map((c, i) => ({ value: c.deviceId, label: c.label || `Camera ${i + 1}` }))} /></Field>}
          {trained > 0 && <Field label="Wait for the material to be visible" hint="If it isn't recognised in this time, the truck's usual material is used."><Select value={String(wait)} onChange={(e) => setWait(Number(e.target.value))} options={[{ value: "10", label: "10 seconds" }, { value: "20", label: "20 seconds" }, { value: "60", label: "1 minute" }, { value: "180", label: "3 minutes" }]} /></Field>}
          <Field label="Same truck can be booked again after" hint={demo ? "Demo Mode is on, so this is 1 minute." : "Stops a truck being booked twice when it drives back out past this camera."}><Select value={String(gap)} disabled={demo} onChange={(e) => setGap(Number(e.target.value))} options={[1, 5, 10, 20, 30, 60].map((m) => ({ value: String(m), label: m === 1 ? "1 minute" : `${m} minutes` }))} /></Field>
        </div>
      </Card>
    </div>
  );
}
