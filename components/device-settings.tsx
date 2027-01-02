"use client";
import { Copy } from "lucide-react";
import { db } from "@/lib/supabase/client";
import { q, useData } from "./hooks";
import { useProfile, useToast } from "./providers";
import { Button, Card, Input, Waiting } from "./ui";

/** The key a company's camera bridge and GPS devices use to send data. */
export function DeviceSettings() {
  const me = useProfile();
  const toast = useToast();
  const { data, error, reload } = useData("bridge-key", () => q<{ bridge_key: string }>(db().from("company_settings").select("bridge_key").eq("id", me.company_id!).single()));
  if (!data) return <Waiting error={error} retry={reload} />;
  return (
    <Card title="Device key">
      {me.is_demo ? <p className="text-muted">The live demo has no device key. Connect a phone camera with Connect Camera on a site, and a phone&apos;s GPS in Vehicle Details.</p> : <>
        <p className="mb-3 text-muted">The camera bridge and GPS devices use this key to send data to your company. Keep it private.</p>
        <div className="flex gap-2"><Input readOnly type="password" aria-label="Device key" value={data.bridge_key} className="font-mono" />
          <Button onClick={() => navigator.clipboard.writeText(data.bridge_key).then(() => toast("Key copied"), () => toast("Couldn't copy. Open the ERP on https or localhost.", "error"))}><Copy size={17} /> Copy</Button></div>
      </>}
    </Card>
  );
}
