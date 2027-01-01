"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CircleCheck, CircleDashed, OctagonAlert, TriangleAlert, X } from "lucide-react";
import type { Level } from "@/lib/domain";
import { useToast } from "./providers";

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(" ");

export function PageShell({ title, sub, action, children, wide }: { title: string; sub?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={cx("mx-auto px-4 pb-16", wide ? "max-w-6xl" : "max-w-5xl")}>
      <nav className="sticky top-0 z-20 -mx-4 border-b border-line bg-bg px-4">
        <Link href="/" className="inline-flex min-h-12 items-center gap-2 text-sm font-medium text-muted hover:text-ink"><ArrowLeft size={18} /> Back to Home</Link>
      </nav>
      <header className="flex flex-wrap items-end justify-between gap-3 py-6">
        <div className="min-w-0">
          <h1 className="text-3xl sm:text-4xl">{title}</h1>
          {sub && <div className="mt-1 text-muted">{sub}</div>}
        </div>
        {action}
      </header>
      {children}
    </div>
  );
}

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "primary" | "plain" | "danger" | "quiet"; busy?: boolean; small?: boolean };
export const btnClass = (kind: BtnProps["kind"] = "plain", small = false) =>
  cx("inline-flex items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap transition-colors disabled:opacity-50",
    small ? "min-h-9 px-3 text-sm" : "min-h-11 px-4",
    kind === "primary" && "bg-ink text-on-ink hover:opacity-85",
    kind === "plain" && "border border-line bg-card hover:bg-sunk",
    kind === "danger" && "bg-crit-bg text-crit hover:opacity-85",
    kind === "quiet" && "text-muted hover:bg-sunk hover:text-ink");
export function Button({ kind, busy, small, className, children, disabled, type = "button", ...rest }: BtnProps) {
  return <button type={type} disabled={disabled || busy} aria-busy={busy} className={cx(btnClass(kind, small), className)} {...rest}>{children}</button>;
}

/** Button that runs an async action, blocks double clicks and reports errors. */
export function ActionButton({ action, done, ...rest }: Omit<BtnProps, "onClick"> & { action: () => Promise<unknown>; done?: string }) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  return <Button {...rest} busy={busy} onClick={async () => {
    setBusy(true);
    try { await action(); if (done) toast(done); } catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); }
  }} />;
}

export const Card = ({ className, children, title, action }: { className?: string; children: React.ReactNode; title?: string; action?: React.ReactNode }) => (
  <section className={cx("min-w-0 rounded-xl border border-line bg-card p-4 sm:p-5", className)}>
    {title && <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl">{title}</h2>{action}</div>}
    {children}
  </section>
);

export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: { id: T; label: string }[]; value: T; onChange: (t: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="mb-5 flex gap-1 overflow-x-auto border-b border-line"
      onKeyDown={(e) => {
        const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (!d) return;
        const i = (tabs.findIndex((t) => t.id === value) + d + tabs.length) % tabs.length;
        onChange(tabs[i].id);
        (e.currentTarget.children[i] as HTMLElement).focus();
      }}>
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={t.id === value} tabIndex={t.id === value ? 0 : -1} onClick={() => onChange(t.id)}
          className={cx("-mb-px min-h-12 shrink-0 border-b-3 px-3 font-medium", t.id === value ? "border-accent" : "border-transparent text-muted hover:text-ink")}>{t.label}</button>
      ))}
    </div>
  );
}

const toneClass = { critical: "bg-crit-bg text-crit", warning: "bg-warn-bg text-warn", ok: "bg-ok-bg text-ok", unknown: "bg-sunk text-muted" };
const toneIcon = { critical: OctagonAlert, warning: TriangleAlert, ok: CircleCheck, unknown: CircleDashed };
export function Badge({ tone = "unknown", children, icon = true }: { tone?: Level; children: React.ReactNode; icon?: boolean }) {
  const Icon = toneIcon[tone];
  return <span className={cx("inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-sm font-medium whitespace-nowrap", toneClass[tone])}>{icon && <Icon size={14} />}{children}</span>;
}
export function Banner({ tone, children, action }: { tone: Level; children: React.ReactNode; action?: React.ReactNode }) {
  const Icon = toneIcon[tone];
  return <div role={tone === "critical" ? "alert" : "status"} className={cx("flex flex-wrap items-center gap-3 rounded-xl px-4 py-3", toneClass[tone])}><Icon size={20} className="shrink-0" /><div className="min-w-0 flex-1 basis-52">{children}</div>{action}</div>;
}

/** Commercial vehicles in India carry black-on-yellow plates. */
export const Plate = ({ children, big }: { children: string; big?: boolean }) => (
  <span className={cx("inline-block rounded border-2 border-[#17191c] bg-[#f7c62f] font-display font-bold tracking-wide whitespace-nowrap text-[#17191c] dark:border-[#f7c62f]", big ? "px-3 py-1 text-3xl" : "px-1.5 text-base leading-snug")}>{children}</span>
);

const dot: Record<string, string> = { "Plaster Sand": "var(--s-plaster)", "Crush Sand": "var(--s-crush)", "Metal 60mm": "var(--s-metal)" };
export const MaterialTag = ({ children }: { children: string }) => (
  <span className="inline-flex items-center gap-2 whitespace-nowrap"><span className="size-2.5 rounded-sm" style={{ background: dot[children] ?? "var(--muted)" }} />{children}</span>
);

export function Progress({ value, max, label }: { value: number; max: number; label: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} className="h-3.5 overflow-hidden rounded-full bg-line">
      <div className="h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${pct}%` }} />
    </div>
  );
}
export const Stat = ({ label, value, note }: { label: string; value: React.ReactNode; note?: React.ReactNode }) => (
  <div className="min-w-0 rounded-lg bg-sunk px-3.5 py-3">
    <dt className="text-sm text-muted">{label}</dt>
    <dd className="font-display text-2xl font-semibold tabular-nums">{value}</dd>
    {note && <dd className="text-sm text-muted">{note}</dd>}
  </div>
);

export function Modal({ title, open, onClose, children }: { title: string; open: boolean; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (open && d && !d.open) d.showModal();
  }, [open]);
  if (!open) return null;
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title} className="m-auto max-h-[92dvh] w-[min(38rem,calc(100vw-1.5rem))] overflow-y-auto rounded-xl bg-card p-0 text-ink">
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-card px-5 py-3">
        <h2 className="text-xl">{title}</h2>
        <button type="button" onClick={() => ref.current?.close()} aria-label="Close" className="grid size-11 place-items-center rounded-lg hover:bg-sunk"><X size={20} /></button>
      </div>
      <div className="p-5">{children}</div>
    </dialog>
  );
}

/** Form that submits once, shows the error inline and keeps the entries. */
export function Form({ onSubmit, submit, children }: { onSubmit: (f: FormData) => Promise<unknown>; submit: string; children: React.ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={async (e) => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      setBusy(true); setError("");
      try { await onSubmit(data); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
    }}>
      {children}
      {error && <p role="alert" className="rounded-lg bg-crit-bg px-3 py-2 text-sm text-crit sm:col-span-2">{error}</p>}
      <Button type="submit" kind="primary" busy={busy} className="sm:col-span-2">{busy ? "Saving…" : submit}</Button>
    </form>
  );
}
export function Field({ label, hint, wide, children }: { label: string; hint?: string; wide?: boolean; children: React.ReactNode }) {
  return <label className={cx("block", wide && "sm:col-span-2")}><span className="mb-1 block text-sm font-medium">{label}</span>{children}{hint && <span className="mt-1 block text-sm text-muted">{hint}</span>}</label>;
}
export const Input = (p: React.InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx("input", p.className)} />;
export const NumberInput = (p: React.InputHTMLAttributes<HTMLInputElement>) => <input type="number" step="any" min={0} inputMode="decimal" {...p} className={cx("input", p.className)} />;
export const Select = ({ options, ...p }: React.SelectHTMLAttributes<HTMLSelectElement> & { options: readonly (string | { value: string; label: string })[] }) => (
  <select {...p} className={cx("input", p.className)}>{options.map((o) => typeof o === "string" ? <option key={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>)}</select>
);

export function Confirm({ title, body, label, onConfirm, onClose }: { title: string; body: React.ReactNode; label: string; onConfirm: () => Promise<unknown>; onClose: () => void }) {
  return (
    <Modal title={title} open onClose={onClose}>
      <div className="text-muted">{body}</div>
      <div className="mt-5 flex justify-end gap-2"><Button onClick={onClose}>Keep it</Button><ActionButton kind="danger" action={onConfirm}>{label}</ActionButton></div>
    </Modal>
  );
}

export const Empty = ({ children }: { children: React.ReactNode }) => <p className="rounded-xl border border-dashed border-line px-4 py-10 text-center text-muted">{children}</p>;
/** Loading / failed placeholder for useData. */
export function Waiting({ error, retry }: { error?: string; retry: () => void }) {
  if (!error) return <div role="status" aria-label="Loading" className="space-y-3">{[0, 1, 2].map((i) => <div key={i} className="h-24 animate-pulse rounded-xl bg-line/60" />)}</div>;
  return <Banner tone="critical" action={<Button small onClick={retry}>Try again</Button>}>Couldn&apos;t load this. {error}</Banner>;
}
export const Table = ({ head, children }: { head: string[]; children: React.ReactNode }) => (
  <div className="-mx-4 overflow-x-auto sm:-mx-5">
    <table className="w-full text-left text-[0.95rem]">
      <thead><tr className="border-b border-line text-sm text-muted">{head.map((h, i) => <th key={i} className="px-3 py-2 font-medium whitespace-nowrap first:pl-4 last:pr-4 sm:first:pl-5 sm:last:pr-5">{h}</th>)}</tr></thead>
      <tbody className="divide-y divide-line [&_td]:px-3 [&_td]:py-2.5 [&_td:first-child]:pl-4 [&_td:last-child]:pr-4 sm:[&_td:first-child]:pl-5 sm:[&_td:last-child]:pr-5">{children}</tbody>
    </table>
  </div>
);
