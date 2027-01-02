import { NextResponse } from "next/server";
import { fail, isLocalVisit, isUuid, requireUser } from "@/lib/auth";
import { adminDb } from "@/lib/supabase/server";

/**
 * Passes a site's camera picture through this server, so the gate page is allowed to read plates from it.
 * Only the address saved on the site is opened, and only pictures are passed on.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  // Anyone can start a demo, so from a public address it must not make this computer open devices on its network.
  if (p.is_demo && !isLocalVisit(request)) return fail(403, "In Live Demo, a camera works only on the computer that runs the ERP. Open http://localhost:3000 there.");
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "Site not found.");
  const { data } = await adminDb().from("sites").select("camera_stream_url").eq("id", id).eq("company_id", p.company_id).maybeSingle();
  const url = data?.camera_stream_url ?? "";
  if (!/^https?:\/\//i.test(url) || /^https?:\/\/(169\.254\.|\[fe80)/i.test(url)) return fail(404, "This site has no camera stream address that a browser can show.");

  const gone = new AbortController();
  request.signal.addEventListener("abort", () => gone.abort());
  const slow = setTimeout(() => gone.abort(), 8000);
  try {
    // A camera password is written in the address (http://user:pass@...), but must be sent as a header.
    const to = new URL(url), headers: Record<string, string> = {};
    if (to.username) headers.authorization = `Basic ${Buffer.from(`${decodeURIComponent(to.username)}:${decodeURIComponent(to.password)}`).toString("base64")}`;
    to.username = to.password = "";
    const r = await fetch(to, { headers, signal: gone.signal, redirect: "error", cache: "no-store" });
    clearTimeout(slow);
    const type = r.headers.get("content-type") ?? "";
    if (!r.ok || !r.body || !/^(multipart\/x-mixed-replace|image\/)/i.test(type)) { gone.abort(); return fail(502, "The camera answered, but not with a video picture. Check the stream address."); }
    return new Response(r.body, { headers: { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  } catch {
    clearTimeout(slow);
    return fail(502, "Can't reach this camera. Check its address and that it is on the same Wi-Fi as this computer.");
  }
}
