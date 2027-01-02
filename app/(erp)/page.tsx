"use client";
import Link from "next/link";
import { ChevronRight, FileText, HardHat, Truck, Users, type LucideIcon } from "lucide-react";
import { AccountMenu } from "@/components/account-menu";
import { q, useData } from "@/components/hooks";
import { useProfile } from "@/components/providers";
import { SiteBackground } from "@/components/site-background";
import { Badge, Button } from "@/components/ui";
import { vehicleAlerts, type Level } from "@/lib/domain";
import { inr, n1 } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { ClientSummary, Site, SiteProgress, Vehicle } from "@/lib/types";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

async function loadHome() {
  const s = db();
  const count = (table: string) => s.from(table).select("id", { count: "exact", head: true });
  const [sites, progress, vehicles, clients, loads, days, bills] = await Promise.all([
    q<Site[]>(s.from("sites").select("*").eq("status", "Active").order("created_at")),
    q<SiteProgress[]>(s.from("site_progress").select("*")),
    q<Vehicle[]>(s.from("vehicles").select("*")),
    q<ClientSummary[]>(s.from("client_summary").select("*")),
    count("material_loads"), count("excavator_challans"), count("bills"),
  ]);
  if (loads.error || days.error || bills.error) throw new Error("Could not count documents. If you have just updated the ERP, run supabase/schema.sql again in Supabase.");
  return { sites, progress, vehicles, clients, challans: (loads.count ?? 0) + (days.count ?? 0), bills: bills.count ?? 0 };
}

export default function Home() {
  const me = useProfile();
  const { data, error, reload } = useData("home", loadHome, 10_000);

  const first = data?.sites[0];
  const fp = data?.progress.find((p) => p.site_id === first?.id);
  const expiring = data?.vehicles.filter((v) => vehicleAlerts(v).some((a) => a.level === "critical")).length ?? 0;
  const linked = data?.clients.reduce((a, c) => a + c.site_count, 0) ?? 0;
  const due = data?.clients.reduce((a, c) => a + Number(c.balance), 0) ?? 0;
  const shortName = first?.name.split(" - ").pop();

  const cards: { href: string; icon: LucideIcon; title: string; sub?: string; badge?: string | number; tone: Level }[] = [
    { href: "/sites", icon: HardHat, title: "Ongoing Sites", tone: "ok", badge: data && `${data.sites.length} live`,
      sub: data && (first && fp ? `${shortName}: ${n1(fp.delivered_brass)} of ${n1(first.target_brass)} brass` : "Add your first site") },
    { href: "/vehicles", icon: Truck, title: "Vehicle Details", tone: expiring ? "critical" : data?.vehicles.length ? "ok" : "unknown", badge: data && (expiring ? `${expiring} expiring` : plural(data.vehicles.length, "truck")),
      sub: data && (data.vehicles.length ? `${plural(data.vehicles.length, "vehicle")} · ${expiring ? `${expiring} expiring soon` : "no urgent renewals"}` : "Add your first truck") },
    { href: "/clients", icon: Users, title: "Clients", tone: due > 0 ? "warning" : "unknown", badge: data && (due > 0 ? `${inr(due)} due` : plural(data.clients.length, "client")),
      sub: data && `${plural(data.clients.length, "client")} · ${plural(linked, "linked site")}` },
    { href: "/documents", icon: FileText, title: "Documents", tone: "unknown", badge: data && plural(data.challans, "challan"),
      sub: data && `Bills, Reports, Challans · ${plural(data.bills, "bill")}` },
  ];

  return (
    <div className="mx-auto flex h-dvh min-h-[28rem] max-w-3xl flex-col px-5 pb-5 sm:px-8 sm:pb-8">
      <SiteBackground />
      <header className="flex shrink-0 items-center gap-3 py-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold sm:text-3xl">LUNAR ERP</h1>
          <p className="truncate text-sm text-muted">{me.company_name || "Add your company name in Company Profile"}</p>
        </div>
        <AccountMenu />
      </header>
      {error && <div role="alert" className="mb-3 flex items-center justify-between gap-3 rounded-sm bg-crit-bg px-4 py-3 text-crit"><span>Couldn&apos;t load live figures. {error}</span><Button small onClick={reload}>Try again</Button></div>}
      <main className="flex min-h-0 flex-1 flex-col justify-center gap-3 sm:gap-4">
        {cards.map(({ href, icon: Icon, title, sub, badge, tone }) => (
          <Link key={href} href={href} className="bracket glass group flex min-h-20 flex-1 items-center gap-4 rounded-sm px-4 py-2 sm:max-h-36 sm:gap-6 sm:px-6">
            <span className="grid size-12 shrink-0 place-items-center rounded-sm border border-white/15 bg-black/40 text-accent sm:size-14"><Icon size={28} strokeWidth={1.8} /></span>
            <span className="min-w-0 flex-1">
              <span className="block font-display text-2xl leading-tight font-semibold sm:text-3xl">{title}</span>
              {sub ? <span className="mt-0.5 block truncate text-[0.95rem] text-[#b6bcc5]">{sub}</span> : <span className="mt-2 block h-4 w-44 max-w-full animate-pulse rounded bg-line" />}
            </span>
            {badge !== undefined && <span className="shrink-0 font-mono"><Badge tone={tone} icon={false}>{badge}</Badge></span>}
            <ChevronRight size={20} className="hidden shrink-0 text-muted group-hover:text-accent sm:block" />
          </Link>
        ))}
      </main>
    </div>
  );
}
