# Phone camera bridge

Turns a phone into a number-plate camera for LUNAR ERP. It reads plates with OpenCV + EasyOCR, ignores the same plate for 60 seconds, takes a snapshot, and sends the truck to `POST /api/anpr/scan`.

## 1. Install (once)

Python 3.10 or newer.

```bash
cd anpr-bridge
python3 -m venv .venv
source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

The install is large because EasyOCR needs PyTorch. The first run also downloads about 100 MB of reading models, so do a test run before the demo.

## 2. Connect the phone

The phone and the laptop must be on the same Wi-Fi.

| App | What to do | `--source` |
| --- | --- | --- |
| **IP Webcam** (Android) | Open the app, select *Start server*, note the address shown | `http://<phone-ip>:8080/video` |
| **DroidCam** (Android, iPhone) | Open the app, note the WiFi IP and port | `http://<phone-ip>:4747/video` |
| Laptop webcam, or DroidCam's desktop client | Nothing to do | `0` (or `1`, `2`) |

Open the address in the laptop's browser first. If you see the picture there, the bridge will see it too.

## 3. Run

Start the ERP, then:

```bash
python anpr_server.py --site "Site A" --camera "GATE-A" --source "http://192.168.1.20:8080/video"
```

`--site` is the site's name or code in the ERP. `--camera` is the Camera ID saved on that site (Edit site, Gate camera). If the two don't belong together the ERP refuses the truck instead of booking it to the wrong site.

### Several sites at once

Run one copy per site, each in its own terminal:

```bash
python anpr_server.py --site "Site A" --camera "GATE-A" --source "http://192.168.1.20:8080/video"
```

```bash
python anpr_server.py --site "Site B" --camera "GATE-B" --source "http://192.168.1.21:8080/video"
```

```bash
python anpr_server.py --site "Site C" --camera "GATE-C" --source "rtsp://user:password@192.168.1.64:554/stream1"
```

RTSP addresses from CCTV cameras work here, but not in a browser. A site must be Active to receive trucks.

The API key is read from `ANPR_WEBHOOK_SECRET` in the ERP's `.env.local`. On another computer, pass `--api-key` and `--erp-url`.

If you started the ERP with `npm run dev:phone`, use https:

```bash
python anpr_server.py --site "Site A" --camera "GATE-A" --source "http://192.168.1.20:8080/video" --erp-url https://localhost:3000 --insecure
```

Test without a camera or the ERP:

```bash
python anpr_server.py --image truck.jpg --dry-run
```

## Options

| Option | Default | Use |
| --- | --- | --- |
| `--site` | none | Site name or code, such as `"Site A"`. |
| `--camera` | `GATE-A` if no site is given | Camera ID saved on the site. Without `--site`, it decides the site. New sites get `<site code>-GATE`. |
| `--material` | vehicle default | `"Plaster Sand"`, `"Crush Sand"` or `"Metal 60mm"` |
| `--cooldown` | `60` | Seconds to ignore a repeat plate. The ERP applies its own 60 seconds as well. |
| `--confirm` | `2` | Matching reads in a row before sending |
| `--min-confidence` | `0.35` | Raise it if wrong plates get through |
| `--no-window` | off | No preview window |

## For a toy-truck demo

- Print the plate in a bold, plain font, black on yellow or white. It should fill at least a fifth of the picture's width.
- Use one of the registered plates, such as `MH 12 CT 0705`. An unregistered plate is logged but creates no load, because its capacity isn't known.
- Avoid glare, and hold the truck still for a few seconds. Reading takes a few seconds per frame on a laptop without a GPU.

## If it doesn't work

| Message | Fix |
| --- | --- |
| `can't open ...` | Check the phone app is running and both devices share a Wi-Fi network. Guest networks often block this. |
| `Wrong x-api-key` | The key must match `ANPR_WEBHOOK_SECRET`. Restart the ERP after changing it. |
| `already scanned` | Normal. Wait 60 seconds or use another truck. |
| `is not in Vehicle Master` | Add the truck under Vehicle Details, or check the plate was read correctly. |
