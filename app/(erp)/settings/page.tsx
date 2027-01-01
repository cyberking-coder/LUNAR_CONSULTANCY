"use client";
import { useState } from "react";
import Link from "next/link";
import { MaterialPhotos } from "@/components/material-photos";
import { MaterialsSettings } from "@/components/materials-settings";
import { useProfile } from "@/components/providers";
import { PageShell, Tabs } from "@/components/ui";
import { UsersSettings } from "@/components/users-settings";

type Tab = "users" | "materials" | "photos";
export default function SettingsPage() {
  const admin = useProfile().role === "Admin";
  const [tab, setTab] = useState<Tab>(admin ? "users" : "photos");
  return (
    <PageShell title="Settings" sub={<>Number plates are changed under <Link href="/vehicles" className="font-medium underline">Vehicle Details</Link>, and sites under <Link href="/sites" className="font-medium underline">Ongoing Sites</Link>.</>}>
      <Tabs label="Settings sections" value={tab} onChange={setTab} tabs={[...(admin ? [{ id: "users" as Tab, label: "Logins" }, { id: "materials" as Tab, label: "Materials & Rates" }] : []), { id: "photos", label: "Material Photos" }]} />
      {tab === "users" ? <UsersSettings /> : tab === "materials" ? <MaterialsSettings /> : <MaterialPhotos />}
    </PageShell>
  );
}
