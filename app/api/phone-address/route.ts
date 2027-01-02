import { NextResponse } from "next/server";
import { fail, isLocalVisit, requireUser } from "@/lib/auth";
import { closePhoneLink, openPhoneLink, phoneLink } from "@/lib/phone-link";

/** The https address a phone can open: { url, starting, byErp, problem } */
export async function GET() {
  const p = await requireUser();
  return p instanceof NextResponse ? p : NextResponse.json(await phoneLink());
}

/** Opens the address. Only from this computer or its network, never through the public address itself. */
export async function POST(request: Request) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  if (!isLocalVisit(request)) return fail(403, "Do this on the computer that runs the ERP.");
  await openPhoneLink(request.headers.get("host")!.match(/:(\d+)$/)?.[1] ?? "80");
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  if (!isLocalVisit(request)) return fail(403, "Do this on the computer that runs the ERP.");
  closePhoneLink();
  return NextResponse.json({ ok: true });
}
