"""Evaluate the HumanGuard anti-spoof model on your own recordings.

Folder layout (one sub-folder per presentation type; "real" is bona fide,
every other folder name is treated as an attack species):

    data/
      real/      selfie videos or photos of live people
      print/     printed photos held up to the camera
      replay/    a phone/tablet/laptop screen showing a face video
      ...        any other attack type you test

Accepted files: .jpg .jpeg .png .bmp .mp4 .mov .avi .webm .mkv
Each file is one *presentation*. Videos are sampled into frames and the
presentation score is the mean P(real) over frames — the same aggregation the
server uses for a session.

Metrics (ISO/IEC 30107-3 style):
  APCER  per attack type: attacks wrongly accepted as bona fide
  BPCER  bona fide presentations wrongly rejected
  ACER   (max APCER + BPCER) / 2
  ROC-AUC, EER, and the threshold that keeps BPCER ≤ target

Usage:
  python ml/evaluation/evaluate_spoof.py --data ml/data
  python ml/evaluation/evaluate_spoof.py --data ml/data --threshold 0.5 --out ml/evaluation/results.json
  python ml/evaluation/evaluate_spoof.py --data crops/ --no-detect   # images are already face crops
"""

from __future__ import annotations

import argparse
import json
import statistics
import sys
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_MODEL = ROOT / "frontend" / "public" / "models" / "anti_spoof.onnx"
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".bmp"}
VIDEO_EXT = {".mp4", ".mov", ".avi", ".webm", ".mkv"}
SIZE = 128
EXPANSION = 1.5  # must match frontend/src/vision/spoofInference.ts


# ── Preprocessing: identical to the model's reference implementation ──
def crop_square(img: np.ndarray, x: int, y: int, w: int, h: int, factor: float = EXPANSION) -> np.ndarray:
    ih, iw = img.shape[:2]
    side = int(max(w, h) * factor)
    cx, cy = x + w / 2, y + h / 2
    x0, y0 = int(cx - side / 2), int(cy - side / 2)
    x1, y1 = max(0, x0), max(0, y0)
    x2, y2 = min(iw, x0 + side), min(ih, y0 + side)
    patch = img[y1:y2, x1:x2]
    return cv2.copyMakeBorder(
        patch, max(0, -y0), max(0, y0 + side - ih), max(0, -x0), max(0, x0 + side - iw), cv2.BORDER_REFLECT_101
    )


def to_tensor(rgb_crop: np.ndarray) -> np.ndarray:
    interp = cv2.INTER_LANCZOS4 if rgb_crop.shape[0] < SIZE else cv2.INTER_AREA
    img = cv2.resize(rgb_crop, (SIZE, SIZE), interpolation=interp)
    return img.transpose(2, 0, 1).astype(np.float32)[None] / 255.0


class FaceFinder:
    """Largest-face detector. Haar is cruder than MediaPipe — crops will differ slightly from the browser's."""

    def __init__(self) -> None:
        path = Path(cv2.data.haarcascades) / "haarcascade_frontalface_default.xml"
        self.cascade = cv2.CascadeClassifier(str(path))
        if self.cascade.empty():
            sys.exit(f"Could not load Haar cascade from {path}")

    def __call__(self, bgr: np.ndarray):
        gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
        faces = self.cascade.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=5, minSize=(60, 60))
        return max(faces, key=lambda f: f[2] * f[3]) if len(faces) else None


# ── Inference ─────────────────────────────────────────────────
@dataclass
class Presentation:
    path: str
    label: str  # "real" or attack species
    frames: int = 0
    skipped: int = 0
    p_real: list[float] = field(default_factory=list)

    @property
    def score(self) -> float | None:
        return statistics.fmean(self.p_real) if self.p_real else None


def frames_of(path: Path, every: int, max_frames: int):
    if path.suffix.lower() in IMAGE_EXT:
        img = cv2.imread(str(path))
        if img is not None:
            yield img
        return
    cap = cv2.VideoCapture(str(path))
    i = n = 0
    while n < max_frames:
        ok, frame = cap.read()
        if not ok:
            break
        if i % every == 0:
            n += 1
            yield frame
        i += 1
    cap.release()


def p_real(session: ort.InferenceSession, tensor: np.ndarray) -> float:
    real, spoof = session.run(None, {"input": tensor})[0][0]
    return float(1 / (1 + np.exp(-(real - spoof))))


# ── Metrics ───────────────────────────────────────────────────
def roc_auc(pos: list[float], neg: list[float]) -> float | None:
    """Probability a random bona fide scores higher than a random attack (Mann–Whitney)."""
    if not pos or not neg:
        return None
    wins = sum((p > n) + 0.5 * (p == n) for p in pos for n in neg)
    return wins / (len(pos) * len(neg))


def rates(bona: list[float], attacks: dict[str, list[float]], t: float) -> dict:
    bpcer = sum(s < t for s in bona) / len(bona) if bona else None
    apcer = {k: sum(s >= t for s in v) / len(v) for k, v in attacks.items() if v}
    worst = max(apcer.values()) if apcer else None
    acer = (worst + bpcer) / 2 if worst is not None and bpcer is not None else None
    return {"threshold": t, "bpcer": bpcer, "apcer": apcer, "apcer_max": worst, "acer": acer}


def sweep(bona: list[float], attacks: dict[str, list[float]], target_bpcer: float) -> dict:
    grid = [i / 200 for i in range(1, 200)]
    all_attacks = [s for v in attacks.values() for s in v]
    eer_t, eer_gap = None, 9.0
    best_t = None
    for t in grid:
        b = sum(s < t for s in bona) / len(bona)
        a = sum(s >= t for s in all_attacks) / len(all_attacks)
        if abs(a - b) < eer_gap:
            eer_gap, eer_t = abs(a - b), t
        if b <= target_bpcer:
            best_t = t  # highest threshold still meeting the BPCER target
    return {"eer_threshold": eer_t, "eer": rates(bona, attacks, eer_t)["acer"] if eer_t else None,
            f"threshold_for_bpcer_le_{target_bpcer}": best_t}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", type=Path, required=True)
    ap.add_argument("--model", type=Path, default=DEFAULT_MODEL)
    ap.add_argument("--threshold", type=float, default=0.5, help="P(real) at or above this = bona fide (server attack threshold = 1 − this)")
    ap.add_argument("--every", type=int, default=5, help="sample every Nth video frame")
    ap.add_argument("--max-frames", type=int, default=60, help="frames per video")
    ap.add_argument("--target-bpcer", type=float, default=0.05)
    ap.add_argument("--no-detect", action="store_true", help="inputs are already face crops")
    ap.add_argument("--out", type=Path, default=None)
    args = ap.parse_args()

    if not args.data.is_dir():
        sys.exit(f"Data folder not found: {args.data}")
    session = ort.InferenceSession(str(args.model), providers=["CPUExecutionProvider"])
    finder = None if args.no_detect else FaceFinder()

    presentations: list[Presentation] = []
    latencies: list[float] = []
    for label_dir in sorted(p for p in args.data.iterdir() if p.is_dir()):
        for f in sorted(label_dir.rglob("*")):
            if f.suffix.lower() not in IMAGE_EXT | VIDEO_EXT:
                continue
            pres = Presentation(path=str(f.relative_to(args.data)), label=label_dir.name.lower())
            for bgr in frames_of(f, args.every, args.max_frames):
                pres.frames += 1
                if finder:
                    box = finder(bgr)
                    if box is None:
                        pres.skipped += 1
                        continue
                    crop = crop_square(bgr, *map(int, box))
                else:
                    crop = bgr
                t0 = time.perf_counter()
                pres.p_real.append(p_real(session, to_tensor(cv2.cvtColor(crop, cv2.COLOR_BGR2RGB))))
                latencies.append((time.perf_counter() - t0) * 1000)
            presentations.append(pres)
            s = pres.score
            print(f"  {pres.label:<10} {pres.path:<50} frames {len(pres.p_real):>3}/{pres.frames:<3} P(real) {'—' if s is None else f'{s:.3f}'}")

    scored = [p for p in presentations if p.score is not None]
    bona = [p.score for p in scored if p.label == "real"]
    attacks: dict[str, list[float]] = {}
    for p in scored:
        if p.label != "real":
            attacks.setdefault(p.label, []).append(p.score)  # type: ignore[arg-type]

    if not bona or not attacks:
        sys.exit("\nNeed at least one scored presentation in 'real/' and one attack folder to compute metrics.")

    at = rates(bona, attacks, args.threshold)
    sw = sweep(bona, attacks, args.target_bpcer)
    auc = roc_auc(bona, [s for v in attacks.values() for s in v])

    print("\n── Results (presentation level) ─────────────────────────────")
    print(f"  bona fide presentations : {len(bona)}")
    for k, v in attacks.items():
        print(f"  attack '{k}'{' ' * max(1, 14 - len(k))}: {len(v)}")
    print(f"\n  threshold P(real) ≥ {args.threshold:.2f}  (server spoof_attack_threshold = {1 - args.threshold:.2f})")
    print(f"  BPCER          : {at['bpcer']:.1%}")
    for k, v in at["apcer"].items():
        print(f"  APCER {k:<9}: {v:.1%}")
    print(f"  ACER           : {at['acer']:.1%}")
    print(f"  ROC-AUC        : {auc:.3f}" if auc is not None else "  ROC-AUC        : —")
    print(f"  EER threshold  : {sw['eer_threshold']}")
    key = f"threshold_for_bpcer_le_{args.target_bpcer}"
    print(f"  P(real) threshold keeping BPCER ≤ {args.target_bpcer:.0%}: {sw[key]}")
    if latencies:
        print(f"  latency        : {statistics.fmean(latencies):.1f} ms mean, {sorted(latencies)[int(len(latencies) * 0.95) - 1]:.1f} ms p95 (CPU, this machine)")
    print("\n  Small samples give unstable rates — report counts alongside percentages.")

    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps({
            "model": str(args.model.name),
            "at_threshold": at,
            "sweep": sw,
            "roc_auc": auc,
            "latency_ms_mean": statistics.fmean(latencies) if latencies else None,
            "presentations": [{**asdict(p), "score": p.score} for p in presentations],
        }, indent=2))
        print(f"\n  wrote {args.out}")


if __name__ == "__main__":
    main()
