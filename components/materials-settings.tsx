"use client";
import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { inr } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { Rate } from "@/lib/types";
import { q, qWrite, useData } from "./hooks";
import { MaterialTag, useMaterials } from "./materials";
import { useToast } from "./providers";
import { Badge, Button, Card, Confirm, Field, Form, Input, Modal, NumberInput, Table, Waiting } from "./ui";

export function MaterialsSettings() {
  const toast = useToast();
  const shared = useMaterials();
  const [editing, setEditing] = useState<Rate | "new" | null>(null);
  const [deleting, setDeleting] = useState<Rate | null>(null);
  const { data, error, reload } = useData("rates", () => q<Rate[]>(db().from("material_rates").select("*").order("kind", { ascending: false }).order("material")));
  if (!data) return <Waiting error={error} retry={reload} />;
  const m = editing === "new" ? undefined : editing ?? undefined;
  const refresh = async () => { await Promise.all([reload(), shared.reload()]); };
  return (
    <Card title="Materials & Rates" action={<Button small kind="primary" onClick={() => setEditing("new")}><Plus size={16} /> Add material</Button>}>
      <Table head={["Material", "Rate per brass", "GST", "Used for", ""]}>{data.map((x) => (
        <tr key={x.material}>
          <td className="font-medium"><MaterialTag>{x.material}</MaterialTag>{!x.active && <span className="ml-2"><Badge icon={false}>Hidden</Badge></span>}</td>
          <td className="tabular-nums">{inr(x.rate_per_brass)}</td><td>{x.gst_percent}%</td><td className="text-muted">{x.kind === "excavation" ? "Excavation" : "Deliveries"}</td>
          <td><span className="flex justify-end"><Button small kind="quiet" aria-label={`Edit ${x.material}`} onClick={() => setEditing(x)}><Pencil size={17} /></Button>{x.kind === "supply" && <Button small kind="quiet" aria-label={`Delete ${x.material}`} onClick={() => setDeleting(x)}><Trash2 size={17} /></Button>}</span></td>
        </tr>))}</Table>
      <p className="mt-4 text-sm text-muted">New rates apply to new bills only. The starting rates and GST are examples, so confirm them with your accountant.</p>
      <Modal title={m ? `Edit ${m.material}` : "Add material"} open={!!editing} onClose={() => setEditing(null)}>
        <Form submit={m ? "Save changes" : "Add material"} onSubmit={async (f) => {
          const row: Record<string, unknown> = { material: String(f.get("material")).trim(), rate_per_brass: Number(f.get("rate")), gst_percent: Number(f.get("gst")) };
          if (!row.material) throw new Error("Enter a name.");
          if (m) { if (m.kind === "supply") row.active = f.has("active"); await qWrite(db().from("material_rates").update(row).eq("material", m.material).select("material")); }
          else {
            const used = data.map((x) => x.color);
            row.color = [1, 3, 4, 5, 6, 7, 8, 2].find((c) => !used.includes(c)) ?? 1;
            await q(db().from("material_rates").insert(row));
          }
          setEditing(null); await refresh(); toast(m ? "Material updated" : "Material added");
        }}>
          <Field label="Name" wide hint={m ? "Renaming also updates your trucks and past loads. Bills and PDFs already made keep the old name." : undefined}><Input name="material" required maxLength={60} defaultValue={m?.material} /></Field>
          <Field label="Rate per brass (₹)"><NumberInput name="rate" required defaultValue={m?.rate_per_brass} /></Field>
          <Field label="GST %"><NumberInput name="gst" required max={100} defaultValue={m?.gst_percent ?? 5} /></Field>
          {m?.kind === "supply" && <label className="flex min-h-11 items-center gap-3 sm:col-span-2"><input type="checkbox" name="active" defaultChecked={m.active} className="size-5 accent-[var(--accent)]" /> Show in lists</label>}
        </Form>
      </Modal>
      {deleting && <Confirm title={`Delete ${deleting.material}?`} label="Delete material" onClose={() => setDeleting(null)} body="This works only if no truck or load uses it. Otherwise edit it and untick Show in lists."
        onConfirm={async () => { await qWrite(db().from("material_rates").delete().eq("material", deleting.material).select("material")); setDeleting(null); await refresh(); }} />}
    </Card>
  );
}
