"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Pencil, ReceiptIndianRupee, Trash2 } from "lucide-react";
import { ExcavatorTab } from "@/components/excavator-tab";
import { GateTab } from "@/components/gate-tab";
import { q, qWrite, useData } from "@/components/hooks";
import { SiteForm } from "@/components/site-form";
import { Badge, btnClass, Button, Card, Confirm, Empty, Modal, PageShell, Progress, Stat, Tabs, Waiting } from "@/components/ui";
import { m3ToBrass, pitVolumeM3, SQFT_PER_SQM } from "@/lib/domain";
import { fmtDate, n1 } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { Client, Site, SiteProgress } from "@/lib/types";

type Tab = "overview" | "gate" | "excavator";

export function SiteView({ id }: { id: string }) {
  const router = useRouter();
  const [chosen, setTab] = useState<Tab>("overview");
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { data, error, reload } = useData(`site-${id}`, async () => {
    const [site, progress, clients] = await Promise.all([
      q<Site | null>(db().from("sites").select("*").eq("id", id).maybeSingle()),
      q<SiteProgress | null>(db().from("site_progress").select("*").eq("site_id", id).maybeSingle()),
      q<Client[]>(db().from("clients").select("*").order("name")),
    ]);
    return { site, progress, clients };
  }, 4000);

  if (!data) return <PageShell title="Site"><Waiting error={error} retry={reload} /></PageShell>;
  const { site, progress, clients } = data;
  if (!site || !progress) return <PageShell title="Site not found"><Empty>This site doesn&apos;t exist or was deleted. <Link href="/sites" className="font-medium underline">See all sites</Link></Empty></PageShell>;

  const pct = site.target_brass > 0 ? Math.round((progress.delivered_brass / site.target_brass) * 100) : 0;
  const left = Math.max(0, site.target_brass - progress.delivered_brass);
  const pitM3 = pitVolumeM3(site);
  const pit = m3ToBrass(pitM3);

  const material = site.site_type !== "Excavation Only", digging = site.site_type !== "Material Supply Only";
  const tabs = [{ id: "overview" as const, label: "Overview" }, ...(material ? [{ id: "gate" as const, label: "Material & Gate" }] : []), ...(digging ? [{ id: "excavator" as const, label: "Excavator" }] : [])];
  const tab = tabs.some((t) => t.id === chosen) ? chosen : "overview";

  return (
    <PageShell title={site.name} wide
      sub={<span className="flex flex-wrap items-center gap-2">{clients.find((c) => c.id === site.client_id)?.name ?? "No client linked"}<Badge tone={site.status === "Active" ? "ok" : site.status === "On Hold" ? "warning" : "unknown"}>{site.status}</Badge><Badge icon={false}>{site.site_type}</Badge></span>}
      action={<span className="flex flex-wrap gap-2"><Link href={`/documents/invoice?site=${id}`} className={btnClass("plain")}><ReceiptIndianRupee size={16} /> Monthly bill</Link><Button onClick={() => setEditing(true)}><Pencil size={16} /> Edit site</Button><Button kind="quiet" onClick={() => setDeleting(true)} aria-label="Delete site"><Trash2 size={18} /></Button></span>}>
      <Tabs label="Site sections" value={tab} onChange={setTab} tabs={tabs} />

      {tab === "overview" && (
        <div className="space-y-4">
          {material && <Card>
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <p><span className="font-mono text-4xl font-semibold tracking-tight sm:text-5xl tabular-nums">{n1(progress.delivered_brass)}</span><span className="text-xl text-muted"> / {n1(site.target_brass)} brass delivered</span></p>
              <p className="font-mono text-2xl font-semibold tabular-nums">{pct}%</p>
            </div>
            <Progress label="Material delivered" value={progress.delivered_brass} max={site.target_brass} />
            <p className="mt-3 text-muted">{progress.delivered_brass > site.target_brass ? `${n1(progress.delivered_brass - site.target_brass)} brass over target` : left === 0 ? "Target reached" : `${n1(left)} brass still to come`} · {progress.load_count} loads received</p>
          </Card>}
          <div className="grid gap-4 md:grid-cols-2">
            {material && <Card title="Material target">
              <dl className="grid grid-cols-2 gap-3">
                <Stat label="Site area" value={`${n1(site.area_sqft)} sq ft`} note={`${n1(site.area_sqft / SQFT_PER_SQM)} m²`} />
                <Stat label="Layer thickness" value={`${n1(site.layer_thickness_in)} in`} />
                <Stat label="Target" value={`${n1(site.target_brass)} brass`} note={site.target_is_manual ? "Set by hand" : "Calculated from area"} />
                <Stat label="Unbilled loads" value={progress.unbilled_loads} />
              </dl>
            </Card>}
            {digging && <Card title="Excavation pit">
              {pit > 0 ? (
                <dl className="grid grid-cols-2 gap-3">
                  <Stat label="L × B × D" value={`${n1(site.exc_length_m)} × ${n1(site.exc_breadth_m)} × ${n1(site.exc_depth_m)} m`} />
                  <Stat label="Total volume" value={`${n1(pitM3)} m³`} note={`${n1(pit)} brass`} />
                  <Stat label="Removed" value={`${n1(progress.excavated_brass)} brass`} note={`${progress.excavation_trips} trucks out`} />
                  <Stat label="Finish by" value={site.exc_target_date ? fmtDate(site.exc_target_date) : "Not set"} />
                </dl>
              ) : <p className="text-muted">No pit dimensions yet. Use Edit site to add length, breadth and depth.</p>}
            </Card>}
          </div>
        </div>
      )}
      {tab === "gate" && <GateTab site={site} onChange={reload} />}
      {tab === "excavator" && <ExcavatorTab site={site} progress={progress} onChange={reload} />}

      <Modal title="Edit site" open={editing} onClose={() => setEditing(false)}><SiteForm site={site} clients={clients} onSaved={() => { setEditing(false); reload(); }} /></Modal>
      {deleting && <Confirm title="Delete this site?" label="Delete site" onClose={() => setDeleting(false)}
        body={progress.load_count + progress.excavation_trips > 0 ? "This site has truck loads recorded, so it can't be deleted. Set its status to Completed instead." : `${site.name}, its camera and its excavators will be removed.`}
        onConfirm={async () => { await qWrite(db().from("sites").delete().eq("id", id).select("id")); router.push("/sites"); }} />}
    </PageShell>
  );
}
