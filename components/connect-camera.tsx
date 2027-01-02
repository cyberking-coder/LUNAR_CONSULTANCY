"use client";
import { cameraUrl, isWebStream } from "@/lib/domain";
import { db } from "@/lib/supabase/client";
import type { Site } from "@/lib/types";
import { qWrite } from "./hooks";
import { useToast } from "./providers";
import { Field, Form, Input, Modal } from "./ui";

/** Checks the address and saves it on the site. Returns the address as saved. */
export async function saveCamera(siteId: string, raw: string): Promise<string> {
  const url = cameraUrl(raw);
  await qWrite(db().from("sites").update({ camera_stream_url: url }).eq("id", siteId).select("id"));
  return url;
}

export const CameraHelp = () => (
  <ul className="space-y-1 text-sm text-muted [&_b]:font-mono [&_b]:font-medium [&_b]:text-ink">
    <li>IP Webcam (Android): <b>http://&lt;phone-ip&gt;:8080/video</b></li>
    <li>DroidCam: <b>http://&lt;phone-ip&gt;:4747/video</b></li>
    <li>Phone and computer must be on the same Wi-Fi or hotspot.</li>
    <li>CCTV: <b>rtsp://…</b> (read by the camera bridge)</li>
  </ul>
);

/** Window to paste and save a site's camera address. */
export function ConnectCamera({ site, onClose, onSaved }: { site: Pick<Site, "id" | "name" | "camera_stream_url">; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  return (
    <Modal title={`Camera of ${site.name}`} open onClose={onClose}>
      <Form submit="Connect & save" onSubmit={async (f) => {
        const url = await saveCamera(site.id, String(f.get("url") ?? ""));
        toast(!url ? "Camera removed from this site" : isWebStream(url) ? "Camera saved. Open the gate camera to start scanning." : "Camera saved. The camera bridge reads rtsp cameras.");
        onSaved(); onClose();
      }}>
        <Field label="Camera stream address" wide><Input name="url" autoFocus defaultValue={site.camera_stream_url} placeholder="http://192.168.1.5:8080/video" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} className="font-mono" /></Field>
        <div className="sm:col-span-2"><CameraHelp /></div>
      </Form>
    </Modal>
  );
}
