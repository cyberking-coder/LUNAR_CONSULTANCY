/* eslint-disable @next/next/no-location-assign-relative-destination -- a full page load clears cached data after sign-out */
"use client";
import { db } from "@/lib/supabase/client";
import { Button } from "./ui";

export function NoAccess({ loginId }: { loginId?: string }) {
  return (
    <main className="mx-auto max-w-md px-5 py-16">
      <h1 className="text-3xl">Your account has no role yet</h1>
      <p className="mt-3 text-muted">{loginId ? <>You are signed in as <b className="text-ink">{loginId}</b>. </> : "No ERP profile was found for this login. "}Ask an Admin to give you the Admin, Site Manager or Operator role, then sign in again.</p>
      <Button className="mt-6" onClick={async () => { await db().auth.signOut({ scope: "local" }); window.location.assign("/login"); }}>Sign Out</Button>
    </main>
  );
}
