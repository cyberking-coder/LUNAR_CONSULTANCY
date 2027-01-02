import { NextResponse } from "next/server";
import { fail } from "@/lib/auth";
import { savePing, vehicleOfToken } from "@/lib/gps";

/** Position of the phone that opened a truck's GPS link. Body: { lat, lng, speedKmh?, accuracy? } */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const truck = await vehicleOfToken((await params).token);
  if (!truck) return fail(410, "This phone was disconnected from the truck. Scan a new code.");
  const problem = await savePing(truck.company_id, truck.id, await request.json().catch(() => null));
  return problem ? fail(...problem) : NextResponse.json({ ok: true });
}
