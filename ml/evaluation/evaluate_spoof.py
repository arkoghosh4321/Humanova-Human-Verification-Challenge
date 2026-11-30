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
MODELS_DIR = ROOT / "frontend" / "public" / "models"
# (file, crop scale) — must match MODELS in frontend/src/vision/spoofInference.ts
ENSEMBLE = (("minifasnet_v2.onnx", 2.7), ("minifasnet_v1se.onnx", 4.0))
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".bmp"}
VIDEO_EXT = {".mp4", ".mov", ".avi", ".webm", ".mkv"}
SIZE = 80


# ── Preprocessing: identical to the reference (yakhyo/uniface, spoofing/minifasnet.py) ──
def crop_scaled(bgr: np.ndarray, x: int, y: int, w: int, h: int, scale: float) -> np.ndarray:
    """Face box scaled around its centre (scale capped to fit the frame), clipped, resized to 80×80."""
    ih, iw = bgr.shape[:2]
    scale = min((ih - 1) / h, (iw - 1) / w, scale)
    cx, cy = x + w / 2, y + h / 2
    x1, y1 = max(0, int(cx - w * scale / 2)), max(0, int(cy - h * scale / 2))
    x2, y2 = min(iw - 1, int(cx + w * scale / 2)), min(ih - 1, int(cy + h * scale / 2))
    return cv2.resize(bgr[y1:y2 + 1, x1:x2 + 1], (SIZE, SIZE))


def to_tensor(bgr_crop: np.ndarray) -> np.ndarray:
    """BGR, raw 0–255 floats, NCHW — no normalisation for this model."""
    return bgr_crop.astype(np.float32).transpose(2, 0, 1)[None]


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


def load_ensemble(models_dir: Path) -> list[tuple[ort.InferenceSession, float]]:
    return [(ort.InferenceSession(str(models_dir / f), providers=["CPUExecutionProvider"]), s) for f, s in ENSEMBLE]


def p_real(ensemble: list[tuple[ort.InferenceSession, float]], bgr: np.ndarray, box: tuple[int, int, int, int]) -> float:
    """Mean over models of softmax(logits)[1] — class 1 is 'real'."""
    total = 0.0
    for sess, scale in ensemble:
        logits = sess.run(None, {sess.get_inputs()[0].name: to_tensor(crop_scaled(bgr, *box, scale))})[0][0]
        e = np.exp(logits - logits.max())
        total += float(e[1] / e.sum())
    return total / len(ensemble)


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
    ap.add_argument("--models-dir", type=Path, default=MODELS_DIR, help="folder holding the MiniFASNet ensemble")
    ap.add_argument("--threshold", type=float, default=0.5, help="P(real) at or above this = bona fide (server attack threshold = 1 − this)")
    ap.add_argument("--every", type=int, default=5, help="sample every Nth video frame")
    ap.add_argument("--max-frames", type=int, default=60, help="frames per video")
    ap.add_argument("--target-bpcer", type=float, default=0.05)
    ap.add_argument("--no-detect", action="store_true", help="inputs are already face crops")
    ap.add_argument("--out", type=Path, default=None)
    args = ap.parse_args()

    if not args.data.is_dir():
        sys.exit(f"Data folder not found: {args.data}")
    ensemble = load_ensemble(args.models_dir)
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
                    found = finder(bgr)
                    if found is None:
                        pres.skipped += 1
                        continue
                    box = tuple(map(int, found))
                else:
                    box = (0, 0, bgr.shape[1], bgr.shape[0])
                t0 = time.perf_counter()
                pres.p_real.append(p_real(ensemble, bgr, box))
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
            "model": "minifasnet-v2-v1se-ensemble",
            "at_threshold": at,
            "sweep": sw,
            "roc_auc": auc,
            "latency_ms_mean": statistics.fmean(latencies) if latencies else None,
            "presentations": [{**asdict(p), "score": p.score} for p in presentations],
        }, indent=2))
        print(f"\n  wrote {args.out}")


if __name__ == "__main__":
    main()
