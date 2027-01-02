import { ImageIcon } from "lucide-react";
import type { Load } from "@/lib/types";

/** How many of the two proof photos a load has. */
export function ProofCount({ load }: { load: Load }) {
  const n = Number(!!(load.entry_snapshot_url ?? load.snapshot_path)) + Number(!!load.dump_snapshot_url);
  return <span className={`inline-flex items-center gap-1 text-sm whitespace-nowrap tabular-nums ${n === 2 ? "text-ok" : "text-muted"}`}><ImageIcon size={16} /> {n} of 2</span>;
}
