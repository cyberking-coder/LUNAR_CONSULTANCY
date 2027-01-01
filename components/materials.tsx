"use client";
import { createContext, useContext } from "react";
import { db } from "@/lib/supabase/client";
import type { MaterialInfo } from "@/lib/types";
import { q, useData } from "./hooks";

type Value = { all: MaterialInfo[]; supply: string[]; color: (name: string) => string; reload: () => Promise<void> };
const Ctx = createContext<Value>({ all: [], supply: [], color: () => "var(--muted)", reload: async () => {} });

/** The Admin's material list, available to every signed-in page. */
export function MaterialsProvider({ children }: { children: React.ReactNode }) {
  const { data, reload } = useData("materials", () => q<MaterialInfo[]>(db().from("materials").select("*").order("material")), 60_000);
  const all = data ?? [];
  const color = (name: string) => { const m = all.find((x) => x.material === name); return m ? `var(--s-${m.color})` : "var(--muted)"; };
  return <Ctx value={{ all, supply: all.filter((m) => m.kind === "supply" && m.active).map((m) => m.material), color, reload }}>{children}</Ctx>;
}
export const useMaterials = () => useContext(Ctx);

export function MaterialTag({ children }: { children: string }) {
  const { color } = useMaterials();
  return <span className="inline-flex items-center gap-2 whitespace-nowrap"><span className="size-2.5 rounded-sm" style={{ background: color(children) }} />{children}</span>;
}
