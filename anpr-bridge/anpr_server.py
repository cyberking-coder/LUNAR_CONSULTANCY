"""
LUNAR ERP camera bridge. Runs in the background; no browser needs to be open.

It asks the ERP for every active site with a saved camera, watches them all, and
  - reads number plates and books each truck        POST /api/anpr/scan, with the entry photo
  - once the truck has dumped and left, sends the dump photo and the material it recognised
                                                    PATCH /api/material-logs/<id>/dump-proof
  - times the excavator as WORKING or IDLE          POST /api/excavator/state

    python anpr_server.py                                   # all saved site cameras
    python anpr_server.py --site "Site A" --source 0        # one site, this computer's webcam
    python anpr_server.py --image truck.jpg                 # test one photo, nothing is sent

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
from collections import deque
from pathlib import Path

# Read RTSP cameras over TCP: UDP drops packets on Wi-Fi and smears the plate.
os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp")

import cv2
import numpy as np
import requests
from dotenv import load_dotenv

HERE = Path(__file__).resolve().parent
CUSTOM_MODEL = HERE / "weights" / "construction.pt"
OPEN_MODEL = "yoloe-11s-seg.pt"  # pre-trained, finds whatever it is given the words for
# The words, in the order of class-words.npy (their text embeddings). The last four only keep other machines from being called a truck.
WORDS = ["excavator", "dump truck", "truck", "bulldozer", "crane", "tractor", "car"]

EXCAVATOR = {"excavator", "digger", "poclain", "backhoe"}
TRUCK = {"truck", "dump truck", "dumper", "tipper", "lorry", "trailer truck", "haul truck"}

UNSEEN_IDLE, UNSEEN_OFF, IDLE_OFF = 30, 10 * 60, 60 * 60  # seconds


def say(*parts):
    print(time.strftime("%H:%M:%S"), *parts, flush=True)


TO_DIGIT = str.maketrans("OQDILZSBG", "000112586")
TO_LETTER = str.maketrans("012586", "OIZSBG")
STATES = set("AN AP AR AS BH BR CG CH DD DL DN GA GJ HP HR JH JK KA KL LA LD MH ML MN MP MZ NL OD OR PB PY RJ SK TN TR TS TG UK UP UT WB".split())

# (district digits, series letters) of the rarer plates, most common first
SHAPES = [(2, 1), (1, 3), (1, 2), (2, 3), (1, 1)]
CLEAR = 0.85  # at this confidence no second look is needed


# ------------------------------------------------------------ plate text
def find_plate(text: str) -> str | None:
    """Find an Indian plate in OCR text. 'IND MH12CTO705' -> 'MH 12 CT 0705'."""
    s = re.sub(r"[^A-Z0-9]", "", text.upper())
    bh = re.search(r"\d{2}BH\d{4}[A-Z]{1,2}", s)
    if bh:
        t = bh.group()
        return f"{t[:2]} BH {t[4:8]} {t[8:]}"

    def at(i: int, shape: tuple[int, int], fix: bool) -> str | None:
        d, l = shape
        state, dist, series, num = s[i:i + 2], s[i + 2:i + 2 + d], s[i + 2 + d:i + 2 + d + l], s[i + 2 + d + l:i + 6 + d + l]
        if fix:
            state, dist, series, num = state.translate(TO_LETTER), dist.translate(TO_DIGIT), series.translate(TO_LETTER), num.translate(TO_DIGIT)
        ok = state in STATES and dist.isdigit() and series.isalpha() and num.isdigit() and len(num) == 4
        return f"{state} {dist.zfill(2)} {series} {num}" if ok else None

    def search(shape: tuple[int, int], fix: bool) -> str | None:
        return next((hit for i in range(len(s)) if (hit := at(i, shape, fix))), None)

    # Usual plates first, as written and then with look-alike characters corrected by position.
    # Rarer shapes only as written, or when they are all the text there is. Same rules as lib/domain.ts.
    delhi = re.search(r"DL\d[A-Z]{3}\d{4}", s)
    hit = search((2, 2), False) or (at(delhi.start(), (1, 3), False) if delhi else None) or search((2, 2), True)
    return hit or next((h for x in SHAPES if (h := search(x, False))), None) or next((h for x in SHAPES if len(s) == sum(x) + 6 and (h := at(0, x, True))), None)


# --------------------------------------------------------------- reading
def read_plate(reader, frame: np.ndarray, trucks: list[tuple]) -> tuple[str, float] | None:
    """Closer look at each truck first, then the full frame."""
    h, w = frame.shape[:2]
    crops = [frame[max(0, int(y1)):int(y2), max(0, int(x1)):int(x2)] for x1, y1, x2, y2 in trucks if (x2 - x1) < 0.9 * w]
    for crop in crops[:2] + [frame]:
        if crop.size == 0:
            continue
        best = None
        for look in ("plain", "contrast", "binary"):
            hit, found = ocr(reader, crop, look)
            if hit and (best is None or rank(hit) > rank(best)):
                best = hit
            if (best and rank(best) >= 1 + CLEAR) or (look == "contrast" and not found):
                break  # clear enough, or nothing written here
        if best:
            return best
    return None


def rank(hit: tuple[str, float]) -> float:
    """A plate with all its usual 10 characters beats a shorter one, which may be a part of it."""
    return hit[1] + (len(hit[0].replace(" ", "")) >= 10)


def prepare(gray: np.ndarray, look: str) -> np.ndarray:
    """Even out the light (CLAHE), remove noise but keep edges (bilateral), then optionally pure black and white."""
    if look == "plain":
        return gray
    img = cv2.createCLAHE(clipLimit=3.0, tileGridSize=(8, 8)).apply(gray)
    img = cv2.bilateralFilter(img, 7, 50, 50)
    return cv2.adaptiveThreshold(img, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 41, 12) if look == "binary" else img


def ocr(reader, img: np.ndarray, look: str = "plain") -> tuple[tuple[str, float] | None, int]:
    """The plate in a picture with its confidence, and how many pieces of text were found."""
    h, w = img.shape[:2]
    scale = 640 / w if w < 640 else min(1.0, 1280 / w)
    img = cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC if scale > 1 else cv2.INTER_AREA)
    img = prepare(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), look)
    parts = []
    for box, text, conf in reader.readtext(img, allowlist="ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", paragraph=False):
        xs, ys = [p[0] for p in box], [p[1] for p in box]
        if conf > 0.15:
            parts.append((min(xs), min(ys), max(xs), max(ys), text, float(conf)))
    return join_parts(parts), len(parts)


def join_parts(parts: list[tuple]) -> tuple[str, float] | None:
    """Joins up to 4 neighbouring pieces before looking for a plate: 'MH 12' above 'CT 0705' is one plate."""
    def near(a, b) -> bool:
        h = max(a[3] - a[1], b[3] - b[1])
        gap_x, gap_y = max(a[0], b[0]) - min(a[2], b[2]), max(a[1], b[1]) - min(a[3], b[3])
        same_row = abs(a[1] + a[3] - b[1] - b[3]) / 2 < h * 0.5 and gap_x < h * 2.5
        return same_row or (gap_y < h * 1.2 and -gap_x > min(a[2] - a[0], b[2] - b[0]) * 0.3)

    def in_order(group) -> list:
        rows: list[list] = []
        for p in sorted(group, key=lambda q: q[1] + q[3]):
            if rows and abs(p[1] + p[3] - rows[-1][0][1] - rows[-1][0][3]) / 2 < max(p[3] - p[1], rows[-1][0][3] - rows[-1][0][1]) * 0.5:
                rows[-1].append(p)
            else:
                rows.append([p])
        return [p for r in rows for p in sorted(r)]

    parts = sorted(parts, key=lambda p: -(p[2] - p[0]) * (p[3] - p[1]))[:12]
    best, groups = None, {frozenset([i]) for i in range(len(parts))}
    for _ in range(4):
        bigger = set()
        for g in groups:
            row = in_order([parts[i] for i in g])
            plate, chars = find_plate("".join(p[4] for p in row)), sum(len(p[4]) for p in row)
            if plate:
                conf = sum(p[5] * len(p[4]) for p in row) / chars
                if best is None or rank((plate, conf)) > rank(best):
                    best = (plate, conf)
            if not plate or rank((plate, 0)) < 1:
                bigger |= {g | {i} for i in range(len(parts)) if i not in g and any(near(parts[i], parts[j]) for j in g)}
        groups = bigger
    return best


# ------------------------------------------------------------- detection
def overlap(a, b) -> float:
    """Intersection over union of two boxes."""
    w, h = min(a[2], b[2]) - max(a[0], b[0]), min(a[3], b[3]) - max(a[1], b[1])
    if w <= 0 or h <= 0:
        return 0.0
    both = w * h
    return both / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - both)


class Detector:
    """One YOLO model for all sites. Each site has its own ByteTrack tracker."""

    def __init__(self, weights: str, confidence: float, gpu: bool):
        from ultralytics import YOLO, YOLOE
        path = Path(weights)
        custom = path.is_file()
        if not custom:
            if path.resolve() != CUSTOM_MODEL:
                raise SystemExit(f"Model file not found: {weights}")
            (HERE / "weights").mkdir(exist_ok=True)
            path = HERE / "weights" / OPEN_MODEL
            say(f"No weights/construction.pt, so the general pre-trained model is used ({OPEN_MODEL}).")
        if custom:
            self.model = YOLO(str(path))
            known = self.model.names
        else:
            import torch
            self.model = YOLOE(str(path))
            self.model.set_classes(WORDS, torch.from_numpy(np.load(HERE / "class-words.npy").astype(np.float32)))
            known = dict(enumerate(WORDS))
        names = {i: re.sub(r"[_-]+", " ", n.lower()).strip() for i, n in known.items()}
        self.excavators = {i for i, n in names.items() if n in EXCAVATOR}
        self.trucks = {i for i, n in names.items() if n in TRUCK}
        if not self.excavators:
            say("WARNING: this model has no excavator class, so excavator hours are not recorded.")
        if not self.excavators | self.trucks:
            raise SystemExit("This model knows neither excavators nor trucks.")
        self.confidence, self.device = confidence, 0 if gpu else "cpu"

    def tracker(self):
        from ultralytics.trackers.byte_tracker import BYTETracker
        from ultralytics.utils import YAML, IterableSimpleNamespace
        from ultralytics.utils.checks import check_yaml
        return BYTETracker(args=IterableSimpleNamespace(**YAML.load(check_yaml("bytetrack.yaml"))))

    def find(self, frame: np.ndarray, tracker) -> tuple[list[tuple], list[tuple]]:
        """Boxes of the excavators and trucks in this frame."""
        r = self.model.predict(frame, conf=min(0.1, self.confidence), classes=sorted(self.excavators | self.trucks), device=self.device, verbose=False)[0]
        rows = tracker.update(r.boxes.cpu().numpy(), frame)
        diggers, trucks = [], []
        for row in rows:
            x1, y1, x2, y2, _, score, cls = row[:7]
            if score >= self.confidence:
                (diggers if int(cls) in self.excavators else trucks).append((float(x1), float(y1), float(x2), float(y2)))
        # The same machine can get both names. Then it is the excavator.
        return diggers, [t for t in trucks if all(overlap(t, d) < 0.6 for d in diggers)]


# ------------------------------------------------------- excavator motion
def small_gray(frame: np.ndarray) -> np.ndarray:
    h, w = frame.shape[:2]
    return cv2.GaussianBlur(cv2.cvtColor(cv2.resize(frame, (640, max(1, int(h * 640 / w))), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY), (5, 5), 0)


def is_moving(before: np.ndarray, now: np.ndarray, diggers: list[tuple], trucks: list[tuple], frame_w: int, threshold: float) -> bool | None:
    """Movement strictly inside an excavator's own box, without any truck in front of it. None when it can't be told."""
    changed = cv2.absdiff(before, now) > 18
    k = 640 / frame_w
    def area(box):
        x1, y1, x2, y2 = (int(v * k) for v in box)
        return slice(max(0, y1), max(0, y2)), slice(max(0, x1), max(0, x2))
    outside = np.ones(changed.shape, bool)
    for b in diggers + trucks:
        outside[area(b)] = False
    # The camera itself shook, or the light changed: nothing can be said from this pair.
    if outside.sum() > 2000 and changed[outside].mean() > 0.25:
        return None
    told = False
    for d in diggers:
        mine = np.zeros(changed.shape, bool)
        mine[area(d)] = True
        whole = mine.sum()
        for t in trucks:
            mine[area(t)] = False
        if whole == 0 or mine.sum() < 0.25 * whole:
            continue  # hidden behind a truck
        told = True
        if changed[mine].mean() > threshold:
            return True
    return False if told else None


class ExcavatorClock:
    """WORKING / IDLE after the same reading for `debounce` seconds, OFF after a long time unseen or idle."""

    def __init__(self, debounce: float):
        self.debounce, self.state = debounce, None
        self.want, self.since = None, 0.0
        self.seen = self.idle_from = None

    def update(self, visible: bool, moving: bool | None, now: float) -> str | None:
        if visible:
            self.seen = now
            if moving is not None:
                want = "WORKING" if moving else "IDLE"
                if want != self.want:
                    self.want, self.since = want, now
                if now - self.since >= self.debounce and not (self.state == "OFF" and want == "IDLE"):
                    self._set(want, now)
        else:
            self.want = None
            if self.seen is not None and self.state == "WORKING" and now - self.seen >= UNSEEN_IDLE:
                self._set("IDLE", now)
            if self.seen is not None and self.state == "IDLE" and now - self.seen >= UNSEEN_OFF:
                self._set("OFF", now)
        if self.state == "IDLE" and now - self.idle_from >= IDLE_OFF:
            self._set("OFF", now)
        return self.state

    def _set(self, state: str, now: float):
        if state != self.state:
            self.state = state
            self.idle_from = now if state == "IDLE" else None


# --------------------------------------------------------- material piles
CELL = 40


def cell_features(img: np.ndarray) -> np.ndarray:
    """Colour and grain of each 40-pixel square. Same numbers as lib/material-vision.ts, which made the reference samples."""
    px = img[:, :, ::-1].astype(np.float32)  # RGB
    lum = px @ np.array([0.299, 0.587, 0.114], np.float32)
    rows, cols = img.shape[0] // CELL, img.shape[1] // CELL
    out = np.zeros((rows, cols, 8), np.float32)
    for r in range(rows):
        for c in range(cols):
            y, x = r * CELL, c * CELL
            rgb, l = px[y:y + CELL, x:x + CELL].sum((0, 1)), lum[y:y + CELL, x:x + CELL]
            total, mean = rgb.sum() + 1, l.mean() + 8
            grain = []
            for d in (1, 3, 8, 16):
                a = l[0:CELL - d:2, 0:CELL - d:2]
                e = (np.abs(a - l[0:CELL - d:2, d:CELL:2]).mean() + np.abs(a - l[d:CELL:2, 0:CELL - d:2]).mean()) / 2
                grain.append(np.log(e / mean + 0.02) / 0.5)
            out[r, c] = [(rgb[0] / total - 0.333) / 0.035, (rgb[1] / total - 0.333) / 0.02, (rgb[2] / total - 0.333) / 0.035, l.mean() / 130, *grain]
    return out


def classify(cells: np.ndarray, samples: list[dict]) -> str | None:
    """The material most squares look like, or None when it isn't clear."""
    votes: dict[str, int] = {}
    banks = [(s["material"], np.array(s["features"], np.float32)) for s in samples if s["features"]]
    for f in cells:
        near: dict = {}
        for name, bank in banks:
            near[name] = min(near.get(name, 1e9), float(np.sqrt(((bank - f) ** 2).sum(1)).min()))
        ranked = sorted(near.items(), key=lambda kv: kv[1])
        if not ranked or ranked[0][0] is None or ranked[0][1] > 1 or (len(ranked) > 1 and ranked[0][1] > ranked[1][1] * 0.85):
            continue
        votes[ranked[0][0]] = votes.get(ranked[0][0], 0) + 1
    if not votes:
        return None
    top = max(votes, key=votes.get)
    return top if votes[top] >= 6 and votes[top] / sum(votes.values()) >= 0.7 else None


def thumb(frame: np.ndarray) -> np.ndarray:
    return cv2.resize(frame, (640, max(CELL, int(frame.shape[0] * 640 / frame.shape[1]))), interpolation=cv2.INTER_AREA)


def new_pile(before: np.ndarray, after: np.ndarray, samples: list[dict], ignore: list[tuple] = ()) -> str | None:
    """Compares thumbs of the yard before and after a truck and names the material that was dumped."""
    if before.shape != after.shape or not samples:
        return None
    diff = cv2.absdiff(cv2.GaussianBlur(before, (9, 9), 0), cv2.GaussianBlur(after, (9, 9), 0)).max(2) > 22
    for box in ignore:
        x1, y1, x2, y2 = (max(0, int(v)) for v in box)
        diff[y1:y2, x1:x2] = False
    rows, cols = diff.shape[0] // CELL, diff.shape[1] // CELL
    share = diff[:rows * CELL, :cols * CELL].reshape(rows, CELL, cols, CELL).mean((1, 3))
    fresh = share > 0.5
    if fresh.mean() > 0.6:  # the light or the camera changed, not the pile
        return None
    return classify(cell_features(after)[fresh], samples)


# ------------------------------------------------------------------- ERP
class Erp:
    def __init__(self, args):
        self.url, self.verify, self.dry = args.erp_url, not args.insecure, args.dry_run
        self.headers = {"x-api-key": args.api_key}

    def call(self, method: str, path: str, body: dict | None = None) -> tuple[int, dict]:
        """(status, answer). Status 0 means the ERP can't be reached."""
        if self.dry and method != "GET":
            return 201, {}
        try:
            # Local "npm run dev:phone" uses a self-made certificate; --insecure accepts it.
            r = requests.request(method, self.url + path, json=body, headers=self.headers, timeout=20, verify=self.verify)
        except requests.RequestException as e:
            return 0, {"error": f"can't reach the ERP at {self.url} ({type(e).__name__})"}
        try:
            return r.status_code, r.json()
        except ValueError:
            return r.status_code, {"error": r.text[:200]}


class Site:
    """Everything the bridge remembers about one camera."""

    def __init__(self, row: dict, args, detector: Detector | None):
        self.row, self.name = row, row["name"]
        self.cam = Camera(row["camera_stream_url"])
        self.plates, self.digging = row["site_type"] != "Excavation Only", row["site_type"] != "Material Supply Only" and bool(row.get("id"))
        self.tracker = detector.tracker() if detector else None
        self.clock = ExcavatorClock(args.debounce)
        self.posted: str | None = None
        self.stamp = self.ocr_stamp = 0
        self.gray: tuple[float, np.ndarray] | None = None
        self.diggers: list[tuple] = []
        self.diggers_at = 0.0
        self.trucks: list[tuple] = []
        # plates
        self.ignore_until: dict[str, float] = {}
        self.seen, self.last_plate = 0, ""
        # piles
        self.truck_at = 0.0
        self.yard: deque[np.ndarray] = deque(maxlen=8)  # the last 16 seconds without a truck
        self.yard_at = 0.0
        self.before: np.ndarray | None = None
        self.load: str | None = None  # the delivery that still needs its dump photo
        self.recent: deque[np.ndarray] = deque(maxlen=3)  # the last seconds while that truck is here
        self.recent_at = 0.0

    def truck_here(self, now: float):
        """A truck was seen, or its plate was read. Keeps the yard as it was before it came in."""
        if now - self.truck_at > 5 and self.load is None:
            # The oldest picture: reading a plate takes a moment, so the newest may already show the truck.
            self.before = self.yard[0] if self.yard else None
        self.truck_at = now


def watch(site: Site, detector: Detector, erp: Erp, samples: list[dict], args) -> bool:
    """Look at one site's newest frame. Returns False when there is no new one."""
    frame, stamp = site.cam.latest()
    now = time.monotonic()
    if frame is None or stamp == site.stamp:
        if site.digging and site.clock.state:
            site.clock.update(False, None, now)
        return False
    site.stamp = stamp
    diggers, site.trucks = detector.find(frame, site.tracker)
    if diggers:
        site.diggers, site.diggers_at = diggers, now
    elif now - site.diggers_at > 2:
        site.diggers = []  # a single missed detection doesn't matter

    if site.digging:
        moving = None
        gray = small_gray(frame)
        if site.gray is None or site.gray[1].shape != gray.shape:
            site.gray = (now, gray)
        elif now - site.gray[0] >= 0.3:
            if site.diggers:
                moving = is_moving(site.gray[1], gray, site.diggers, site.trucks, frame.shape[1], args.motion)
            site.gray = (now, gray)
        site.clock.update(bool(site.diggers), moving, now)

    if site.plates:
        if site.trucks:
            site.truck_here(now)
            if site.load and now - site.recent_at > 2:
                site.recent.append(frame)
                site.recent_at = now
        elif now - site.truck_at > 5:
            if site.load:
                load, site.load = site.load, None
                material = new_pile(site.before, thumb(frame), samples, [tuple(v * 640 / frame.shape[1] for v in d) for d in site.diggers]) if site.before is not None else None
                dump_proof(site, erp, load, frame, material)
                site.recent.clear()
                site.yard.clear()
            if now - site.yard_at > 2:
                site.yard.append(thumb(frame))
                site.yard_at = now
    return True


def read(site: Site, reader, erp: Erp, args) -> bool:
    """Read the plate in one site's newest frame and book the truck."""
    frame, stamp = site.cam.latest()
    if frame is None or stamp == site.ocr_stamp:
        return False
    site.ocr_stamp = stamp
    hit = read_plate(reader, frame, site.trucks)
    now = time.monotonic()
    if not hit or hit[1] < args.min_confidence:
        if not hit:
            site.seen, site.last_plate = 0, ""
        return True
    plate, conf = hit
    site.truck_here(now)  # a readable plate means a truck is there, even if the model missed it
    site.seen = site.seen + 1 if plate == site.last_plate else 1
    site.last_plate = plate
    if now < site.ignore_until.get(plate, 0):
        # a parked truck stays ignored until it has left
        site.ignore_until[plate] = max(site.ignore_until[plate], now + 20)
        return True
    if site.seen >= args.confirm:
        wait, load = send(site, erp, args, plate, conf, frame)
        site.ignore_until[plate] = time.monotonic() + wait
        if load:
            if site.load and site.load != load and site.recent:
                # The next truck came before the yard was empty. Show what the last one left.
                dump_proof(site, erp, site.load, site.recent[0], None)
            site.recent.clear()
            site.load = load
    return True


def photo(frame: np.ndarray) -> str:
    """The frame as JPEG text, at most 1280 wide. The ERP stamps the date, time, site and plate on it."""
    h, w = frame.shape[:2]
    if w > 1280:
        frame = cv2.resize(frame, (1280, int(h * 1280 / w)), interpolation=cv2.INTER_AREA)
    return base64.b64encode(cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 85])[1].tobytes()).decode()


def dump_proof(site: Site, erp: Erp, load: str, frame: np.ndarray, material: str | None) -> threading.Thread:
    """Send the picture of what a truck left behind. Runs on its own, so a slow network never stops the watching."""
    taken, body = time.monotonic(), {"dumpSnapshotBase64": photo(frame)} | ({"materialType": material} if material else {})

    def run():
        for wait in (3, 10, 30, 60, 0):
            status, data = erp.call("PATCH", f"/api/material-logs/{load}/dump-proof", body | {"ageSeconds": round(time.monotonic() - taken, 1)})
            if status == 409 and material:  # someone added the photo by hand already
                status, data = erp.call("POST", "/api/anpr/material", {"loadId": load, "material": material})
            if 0 < status < 500 or not wait:
                break
            time.sleep(wait)
        if status in (200, 201):
            say(f"[{site.name}] dump photo saved" + (f", the pile looks like {material}" if material else ""))
        elif status != 410:  # 410: the truck was ignored in the ERP
            say(f"[{site.name}] dump photo not saved: {data.get('error')}")

    t = threading.Thread(target=run, daemon=True)
    t.start()
    return t


def send(site: Site, erp: Erp, args, plate: str, confidence: float, frame: np.ndarray) -> tuple[float, str | None]:
    """Post one truck. Returns how many seconds to ignore this plate for, and the id its dump photo belongs to."""
    body = {"plateNumber": plate, "confidence": round(confidence, 4), "entrySnapshotBase64": photo(frame)}
    body |= {"siteId": site.row["id"]} if site.row.get("id") else {"site": site.name}
    status, data = erp.call("POST", "/api/anpr/scan", body)
    if erp.dry:
        say(f"[{site.name}] {plate} ({confidence:.0%}), dry run, not sent")
    elif status == 201:
        say(f"[{site.name}] {plate} saved as {data['challanNo']}: {data['brass']} brass of {data['material']}")
        return args.cooldown, data["loadId"]
    elif status == 422 and data.get("scanId"):
        # The ERP shows a pop-up. If the truck is added there, this delivery carries on with the same photos.
        say(f"[{site.name}] {plate} is not in Vehicle Details. Waiting for Add or Ignore in the ERP.")
        return args.cooldown, data["scanId"]
    else:
        say(f"[{site.name}] {plate} not saved: {data.get('error')}")
    if status == 409:
        return float(data.get("retryAfter", args.cooldown)), None
    return (5 if status == 0 or status >= 500 else args.cooldown), None


class Camera:
    """Keeps only the newest frame, so slow OCR never falls behind the live picture."""

    def __init__(self, source: str):
        self.source = int(source) if source.isdigit() else source
        self.shown = re.sub(r"//[^/@]*@", "//", source)  # never print the camera password
        self.frame: np.ndarray | None = None
        self.stamp = 0
        self.at = 0.0  # when the newest frame arrived
        self.running = True
        self.lock = threading.Lock()
        self.thread = threading.Thread(target=self._loop, daemon=True)
        self.thread.start()

    def _loop(self):
        told = False
        while self.running:
            cap = cv2.VideoCapture(self.source)
            if not cap.isOpened():
                if not told:
                    say(f"[camera] can't open {self.shown}. Check the address and network. Trying again every few seconds.")
                told = True
                cap.release()
                time.sleep(5)
                continue
            told = False
            say(f"[camera] connected to {self.shown}")
            while self.running:
                ok, frame = cap.read()
                if not ok:
                    say(f"[camera] picture lost, reconnecting to {self.shown}")
                    break
                with self.lock:
                    self.frame, self.stamp, self.at = frame, self.stamp + 1, time.monotonic()
            cap.release()
            time.sleep(1)

    def latest(self):
        with self.lock:
            return (None, self.stamp) if self.frame is None else (self.frame.copy(), self.stamp)

    def online(self) -> bool:
        return self.at > 0 and time.monotonic() - self.at < 10

    def stop(self):
        self.running = False


def main() -> int:
    load_dotenv(HERE / ".env")
    load_dotenv(HERE.parent / ".env.local")
    p = argparse.ArgumentParser(description="Watch every site camera saved in LUNAR ERP.")
    p.add_argument("--site", default="", help="only this site (name or code)")
    p.add_argument("--source", default="", help="with --site: use this stream address or webcam number instead of the saved one")
    p.add_argument("--image", help="test one photo: print the plate and the machines found, send nothing")
    p.add_argument("--model", default=str(CUSTOM_MODEL), help="YOLO weights with excavator / dump_truck / truck classes (default weights/construction.pt)")
    p.add_argument("--erp-url", default=os.getenv("ERP_URL", "http://localhost:3000"))
    p.add_argument("--api-key", default=os.getenv("ANPR_WEBHOOK_SECRET", ""), help="Device key from the ERP: Logins & Materials > Devices")
    p.add_argument("--cooldown", type=float, default=60, help="seconds to ignore the same plate (default 60)")
    p.add_argument("--confirm", type=int, default=2, help="matching reads in a row before a truck is booked (default 2)")
    p.add_argument("--min-confidence", type=float, default=0.35, help="for plates (default 0.35)")
    p.add_argument("--detect-confidence", type=float, default=0.25, help="for excavators and trucks (default 0.25)")
    p.add_argument("--motion", type=float, default=0.015, help="share of the excavator's box that must change to count as moving (default 0.015)")
    p.add_argument("--debounce", type=float, default=2, help="seconds of the same reading before WORKING / IDLE changes (default 2)")
    p.add_argument("--insecure", action="store_true", help="accept the local https certificate")
    p.add_argument("--dry-run", action="store_true", help="watch, but send nothing")
    p.add_argument("--gpu", action="store_true", help="use an NVIDIA GPU")
    args = p.parse_args()
    args.erp_url = args.erp_url.rstrip("/")
    if args.source and not args.site:
        p.error("--source needs --site")
    if args.insecure:
        requests.packages.urllib3.disable_warnings()
    if not args.image and not args.api_key:
        say("No device key. Set ANPR_WEBHOOK_SECRET in .env.local, or use --api-key.")
        return 2

    say("Loading the models. The first run downloads about 130 MB.")
    import easyocr
    reader = easyocr.Reader(["en"], gpu=args.gpu, verbose=False)
    detector = Detector(args.model, args.detect_confidence, args.gpu)

    if args.image:
        frame = cv2.imread(args.image)
        if frame is None:
            say(f"Can't read {args.image}")
            return 2
        diggers, trucks = detector.find(frame, detector.tracker())
        hit = read_plate(reader, frame, trucks)
        say(f"Excavators: {len(diggers)}, trucks: {len(trucks)}, plate: {f'{hit[0]} ({hit[1]:.0%})' if hit else 'none'}")
        return 0

    erp = Erp(args)
    sites: dict[str, Site] = {}
    samples: list[dict] = []
    stop = threading.Event()

    def forever(step, pause: float):
        """Run step again and again. One bad frame or answer must not end a background program."""
        def loop():
            while not stop.is_set():
                try:
                    busy = step()
                except Exception as e:  # noqa: BLE001
                    say(f"[error] {type(e).__name__}: {e}")
                    busy = False
                    stop.wait(2)
                if not busy:
                    stop.wait(pause)
        t = threading.Thread(target=loop, daemon=True)
        t.start()
        return t

    told = ""

    def refresh():
        """Pick up new, changed and removed cameras, and report which ones are live."""
        nonlocal samples, told
        status, data = erp.call("GET", "/api/bridge")
        if status != 200:
            if told != str(data.get("error")):
                told = str(data.get("error"))
                say("[erp]", told)
        else:
            rows, samples = data["sites"], data["samples"]
            if args.site:
                want = re.sub(r"[^a-z0-9]", "", args.site.lower())
                rows = [r for r in rows if want in (re.sub(r"[^a-z0-9]", "", str(r[k]).lower()) for k in ("name", "code"))]
                if args.source:
                    row = rows[0] if rows else {"id": "", "name": args.site, "site_type": "Material Supply Only"}
                    rows = [{**row, "camera_stream_url": args.source}]
            wanted = {r["id"]: r for r in rows}
            for key in [k for k, s in sites.items() if k not in wanted or any(s.row.get(f) != wanted[k].get(f) for f in ("camera_stream_url", "site_type", "name"))]:
                sites.pop(key).cam.stop()
            for key, row in wanted.items():
                if key not in sites:
                    sites[key] = Site(row, args, detector)
            now = f"Watching {len(sites)} site camera(s): " + ", ".join(s.name for s in sites.values()) if sites else "No active site has a saved camera yet. Add one in the ERP under Edit site."
            if now != told:
                told = now
                say(now)
        online = [k for k, s in sites.items() if k and s.cam.online()]
        if online:
            erp.call("POST", "/api/bridge", {"online": online})

    def report():
        """Send excavator changes, and keep trying until the ERP has them."""
        for key, s in list(sites.items()):
            state = s.clock.state
            if not s.digging or not state or state == s.posted:
                continue
            status, data = erp.call("POST", "/api/excavator/state", {"siteId": key, "state": state})
            if status in (200, 201):
                say(f"[{s.name}] excavator {state}")
            elif 400 <= status < 500:
                say(f"[{s.name}] excavator {state}, not saved: {data.get('error')}")
            else:
                continue
            s.posted = state

    forever(refresh, 30)
    forever(report, 1)
    forever(lambda: any([read(s, reader, erp, args) for s in list(sites.values()) if s.plates]), 0.05)
    watching = forever(lambda: any([watch(s, detector, erp, samples, args) for s in list(sites.values())]), 0.05)
    say("Running. Press Ctrl+C to stop.")
    try:
        while watching.is_alive():
            watching.join(1)
    except KeyboardInterrupt:
        pass
    stop.set()
    say("Stopped.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
