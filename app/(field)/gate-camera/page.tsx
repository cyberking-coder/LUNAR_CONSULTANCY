"use client";
import { useState, useSyncExternalStore } from "react";
import { AutoGate } from "@/components/auto-gate";
import { ManualGate } from "@/components/manual-gate";
import { Tabs, Waiting } from "@/components/ui";

const never = () => () => {};

export default function GateCameraPage() {
  const [mode, setMode] = useState<"camera" | "manual">("camera");
  // Which camera to offer depends on the device, so the page waits for the browser.
  const site = useSyncExternalStore<string | null>(never, () => new URLSearchParams(location.search).get("site") ?? "", () => null);
  return (
    <>
      <h1 className="mb-2 text-3xl">Gate Camera</h1>
      <Tabs label="Gate camera mode" value={mode} onChange={setMode} tabs={[{ id: "camera", label: "Camera" }, { id: "manual", label: "By hand" }]} />
      {site === null ? <Waiting retry={() => {}} /> : mode === "camera" ? <AutoGate siteParam={site || undefined} /> : <ManualGate />}
    </>
  );
}
