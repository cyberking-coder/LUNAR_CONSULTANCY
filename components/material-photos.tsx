"use client";
import { useEffect, useRef, useState } from "react";
import { Camera, ImageUp, Square, Trash2 } from "lucide-react";
import { classify, squares, type Sample } from "@/lib/material-vision";
import { db } from "@/lib/supabase/client";
import { q, qWrite, useData } from "./hooks";
import { MaterialTag, useMaterials } from "./materials";
import { useToast } from "./providers";
import { useCamera } from "./use-camera";
import { ActionButton, Badge, Banner, Button, Card, Field, Select, Waiting } from "./ui";

const EMPTY = "__empty";
const GOOD = 5; // photos per material before recognition is dependable

/** The middle 60% of a picture: what the person is asked to fill with the material. */
const middle = (src: CanvasImageSource, w: number, h: number) => squares(src, w * 0.2, h * 0.2, w * 0.6, h * 0.6, w);

export function MaterialPhotos() {
  const toast = useToast();
  const { video, attach, stream, error: camError, start, stop } = useCamera();
  const { supply } = useMaterials();
  const [choice, setChoice] = useState("");
  const [guess, setGuess] = useState("");
  const { data, error, reload } = useData("samples", () => q<(Sample & { id: string })[]>(db().from("material_samples").select("id, material, features").order("created_at", { ascending: false })));
  const target = choice || supply[0] || "";

  // Live check: what would the gate camera say right now?
  const samples = useRef<Sample[]>([]);
  useEffect(() => { samples.current = data ?? []; });
  useEffect(() => {
    if (!stream) return;
    const t = setInterval(() => {
      const v = video.current;
      if (!v?.videoWidth || !samples.current.length) return;
      const r = classify(middle(v, v.videoWidth, v.videoHeight), samples.current);
      setGuess(r ? `Looks like ${r.material}` : "Not sure");
    }, 800);
    return () => { clearInterval(t); setGuess(""); };
  }, [stream, video]);

  async function add(features: number[][]) { await q(db().from("material_samples").insert({ material: target === EMPTY ? null : target, features })); }
  if (!data) return <Waiting error={error} retry={reload} />;
  const groups = [...supply.map((m) => ({ key: m, name: m, rows: data.filter((s) => s.material === m) })), { key: EMPTY, name: "Empty gate", rows: data.filter((s) => s.material === null) }];
  return (
    <div className="grid items-start gap-4 md:grid-cols-2">
      <Card title="Add photos">
        <div className="space-y-4">
          <Field label="What is in the picture?"><Select value={target} onChange={(e) => setChoice(e.target.value)} options={[...supply.map((m) => ({ value: m, label: m })), { value: EMPTY, label: "Empty gate (no material)" }]} /></Field>
          <div className="relative grid aspect-[4/3] place-items-center overflow-hidden rounded-lg bg-[#17191c] text-white">
            <video ref={attach} autoPlay playsInline muted className="absolute inset-0 size-full object-cover" />
            {stream ? <><span className="pointer-events-none absolute inset-[20%] rounded border-2 border-dashed border-white" />{guess && <span className="absolute bottom-2 left-2 rounded bg-black/75 px-2 py-1 text-sm">{guess}</span>}</>
              : <button onClick={() => void start()} className="z-1 inline-flex min-h-12 items-center gap-2 rounded-lg bg-accent px-5 font-semibold text-[#17191c]"><Camera size={20} /> Start camera</button>}
          </div>
          {camError && <p role="alert" className="text-sm text-crit">{camError}</p>}
          <p className="text-sm text-muted">{target === EMPTY ? "Show the gate with no truck or material in it." : "Fill the dashed box with the material."} Use the gate camera from its usual position and distance.</p>
          <div className="flex flex-wrap gap-2">
            {stream && <ActionButton kind="primary" className="flex-1" action={async () => { const v = video.current; if (!v?.videoWidth) throw new Error("The camera is still starting."); await add(middle(v, v.videoWidth, v.videoHeight)); await reload(); }} done="Photo added"><Camera size={18} /> Add photo</ActionButton>}
            <label className="inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border border-line bg-card px-3 font-medium whitespace-nowrap focus-within:outline-2 focus-within:outline-accent"><ImageUp size={18} /> Choose photos
              <input type="file" multiple accept="image/*" className="sr-only" onChange={async (e) => {
                const files = [...(e.target.files ?? [])]; e.target.value = "";
                let ok = 0;
                for (const f of files) try { const b = await createImageBitmap(f); await add(middle(b, b.width, b.height)); b.close(); ok++; } catch (err) { toast(`${f.name}: ${(err as Error).message}`, "error"); }
                await reload(); if (ok) toast(`${ok} ${ok === 1 ? "photo" : "photos"} added`);
              }} /></label>
            {stream && <Button onClick={stop} aria-label="Stop camera"><Square size={16} /></Button>}
          </div>
        </div>
      </Card>
      <div className="space-y-4">
        <Card title="What the camera has learned">
          <ul className="divide-y divide-line">{groups.map((g) => (
            <li key={g.key} className="flex items-center gap-3 py-2.5"><span className="flex-1">{g.key === EMPTY ? g.name : <MaterialTag>{g.name}</MaterialTag>}</span>
              <Badge tone={g.rows.length >= GOOD ? "ok" : g.rows.length ? "warning" : "unknown"}>{g.rows.length} of {GOOD} photos</Badge>
              <ActionButton small kind="quiet" disabled={!g.rows.length} aria-label={`Remove last ${g.name} photo`} action={async () => { await qWrite(db().from("material_samples").delete().eq("id", g.rows[0].id).select("id")); await reload(); }} done="Last photo removed"><Trash2 size={17} /></ActionButton></li>))}</ul>
        </Card>
        <Banner tone="unknown">Add at least {GOOD} photos of each material and of the empty gate, in the light you normally work in. Only colour and grain measurements are stored, not the photos. Materials that look alike can still be confused, so check the first few days of loads.</Banner>
      </div>
    </div>
  );
}
