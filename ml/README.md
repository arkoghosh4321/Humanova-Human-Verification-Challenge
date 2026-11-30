# ML — anti-spoofing evaluation

The anti-spoof model runs **in the browser** (`frontend/public/models/anti_spoof.onnx`).
This folder holds the tooling to measure how well it works on *our* capture setup.

## Model

| | |
|---|---|
| Architecture | MiniFASNetV2-SE (from Minivision's Silent-Face-Anti-Spoofing) |
| Weights | `facenox/face-antispoof-onnx`, INT8-quantised, ~600 KB — Apache-2.0 (`anti_spoof.LICENSE.txt`) |
| Input | `input` float32 `[N,3,128,128]`, RGB, ÷255; square face crop 1.5× the face box |
| Output | `output` `[N,2]` logits `[real, spoof]`; P(real) = sigmoid(real − spoof) |
| Published | 98.2 % accuracy, ROC-AUC 0.998 on CelebA-Spoof — **not** our webcam pipeline |

## Collect a test set (≈30 minutes)

Record short (5–10 s) clips with the same laptop webcam used for the demo, under 2–3 lighting conditions:

```
ml/data/
  real/     10+ clips of different people, moving naturally
  print/    10+ clips of printed face photos (vary paper, distance, angle)
  replay/   10+ clips of a face video shown on a phone / tablet / monitor
```

Use different people in each folder where possible — don't let the model "recognise" one person.
`ml/data/` is git-ignored: it contains faces and must not be committed.

## Run

```powershell
py -3.12 -m venv ml\.venv
ml\.venv\Scripts\pip install -r ml\requirements.txt
ml\.venv\Scripts\python ml\evaluation\evaluate_spoof.py --data ml\data --out ml\evaluation\results.json
```

It prints **BPCER**, **APCER per attack type**, **ACER**, **ROC-AUC**, the **EER threshold**, the threshold
that keeps BPCER ≤ 5 %, and CPU latency. Feed the chosen threshold back into
`backend/app/engine/policy_engine.py` (`spoof_attack_threshold = 1 − P(real) threshold`).

Caveat: the script finds faces with OpenCV's Haar detector; the browser uses MediaPipe landmarks. Crops are
close but not identical.
