"use client";
import type { Site } from "@/lib/types";
import { useNow } from "./hooks";

/** The bridge reports every 30 seconds for each camera that is sending a picture. */
export const isWatched = (s: Pick<Site, "camera_seen_at">, now: number) => !!s.camera_seen_at && now - Date.parse(s.camera_seen_at) < 120_000;

export function MonitorPill({ site, here }: { site: Pick<Site, "camera_seen_at">; here?: boolean }) {
  const now = useNow(5000);
  const active = isWatched(site, now);
  return (
    <span role="status" className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-sm font-medium whitespace-nowrap ${active || here ? "border-ok/40 text-ok" : "border-line text-muted"}`}>
      <span className={`size-2 rounded-full ${active || here ? "bg-ok" : "bg-edge"}`} />{active ? "Background Monitoring Active" : here ? "Camera On" : "Camera Offline"}
    </span>
  );
}
