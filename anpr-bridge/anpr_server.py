"""
LUNAR ERP phone-camera bridge.

Reads number plates from a phone camera (IP Webcam / DroidCam) or a webcam and
posts each truck to the ERP:  POST /api/anpr/scan

    python anpr_server.py --site "Site A" --camera "GATE-A" --source "http://192.168.1.20:8080/video"
    python anpr_server.py --site "Site B" --camera "GATE-B" --source "rtsp://user:pass@192.168.1.64:554/stream1"
    python anpr_server.py --site "Site A" --source 0     # laptop webcam
    python anpr_server.py --image truck.jpg --dry-run    # test one photo

Run one copy per site, each in its own terminal. --site decides where the trucks
are booked; --camera is the Camera ID saved on that site.

Settings come from the command line, then the environment, then ../.env.local.
"""
from __future__ import annotations

import argparse
import base64
import os
import re
import sys
import threading
import time
from pathlib import Path

# Read RTSP cameras over TCP: UDP drops packets on Wi-Fi and smears the plate.
os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp")

import cv2
import numpy as np
import requests
from dotenv import load_dotenv

HERE = Path(__file__).resolve().parent

TO_DIGIT = str.maketrans("OQDILZSBG", "000112586")
TO_LETTER = str.maketrans("012586", "OIZSBG")
STATES = set("AN AP AR AS BH BR CG CH DD DL DN GA GJ HP HR JH JK KA KL LA LD MH ML MN MP MZ NL OD OR PB PY RJ SK TN TR TS TG UK UP UT WB".split())


# ------------------------------------------------------------ plate text
def find_plate(text: str) -> str | None:
    """Find an Indian plate in OCR text. 'IND MH12CTO705' -> 'MH 12 CT 0705'."""
    s = re.sub(r"[^A-Z0-9]", "", text.upper())
    bh = re.search(r"\d{2}BH\d{4}[A-Z]{1,2}", s)
    if bh:
        t = bh.group()
        return f"{t[:2]} BH {t[4:8]} {t[8:]}"
    # Standard 10-character plates: fix look-alike characters by position.
    for i in range(len(s) - 9):
        t = s[i:i + 10]
        state, dist = t[:2].translate(TO_LETTER), t[2:4].translate(TO_DIGIT)
        series, num = t[4:6].translate(TO_LETTER), t[6:].translate(TO_DIGIT)
        if state in STATES and dist.isdigit() and series.isalpha() and num.isdigit():
            return f"{state} {dist} {series} {num}"
    # Nine characters: one-letter series, such as MH 12 A 1234.
    m = re.search(r"([A-Z]{2})(\d{2})([A-Z])(\d{4})(?!\d)", s)
    if m and m.group(1) in STATES:
        return " ".join(m.groups())
    return None


# --------------------------------------------------------------- reading
def plate_regions(frame: np.ndarray) -> list[np.ndarray]:
    """Crops that look like a yellow or white plate, largest first, then the full frame."""
    h, w = frame.shape[:2]
    hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
    found = []
    for lo, hi in (((15, 90, 90), (38, 255, 255)), ((0, 0, 165), (180, 60, 255))):
        mask = cv2.inRange(hsv, np.array(lo), np.array(hi))
        mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((5, 17), np.uint8))
        for c in cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0]:
            x, y, cw, ch = cv2.boundingRect(c)
            # Wide plates and the squarer two-line plates on trucks
            if cw > w * 0.06 and ch > 12 and 1.2 < cw / ch < 7 and cv2.contourArea(c) > 0.45 * cw * ch:
                px, py = int(cw * 0.06), int(ch * 0.12)
                found.append((cw * ch, frame[max(0, y - py):y + ch + py, max(0, x - px):x + cw + px]))
    found.sort(key=lambda r: -r[0])
    return [crop for _, crop in found[:3]] + [frame]


def ocr(reader, img: np.ndarray) -> tuple[str, float]:
    h, w = img.shape[:2]
    scale = 640 / w if w < 640 else min(1.0, 1280 / w)
    img = cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC if scale > 1 else cv2.INTER_AREA)
    parts = reader.readtext(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), allowlist="ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", paragraph=False)
    parts = [p for p in parts if p[2] > 0.15]
    if not parts:
        return "", 0.0
    # Reading order: group boxes into rows, then left to right (two-line plates).
    row_h = max(1.0, float(np.median([p[0][2][1] - p[0][0][1] for p in parts])))
    parts.sort(key=lambda p: p[0][0][1])
    rows: list[list] = []
    for p in parts:
        if rows and abs(p[0][0][1] - rows[-1][0][0][0][1]) < row_h * 0.6:
            rows[-1].append(p)
        else:
            rows.append([p])
    ordered = [p for r in rows for p in sorted(r, key=lambda q: q[0][0][0])]
    return "".join(p[1] for p in ordered), float(np.mean([p[2] for p in ordered]))


def read_plate(reader, frame: np.ndarray) -> tuple[str, float] | None:
    for crop in plate_regions(frame):
        text, conf = ocr(reader, crop)
        plate = find_plate(text)
        if plate:
            return plate, conf
    return None


# --------------------------------------------------------------- sending
def send(args, plate: str, confidence: float, frame: np.ndarray) -> float:
    """Post one scan. Returns how many seconds to ignore this plate for."""
    snap_dir = HERE / "snapshots"
    snap_dir.mkdir(exist_ok=True)
    h, w = frame.shape[:2]
    if w > 1280:
        frame = cv2.resize(frame, (1280, int(h * 1280 / w)), interpolation=cv2.INTER_AREA)
    jpg = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 82])[1].tobytes()
    (snap_dir / f"{time.strftime('%Y%m%d-%H%M%S')}-{re.sub(r'[^A-Za-z0-9]+', '-', args.name)}-{plate.replace(' ', '')}.jpg").write_bytes(jpg)
    print(f"[plate] {plate}  confidence {confidence:.0%}")
    if args.dry_run:
        print("        dry run, not sent")
        return args.cooldown

    body = {"plateNumber": plate, "confidence": round(confidence, 4), "snapshotBase64": base64.b64encode(jpg).decode()}
    if args.site:
        body["site"] = args.site
    if args.camera:
        body["cameraId"] = args.camera
    if args.material:
        body["materialType"] = args.material
    try:
        # Local "npm run dev:phone" uses a self-made certificate; --insecure accepts it.
        r = requests.post(f"{args.erp_url}/api/anpr/scan", json=body, headers={"x-api-key": args.api_key}, timeout=20, verify=not args.insecure)
    except requests.RequestException as e:
        print(f"        can't reach the ERP at {args.erp_url}: {type(e).__name__}. Trying again in 5s.")
        return 5
    try:
        data = r.json()
    except ValueError:
        data = {}
    if r.status_code == 201:
        print(f"        saved as {data['challanNo']}: {data['brass']} brass of {data['material']}, {args.name}")
        for warning in data.get("warnings", []):
            print("        warning:", warning)
        return args.cooldown
    print(f"        ERP answered {r.status_code}: {data.get('error', r.text[:200])}")
    if r.status_code == 409:
        return float(data.get("retryAfter", args.cooldown))
    return 5 if r.status_code >= 500 else args.cooldown


class Camera:
    """Keeps only the newest frame, so slow OCR never falls behind the live picture."""

    def __init__(self, source: str):
        self.source = int(source) if source.isdigit() else source
        self.shown = re.sub(r"//[^/@]*@", "//", source)  # never print the camera password
        self.frame: np.ndarray | None = None
        self.stamp = 0
        self.running = True
        self.lock = threading.Lock()
        self.thread = threading.Thread(target=self._loop, daemon=True)
        self.thread.start()

    def _loop(self):
        while self.running:
            cap = cv2.VideoCapture(self.source)
            if not cap.isOpened():
                print(f"[camera] can't open {self.shown}. Check the address and Wi-Fi. Trying again in 3s.")
                cap.release()
                time.sleep(3)
                continue
            print(f"[camera] connected to {self.shown}")
            while self.running:
                ok, frame = cap.read()
                if not ok:
                    print("[camera] picture lost, reconnecting")
                    break
                with self.lock:
                    self.frame, self.stamp = frame, self.stamp + 1
            cap.release()
            time.sleep(1)

    def latest(self):
        with self.lock:
            return (None, self.stamp) if self.frame is None else (self.frame.copy(), self.stamp)

    def stop(self):
        self.running = False
        self.thread.join(timeout=2)


def main() -> int:
    load_dotenv(HERE / ".env")
    load_dotenv(HERE.parent / ".env.local")
    p = argparse.ArgumentParser(description="Read number plates from a phone camera and send them to LUNAR ERP.")
    p.add_argument("--source", default=os.getenv("ANPR_SOURCE", "0"), help="stream address or webcam number (default 0)")
    p.add_argument("--image", help="read one photo and exit")
    p.add_argument("--erp-url", default=os.getenv("ERP_URL", "http://localhost:3000"))
    p.add_argument("--api-key", default=os.getenv("ANPR_WEBHOOK_SECRET", ""), help="same value as ANPR_WEBHOOK_SECRET in the ERP")
    p.add_argument("--site", default=os.getenv("ANPR_SITE", ""), help='site name or code as in the ERP, for example "Site A"')
    p.add_argument("--camera", "--camera-id", dest="camera", default=os.getenv("ANPR_CAMERA_ID", ""), help="Camera ID saved on the site, for example GATE-A")
    p.add_argument("--material", help="leave out to use each vehicle's default material")
    p.add_argument("--cooldown", type=float, default=60, help="seconds to ignore the same plate (default 60)")
    p.add_argument("--min-confidence", type=float, default=0.35)
    p.add_argument("--confirm", type=int, default=2, help="matching reads in a row needed before sending (default 2)")
    p.add_argument("--no-window", action="store_true", help="don't open the preview window")
    p.add_argument("--insecure", action="store_true", help="accept the local https certificate")
    p.add_argument("--dry-run", action="store_true", help="read plates but don't send them")
    p.add_argument("--gpu", action="store_true", help="use an NVIDIA GPU")
    args = p.parse_args()
    args.erp_url = args.erp_url.rstrip("/")
    if not args.site and not args.camera:
        args.camera = "GATE-A"
    args.name = " / ".join(x for x in (args.site, args.camera) if x)
    if args.insecure:
        requests.packages.urllib3.disable_warnings()
    if not args.dry_run and not args.api_key:
        print("No API key. Set ANPR_WEBHOOK_SECRET in .env.local, or use --api-key.")
        return 2

    print("Loading the text reader. The first run downloads about 100 MB.")
    import easyocr
    reader = easyocr.Reader(["en"], gpu=args.gpu, verbose=False)

    if args.image:
        frame = cv2.imread(args.image)
        if frame is None:
            print(f"Can't read {args.image}")
            return 2
        hit = read_plate(reader, frame)
        if not hit:
            print("No number plate found in this photo.")
            return 1
        send(args, *hit, frame)
        return 0

    cam = Camera(args.source)
    ignore_until: dict[str, float] = {}  # a truck still in view stays ignored until it leaves
    sent: set[str] = set()
    seen, last_plate, last_stamp, label = 0, "", 0, ""
    print(f"Watching {args.name} for plates. Press Ctrl+C to stop (or Q in the preview window).")
    try:
        while True:
            frame, stamp = cam.latest()
            if frame is None or stamp == last_stamp:
                time.sleep(0.03)
                continue
            last_stamp = stamp
            hit = read_plate(reader, frame)
            if hit and hit[1] >= args.min_confidence:
                plate, conf = hit
                seen = seen + 1 if plate == last_plate else 1
                last_plate, label = plate, f"{plate} {conf:.0%}"
                if plate in sent and time.monotonic() < ignore_until.get(plate, 0):
                    ignore_until[plate] = max(ignore_until[plate], time.monotonic() + 20)
                if seen >= args.confirm and time.monotonic() >= ignore_until.get(plate, 0):
                    wait = send(args, plate, conf, frame)
                    ignore_until[plate] = time.monotonic() + wait
                    if wait >= args.cooldown:
                        sent.add(plate)
            elif not hit:
                seen, last_plate, label = 0, "", ""
            if not args.no_window:
                try:
                    view = cv2.resize(frame, (960, int(frame.shape[0] * 960 / frame.shape[1])))
                    cv2.putText(view, label or "Looking for a plate", (16, 40), cv2.FONT_HERSHEY_SIMPLEX, 1.1, (0, 200, 255), 3)
                    cv2.imshow(f"LUNAR gate camera - {args.name}", view)
                    if cv2.waitKey(1) & 0xFF == ord("q"):
                        break
                except cv2.error:
                    print("No display available, continuing without the preview window.")
                    args.no_window = True
    except KeyboardInterrupt:
        pass
    finally:
        cam.stop()
        if not args.no_window:
            cv2.destroyAllWindows()
    print("Stopped.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
