"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ImageUp, Trash2 } from "lucide-react";
import { CrusherAreas } from "@/components/crusher-areas";
import { api, q, useData } from "@/components/hooks";
import { useProfile, useToast } from "@/components/providers";
import { Button, Card, Field, Form, Input, NumberInput, PageShell, Waiting } from "@/components/ui";
import { db } from "@/lib/supabase/client";
import type { Company } from "@/lib/types";

const warnUnsaved = (e: BeforeUnloadEvent) => e.preventDefault();

/** Any picture the browser can open becomes a PNG of at most 800 px, which every PDF reader can print. */
async function toPng(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || 800, h = img.naturalHeight || 800, s = Math.min(1, 800 / Math.max(w, h)), c = document.createElement("canvas");
    c.width = Math.round(w * s); c.height = Math.round(h * s);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/png");
  } catch { throw new Error("That file isn't a picture this browser can open. Use a PNG or JPG."); } finally { URL.revokeObjectURL(url); }
}

const never = () => () => {};

export default function CompanyPage() {
  const me = useProfile();
  // Right after Create Account
  const setup = useSyncExternalStore(never, () => new URLSearchParams(location.search).has("setup"), () => false);
  const { data, error, reload } = useData("company", () => q<Company>(db().from("company_settings").select("*").eq("id", me.company_id!).single()));
  return (
    <PageShell title={setup ? "Set up your company" : "Company Profile"} sub={setup ? "These details print on every challan, invoice and report. You can change them later from the account menu." : "Printed on every challan, invoice and report."}>
      {data ? <div className="space-y-4"><Profile key={data.updated_at} c={data} setup={setup} reload={reload} />{!setup && <CrusherAreas />}</div> : <Waiting error={error} retry={reload} />}
    </PageShell>
  );
}

function Profile({ c, setup, reload }: { c: Company; setup: boolean; reload: () => Promise<void> }) {
  const toast = useToast();
  const [logo, setLogo] = useState<string | null | undefined>(undefined); // undefined = unchanged, null = removed
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) return;
    window.addEventListener("beforeunload", warnUnsaved);
    return () => window.removeEventListener("beforeunload", warnUnsaved);
  }, [dirty]);
  const shown = logo === undefined ? (c.logo_url ? `/api/company/logo?v=${encodeURIComponent(c.logo_url)}` : null) : logo;
  const b = c.bank_details;
  return (
    <Card>
      <div onInput={() => setDirty(true)}>
        <Form submit={setup ? "Save and open the ERP" : "Save changes"} onSubmit={async (f) => {
          await api("/api/company", "PUT", { ...Object.fromEntries(f), logo });
          setDirty(false);
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load, so the new name shows everywhere
          if (setup) { window.removeEventListener("beforeunload", warnUnsaved); window.location.href = "/"; return; }
          toast("Company Profile saved"); await reload();
        }}>
          <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
            {/* A white tile, because that is what the logo is printed on. */}
            <div className="grid h-24 w-36 place-items-center rounded-sm bg-white p-2 text-center text-sm text-[#4b5058]">
              {/* eslint-disable-next-line @next/next/no-img-element -- private file behind a signed link */}
              {shown ? <img src={shown} alt="Company logo" className="max-h-full max-w-full object-contain" /> : "No logo"}
            </div>
            <div className="flex flex-wrap gap-2">
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded border border-edge px-4 font-medium focus-within:outline-2 focus-within:outline-accent hover:bg-sunk"><ImageUp size={18} /> {shown ? "Change logo" : "Upload logo"}
                <input type="file" accept="image/*" className="sr-only" onChange={async (e) => {
                  const file = e.target.files?.[0]; e.target.value = "";
                  if (file) try { setLogo(await toPng(file)); setDirty(true); } catch (err) { toast((err as Error).message, "error"); }
                }} /></label>
              {shown && <Button kind="quiet" onClick={() => { setLogo(null); setDirty(true); }}><Trash2 size={17} /> Remove</Button>}
            </div>
          </div>
          <Field label="Company name" wide><Input name="company_name" required maxLength={120} defaultValue={c.company_name} autoComplete="organization" /></Field>
          <Field label="Tagline" wide><Input name="tagline" maxLength={160} defaultValue={c.tagline} placeholder="Building Material Suppliers & Excavation Contractors" /></Field>
          <Field label="Address" wide><Input name="address" maxLength={300} defaultValue={c.address} autoComplete="street-address" /></Field>
          <Field label="Phone"><Input name="phone" type="tel" maxLength={60} defaultValue={c.phone} autoComplete="tel" /></Field>
          <Field label="Email"><Input name="email" type="email" defaultValue={c.email} autoComplete="email" /></Field>
          <Field label="GSTIN" wide><Input name="gstin" maxLength={15} defaultValue={c.gstin} autoCapitalize="characters" spellCheck={false} className="font-mono uppercase" /></Field>

          <h2 className="mt-2 text-xl sm:col-span-2">Bank details</h2>
          <Field label="Bank name"><Input name="bank_name" defaultValue={b.bank_name} /></Field>
          <Field label="Branch"><Input name="branch" defaultValue={b.branch} /></Field>
          <Field label="Account number"><Input name="account_no" defaultValue={b.account_no} inputMode="numeric" autoComplete="off" className="font-mono" /></Field>
          <Field label="IFSC"><Input name="ifsc" maxLength={11} defaultValue={b.ifsc} autoCapitalize="characters" autoComplete="off" spellCheck={false} className="font-mono uppercase" /></Field>

          <h2 className="mt-2 text-xl sm:col-span-2">Invoices</h2>
          <div className="grid gap-4 sm:col-span-2 sm:grid-cols-3">
            <Field label="Invoice number starts with"><Input name="invoice_prefix" maxLength={20} defaultValue={c.invoice_prefix} className="font-mono" /></Field>
            <Field label="CGST %"><NumberInput name="cgst_percent" required max={50} defaultValue={c.cgst_percent} /></Field>
            <Field label="SGST %"><NumberInput name="sgst_percent" required max={50} defaultValue={c.sgst_percent} /></Field>
          </div>
        </Form>
      </div>
    </Card>
  );
}
