import type { Metadata } from "next";
import { PhoneGps } from "@/components/phone-gps";
import { Plate } from "@/components/ui";
import { vehicleOfToken } from "@/lib/gps";

// OpenStreetMap needs to see which site asks. Only the address is sent, never the code in the link.
export const metadata: Metadata = { title: "GPS Tracker", robots: { index: false }, referrer: "strict-origin" };

/** Opened by scanning a truck's code. Needs no login and can only send this truck's position. */
export default async function GpsLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const truck = await vehicleOfToken(token);
  return (
    <main className="mx-auto max-w-lg px-4 py-6">
      {truck ? <PhoneGps token={token} truck={<div className="text-center"><Plate big>{truck.plate}</Plate></div>} />
        : <div className="py-16 text-center"><h1 className="text-3xl">Phone not connected</h1><p className="mt-3 text-muted">This code no longer works. In the ERP, open Vehicle Details, tap Connect phone GPS on the truck and scan the new code.</p></div>}
    </main>
  );
}
