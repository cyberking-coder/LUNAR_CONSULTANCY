"use client";
import { useState } from "react";
import { AutoGate } from "@/components/auto-gate";
import { ManualGate } from "@/components/manual-gate";
import { Tabs } from "@/components/ui";

export default function GateCameraPage() {
  const [mode, setMode] = useState<"auto" | "manual">("auto");
  return (
    <>
      <h1 className="mb-2 text-3xl">Gate Camera</h1>
      <Tabs label="Gate camera mode" value={mode} onChange={setMode} tabs={[{ id: "auto", label: "Automatic" }, { id: "manual", label: "Manual" }]} />
      {mode === "auto" ? <AutoGate /> : <ManualGate />}
    </>
  );
}
