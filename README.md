# LUNAR ERP

White-label operations system for building material suppliers (plaster sand, crush sand, metal 60mm) and excavation service providers (murrum / mud).

Next.js 16, TypeScript, Tailwind CSS, Supabase, Framer Motion, Leaflet with OpenStreetMap / CARTO maps, OSRM roads, Recharts, jsPDF. Needs Node.js 20.9 or newer.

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
   | Sign In | User ID and password. The device stays signed in until Sign Out. |
   | Create Account | Sets up a new company with its own empty workspace, then opens Company Profile. |
   | Live Demo | Opens a private sample workspace (3 sites, 4 trucks, challans, bills). Removed after a day. Real accounts are never touched. |

Each company sees only its own data. Anyone who can open your ERP address can create an account.

**Forgot a password?** Run this on the computer with `.env.local`:

```bash
npm run create-user -- LUNAR-01 "Your Name"
```

## Background video

Save a royalty-free 1080p MP4 as `public/media/site-bg.mp4`. See [public/media](public/media/README.md). Without it, sign-in and home show a dark gradient.

## Phones

`/gate-camera` and `/tracker` need the phone's camera and GPS, which browsers allow only over https. On the same Wi-Fi:

```bash
npm run dev:phone
```

Then open `https://<laptop-ip>:3000` on the phone and accept the certificate warning. A deployed copy (for example on Vercel) already has https.

## Gate camera

Each site has one camera, saved once under **Edit site > Site camera**. There are two ways to use it:

- **In the background:** the [camera bridge](anpr-bridge/README.md) watches every saved camera, with no browser open. It also times excavators.
- **In the browser:** open **Gate Camera**, choose the site and tap **Start camera**. It uses the site's `http://` stream if there is one, otherwise this device's camera. Trucks are booked while the page is open, or use **Capture & Scan Plate** to check one first. No Python is needed.

Only trucks in Vehicle Details are booked. If the material isn't recognised, the truck's usual material is used and the load is labelled so you can check it.

**Teach it your materials first**, under **Logins & Materials > Material Photos**: at least 5 photos of each material and 5 of the empty gate, from the camera's usual position and in normal light. Recognition compares colour and grain, so similar-looking materials can be confused. Correct a load under its site's gate tab.

The quantity is the truck's capacity from Vehicle Details. It is not measured.

## Sites and excavators

Each site is **Material Supply Only**, **Excavation Only** or **Both**, and shows only what it needs.

On the **Excavator** tab set the size, attachment, operator and hourly rate. Each day worked becomes a daily challan with hours and no prices. Correct the hours in the table, or add a day by hand. The hours go into that site's monthly bill by themselves; today's wait until tomorrow.

## GPS

On the driver's phone open **GPS Tracker**, choose the truck and tap **Start**. The phone is then paired with that truck. A GPS device can send `{"deviceId", "lat", "lng", "speedKmh"}` to `/api/tracking/ping` with the device key, once its ID is saved on the vehicle.

## Monthly bills

**Documents > Bills**, or **Monthly bill** on a site. Choose the site and month: every truck challan and excavator day that isn't billed yet is listed. Correct anything in the table, then **Save & Print** or **Download PDF**. Saved invoices can be edited again. Trips you delete from an invoice become unbilled.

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

## Gate scan API

```bash
curl -X POST http://localhost:3000/api/anpr/scan \
  -H "x-api-key: $ANPR_WEBHOOK_SECRET" -H "content-type: application/json" \
  -d '{"plateNumber":"MH12CT0705","materialType":"Crush Sand","site":"Site A","confidence":0.94}'
```

Use the key from **Logins & Materials > Devices**. `site` is the name or code. `materialType`, `confidence` and `snapshotBase64` (JPEG or PNG) are optional. Answers: `201` saved, `400` bad input, `401` wrong key, `409` scanned in the last 60 seconds, `422` unknown vehicle, site or camera, or a camera that belongs to another site.
