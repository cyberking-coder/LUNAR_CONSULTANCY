import { NextResponse } from "next/server";
import { fail, requireUser } from "@/lib/auth";
import { signedUrl } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";

/** The company logo, for showing inside the ERP. */
export async function GET() {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const db = adminDb();
  const { data } = await db.from("company_settings").select("logo_url").eq("id", p.company_id).maybeSingle();
  if (!data?.logo_url) return fail(404, "No logo.");
  try { return NextResponse.redirect(await signedUrl(db, data.logo_url, false)); } catch (e) { return fail(404, (e as Error).message); }
}
