"use client";
import { useDeferredValue, useState } from "react";
import { Download, Eye } from "lucide-react";
import { fmtDateTime, n1 } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { Load, Site } from "@/lib/types";
import { ChallanViewer } from "./challan-viewer";
import { q, useData } from "./hooks";
import { ProofCount } from "./proof-count";
import { MaterialTag, useMaterials } from "./materials";
import { OutgoingTrips } from "./outgoing-trips";
import { btnClass, Button, Card, Empty, Field, Input, Plate, Select, Table, Waiting } from "./ui";

const PAGE = 50;

export function ChallansTab() {
  const { all } = useMaterials();
  const [way, setWay] = useState("in");
  const [site, setSite] = useState("");
  const [material, setMaterial] = useState("");
  const [plate, setPlate] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [viewing, setViewing] = useState<Load | null>(null);
  const search = useDeferredValue(plate.toUpperCase().replace(/[^A-Z0-9]/g, ""));
  const sites = useData("challan-sites", () => q<Pick<Site, "id" | "name">[]>(db().from("sites").select("id, name").order("created_at")));
  const { data: rows, error, reload } = useData(`challans-${site}-${material}-${search}-${limit}`, async () => {
    let query = db().from("material_loads").select("*").order("entry_at", { ascending: false }).limit(limit + 1);
    if (site) query = query.eq("site_id", site);
    if (material) query = query.eq("material", material);
    if (search) query = query.ilike("plate", `%${search.split("").join("%")}%`); // plates are stored with spaces
    return q<Load[]>(query);
  });

  return (
    <Card title="Auto-Challans">
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Challans"><Select value={way} onChange={(e) => setWay(e.target.value)} options={[{ value: "in", label: "Material delivered" }, { value: "out", label: "Outgoing murrum" }]} /></Field>
        <Field label="Site"><Select value={site} onChange={(e) => setSite(e.target.value)} options={[{ value: "", label: "All sites" }, ...(sites.data ?? []).map((s) => ({ value: s.id, label: s.name }))]} /></Field>
        {way === "in" && <Field label="Material"><Select value={material} onChange={(e) => setMaterial(e.target.value)} options={[{ value: "", label: "All materials" }, ...all.filter((m) => m.kind === "supply").map((m) => ({ value: m.material, label: m.material }))]} /></Field>}
        <Field label="Number plate"><Input value={plate} onChange={(e) => setPlate(e.target.value)} placeholder="0705" /></Field>
      </div>
      {way === "out" ? <OutgoingTrips site={site || undefined} plate={search} sites={sites.data ?? []} /> : !rows ? <Waiting error={error} retry={reload} /> : !rows.length ? <Empty>No challans match these filters.</Empty> : (
        <Table head={["Challan", "Entry time", "Vehicle", "Material", "Brass", "Site", "Photos", ""]}>
          {rows.slice(0, limit).map((l) => (
            <tr key={l.id}>
              <td className="font-medium whitespace-nowrap">{l.challan_no}</td>
              <td className="whitespace-nowrap">{fmtDateTime(l.entry_at)}</td>
              <td><Plate>{l.plate}</Plate></td>
              <td><MaterialTag>{l.material}</MaterialTag></td>
              <td className="tabular-nums">{n1(l.brass)}</td>
              <td className="min-w-40">{sites.data?.find((s) => s.id === l.site_id)?.name}</td>
              <td><ProofCount load={l} /></td>
              <td><span className="flex justify-end">
                <Button small kind="quiet" onClick={() => setViewing(l)} aria-label={`View ${l.challan_no}`}><Eye size={17} /></Button>
                <a href={`/api/loads/${l.id}/challan?download`} aria-label={`Download ${l.challan_no}`} className={btnClass("quiet", true)}><Download size={17} /></a>
              </span></td>
            </tr>
          ))}
        </Table>
      )}
      {way === "in" && rows && rows.length > limit && <div className="mt-4 text-center"><Button onClick={() => setLimit(limit + PAGE)}>Show older challans</Button></div>}
      {viewing && <ChallanViewer load={viewing} site={sites.data?.find((s) => s.id === viewing.site_id)?.name} onClose={() => { setViewing(null); void reload(); }} />}
    </Card>
  );
}
