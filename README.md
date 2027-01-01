# LUNAR ERP

Construction and excavation project management by LUNAR Consultancy, for building material supplies (plaster sand, crush sand, metal 60mm) and excavation (murrum / mud).

Next.js 16, TypeScript, Tailwind CSS, Supabase, Leaflet + OpenStreetMap, Recharts, jsPDF. Needs Node.js 20.9 or newer.

## Setup

1. **Database.** In your Supabase project open **SQL Editor > New query**, paste all of `supabase/schema.sql`, and select **Run**. It creates the tables, security rules and demo data, and is safe to run again.

2. **Storage.** The same script creates the private `erp-files` bucket. Check under **Storage** that it is there. If not, select **New bucket**, name it `erp-files`, and leave **Public** off. The folders `challans`, `bills`, `monthly-reports` and `snapshots` appear when the first file is saved.

3. **Settings.** Copy the template and fill it in from **Project Settings > API**:

   ```bash
   cp .env.local.example .env.local
   ```

   Make up a long random `ANPR_WEBHOOK_SECRET`.

4. **Install, then create your Admin login.** It asks for a password:

   ```bash
   npm install
   npm run create-user -- LUNAR-01 Admin "Your Name"
   ```

   Use the same command for other people, with the role `"Site Manager"` or `Operator`. Running it again for the same ID resets the password.

5. **Close public sign-ups.** In Supabase, under **Authentication > Sign In / Providers**, turn off **Allow new users to sign up**. (A stranger who signs up gets no role and sees nothing, but there is no reason to allow it.)

6. **Start:**

   ```bash
   npm run dev
   ```

   Open http://localhost:3000 and sign in with `LUNAR-01`. For production use `npm run build`, then `npm start`.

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

Number-plate reading from a phone camera is a separate program: see [anpr-bridge/README.md](anpr-bridge/README.md).

## Roles

| | Admin | Site Manager | Operator |
| --- | --- | --- | --- |
| Gate camera, GPS tracker | yes | yes | yes |
| Sites, loads, challans, excavators, report export | yes | yes | no |
| Vehicles, clients, bills | edit | view | no |
| Delete loads, archive & purge logs | yes | no | no |

These are enforced in the database, not just hidden in the screens.

## How the numbers work

- 1 brass = 100 cu ft = 2.83 m³.
- Material target = area (sq ft) × layer thickness (in) ÷ 12 ÷ 100. Site A: 60,000 sq ft × 6 in = 300 brass.
- Excavation target = L × B × D. Site A: 40 × 25 × 3 m = 3,000 m³ = 1,059 brass. Trucks are counted at their rated capacity, with no allowance for soil swelling once dug.
- Work rate = brass removed ÷ hours the excavators were marked Working. The finish date assumes 8-hour shifts, every day.
- Fuel = round trips × road distance ÷ rated mileage. It is an estimate, not a sensor reading.
- Site A's and B's routes are approximate lines, not turn-by-turn directions.

## Before real use

- Add your address, phone and GSTIN in `lib/company.ts`. They print on every PDF.
- Check **Documents > Bills > Rates & GST** with your accountant. The starting rates and GST percentages are examples.
- Demo clients, loads and bills are made up. Use a fresh Supabase project, and delete everything below `demo seed` in `schema.sql` except the `material_rates` lines.

## Gate scan API

```bash
curl -X POST http://localhost:3000/api/anpr/scan \
  -H "x-api-key: $ANPR_WEBHOOK_SECRET" -H "content-type: application/json" \
  -d '{"plateNumber":"MH12CT0705","materialType":"Crush Sand","cameraId":"GATE-A","confidence":0.94}'
```

`materialType`, `cameraId`, `confidence` and `snapshotBase64` (JPEG or PNG) are optional. Answers: `201` saved, `400` bad input, `401` wrong key, `409` scanned in the last 60 seconds, `422` unknown vehicle or camera.

## Demo tips

- Turn on **Demo Mode** on the home screen: halt alert after 10 seconds, idle alert after 15, repeat scans allowed, and one-click demo buttons.
- Seeded expiry dates count from the day you ran the schema. Run `supabase/refresh-demo-dates.sql` on the morning of a demo to reset them.
