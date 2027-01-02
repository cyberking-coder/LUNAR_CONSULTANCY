"use client";
import { useEffect, useRef, useState } from "react";
import { Copy, PowerOff, QrCode, Unlink } from "lucide-react";
import { renderSVG } from "uqr";
import type { Vehicle } from "@/lib/types";
import { api, ApiError, useData } from "./hooks";
import { useToast } from "./providers";
import { Banner, Button, Field, Input, Modal, Plate, Waiting } from "./ui";

const SAVED = "lunar-phone-address";
const local = () => location.protocol !== "https:" || /^(localhost|127\.|\[::1\])/.test(location.hostname);
/** "https://x.lhr.life/anything" -> "https://x.lhr.life". "" when a phone can't use it for GPS. */
const clean = (s: string) => { try { const u = new URL(/^[a-z]+:\/\//i.test(s.trim()) ? s.trim() : `https://${s.trim()}`); return u.protocol === "https:" && u.hostname.includes(".") ? u.origin : ""; } catch { return ""; } };

/** Shows the code that turns a phone into this truck's GPS. */
export function ConnectGps({ vehicle, onClose, onChange }: { vehicle: Pick<Vehicle, "id" | "plate">; onClose: () => void; onChange: () => void }) {
  const toast = useToast();
  const [typed, setTyped] = useState(() => localStorage.getItem(SAVED) ?? "");
  const [replace, setReplace] = useState(false);
  const link = useData(`gps-link-${vehicle.id}-${replace}`, async (): Promise<{ path?: string; fitted?: string }> => {
    try { return await api<{ path: string }>(`/api/vehicles/${vehicle.id}/tracker`, "POST", { replace }); }
    catch (e) { if (e instanceof ApiError && e.status === 409) return { fitted: e.message }; throw e; }
  });
  const made = useData("phone-address", () => api<{ url: string; starting: boolean; byErp: boolean; problem: string }>("/api/phone-address"), 2000);
  const connected = !!link.data?.path;
  const [asked, setAsked] = useState(false);
  async function open() {
    setAsked(true);
    try { await api("/api/phone-address", "POST"); await made.reload(); } catch (e) { toast((e as Error).message, "error"); } finally { setAsked(false); }
  }
  const changed = useRef(onChange);
  useEffect(() => { changed.current = onChange; });
  useEffect(() => { if (connected) changed.current(); }, [connected]);
  const here = local() ? "" : location.origin, base = made.data?.url || here || clean(typed), url = link.data?.path && base ? base + link.data.path : "";
  return (
    <Modal title="Connect phone GPS" open onClose={onClose}>
      {!link.data || (!made.data && !made.error) ? <Waiting error={link.error} retry={link.reload} /> : link.data.fitted ? <div className="space-y-4"><p>{link.data.fitted} Use a phone instead? The device will stop updating this truck.</p><Button kind="primary" className="w-full" onClick={() => setReplace(true)}>Use a phone</Button></div> : <div className="space-y-4">
        <div className="text-center"><Plate big>{vehicle.plate}</Plate></div>
        {!made.data?.url && !here && <>
          {asked || made.data?.starting ? <p role="status" className="rounded-sm bg-sunk px-3 py-4 text-center">{made.data?.problem ? "Still trying to connect…" : "Making the code… this takes a few seconds."}</p>
            : <><Button kind="primary" className="min-h-14 w-full text-lg" onClick={() => void open()}><QrCode size={20} /> Show code</Button>
              <p className="text-sm text-muted">This opens a temporary internet address for this computer, so your phone can reach it on mobile data. It uses the free service localhost.run.</p></>}
          {made.data?.problem && <Banner tone="warning">{made.data.problem} Check this computer&apos;s internet. Some office networks block it; your phone&apos;s hotspot usually works.</Banner>}
          <details><summary className="min-h-9 text-sm text-muted">I have my own https address</summary><Field label="Address your phone can open"><Input value={typed} onChange={(e) => { setTyped(e.target.value); localStorage.setItem(SAVED, e.target.value); }} placeholder="https://…" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} className="font-mono" /></Field></details>
        </>}
        {url && <>
          <div className="mx-auto w-64 rounded-sm bg-white p-3 [&_svg]:block [&_svg]:h-auto [&_svg]:w-full" role="img" aria-label="Code to scan with the phone" dangerouslySetInnerHTML={{ __html: renderSVG(url, { border: 1 }) }} />
          <ol className="list-decimal space-y-1 pl-5"><li>Scan this with the phone&apos;s camera and open the link.</li><li>Tap <b>Start</b> and allow location.</li><li>Keep that page open while driving.</li></ol>
          <Button className="w-full" onClick={() => navigator.clipboard.writeText(url).then(() => toast("Link copied"), () => toast("Couldn't copy. Scan the code instead.", "error"))}><Copy size={17} /> Copy link</Button>
          <p className="text-sm text-muted">Anyone with this link can send a position for this truck. Disconnect it when you are done.</p>
        </>}
        <Button kind="quiet" className="w-full" onClick={async () => { try { await api(`/api/vehicles/${vehicle.id}/tracker`, "DELETE"); toast(`${vehicle.plate} disconnected`); onChange(); onClose(); } catch (e) { toast((e as Error).message, "error"); } }}><Unlink size={17} /> Disconnect phone</Button>
        {made.data?.byErp && <Button kind="quiet" className="w-full" onClick={async () => { try { await api("/api/phone-address", "DELETE"); toast("Phone address turned off"); setTimeout(() => void made.reload(), 800); } catch (e) { toast((e as Error).message, "error"); } }}><PowerOff size={17} /> Turn off phone address</Button>}
      </div>}
    </Modal>
  );
}
