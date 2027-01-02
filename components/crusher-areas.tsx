"use client";
import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { n1 } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { Crusher } from "@/lib/types";
import { q, qWrite, useData } from "./hooks";
import { LocationSearch, type Spot } from "./location-search";
import { Button, Card, Confirm, Field, Form, Input, Modal, NumberInput, Waiting } from "./ui";

/** Crushers and quarries shared by all sites. Optional. */
export function CrusherAreas() {
  const [editing, setEditing] = useState<Crusher | "new" | null>(null);
  const [deleting, setDeleting] = useState<Crusher | null>(null);
  const { data, error, reload } = useData("crushers", () => q<Crusher[]>(db().from("crushers").select("*").order("name")));
  return (
    <Card title="Crusher Areas" action={<Button small onClick={() => setEditing("new")}><Plus size={16} /> Add crusher</Button>}>
      <p className="mb-3 text-muted">Optional, and shared by all sites. Live Fleet Tracking shows when a truck is at a crusher and when it left.</p>
      {!data ? <Waiting error={error} retry={reload} /> : data.length > 0 && (
        <ul className="divide-y divide-line">{data.map((c) => (
          <li key={c.id} className="flex items-center gap-3 py-2.5">
            <span className="min-w-0 flex-1"><b className="block">{c.name}</b><span className="block truncate text-sm text-muted">{[c.area_label, `${n1(c.radius_km)} km around`].filter(Boolean).join(" · ")}</span></span>
            <Button small kind="quiet" onClick={() => setEditing(c)} aria-label={`Edit ${c.name}`}><Pencil size={17} /></Button>
            <Button small kind="quiet" onClick={() => setDeleting(c)} aria-label={`Delete ${c.name}`}><Trash2 size={17} /></Button>
          </li>))}</ul>
      )}
      <Modal title={editing === "new" ? "Add crusher" : "Edit crusher"} open={!!editing} onClose={() => setEditing(null)}>
        {editing && <CrusherForm crusher={editing === "new" ? undefined : editing} onSaved={() => { setEditing(null); void reload(); }} />}
      </Modal>
      {deleting && <Confirm title={`Delete ${deleting.name}?`} label="Delete crusher" onClose={() => setDeleting(null)} body="Trucks will no longer be shown as waiting here. Sites, loads and challans stay as they are."
        onConfirm={async () => { await qWrite(db().from("crushers").delete().eq("id", deleting.id).select("id")); setDeleting(null); void reload(); }} />}
    </Card>
  );
}

function CrusherForm({ crusher, onSaved }: { crusher?: Crusher; onSaved: () => void }) {
  const [name, setName] = useState(crusher?.name ?? "");
  const [label, setLabel] = useState(crusher?.area_label ?? "");
  const [spot, setSpot] = useState<Spot | null>(crusher ? { lat: crusher.lat, lng: crusher.lng } : null);
  const [radius, setRadius] = useState(String(crusher?.radius_km ?? 1.5));
  return (
    <Form submit={crusher ? "Save changes" : "Add crusher"} onSubmit={async () => {
      if (!spot) throw new Error("Choose the place from the suggestions, or put the pin on the map.");
      const row = { name: name.trim(), area_label: label.trim(), ...spot, radius_km: Number(radius) };
      if (crusher) await qWrite(db().from("crushers").update(row).eq("id", crusher.id).select("id")); else await q(db().from("crushers").insert(row));
      onSaved();
    }}>
      <LocationSearch label="Area" value={label} onText={setLabel} spot={spot} onSpot={setSpot} radiusKm={Number(radius) || undefined} placeholder="Nighoje, Wagholi, Jambhulwadi…"
        onPick={(p) => { setLabel(p.label); setSpot({ lat: p.lat, lng: p.lng }); if (!name.trim()) setName(p.name); }} />
      <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} /></Field>
      <Field label="Circle around it (km)"><NumberInput required min={0.1} max={20} value={radius} onChange={(e) => setRadius(e.target.value)} /></Field>
    </Form>
  );
}
