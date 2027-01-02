"use client";
import { useEffect, useRef, useState } from "react";
import { Copy, Unlink } from "lucide-react";
import { renderSVG } from "uqr";
import type { Vehicle } from "@/lib/types";
import { api, ApiError, useData } from "./hooks";
import { useToast } from "./providers";
import { Button, Field, Input, Modal, Plate, Waiting } from "./ui";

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
  const made = useData("phone-address", () => api<{ url: string }>("/api/phone-address"), 3000);
  const connected = !!link.data?.path;
  const changed = useRef(onChange);
  useEffect(() => { changed.current = onChange; });
  useEffect(() => { if (connected) changed.current(); }, [connected]);
  const here = local() ? "" : location.origin, base = made.data?.url || here || clean(typed), url = link.data?.path && base ? base + link.data.path : "";
  return (
    <Modal title="Connect phone GPS" open onClose={onClose}>
      {!link.data || (!made.data && !made.error) ? <Waiting error={link.error} retry={link.reload} /> : link.data.fitted ? <div className="space-y-4"><p>{link.data.fitted} Use a phone instead? The device will stop updating this truck.</p><Button kind="primary" className="w-full" onClick={() => setReplace(true)}>Use a phone</Button></div> : <div className="space-y-4">
        <div className="text-center"><Plate big>{vehicle.plate}</Plate></div>
        {!made.data?.url && !here && <Field label="Address your phone can open" hint={'On this computer, run "npm run phone-link" in a second Git Bash window. The address then fills in by itself.'}>
          <Input value={typed} onChange={(e) => { setTyped(e.target.value); localStorage.setItem(SAVED, e.target.value); }} placeholder="https://…" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} className="font-mono" /></Field>}
        {url && <>
          <div className="mx-auto w-64 rounded-sm bg-white p-3 [&_svg]:block [&_svg]:h-auto [&_svg]:w-full" role="img" aria-label="Code to scan with the phone" dangerouslySetInnerHTML={{ __html: renderSVG(url, { border: 1 }) }} />
          <ol className="list-decimal space-y-1 pl-5"><li>Scan this with the phone&apos;s camera and open the link.</li><li>Tap <b>Start</b> and allow location.</li><li>Keep that page open while driving.</li></ol>
          <Button className="w-full" onClick={() => navigator.clipboard.writeText(url).then(() => toast("Link copied"), () => toast("Couldn't copy. Scan the code instead.", "error"))}><Copy size={17} /> Copy link</Button>
          <p className="text-sm text-muted">Anyone with this link can send a position for this truck. Disconnect it when you are done.</p>
        </>}
        <Button kind="quiet" className="w-full" onClick={async () => { try { await api(`/api/vehicles/${vehicle.id}/tracker`, "DELETE"); toast(`${vehicle.plate} disconnected`); onChange(); onClose(); } catch (e) { toast((e as Error).message, "error"); } }}><Unlink size={17} /> Disconnect phone</Button>
      </div>}
    </Modal>
  );
}
