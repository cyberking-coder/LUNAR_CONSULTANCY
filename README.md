# LUNAR ERP

White-label operations system for building material suppliers (plaster sand, crush sand, metal 60mm) and excavation service providers (murrum / mud).

Next.js 16, TypeScript, Tailwind CSS, Supabase, Framer Motion, Leaflet with OpenStreetMap and Esri maps, OSRM roads, Recharts, jsPDF. Needs Node.js 20.9 or newer.

## Setup

1. **Database.** In your Supabase project open **SQL Editor > New query**, paste all of `supabase/schema.sql`, and select **Run**. It creates the tables and security rules, and is safe to run again.

2. **Storage.** The same script creates the private `erp-files` bucket. Check under **Storage** that it is there. If not, select **New bucket**, name it `erp-files`, and leave **Public** off. The folders `challans`, `bills`, `monthly-reports`, `snapshots` and `branding` appear when the first file is saved.

3. **Settings.** Copy the template and fill it in from **Project Settings > API**:

   ```bash
   cp .env.local.example .env.local
   ```

   Make up a long random `ANPR_WEBHOOK_SECRET`.

4. **Install:**

   ```bash
   npm install
   ```

5. **Close public sign-ups.** In Supabase, under **Authentication > Sign In / Providers**, turn off **Allow new users to sign up**. The ERP's own **Create Account** keeps working.

6. **Start:**

   ```bash
   npm run dev
   ```

   Open http://localhost:3000. For production use `npm run build`, then `npm start`.

7. **Choose how to enter:**

   | Option | What it does |
   | --- | --- |
   | Sign In | User ID or email, and password. The device stays signed in until Sign Out. |
   | Create Account | Sets up a new company with its own empty workspace, then opens Company Profile. |
   | Live Demo | Opens a private sample workspace (Sites A, B and C with November and December 2026). Removed after a day. Real accounts are never touched. |

**Sample records in your own account (optional).** Run `supabase/seed-nov-dec-2026.sql` in the SQL Editor to add challans, excavator hours, bills and payments for 1-30 November and 1-31 December 2026. They can be edited like any other record. Running it again changes nothing.

Each company sees only its own data. Anyone who can open your ERP address can create an account.

**Forgot a password?** Run this on the computer with `.env.local`:

```bash
npm run create-user -- LUNAR-01 "Your Name"
```

## Background video

Sign-in and home play `public/media/site-bg.mp4` on repeat, without sound. To change it, see [public/media](public/media/README.md).

## Phones

`/gate-camera` and `/tracker` need the phone's camera and GPS, which browsers allow only over https. On the same Wi-Fi:

```bash
npm run dev:phone
```

Then open `https://<laptop-ip>:3000` on the phone and accept the certificate warning. A deployed copy (for example on Vercel) already has https.

## Gate camera

Each site has one camera, saved once with **Connect Camera** on the site's Material & Gate tab, or on the Gate Camera page. On an Android phone, the IP Webcam app gives `http://<phone-ip>:8080/video` and DroidCam gives `http://<phone-ip>:4747/video`. There are two ways to use it:

- **In the background:** the [camera bridge](anpr-bridge/README.md) watches every saved camera, with no browser open. It also times excavators.
- **In the browser:** open **Gate Camera**, choose the site, enter its camera address and tap **Connect & Save to Site**, then **Start Live Auto-Scan**. A picture is checked about every 2 seconds and trucks are booked by themselves while the page is open. This device's own camera opens only if you tap **Use local camera**. Addresses that start with `rtsp://` can't be shown by a browser; the camera bridge reads those. No Python is needed for the rest.

The same truck is ignored until it has been out of sight for 60 seconds. Point the camera so that it sees trucks coming in, not leaving, or a truck can be booked again on its way out. Use bold printed black-on-yellow plates with good light.

Each delivery gets two photos, stamped with date, time (IST) and site, and printed side by side on the challan:

1. **Entry Proof:** the truck with its number plate.
2. **Dump Proof:** the material, taken by itself when the truck has left. If it is missing the challan says **Pending Capture**; open the challan under **Documents > Auto-Challans** and tap **Add photo**.

**Missed a truck?** Use the small **+ Missed entry** link under the site's loads.

**Unknown truck:** a pop-up shows its photo and plate. Correct the plate if it was misread, then tap **Ignore**, or **Add Vehicle** and enter the capacity. The delivery then carries on with the photos already taken.

If the material isn't recognised, the truck's usual material is used and the load is labelled so you can check it.

**Teach it your materials first**, under **Logins & Materials > Material Photos**: at least 5 photos of each material and 5 of the empty gate, from the camera's usual position and in normal light. Recognition compares colour and grain, so similar-looking materials can be confused. Correct a load under its site's gate tab.

The quantity is the truck's capacity from Vehicle Details. It is not measured.

## Sites and excavators

Each site is **Material Supply Only**, **Excavation Only** or **Both**, and shows only what it needs.

On the **Excavator** tab set the size, attachment, operator and hourly rate. Each day worked becomes a daily challan with hours and no prices. Correct the hours in the table, or add a day by hand. The hours go into that site's monthly bill by themselves; today's wait until tomorrow.

For each truck of murrum leaving, choose the truck, take the loading and exit photos and tap **Make outgoing challan**. It gets its own number (`CH-EX-00001`) and a PDF with both photos and no prices, and goes into the site's monthly bill.

## GPS

In **Vehicle Details** tap **Connect phone GPS** on the truck, then **Show code**. Scan the code with the phone and tap **Start**.

**Show code** opens a temporary https address for this computer, so the phone can use its own mobile data. It uses `ssh` and the free [localhost.run](https://localhost.run) service, which carries the traffic between the phone and this computer. While it runs, anyone with the address can open the login page; **Turn off phone address** or stopping the ERP closes it. `npm run phone-link` does the same from a second terminal.

The phone needs no login, and its link can only send that truck's position. **Disconnect phone** ends the link. After a restart or a lost connection the address changes: scan the new code. On an https website no extra address is needed.

Phone GPS and site cameras also work in **Live Demo**. The demo camera opens only when the ERP is used on the computer that runs it (or its own network), because anyone can start a demo. A demo is removed after a day, so its connections are made again in the next one.

**Live Fleet Tracking** shows the truck on a street or satellite map with speed, direction and distance. Fuel level and engine stay blank until a device with those sensors is fitted.

A signed-in phone can also open **GPS Tracker**, choose the truck and tap **Start**. A GPS device can send `{"deviceId", "lat", "lng", "speedKmh"}` to `/api/tracking/ping` with the device key, once its ID is saved on the vehicle.

## Vehicle certificates

Each truck in **Vehicle Details** keeps its PUC, insurance and passing certificate (PDF, JPG or PNG, up to 8 MB), stored privately in `erp-files/vehicle-docs`.

- **View** shows the current certificate with the plate and expiry date.
- **Upload** adds or replaces the file. The expiry date stays.
- **Renew** takes the new expiry date and the new certificate. The alert resets and the old certificate moves to **History**.

## Crusher areas and live tracking

**Crusher Areas** are optional and shared by all sites. Add them at the bottom of **Company Profile**: type an area, choose a suggestion and drag the pin. Live Fleet Tracking then shows when a truck is at a crusher, when it left, and the distance from there to the site. Without them, it shows the truck's own route to the site.

The address search uses Photon (OpenStreetMap) and needs no key. It receives only the text typed in the box.

## Monthly bills

**Documents > Bills / Invoices**. Choose the site and month: every truck challan, outgoing murrum challan and excavator day from the 1st to the last day that isn't billed yet is listed. Correct anything in the table, then **Save & Print** or **Download PDF**. Saved invoices can be edited again. Trips you delete from an invoice become unbilled.

**Payments** are recorded under **Clients > Record Payment**, for one bill or for the total balance (oldest bills first), as Cash, RTGS (with UTR number) or Cheque (with cheque number). The pending balance and the status of each bill follow by themselves. Correct or delete a payment in the client's Payment History.

## Changing names, logins and lists

| What | Where |
| --- | --- |
| Company name, logo, bank, tax % | Account menu > Company Profile |
| User IDs, names, passwords | Account menu > Logins & Materials |
| Materials, rates | Account menu > Logins & Materials > Materials & Rates |
| Number plates and trucks | Vehicle Details |
| Sites, type of work, location, cameras | Ongoing Sites |
| Key for the camera bridge and GPS devices | Account menu > Logins & Materials > Devices |

## Updating

```bash
git pull
npm install
```

Then run all of `supabase/schema.sql` again in the SQL Editor. Your data is kept. If every earlier update is already in, the shorter `supabase/patch.sql` is enough.

## How the numbers work

- 1 brass = 100 cu ft = 2.83 m³.
- Material target = area (sq ft) × layer thickness (in) ÷ 12 ÷ 100. Site A: 60,000 sq ft × 6 in = 300 brass.
- Excavation target = L × B × D. Site A: 40 × 25 × 3 m = 3,000 m³ = 1,059 brass. Trucks are counted at their rated capacity, with no allowance for soil swelling once dug.
- Work rate = brass removed ÷ hours the excavators were marked Working. The finish date assumes 8-hour shifts, every day.
- Fuel = round trips × road distance ÷ rated mileage. It is an estimate, not a sensor reading.
- Routes follow real roads from the free OSRM server, which receives only the two coordinates. Without internet, the map shows a dashed approximate line.

## Before real use

- Fill in Company Profile.
- Check the rates and the CGST / SGST percentages with your accountant. The starting values are examples.

## Gate scan API

```bash
curl -X POST http://localhost:3000/api/anpr/scan \
  -H "x-api-key: $ANPR_WEBHOOK_SECRET" -H "content-type: application/json" \
  -d '{"plateNumber":"MH12CT0705","materialType":"Crush Sand","site":"Site A","confidence":0.94}'
```

Use the key from **Logins & Materials > Devices**. `site` is the name or code. `materialType`, `confidence`, `entrySnapshotBase64` and `dumpSnapshotBase64` (JPEG or PNG) are optional. Answers: `201` saved, `400` bad input, `401` wrong key, `409` scanned in the last 60 seconds, `422` unknown vehicle, site or camera, or a camera that belongs to another site.

The dump photo can follow later. Use the `loadId` from the first answer, or the `scanId` of an unregistered truck:

```bash
curl -X PATCH http://localhost:3000/api/material-logs/<id>/dump-proof \
  -H "x-api-key: $ANPR_WEBHOOK_SECRET" -H "content-type: application/json" \
  -d '{"dumpSnapshotBase64":"..."}'
```
