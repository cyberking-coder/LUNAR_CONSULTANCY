"use client";
import { useDeferredValue, useState } from "react";
import { Download, Eye, FilePlus2, ImageIcon } from "lucide-react";
import { fmtDateTime, n1 } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { Load, Site } from "@/lib/types";
import { api, q, useData } from "./hooks";
import { MaterialTag, useMaterials } from "./materials";
import { ActionButton, btnClass, Button, Card, Empty, Field, Input, Plate, Select, Table, Waiting } from "./ui";

const PAGE = 50;

export function ChallansTab() {
  const { all } = useMaterials();
  const [site, setSite] = useState("");
  const [material, setMaterial] = useState("");
  const [plate, setPlate] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [progress, setProgress] = useState("");
  const search = useDeferredValue(plate.toUpperCase().replace(/[^A-Z0-9]/g, ""));
  const sites = useData("challan-sites", () => q<Pick<Site, "id" | "name">[]>(db().from("sites").select("id, name").order("created_at")));
  const { data, error, reload } = useData(`challans-${site}-${material}-${search}-${limit}`, async () => {
    let query = db().from("material_loads").select("*").order("entry_at", { ascending: false }).limit(limit + 1);
    if (site) query = query.eq("site_id", site);
    if (material) query = query.eq("material", material);
    if (search) query = query.ilike("plate", `%${search.split("").join("%")}%`); // plates are stored with spaces
    const [rows, missing] = await Promise.all([q<Load[]>(query), q<{ id: string }[]>(db().from("material_loads").select("id").is("challan_path", null).limit(500))]);
    return { rows, missing };
  });

  return (
    <Card title="Auto-Challans" action={!!data?.missing.length && (
      <ActionButton small done="Challan PDFs saved" action={async () => {
        const ids = data.missing.map((m) => m.id);
        try {
          for (let i = 0; i < ids.length; i += 4) {
            setProgress(`Saving ${Math.min(i + 4, ids.length)} of ${ids.length}`);
            await Promise.all(ids.slice(i, i + 4).map((id) => api(`/api/loads/${id}/challan?prepare`)));
          }
        } finally { setProgress(""); await reload(); }
      }}><FilePlus2 size={16} /> {progress || `Save ${data.missing.length} missing PDFs`}</ActionButton>)}>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Field label="Site"><Select value={site} onChange={(e) => setSite(e.target.value)} options={[{ value: "", label: "All sites" }, ...(sites.data ?? []).map((s) => ({ value: s.id, label: s.name }))]} /></Field>
        <Field label="Material"><Select value={material} onChange={(e) => setMaterial(e.target.value)} options={[{ value: "", label: "All materials" }, ...all.filter((m) => m.kind === "supply").map((m) => ({ value: m.material, label: m.material }))]} /></Field>
        <Field label="Number plate"><Input value={plate} onChange={(e) => setPlate(e.target.value)} placeholder="0705" /></Field>
      </div>
      {!data ? <Waiting error={error} retry={reload} /> : !data.rows.length ? <Empty>No challans match these filters.</Empty> : (
        <Table head={["Challan", "Entry time", "Vehicle", "Material", "Brass", "Site", ""]}>
          {data.rows.slice(0, limit).map((l) => (
            <tr key={l.id}>
              <td className="font-medium whitespace-nowrap">{l.challan_no}</td>
              <td className="whitespace-nowrap">{fmtDateTime(l.entry_at)}</td>
              <td><Plate>{l.plate}</Plate></td>
              <td><MaterialTag>{l.material}</MaterialTag></td>
              <td className="tabular-nums">{n1(l.brass)}</td>
              <td className="min-w-40">{sites.data?.find((s) => s.id === l.site_id)?.name}</td>
              <td><span className="flex justify-end">
                {l.snapshot_path && <a href={`/api/files?path=${encodeURIComponent(l.snapshot_path)}`} target="_blank" rel="noreferrer" aria-label={`View snapshot for ${l.challan_no}`} className={btnClass("quiet", true)}><ImageIcon size={17} /></a>}
                <a href={`/api/loads/${l.id}/challan`} target="_blank" rel="noreferrer" aria-label={`View ${l.challan_no}`} className={btnClass("quiet", true)}><Eye size={17} /></a>
                <a href={`/api/loads/${l.id}/challan?download`} aria-label={`Download ${l.challan_no}`} className={btnClass("quiet", true)}><Download size={17} /></a>
              </span></td>
            </tr>
          ))}
        </Table>
      )}
      {data && data.rows.length > limit && <div className="mt-4 text-center"><Button onClick={() => setLimit(limit + PAGE)}>Show older challans</Button></div>}
    </Card>
  );
}
