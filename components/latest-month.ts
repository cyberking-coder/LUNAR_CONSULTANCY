"use client";
import { thisMonth } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import { q, useData } from "./hooks";

const ist = (t?: string) => (t ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(t)).slice(0, 7) : "");

/** The newest month with any truck in it, so a new month doesn't open on an empty page. "" while loading. */
export function useLatestMonth(): string {
  const { data, error } = useData("latest-month", async () => {
    const [a, b] = await Promise.all([
      q<{ entry_at: string }[]>(db().from("material_loads").select("entry_at").order("entry_at", { ascending: false }).limit(1)),
      q<{ exit_at: string }[]>(db().from("excavation_loads").select("exit_at").order("exit_at", { ascending: false }).limit(1)),
    ]);
    const newest = [ist(a[0]?.entry_at), ist(b[0]?.exit_at)].sort().pop() || thisMonth();
    return newest > thisMonth() ? thisMonth() : newest;
  });
  return data ?? (error ? thisMonth() : "");
}
