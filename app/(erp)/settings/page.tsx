"use client";
import { useState } from "react";
import Link from "next/link";
import { DeviceSettings } from "@/components/device-settings";
import { MaterialPhotos } from "@/components/material-photos";
import { MaterialsSettings } from "@/components/materials-settings";
import { PageShell, Tabs } from "@/components/ui";
import { UsersSettings } from "@/components/users-settings";

type Tab = "users" | "materials" | "photos" | "devices";
export default function SettingsPage() {
  const [tab, setTab] = useState<Tab>("users");
  return (
    <PageShell title="Logins & Materials" sub={<>Number plates are changed under <Link href="/vehicles" className="font-medium underline">Vehicle Details</Link>, and sites under <Link href="/sites" className="font-medium underline">Ongoing Sites</Link>.</>}>
      <Tabs label="Settings sections" value={tab} onChange={setTab} tabs={[{ id: "users", label: "Logins" }, { id: "materials", label: "Materials & Rates" }, { id: "photos", label: "Material Photos" }, { id: "devices", label: "Devices" }]} />
      {tab === "users" ? <UsersSettings /> : tab === "materials" ? <MaterialsSettings /> : tab === "photos" ? <MaterialPhotos /> : <DeviceSettings />}
    </PageShell>
  );
}
