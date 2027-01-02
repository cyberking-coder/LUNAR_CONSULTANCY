"use client";
import Link from "next/link";
import { ChevronRight, FileText, HardHat, Truck, Users, type LucideIcon } from "lucide-react";
import { AccountMenu } from "@/components/account-menu";
import { q, useData } from "@/components/hooks";
import { OperationsHero } from "@/components/operations-hero";
import { useDemoMode } from "@/components/providers";
import { Badge, Button } from "@/components/ui";
import { vehicleAlerts, type Level } from "@/lib/domain";
import { inr, n1 } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { ClientSummary, Site, SiteProgress, Vehicle } from "@/lib/types";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

async function loadHome() {
  const s = db();
  const [sites, progress, vehicles, clients, docs] = await Promise.all([
    q<Site[]>(s.from("sites").select("*").eq("status", "Active").order("created_at")),
    q<SiteProgress[]>(s.from("site_progress").select("*")),
    q<Vehicle[]>(s.from("vehicles").select("*")),
    q<ClientSummary[]>(s.from("client_summary").select("*")),
    s.from("documents").select("id", { count: "exact", head: true }).neq("kind", "archive"),
  ]);
  if (docs.error) throw new Error("Could not count documents");
  return { sites, progress, vehicles, clients, docs: docs.count ?? 0 };
}

export default function Home() {
  const [demo, setDemo] = useDemoMode();
  const { data, error, reload } = useData("home", loadHome, 10_000);

  const first = data?.sites[0];
  const fp = data?.progress.find((p) => p.site_id === first?.id);
  const expiring = data?.vehicles.filter((v) => vehicleAlerts(v).some((a) => a.level === "critical")).length ?? 0;
  const linked = data?.clients.reduce((a, c) => a + c.site_count, 0) ?? 0;
  const due = data?.clients.reduce((a, c) => a + Number(c.balance), 0) ?? 0;
  const shortName = first?.name.split(" - ").pop();

  const cards: { href: string; icon: LucideIcon; title: string; sub?: string; badge?: string | number; tone: Level }[] = [
    { href: "/sites", icon: HardHat, title: "Ongoing Sites", tone: "ok", badge: data && `${data.sites.length} live`,
      sub: data && [plural(data.sites.length, "active site"), first && fp && `${shortName}: ${n1(fp.delivered_brass)} of ${n1(first.target_brass)} brass`].filter(Boolean).join(" · ") },
    { href: "/vehicles", icon: Truck, title: "Vehicle Details", tone: expiring ? "critical" : "ok", badge: data && (expiring ? `${expiring} expiring` : "All valid"),
      sub: data && `${plural(data.vehicles.length, "vehicle")} · ${expiring ? `${expiring} expiring soon` : "no urgent renewals"}` },
    { href: "/clients", icon: Users, title: "Clients", tone: due > 0 ? "warning" : "ok", badge: data && (due > 0 ? `${inr(due)} due` : "All paid"),
      sub: data && `${plural(data.clients.length, "client")} · ${plural(linked, "linked site")}` },
    { href: "/documents", icon: FileText, title: "Documents", tone: "unknown", badge: data && plural(data.docs, "PDF"),
      sub: data && `Bills, Reports, Challans · ${plural(data.docs, "PDF")} stored` },
  ];

  return (
    <div className="mx-auto flex min-h-dvh max-w-2xl flex-col px-4 pb-8">
      <header className="flex items-center gap-3 py-5">
        <h1 className="text-2xl font-bold sm:text-3xl">LUNAR ERP</h1>
        <button role="switch" aria-checked={demo} onClick={() => setDemo(!demo)} title="Shortens the halt alert to 10 seconds and the idle alert to 15 seconds, and shows one-click demo buttons"
          className={`inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-sm font-medium ${demo ? "border-accent text-ink" : "border-edge text-muted hover:text-ink"}`}>
          <span className={`size-2 rounded-full ${demo ? "bg-accent" : "bg-edge"}`} /> Demo Mode
        </button>
        <span className="flex-1" />
        <AccountMenu />
      </header>
      {error && <div role="alert" className="mb-3 flex items-center justify-between gap-3 rounded-sm bg-crit-bg px-4 py-3 text-crit"><span>Couldn&apos;t load live figures. {error}</span><Button small onClick={reload}>Try again</Button></div>}
      <OperationsHero />
      <main className="flex flex-col gap-3 sm:gap-4">
        {cards.map(({ href, icon: Icon, title, sub, badge, tone }) => (
          <Link key={href} href={href} className="bracket group flex min-h-28 items-center gap-4 rounded-sm border border-line bg-card px-4 py-4 sm:min-h-30 sm:gap-6 sm:px-6">
            <span className="grid size-12 shrink-0 place-items-center rounded-sm border border-line bg-sunk text-accent sm:size-14"><Icon size={28} strokeWidth={1.8} /></span>
            <span className="min-w-0 flex-1">
              <span className="block font-display text-2xl leading-tight font-semibold sm:text-3xl">{title}</span>
              {sub ? <span className="mt-1 block text-[0.95rem] text-muted">{sub}</span> : <span className="mt-2 block h-4 w-44 max-w-full animate-pulse rounded bg-line" />}
            </span>
            {badge !== undefined && <span className="shrink-0 font-mono"><Badge tone={tone} icon={false}>{badge}</Badge></span>}
            <ChevronRight size={20} className="hidden shrink-0 text-muted group-hover:text-ink sm:block" />
          </Link>
        ))}
      </main>
    </div>
  );
}
