# LUNAR ERP

White-label operations system for building material suppliers (plaster sand, crush sand, metal 60mm) and excavation service providers (murrum / mud).

Next.js 16, TypeScript, Tailwind CSS, Supabase, Framer Motion, Leaflet with OpenStreetMap / CARTO maps, OSRM roads, Recharts, jsPDF. Needs Node.js 20.9 or newer.

## Setup

1. **Database.** In your Supabase project open **SQL Editor > New query**, paste all of `supabase/schema.sql`, and select **Run**. It creates the tables, security rules and demo data, and is safe to run again.

2. **Storage.** The same script creates the private `erp-files` bucket. Check under **Storage** that it is there. If not, select **New bucket**, name it `erp-files`, and leave **Public** off. The folders `challans`, `bills`, `monthly-reports`, `snapshots` and `branding` appear when the first file is saved.

3. **Settings.** Copy the template and fill it in from **Project Settings > API**:

   ```bash
   cp .env.local.example .env.local
   ```

   Make up a long random `ANPR_WEBHOOK_SECRET`.

4. **Install, then create your login.** It asks for a password:

   ```bash
   npm install
   npm run create-user -- LUNAR-01 "Your Name"
   ```

   Add other logins in the ERP under **Logins & Materials**. Every login has full access. If you forget the password, run the command again to reset it.

5. **Close public sign-ups.** In Supabase, under **Authentication > Sign In / Providers**, turn off **Allow new users to sign up**. (A stranger who signs up gets no access and sees nothing, but there is no reason to allow it.)

6. **Start:**

   ```bash
   npm run dev
   ```

   Open http://localhost:3000 and sign in with `LUNAR-01`. For production use `npm run build`, then `npm start`.

7. **Fill in Company Profile** from the account menu: name, logo, address, GSTIN, bank details, CGST / SGST and the start of your invoice numbers. They print on every challan, invoice and report.

**Without the command line**, create the user in Supabase under **Authentication > Users > Add user** with the email `lunar-01@lunar-erp.local` and *Auto Confirm* on. Then run this in the SQL Editor:

```sql
update public.profiles set role = 'Admin', full_name = 'Your Name' where login_id = 'LUNAR-01';
```

## Phones

`/gate-camera` and `/tracker` need the phone's camera and GPS, which browsers allow only over https. On the same Wi-Fi:

```bash
npm run dev:phone
```

Then open `https://<laptop-ip>:3000` on the phone and accept the certificate warning. A deployed copy (for example on Vercel) already has https.

## Automatic gate camera

Open `/gate-camera` (account menu > Gate Camera), choose the site and the camera, and tap **Start camera**. Nothing opens until you tap.

| Camera | Use |
| --- | --- |
| Site CCTV Stream | The `http://` stream address saved on the site, such as a phone running IP Webcam. It is passed through the ERP server, so the computer running the ERP must be able to reach the camera. |
| Phone Camera | Open the page on the phone. Uses the rear camera. |
| Laptop Webcam | This computer's webcam |

**Capture & Scan Plate** reads one picture and lets you check plate, capacity and material before the challan is made. You can also just leave the page open, and trucks are booked by themselves. It reads number plates inside the browser, so no Python is needed.

1. A registered plate is read twice. Unregistered plates are reported, not booked.
2. The camera watches for the material, for 20 seconds unless you change it.
3. The load and its challan are saved with the truck, material, site, date, time and a photo.

If the material isn't recognised, the truck's usual material is used and the load is labelled so you can check it.

**Teach it your materials first**, under **Logins & Materials > Material Photos**: at least 5 photos of each material and 5 of the empty gate, from the camera's usual position and in normal light. Recognition compares colour and grain, so similar-looking materials can be confused. Correct a load under its site's gate tab.

The quantity is the truck's capacity from Vehicle Details. It is not measured.

The Python program in [anpr-bridge](anpr-bridge/README.md) is optional, for RTSP cameras a browser can't open.

## One camera per site

Each site has a **Camera ID** and a **stream address** under **Edit site > Gate camera**. A scan from that camera is booked to that site. The demo sites use `GATE-A`, `GATE-B` and `GATE-C`.

## Monthly bills

**Documents > Bills**, or **Monthly bill** on a site. Choose the site and month: every challan that isn't billed yet is listed. Correct anything in the table, then **Save & Print** or **Download PDF**. Saved invoices can be edited again. Trips you delete from an invoice become unbilled.

## Changing names, logins and lists

| What | Where |
| --- | --- |
| Company name, logo, bank, tax % | Account menu > Company Profile |
| User IDs, names, passwords | Account menu > Logins & Materials |
| Materials, rates | Account menu > Logins & Materials > Materials & Rates |
| Number plates and trucks | Vehicle Details |
| Sites, location, area, cameras | Ongoing Sites |

## Updating

```bash
git pull
npm install
```

Then run all of `supabase/schema.sql` again in the SQL Editor. Your data is kept.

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
- Demo clients, loads and bills are made up. Use a fresh Supabase project, and delete everything below `demo seed` in `schema.sql` except the `material_rates` lines.

## Gate scan API

```bash
curl -X POST http://localhost:3000/api/anpr/scan \
  -H "x-api-key: $ANPR_WEBHOOK_SECRET" -H "content-type: application/json" \
  -d '{"plateNumber":"MH12CT0705","materialType":"Crush Sand","cameraId":"GATE-A","confidence":0.94}'
```

The site comes from `cameraId`, or from `"site": "Site A"`. `materialType`, `confidence` and `snapshotBase64` (JPEG or PNG) are optional. Answers: `201` saved, `400` bad input, `401` wrong key, `409` scanned in the last 60 seconds, `422` unknown vehicle, site or camera, or a camera that belongs to another site.

## Demo tips

- Turn on **Demo Mode** on the home screen: halt alert after 10 seconds, idle alert after 15, repeat scans allowed, and one-click demo buttons.
- Seeded expiry dates count from the day you ran the schema. Run `supabase/refresh-demo-dates.sql` on the morning of a demo to reset them.
