"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Eye, Link2, ScanLine, Square, TriangleAlert } from "lucide-react";
import { isWebStream } from "@/lib/domain";
import { fmtDateTime, n1 } from "@/lib/format";
import { classify, squares, type Sample } from "@/lib/material-vision";
import { PlateReader, type PlateRead } from "@/lib/plate-reader";
import { db } from "@/lib/supabase/client";
import type { Load, Site, Vehicle } from "@/lib/types";
import { api, ApiError, q, useData, useNow } from "./hooks";
import { useMaterials } from "./materials";
import { isWatched, MonitorPill } from "./monitor-pill";
import { ChallanViewer } from "./challan-viewer";
import { CameraHelp, saveCamera } from "./connect-camera";
import { useToast } from "./providers";
import { onPhone, useCamera } from "./use-camera";
import { Banner, Button, Card, Field, Input, Plate, Select, Waiting } from "./ui";

const SURE = 0.6; // lowest reading confidence accepted
const EVERY_MS = 1700; // one picture is checked this often
const CLEAR = 0.85; // a registered truck read this clearly is booked at once
const READS = 2; // matching reads needed otherwise
const READ_WINDOW_MS = 10_000;
const AGAIN_MS = 60_000; // the same truck is booked again only after it was out of sight for a minute
const MATERIAL_FRAMES = 2; // frames that must agree on the material
// The dump photo is taken once the truck has gone from view and the picture is still again.
const DUMP_AFTER_MS = 8000, DUMP_GONE_MS = 6000, DUMP_STILL_MS = 2500, DUMP_LIMIT_MS = 5 * 60_000;

type Entry = { id: number; at: number; plate: string; ok: boolean; text: string; loadId?: string };
type Visit = { site: string; camera?: string; plate: string; confidence: number; since: number; photo: HTMLCanvasElement; votes: Record<string, number> };
/** A delivery waiting for its dump photo. id is the load, or the scan of a truck that isn't registered yet. */
type Dump = { id: string; plate: string; at: number; seen: number; needMaterial: boolean };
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
const jpeg = (c: HTMLCanvasElement) => c.toDataURL("image/jpeg", 0.85);
/** A tiny grey copy, to tell a moving picture from a still one. */
function tiny(shot: HTMLCanvasElement): Uint8Array {
  const c = document.createElement("canvas"); c.width = 64; c.height = 36;
  const x = c.getContext("2d", { willReadFrequently: true })!;
  x.drawImage(shot, 0, 0, 64, 36);
  const d = x.getImageData(0, 0, 64, 36).data, out = new Uint8Array(64 * 36);
  for (let i = 0; i < out.length; i++) out[i] = (d[i * 4] + d[i * 4 + 1] * 2 + d[i * 4 + 2]) >> 2;
  return out;
}
/** Share of the picture that changed */
const changed = (a: Uint8Array, b: Uint8Array, by = 18) => { let n = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > by) n++; return n / a.length; };

export function AutoGate({ siteParam }: { siteParam?: string }) {
  const toast = useToast();
  const { supply } = useMaterials();
  const { attach, stream, cameras, current, error: camError, start, stop } = useCamera();
  const view = useRef<View | null>(null);
  const now = useNow(5000);
  const [cctv, setCctv] = useState<{ site: string; try: number } | null>(null);
  const [cctvError, setCctvError] = useState("");
  const [scanning, setScanning] = useState(false);
  const [typed, setTyped] = useState<{ site: string; url: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [viewing, setViewing] = useState<Pick<Load, "id" | "challan_no"> | null>(null);
  const { data, error, reload } = useData("auto-gate", async () => {
    const [sites, vehicles, samples] = await Promise.all([
      q<Site[]>(db().from("sites").select("*").eq("status", "Active").neq("site_type", "Excavation Only").order("created_at")),
      q<Vehicle[]>(db().from("vehicles").select("*")),
      q<Sample[]>(db().from("material_samples").select("material, features")),
    ]);
    return { sites, vehicles, samples };
  }, 10_000);
  const [siteId, setSiteId] = useState(() => siteParam ?? (typeof window === "undefined" ? "" : localStorage.getItem("lunar-gate-site") ?? ""));
  const [wait, setWait] = useState(20);
  const [status, setStatus] = useState("");
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState("");
  const [read, setRead] = useState<PlateRead | null>(null);
  const [frame, setFrame] = useState({ w: 16, h: 9 });
  const [log, setLog] = useState<Entry[]>([]);

  const siteRow = data?.sites.find((s) => s.id === siteId) ?? data?.sites[0];
  const site = siteRow?.id ?? "", camera = siteRow?.camera_id ?? undefined, url = siteRow?.camera_stream_url ?? "";
  const address = typed?.site === site ? typed.url : url;
  const watched = !!siteRow && isWatched(siteRow, now);
  const recent = useData(`entries-${site}`, async () => {
    if (!site) return { loads: [], unknown: [] };
    const [loads, unknown] = await Promise.all([
      q<Load[]>(db().from("material_loads").select("*").eq("site_id", site).order("entry_at", { ascending: false }).limit(15)),
      q<{ id: string; plate: string; scanned_at: string }[]>(db().from("unregistered_scans").select("id, plate, scanned_at").eq("site_id", site).eq("status", "pending").order("scanned_at", { ascending: false }).limit(5)),
    ]);
    return { loads, unknown };
  }, 4000);
  const samples = data?.samples.filter((s) => s.material === null || supply.includes(s.material)) ?? [];
  const trained = new Set(samples.map((s) => s.material).filter(Boolean)).size;
  const live = useRef({ site, camera, samples, trained, vehicles: data?.vehicles ?? [], wait });
  useEffect(() => { live.current = { site, camera, samples, trained, vehicles: data?.vehicles ?? [], wait }; });
  const add = useCallback((e: Omit<Entry, "id" | "at">) => setLog((l) => [{ ...e, id: entryId++, at: Date.now() }, ...l].slice(0, 30)), []);

  const dumps = useRef<Dump[]>([]);
  const [waiting, setWaiting] = useState<Dump[]>([]);
  const expectDump = useCallback((d: Omit<Dump, "at" | "seen">) => { const now = Date.now(); dumps.current = [...dumps.current.filter((x) => x.id !== d.id), { ...d, at: now, seen: now }]; setWaiting(dumps.current); }, []);
  /** Sends the picture on screen as the dump photo of one delivery. */
  const sendDump = useCallback(async (d: Dump, shot: HTMLCanvasElement) => {
    dumps.current = dumps.current.filter((x) => x.id !== d.id); setWaiting(dumps.current);
    const taken = Date.now(), photo = jpeg(shot), { samples, trained } = live.current;
    const pile = d.needMaterial && trained ? classify(squares(shot, 0, 0, shot.width, shot.height, shot.width), samples)?.material : undefined;
    for (let attempt = 1; ; attempt++) {
      try { await api(`/api/material-logs/${d.id}/dump-proof`, "PATCH", { dumpSnapshotBase64: photo, ageSeconds: (Date.now() - taken) / 1000, materialType: pile }); return; }
      catch (e) {
        if (e instanceof ApiError && ["IGNORED", "HAS_PHOTO"].includes(e.code ?? "")) return; // nothing more to do
        if ((e instanceof ApiError && (e.status ?? 0) < 500) || attempt >= 4) { toast(`${d.plate}: dump photo not saved. ${(e as Error).message}`, "error"); return; }
        await new Promise((f) => setTimeout(f, 3000 * attempt));
      }
    }
  }, [toast]);

  const entries = [
    ...(recent.data?.loads ?? []).map((l) => ({ key: l.id, at: Date.parse(l.entry_at), plate: l.plate, ok: true, loadId: l.id, challan: l.challan_no, text: `${n1(l.brass)} brass · ${l.material}` })),
    ...(recent.data?.unknown ?? []).map((u) => ({ key: `u${u.id}`, at: Date.parse(u.scanned_at), plate: u.plate, ok: false, loadId: undefined, challan: undefined, text: "Not in Vehicle Details. Add or ignore it in the pop-up" })),
    ...log.filter((e) => !e.ok).map((e) => ({ key: `l${e.id}`, at: e.at, plate: e.plate, ok: false, loadId: undefined, challan: undefined, text: e.text })),
  ].sort((a, b) => b.at - a.at).slice(0, 15);

  const showCctv = cctv?.site === site;
  const on = !!stream || showCctv;
  const running = on && scanning && !!site;
  const halt = () => { stop(); setCctv(null); setCctvError(""); setScanning(false); };
  const connect = () => { stop(); setProblem(""); setCctvError(""); setCctv((c) => ({ site, try: (c?.try ?? 0) + 1 })); };
  /** Saves the address on the site and shows its picture. Returns false when this page can't show it. */
  async function save() {
    setSaving(true); setProblem("");
    try {
      const saved = await saveCamera(site, address);
      setTyped({ site, url: saved });
      await reload();
      if (!saved) { halt(); toast("Camera removed from this site"); return false; }
      if (!isWebStream(saved)) { halt(); toast("Camera saved. The camera bridge reads rtsp cameras."); return false; }
      toast(`Camera saved for ${siteRow!.name}`);
      connect();
      return true;
    } catch (e) { setProblem((e as Error).message); return false; } finally { setSaving(false); }
  }
  async function begin() {
    if (!stream && !showCctv) {
      if (!address.trim()) return setProblem("Enter the camera stream address first.");
      if (address.trim() !== url) { if (!(await save())) return; }
      else if (!isWebStream(url)) return setProblem("A browser can't show rtsp cameras. The camera bridge (anpr-bridge) reads this one by itself.");
      else connect();
    }
    setScanning(true);
  }
  // Keeps the live view going: clears the message once a picture arrives and reconnects when it is lost or frozen.
  const attempt = showCctv ? cctv.try : 0;
  useEffect(() => {
    if (!attempt) return;
    let last: Uint8Array | null = null, since = Date.now();
    const retry = () => setCctv((c) => (c?.try === attempt ? { ...c, try: c.try + 1 } : c));
    const t = setInterval(() => {
      const shot = grab(view.current), now = Date.now();
      if (shot) { setCctvError(""); const small = tiny(shot); if (!last || changed(small, last, 0) > 0) since = now; last = small; }
      if (now - since > 15_000) retry();
    }, 2000);
    return () => clearInterval(t);
  }, [attempt]);
  async function lost(n: number) {
    const c = new AbortController(); // asks for the reason, then tries again
    try { const r = await fetch(`/api/cameras/${site}/stream`, { signal: c.signal }); setCctvError(r.ok ? "" : ((await r.json()).error ?? "No picture from the camera.")); } catch { setCctvError("No picture from the camera."); } finally { c.abort(); }
    setTimeout(() => setCctv((x) => (x?.try === n ? { ...x, try: n + 1 } : x)), 4000);
  }
  const setVideo = useCallback((el: HTMLVideoElement | null) => { view.current = el; attach(el); }, [attach]);
  const setImage = useCallback((el: HTMLImageElement | null) => { view.current = el; }, []);

  useEffect(() => {
    if (!running) return;
    let stopped = false;
    const reader = new PlateReader();
    const reads: { plate: string; at: number }[] = [];
    const lastSeen = new Map<string, number>(); // booked or reported plates -> last time in view
    const queue: Visit[] = [];
    let visit: Visit | null = null, sending = false;
    let lastShot: HTMLCanvasElement | null = null, lastSmall: Uint8Array | null = null, stillSince = Date.now();
    let lock: WakeLockSentinel | undefined;
    const keepAwake = async () => { try { if (!document.hidden) { lock = await navigator.wakeLock?.request("screen"); if (stopped) void lock?.release(); } } catch { /* optional */ } };
    void keepAwake();
    document.addEventListener("visibilitychange", keepAwake);

    async function save(v: Visit) {
      if (Date.now() - booked.get(v.plate) < AGAIN_MS) return;
      const top = Object.entries(v.votes).sort((a, b) => b[1] - a[1])[0];
      const material = top && top[1] >= MATERIAL_FRAMES ? top[0] : undefined;
      for (let attempt = 1; ; attempt++) {
        try {
          const r = await api<Scan>("/api/anpr/scan", "POST", { plateNumber: v.plate, confidence: Math.min(1, v.confidence), materialType: material, siteId: v.site, cameraId: v.camera, source: "auto-camera", entrySnapshotBase64: jpeg(v.photo), ageSeconds: (Date.now() - v.since) / 1000 });
          expectDump({ id: r.loadId, plate: r.plateNumber, needMaterial: !material });
          booked.set(v.plate, Date.now()); // only once it is really saved, so a failed save can be tried again
          add({ plate: r.plateNumber, ok: true, loadId: r.loadId, text: `${r.challanNo}: ${n1(r.brass)} brass of ${r.material}${r.warnings.length ? `. ${r.warnings.join(". ")}` : ""}` });
          return;
        } catch (e) {
          if (e instanceof ApiError && e.code === "UNKNOWN_VEHICLE") {
            // The pop-up asks what to do. Its dump photo is taken anyway and joins the load if the truck is added.
            booked.set(v.plate, Date.now());
            if (e.data.scanId) expectDump({ id: String(e.data.scanId), plate: v.plate, needMaterial: !material });
            return;
          }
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
        const began = Date.now(), shot = grab(view.current);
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
            const blocked = (last !== undefined && now - last < AGAIN_MS) || now - booked.get(hit.plate) < AGAIN_MS;
            if (blocked) lastSeen.set(hit.plate, now); // still here: keep ignoring it until it leaves
            const clear = hit.confidence >= CLEAR && live.current.vehicles.some((x) => x.plate === hit.plate);
            if (!blocked && visit?.plate !== hit.plate && (clear || reads.filter((r) => r.plate === hit.plate).length >= READS)) {
              if (visit) finish(); // the next truck is here: book the previous one now
              lastSeen.set(hit.plate, now); reads.length = 0;
              const before = lastShot; // the next truck is here: the picture just before it shows what the last one left
              if (before) for (const d of dumps.current.filter((x) => x.plate !== hit.plate && now - x.at > DUMP_AFTER_MS)) void sendDump(d, before);
              visit = { site: live.current.site, camera: live.current.camera, plate: hit.plate, confidence: hit.confidence, since: now, photo: shot, votes: {} };
            }
          }
          if (visit) {
            const { samples, trained, wait } = live.current;
            if (trained) {
              const m = classify(squares(shot, 0, 0, shot.width, shot.height, shot.width), samples);
              if (m) visit.votes[m.material] = (visit.votes[m.material] ?? 0) + 1;
            }
            const best = Math.max(0, ...Object.values(visit.votes));
            const known = live.current.vehicles.some((x) => x.plate === visit!.plate); // ask about an unknown truck at once
            if (!known || !trained || best >= MATERIAL_FRAMES || now - visit.since > wait * 1000) finish();
            else setStatus(`${visit.plate} found. Looking at the material`);
          }
          // Dump photos
          const small = tiny(shot);
          if (!lastSmall || changed(small, lastSmall) > 0.012) stillSince = now;
          lastSmall = small;
          for (const d of dumps.current) {
            if (hit?.plate === d.plate) d.seen = now;
            const settled = now - d.at > DUMP_AFTER_MS && now - d.seen > DUMP_GONE_MS && now - stillSince > DUMP_STILL_MS;
            if (settled || now - d.at > DUMP_LIMIT_MS) void sendDump(d, shot);
          }
          if (!hit) lastShot = shot;
          if (!visit) setStatus(hit ? `${hit.plate} in view` : "");
        } catch (e) { if (!stopped) setProblem((e as Error).message); await new Promise((f) => setTimeout(f, 2000)); }
        await new Promise((f) => setTimeout(f, Math.max(150, EVERY_MS - (Date.now() - began))));
      }
    }
    void loop();
    return () => {
      stopped = true;
      finish(); // don't lose a truck that was already read
      reader.close(); setStatus(""); setReady(false); setRead(null);
      document.removeEventListener("visibilitychange", keepAwake); void lock?.release();
    };
  }, [running, add, expectDump, sendDump]);

  if (!data) return <Waiting error={error} retry={reload} />;
  if (!data.sites.length) return <Banner tone="warning">No active site receives material. Add one under Ongoing Sites first.</Banner>;
  return (
    <div className="space-y-4">
      <h1 className="text-3xl">Gate Camera</h1>
      <Card title="Connect camera" action={<MonitorPill site={siteRow!} here={running} />}>
        <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <Field label="Site"><Select value={site} onChange={(e) => { halt(); setSiteId(e.target.value); localStorage.setItem("lunar-gate-site", e.target.value); }} options={data.sites.map((s) => ({ value: s.id, label: s.camera_label ? `${s.name} (${s.camera_label})` : s.name }))} /></Field>
          <Field label="Camera stream address"><Input value={address} onChange={(e) => setTyped({ site, url: e.target.value })} placeholder="http://192.168.1.5:8080/video" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} className="font-mono" /></Field>
          <Button type="submit" busy={saving} kind={url ? "plain" : "primary"}><Link2 size={17} /> {saving ? "Connecting…" : "Connect & Save to Site"}</Button>
        </form>
        <details className="mt-3"><summary className="min-h-9 text-sm text-muted">Which address do I use?</summary><CameraHelp /></details>
        <div className="mt-4">
          {scanning && on ? <Button className="min-h-14 w-full text-lg" onClick={halt}><Square size={18} /> Stop</Button>
            : <Button kind="primary" className="min-h-14 w-full text-lg" disabled={saving || (!on && !address.trim())} onClick={() => void begin()}><ScanLine size={22} /> Start Live Auto-Scan</Button>}
        </div>
        {!on && <p className="mt-2 text-center"><button type="button" className="min-h-9 text-xs text-muted hover:text-ink hover:underline" onClick={() => { setProblem(""); void start(onPhone() ? "phone" : "laptop"); }}>Use local camera</button></p>}
      </Card>
      {watched && !on && <Banner tone="ok">The camera bridge is already scanning this gate. You don&apos;t need to start it here.</Banner>}
      {(camError || cctvError || problem) && <Banner tone="critical">{camError || cctvError || problem}</Banner>}
      {on && <div>
        <div className="bracket relative overflow-hidden rounded-sm border border-line bg-black text-white" style={{ aspectRatio: `${frame.w} / ${frame.h}` }}>
          {showCctv
            // eslint-disable-next-line @next/next/no-img-element -- live camera stream
            ? <img key={cctv.try} ref={setImage} src={`/api/cameras/${site}/stream?n=${cctv.try}`} alt={`Live view of ${siteRow!.name} gate`} className="absolute inset-0 size-full object-contain" onError={() => void lost(cctv.try)} />
            : <video ref={setVideo} autoPlay playsInline muted className="absolute inset-0 size-full object-contain" />}
          {read && <div className="absolute border-2 border-accent" style={{ left: `${(read.box.x / frame.w) * 100}%`, top: `${(read.box.y / frame.h) * 100}%`, width: `${(read.box.w / frame.w) * 100}%`, height: `${(read.box.h / frame.h) * 100}%` }} />}
          {running && <p role="status" className="absolute bottom-2 left-2 flex items-center gap-2 rounded-sm bg-black/80 px-2 py-1 font-mono text-sm">
            <span className="relative flex size-2.5"><span className="absolute inline-flex size-full rounded-full bg-ok opacity-75 motion-safe:animate-ping" /><span className="relative inline-flex size-2.5 rounded-full bg-ok" /></span>
            {ready ? `Scanning live...${status && ` ${status}`}` : "Loading the plate reader"}</p>}
        </div>
        <p className="mt-2 text-sm text-muted">For best accuracy, use bold printed black-on-yellow plates with good lighting.</p>
      </div>}
      {running && waiting.map((d) => <div key={d.id} className="flex flex-wrap items-center gap-3 rounded-sm border border-line bg-card px-4 py-2.5"><Plate>{d.plate}</Plate><span className="flex-1 text-muted">Dump photo is taken when the truck leaves</span></div>)}
      <Card title="Recent Site Entries" >
        {!entries.length ? <p className="text-muted">No trucks yet.</p> : (
          <ul aria-live="polite" className="divide-y divide-line">{entries.map((e) => (
            <li key={e.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
              <Plate>{e.plate}</Plate>
              <span className="flex min-w-0 flex-1 basis-44 items-center gap-2">{!e.ok && <TriangleAlert size={17} className="shrink-0 text-warn" />}<span className="min-w-0">{e.text}</span></span>
              <span className="ml-auto text-sm text-muted">{fmtDateTime(e.at)}</span>
              {e.loadId && <Button small kind="quiet" aria-label={`Challan for ${e.plate}`} onClick={() => setViewing({ id: e.loadId!, challan_no: e.challan ?? "" })}><Eye size={16} /></Button>}
            </li>))}</ul>
        )}
      </Card>
      {viewing && <ChallanViewer load={viewing} site={siteRow?.name} onClose={() => setViewing(null)} />}
      {running && ((stream && cameras.length > 1) || trained > 0) && <details className="rounded-sm border border-line bg-card">
        <summary className="min-h-11 px-4 py-2.5 font-medium">Gate settings</summary>
        <div className="grid gap-4 border-t border-line p-4">
          {stream && cameras.length > 1 && <Field label="Switch camera"><Select value={current} onChange={(e) => void start(onPhone() ? "phone" : "laptop", e.target.value)} options={cameras.map((c, i) => ({ value: c.deviceId, label: c.label || `Camera ${i + 1}` }))} /></Field>}
          {trained > 0 && <Field label="Wait for the material to be visible" hint="After this, the truck's usual material is used."><Select value={String(wait)} onChange={(e) => setWait(Number(e.target.value))} options={[{ value: "10", label: "10 seconds" }, { value: "20", label: "20 seconds" }, { value: "60", label: "1 minute" }, { value: "180", label: "3 minutes" }]} /></Field>}
        </div>
      </details>}
    </div>
  );
}
