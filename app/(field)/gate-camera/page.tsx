"use client";
import { useSyncExternalStore } from "react";
import { AutoGate } from "@/components/auto-gate";
import { Waiting } from "@/components/ui";

const never = () => () => {};

export default function GateCameraPage() {
  // Which camera is used depends on the device, so the page waits for the browser.
  const site = useSyncExternalStore<string | null>(never, () => new URLSearchParams(location.search).get("site") ?? "", () => null);
  return site === null ? <Waiting retry={() => {}} /> : <AutoGate siteParam={site || undefined} />;
}
