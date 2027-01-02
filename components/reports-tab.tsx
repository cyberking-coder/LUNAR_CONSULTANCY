"use client";
import { useState } from "react";
import { Archive, Download, Eye, FileDown } from "lucide-react";
import { Bar, BarChart, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { bytes, fmtDateTime, fmtMonth, fmtPeriod, n1, shortDuration, thisMonth } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { Doc, LogStats, MonthlyReport, Site } from "@/lib/types";
import { api, q, useData } from "./hooks";
import { useLatestMonth } from "./latest-month";
import { useMaterials } from "./materials";
import { useToast } from "./providers";
import { ActionButton, btnClass, Button, Card, Empty, Field, Input, Modal, Select, Stat, Table, Waiting } from "./ui";

/** Horizontal bars with the value at the end of each bar. */
function Bars({ rows, unit, label }: { rows: { name: string; value: number; color?: string }[]; unit: string; label: string }) {
  if (!rows.length) return <p className="text-muted">Nothing recorded this month.</p>;
  return (
    <div role="img" aria-label={`${label}: ${rows.map((r) => `${r.name} ${n1(r.value)} ${unit}`).join(", ")}`} style={{ height: rows.length * 42 + 8 }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 76, bottom: 0, left: 0 }} barSize={18}>
          <XAxis type="number" hide domain={[0, "dataMax"]} />
          <YAxis type="category" dataKey="name" width={118} axisLine={false} tickLine={false} tick={{ fill: "var(--ink)", fontSize: 14 }} />
          <Tooltip cursor={{ fill: "var(--sunk)" }} formatter={(v) => [`${n1(Number(v))} ${unit}`, label]} contentStyle={{ background: "var(--card)", border: "1px solid var(--line)", borderRadius: 8, color: "var(--ink)" }} itemStyle={{ color: "var(--ink)" }} />
          <Bar dataKey="value" radius={[0, 4, 4, 0]} isAnimationActive={false}>
            {rows.map((r) => <Cell key={r.name} fill={r.color ?? "var(--s-1)"} />)}
            <LabelList dataKey="value" position="right" formatter={(v) => `${n1(Number(v))} ${unit}`} style={{ fill: "var(--ink)", fontSize: 14 }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ReportsTab() {
  const { color } = useMaterials();
  const toast = useToast();
  const latest = useLatestMonth();
  const [chosen, setMonth] = useState("");
  const month = chosen || latest;
  const [site, setSite] = useState("");
  const [purging, setPurging] = useState(false);
  const sites = useData("report-sites", () => q<Pick<Site, "id" | "name">[]>(db().from("sites").select("id, name").order("created_at")));
  const { data: r, error, reload } = useData(`report-${month}-${site}`, async () => month ? q<MonthlyReport>(db().rpc("monthly_report", { p_month: `${month}-01`, p_site: site || null })) : null);
  const files = useData("report-files", () => q<Doc[]>(db().from("documents").select("*").in("kind", ["monthly-report", "archive"]).order("created_at", { ascending: false }).limit(50)));

  const run = r ? r.working_seconds + r.idle_seconds : 0;
  const workPct = r && run ? Math.round((r.working_seconds / run) * 100) : 0;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-44"><Field label="Month"><Input type="month" key={chosen ? "chosen" : latest} defaultValue={month} max={thisMonth()} placeholder="2026-12" onChange={(e) => { if (/^\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value)) setMonth(e.target.value); }} /></Field></div>
        <div className="w-60"><Field label="Site"><Select value={site} onChange={(e) => setSite(e.target.value)} options={[{ value: "", label: "All sites" }, ...(sites.data ?? []).map((s) => ({ value: s.id, label: s.name }))]} /></Field></div>
        <span className="flex-1" />
        <Button onClick={() => setPurging(true)}><Archive size={18} /> Archive & Purge Raw Logs</Button>
        <ActionButton kind="primary" disabled={!r} action={async () => { await api("/api/reports/monthly", "POST", { month, siteId: site || undefined }); await files.reload(); toast(`${fmtMonth(month)} report saved below`); }}><FileDown size={18} /> Export Monthly PDF Report</ActionButton>
      </div>
      {month && <p className="text-muted">{fmtPeriod(month)}</p>}
      {!r ? <Waiting error={error} retry={reload} /> : <>
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4 [&>div]:bg-card">
          <Stat label="Material delivered" value={`${n1(r.materials.reduce((a, m) => a + m.brass, 0))} brass`} />
          <Stat label="Truck trips" value={r.materials.reduce((a, m) => a + m.trips, 0)} />
          <Stat label="Murrum removed" value={`${n1(r.excavated_brass)} brass`} note={`${r.excavated_trips} trips`} />
          <Stat label="Fuel used (est.)" value={`${n1(r.vehicles.reduce((a, v) => a + v.fuel_l, 0))} L`} />
        </dl>
        <div className="grid gap-4 md:grid-cols-2">
          <Card title="Material delivered by type"><Bars label="Delivered" unit="brass" rows={r.materials.map((m) => ({ name: m.material, value: m.brass, color: color(m.material) }))} /></Card>
          <Card title="Trips per vehicle"><Bars label="Trips" unit="trips" rows={r.vehicles.slice(0, 10).map((v) => ({ name: v.plate, value: v.trips }))} /></Card>
          <Card title="Excavator: Working vs Idle">
            {!run ? <p className="text-muted">No excavator time recorded this month.</p> : <>
              <div role="img" aria-label={`Working ${workPct}%, idle ${100 - workPct}%`} className="flex h-6 gap-0.5 overflow-hidden rounded"><div style={{ width: `${workPct}%`, background: "var(--s-3)" }} title={`Working ${shortDuration(r.working_seconds)}`} /><div className="flex-1" style={{ background: "var(--s-idle)" }} title={`Idle ${shortDuration(r.idle_seconds)}`} /></div>
              <div className="mt-3 flex justify-between gap-4">
                <p><span className="mr-2 inline-block size-2.5 rounded-sm" style={{ background: "var(--s-3)" }} />Working <b>{workPct}%</b><span className="block text-sm text-muted">{shortDuration(r.working_seconds)}</span></p>
                <p className="text-right"><span className="mr-2 inline-block size-2.5 rounded-sm" style={{ background: "var(--s-idle)" }} />Idle <b>{100 - workPct}%</b><span className="block text-sm text-muted">{shortDuration(r.idle_seconds)}</span></p>
              </div></>}
          </Card>
          <Card title="Estimated fuel per vehicle"><Bars label="Fuel" unit="L" rows={r.vehicles.slice(0, 10).map((v) => ({ name: v.plate, value: v.fuel_l }))} /><p className="mt-3 text-sm text-muted">Round trips × road distance ÷ rated mileage. Not a fuel-sensor reading.</p></Card>
        </div>
      </>}
      <Card title="Saved reports and archives">
        {!files.data ? <Waiting error={files.error} retry={files.reload} /> : !files.data.length ? <Empty>No saved reports yet. Export one to keep it here.</Empty> : (
          <Table head={["File", "Saved", "Size", ""]}>{files.data.map((d) => (
            <tr key={d.id}><td className="min-w-48 font-medium">{d.title}</td><td className="whitespace-nowrap">{fmtDateTime(d.created_at)}</td><td className="whitespace-nowrap tabular-nums">{bytes(d.size_bytes)}</td>
              <td><span className="flex justify-end">{d.kind === "monthly-report" && <a className={btnClass("quiet", true)} href={`/api/files?path=${encodeURIComponent(d.path)}`} target="_blank" rel="noreferrer" aria-label={`View ${d.title}`}><Eye size={17} /></a>}<a className={btnClass("quiet", true)} href={`/api/files?path=${encodeURIComponent(d.path)}&download`} aria-label={`Download ${d.title}`}><Download size={17} /></a></span></td></tr>
          ))}</Table>
        )}
      </Card>
      <Modal title="Archive & Purge Raw Logs" open={purging} onClose={() => setPurging(false)}><Purge onDone={() => { setPurging(false); files.reload(); }} /></Modal>
    </div>
  );
}

function Purge({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const [days, setDays] = useState("7");
  const [snaps, setSnaps] = useState(false);
  const { data, error, reload } = useData(`purge-${days}`, () => api<LogStats>(`/api/logs/purge?days=${days}`));
  const rows = data ? data.gps_rows + data.scan_rows : 0;
  const size = data ? data.bytes + (snaps ? data.snapshot_bytes : 0) : 0;
  return (
    <div className="space-y-4">
      <Field label="Remove logs older than"><Select value={days} onChange={(e) => setDays(e.target.value)} options={[{ value: "1", label: "1 day" }, { value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days" }]} /></Field>
      {!data ? <Waiting error={error} retry={reload} /> : <>
        <dl className="grid grid-cols-2 gap-3">
          <Stat label="Rows to delete" value={rows.toLocaleString("en-IN")} note={`${data.gps_rows.toLocaleString("en-IN")} GPS, ${data.scan_rows.toLocaleString("en-IN")} scan logs`} />
          <Stat label="Space freed (approx.)" value={`${(size / 1024 / 1024).toFixed(2)} MB`} />
        </dl>
        <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 accent-[var(--accent)]" checked={snaps} disabled={!data.snapshot_files} onChange={(e) => setSnaps(e.target.checked)} /> Also delete {data.snapshot_files} gate photos ({bytes(data.snapshot_bytes)}). These are not archived.</label>
        <p className="text-sm text-muted">A compressed copy of the logs is saved first. Loads, challans, bills and report figures stay as they are. This can&apos;t be undone from the app.</p>
        <ActionButton kind="danger" className="w-full" disabled={!rows && !(snaps && data.snapshot_files)} action={async () => {
          const r = await api<{ rows: number; snapshots: number; freedBytes: number }>("/api/logs/purge", "POST", { days: Number(days), includeSnapshots: snaps });
          toast(`Deleted ${r.rows.toLocaleString("en-IN")} rows${r.snapshots ? ` and ${r.snapshots} photos` : ""}. About ${(r.freedBytes / 1024 / 1024).toFixed(2)} MB freed.`);
          onDone();
        }}><Archive size={18} /> Archive and delete {rows.toLocaleString("en-IN")} rows</ActionButton>
      </>}
    </div>
  );
}
