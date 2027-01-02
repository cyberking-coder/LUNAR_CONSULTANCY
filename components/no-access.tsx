/* eslint-disable @next/next/no-location-assign-relative-destination -- a full page load clears cached data after sign-out */
"use client";
import { db } from "@/lib/supabase/client";
import { Button } from "./ui";

export function NoAccess({ loginId }: { loginId?: string }) {
  return (
    <main className="mx-auto max-w-md px-5 py-16">
      <h1 className="text-3xl">This login has no company</h1>
      <p className="mt-3 text-muted">{loginId ? <>You are signed in as <b className="text-ink">{loginId}</b>. </> : "No ERP profile was found for this login. "}Sign out, then create an account or ask your company for a login. If this was a live demo, it has ended.</p>
      <Button className="mt-6" onClick={async () => { await db().auth.signOut({ scope: "local" }); window.location.assign("/login"); }}>Sign Out</Button>
    </main>
  );
}
