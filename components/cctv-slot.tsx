"use client";
import { useEffect, useRef, useState } from "react";
import { Camera, Film, Link2, X } from "lucide-react";
import { cameraUrl, isWebStream } from "@/lib/domain";
import { fmtTime } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { CameraSlot, MachineState } from "@/lib/types";
import { qWrite, useNow } from "./hooks";
import { useToast } from "./providers";
import { Button, Field, Form, Input, Modal } from "./ui";

export type Motion = "none" | "moving" | "still" | "unreadable";
const W = 64, H = 36;

/** One camera view: a local clip, this device's camera, or a network stream. Reports motion once a second. */
export function CctvSlot({ slot, state, onMotion, onSaved }: { slot: CameraSlot; state: MachineState; onMotion: (m: Motion) => void; onSaved: () => void }) {
  const now = useNow();
  const toast = useToast();
  const video = useRef<HTMLVideoElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const [clip, setClip] = useState("");
  const [live, setLive] = useState<MediaStream | null>(null);
  const [motion, setMotion] = useState<Motion>("none");
  const [editing, setEditing] = useState(false);
  const [broken, setBroken] = useState("");
  const streamOk = !!slot.stream_url && broken !== slot.stream_url;
  const active = !!clip || !!live || streamOk;

  useEffect(() => { if (video.current && live) video.current.srcObject = live; }, [live]);
  useEffect(() => () => { live?.getTracks().forEach((t) => t.stop()); }, [live]);
  useEffect(() => () => { if (clip) URL.revokeObjectURL(clip); }, [clip]);

  const report = useRef(onMotion);
  useEffect(() => { report.current = onMotion; });
  useEffect(() => {
    if (!active) return;
    const canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    let prev: Uint8ClampedArray | null = null;
    const set = (m: Motion) => { setMotion(m); report.current(m); };
    const t = setInterval(() => {
      const src = video.current ?? img.current;
      if (!src || (src instanceof HTMLVideoElement ? src.readyState < 2 : !src.naturalWidth)) return;
      try {
        ctx.drawImage(src, 0, 0, W, H);
        const px = ctx.getImageData(0, 0, W, H).data;
        if (prev) {
          let changed = 0;
          for (let i = 0; i < px.length; i += 4) if (Math.abs(px[i] - prev[i]) + Math.abs(px[i + 1] - prev[i + 1]) + Math.abs(px[i + 2] - prev[i + 2]) > 60) changed++;
          set(changed / (W * H) > 0.01 ? "moving" : "still");
        }
        prev = px;
      } catch {
        set("unreadable"); // another site's stream can be shown but not analysed
      }
    }, 1000);
    return () => { clearInterval(t); set("none"); };
  }, [active, clip, live, slot.stream_url]);

  const status = !active ? "No camera" : motion === "moving" ? "Motion" : motion === "still" ? "No motion" : motion === "unreadable" ? "Live, motion not readable" : "Starting";
  const stop = () => { setClip(""); setLive(null); };

  return (
    <div className="min-w-0">
      <div className="relative aspect-video overflow-hidden rounded-sm border border-line bg-black text-white">
        {clip || live ? <video ref={video} src={clip || undefined} autoPlay muted loop playsInline className="size-full object-cover" />
          // eslint-disable-next-line @next/next/no-img-element -- MJPEG camera stream, cannot go through the image optimiser
          : streamOk ? <img ref={img} src={slot.stream_url} alt={`${slot.label} live view`} onError={() => setBroken(slot.stream_url)} className="size-full object-cover" />
          : <div className="grid size-full place-items-center px-4 text-center text-sm text-[#a0a6ab]">{slot.stream_url ? "Can't reach this stream. Check the address and that this page can open it." : "Nothing attached"}</div>}
        <span className="absolute top-2 left-2 rounded bg-black/70 px-1.5 py-0.5 text-xs">{slot.label}</span>
        {active && <span className="absolute top-2 right-2 rounded bg-black/70 px-1.5 py-0.5 text-xs tabular-nums">{fmtTime(now)}</span>}
        <span className="absolute bottom-2 left-2 flex items-center gap-1.5 rounded bg-black/70 px-1.5 py-0.5 text-xs">
          <span className={`size-2 rounded-full ${motion === "moving" ? "bg-[#62d275]" : active ? "bg-[#f5c451]" : "bg-[#777]"}`} />{status}{active && ` · ${state === "Off" ? "Shift ended" : state}`}
        </span>
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1">
        <label className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-muted focus-within:outline-2 focus-within:outline-accent hover:bg-sunk hover:text-ink"><Film size={16} /> Clip
          <input type="file" accept="video/*" className="sr-only" aria-label={`Attach a clip to ${slot.label}`} onChange={(e) => { const f = e.target.files?.[0]; if (f) { stop(); setClip(URL.createObjectURL(f)); } e.target.value = ""; }} /></label>
        <Button small kind="quiet" className="px-2" onClick={async () => {
          if (!navigator.mediaDevices) return toast("The camera needs https or localhost.", "error");
          try { const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } }); stop(); setLive(s); } catch { toast("Camera access was blocked. Allow it in your browser's site settings.", "error"); }
        }}><Camera size={16} /> Camera</Button>
        <Button small kind="quiet" className="px-2" onClick={() => setEditing(true)}><Link2 size={16} /> Stream</Button>
        {(clip || live) && <Button small kind="quiet" className="px-2" onClick={stop}><X size={16} /> Remove</Button>}
      </div>
      <Modal title={`${slot.label} stream`} open={editing} onClose={() => setEditing(false)}>
        <Form submit="Save stream" onSubmit={async (f) => {
          const url = cameraUrl(String(f.get("url")));
          if (url && !isWebStream(url)) throw new Error("This view can't show rtsp cameras. Use an http:// address.");
          await qWrite(db().from("camera_slots").update({ stream_url: url }).eq("id", slot.id).select("id"));
          setBroken(""); setEditing(false); onSaved();
        }}>
          <Field label="MJPEG stream address" wide hint="IP Webcam on Android uses http://<phone-ip>:8080/video. Leave empty to remove."><Input name="url" defaultValue={slot.stream_url} placeholder="http://192.168.1.20:8080/video" /></Field>
        </Form>
      </Modal>
    </div>
  );
}
