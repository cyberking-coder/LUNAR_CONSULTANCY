# Camera bridge

A Python program that watches every site camera in the background. **No browser needs to be open.** It gets the cameras from the ERP, so an address is typed only once, under **Edit site > Site camera**.

| It does | How |
| --- | --- |
| Books each truck | Reads the number plate (EasyOCR, also on two lines; dim or uneven pictures are cleaned up first) and ignores the same plate for 60 seconds |
| Recognises the material | Compares the yard before and after the truck, and matches the new pile with your Material Photos |
| Takes both challan photos | The plate when the truck comes in, and the material once it has dumped and left. An unknown truck shows a pop-up in the ERP |
| Times the excavator | YOLO + ByteTrack find the machine. Movement inside its own box for 2 seconds means WORKING, stillness means IDLE. Passing trucks are left out |

There are no zones to draw and no colours to set.

## Install (once)

Python 3.10 or newer, on a computer that stays on and can reach the cameras and the ERP.

```bash
cd anpr-bridge
python -m venv .venv
source .venv/Scripts/activate
pip install -r requirements.txt
```

On Mac or Linux the third line is `source .venv/bin/activate`. The install is large (PyTorch). The first run downloads about 130 MB more.

If Windows says *"An Application Control policy has blocked this file"*, that PC doesn't allow PyTorch. Use another computer, or ask whoever manages the PC to allow it. Until then use the Gate Camera page in the browser, which needs no Python.

## Run

1. In the ERP, give each site a stream address (`http://` or `rtsp://`).
2. Copy the key from **Logins & Materials > Devices**. On the computer that runs the ERP, the first company doesn't need this: `ANPR_WEBHOOK_SECRET` in `.env.local` is used.
3. Start it:

```bash
python anpr_server.py --erp-url http://localhost:3000 --api-key YOUR-KEY
```

New and changed cameras are picked up within 30 seconds. The ERP shows **Background Monitoring Active** for each camera that is sending a picture.

To save typing, put the settings in `anpr-bridge/.env`:

```
ERP_URL=https://your-erp-address
ANPR_WEBHOOK_SECRET=your-key
```

### Start with Windows

`run-bridge.bat` runs the bridge, restarts it if it stops, and writes to `bridge.log`. In **Task Scheduler** choose *Create Task*, trigger *At startup*, action *Start a program*: `run-bridge.bat`. Select *Run whether user is logged on or not*.

## The excavator model

If `weights/construction.pt` exists it is used: any YOLO weights with the classes `excavator`, `dump_truck` and `truck`. Or choose a file with `--model`.

Without it, the general pre-trained `yoloe-11s-seg` is used. In a small test on public photos it found machines that were fully in view and missed close-ups of only the cab or the arm. So place the camera where it sees **the whole excavator**, and compare the hours with your own record for the first days. Hours can be corrected on the site's Excavator tab.

One excavator is timed per site: the first by name.

- Out of view for 30 seconds: IDLE. Out of view for 10 minutes, or idle for an hour: OFF.
- If the camera or the bridge stops, the hours stop too.

## Try it

One photo, nothing is sent:

```bash
python anpr_server.py --image truck.jpg
```

One site with this computer's webcam:

```bash
python anpr_server.py --site "Site A" --source 0
```

## Options

| Option | Default | Use |
| --- | --- | --- |
| `--site` | all | Only this site (name or code) |
| `--source` | saved address | With `--site`: another stream address or webcam number |
| `--model` | `weights/construction.pt` | YOLO weights |
| `--cooldown` | `60` | Seconds to ignore the same plate |
| `--confirm` | `2` | Matching reads before a truck is booked |
| `--min-confidence` | `0.35` | Plates. Raise it if wrong plates get through |
| `--detect-confidence` | `0.25` | Excavators and trucks |
| `--motion` | `0.015` | Share of the excavator's box that must change. Raise it if a still machine counts as working |
| `--debounce` | `2` | Seconds before WORKING / IDLE changes |
| `--dry-run` | off | Watch, but send nothing |
| `--insecure` | off | Accept the certificate of `npm run dev:phone` |
| `--gpu` | off | Use an NVIDIA GPU |

## Camera addresses

| Camera | Address |
| --- | --- |
| CCTV | `rtsp://user:password@192.168.1.64:554/stream1`, see its manual |
| IP Webcam (Android) | `http://<phone-ip>:8080/video` |
| DroidCam | `http://<phone-ip>:4747/video` |

## If it doesn't work

| Message | Fix |
| --- | --- |
| `can't open ...` | Check the address, and that this computer is on the camera's network |
| `Wrong x-api-key` | Copy the key again from Logins & Materials > Devices |
| `No active site has a saved camera yet` | Add the address under Edit site |
| `is not in Vehicle Details` | Add the truck, or check that the plate was read correctly |
