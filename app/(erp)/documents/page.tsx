"use client";
import { useState } from "react";
import { BillsTab } from "@/components/bills-tab";
import { ChallansTab } from "@/components/challans-tab";
import { ReportsTab } from "@/components/reports-tab";
import { PageShell, Tabs } from "@/components/ui";

export default function DocumentsPage() {
  const [tab, setTab] = useState<"bills" | "reports" | "challans">("bills");
  return (
    <PageShell title="Documents" wide>
      <Tabs label="Document types" value={tab} onChange={setTab} tabs={[{ id: "bills", label: "Bills / Invoices" }, { id: "reports", label: "Monthly Reports" }, { id: "challans", label: "Auto-Challans" }]} />
      {tab === "bills" ? <BillsTab /> : tab === "reports" ? <ReportsTab /> : <ChallansTab />}
    </PageShell>
  );
}
