"use client";
import { useState } from "react";
import Link from "next/link";
import { ChevronRight, Plus } from "lucide-react";
import { q, useData } from "@/components/hooks";
import { SiteForm } from "@/components/site-form";
import { Badge, Button, Empty, Modal, PageShell, Progress, Waiting } from "@/components/ui";
import { m3ToBrass, pitVolumeM3 } from "@/lib/domain";
import { n1 } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { Client, Site, SiteProgress } from "@/lib/types";

export default function SitesPage() {
  const [adding, setAdding] = useState(false);
  const { data, error, reload } = useData("sites", async () => {
    const [sites, progress, clients] = await Promise.all([
      q<Site[]>(db().from("sites").select("*").order("status").order("created_at")),
      q<SiteProgress[]>(db().from("site_progress").select("*")),
      q<Client[]>(db().from("clients").select("*").order("name")),
    ]);
    return { sites, progress, clients };
  }, 8000);

  return (
    <PageShell title="Ongoing Sites" action={<Button kind="primary" onClick={() => setAdding(true)} disabled={!data}><Plus size={18} /> Add site</Button>}>
      {!data ? <Waiting error={error} retry={reload} /> : !data.sites.length ? <Empty>No sites yet. Add your first site to start tracking deliveries.</Empty> : (
        <ul className="space-y-3">
          {data.sites.map((s) => {
            const p = data.progress.find((x) => x.site_id === s.id);
            const pit = m3ToBrass(pitVolumeM3(s));
            return (
              <li key={s.id}>
                <Link href={`/sites/${s.id}`} className="bracket block rounded-sm border border-line bg-card p-4 sm:p-5">
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-display text-2xl font-semibold">{s.name}</span>
                    <Badge tone={s.status === "Active" ? "ok" : s.status === "On Hold" ? "warning" : "unknown"}>{s.status}</Badge>
                    <ChevronRight size={20} className="ml-auto text-muted" />
                  </span>
                  <span className="block text-muted">{data.clients.find((c) => c.id === s.client_id)?.name ?? "No client linked"}{s.location && ` · ${s.location}`}</span>
                  <span className="mt-4 grid gap-4 sm:grid-cols-2">
                    {s.site_type !== "Excavation Only" && <span><span className="mb-1.5 flex justify-between text-sm"><span>Material delivered</span><span className="tabular-nums">{n1(p?.delivered_brass ?? 0)} / {n1(s.target_brass)} brass</span></span><Progress label={`${s.name} material delivered`} value={p?.delivered_brass ?? 0} max={s.target_brass} /></span>}
                    {pit > 0 && s.site_type !== "Material Supply Only" && <span><span className="mb-1.5 flex justify-between text-sm"><span>Murrum removed</span><span className="tabular-nums">{n1(p?.excavated_brass ?? 0)} / {n1(pit)} brass</span></span><Progress label={`${s.name} murrum removed`} value={p?.excavated_brass ?? 0} max={pit} /></span>}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {data && <Modal title="Add site" open={adding} onClose={() => setAdding(false)}><SiteForm clients={data.clients} onSaved={() => { setAdding(false); reload(); }} /></Modal>}
    </PageShell>
  );
}
