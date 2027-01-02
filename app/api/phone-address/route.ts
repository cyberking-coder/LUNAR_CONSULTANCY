import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";

/** The https address made by "npm run phone-link", while it is running. */
export async function GET() {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const url = (await readFile(path.join(process.cwd(), ".phone-address"), "utf8").catch(() => "")).trim();
  return NextResponse.json({ url: /^https:\/\/[a-z0-9.-]+$/.test(url) ? url : "" });
}
