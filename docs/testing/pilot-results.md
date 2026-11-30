# HumanGuard — Pilot Field Test (30 Nov 2026)

Small-sample pilot on one laptop webcam. Purpose: check the full system end to end and find failures before formal evaluation. Session reports: `docs/testing/reports/`.

## 1. Live sessions

| Session | Scenario* | Status | Liveness | Anti-spoof (attack score) | Notes |
|---|---|---|---|---|---|
| 1 | Genuine user | ESCALATE ✗ | 4 / 4 passed | 0.72 (29 frames) | False rejection caused by the anti-spoof model |
| 2 | Phone photo attack | ESCALATE ✓ | 0 / 5 | — (0 frames) | Caught by challenges; agent retried head with different challenge types |
| 3 | Genuine user | PASS_CHECKS ✓ | 3 / 3 | 0.40 (44 frames) | Agent saw an uncertain score (0.42) and requested a texture scan, which resolved it |
| 4 | Phone video attack | ESCALATE ✓ | 0 / 5 | — (0 frames) | Caught by challenges; face tracking lost 30× on the screen |
| 5 | Genuine user | INCONCLUSIVE | 3 / 3 | 0.21 (7 frames) | Too few anti-spoof frames (sampling bug — fixed) |

\* Scenario inferred from session content and timing.

**Attacks:** 2 / 2 rejected (both through liveness challenges).
**Genuine users:** 1 / 3 passed; 1 false rejection (anti-spoof), 1 inconclusive (bug).

## 2. Offline anti-spoof evaluation (5 genuine clips, same webcam)

| Clip | Mean P(real) |
|---|---|
| 1 | 0.28 |
| 2 | 0.09 |
| 3 | 0.13 |
| 4 | 0.44 |
| 5 | 0.75 |

At the default threshold (P(real) ≥ 0.5) **4 of 5 genuine clips would be rejected (BPCER 80 %)**.
Re-scoring with crop factors 1.0–2.7 did not fix it (1.5 — the reference value — is among the best), so the cause is not preprocessing: the model, trained on CelebA-Spoof, does not transfer to this webcam (**domain shift**).
APCER could not be measured yet: no attack clips were recorded.

## 3. Bugs found and fixed

| Bug | Effect | Fix |
|---|---|---|
| Anti-spoof skipped "too far / too bright" frames | Phone-screen attacks were never scored (0 frames in sessions 2 and 4) — a bypass | Score every frame with exactly one face |
| Fixed-length texture scan | Slow devices scored as little as 1 frame in 3 s | Scan continues until ≥ 8 frames are scored (bounded by timeout) |
| Inference errors were silent | Failures invisible | Errors now appear in the event log |

## 4. Policy change

Anti-spoofing moved from **enforced** to **advisory** (`backend/app/engine/policy_engine.py`):
a high attack score triggers a confirming texture scan and yields **INCONCLUSIVE (human review)** instead of ESCALATE; liveness challenges remain strictly enforced. Switch back to enforced once a threshold is calibrated on recorded attacks.

## 5. Next steps

1. Record ≥ 5 attack clips (`ml/data/replay`) → measure APCER.
2. Re-run live sessions with the fixes.
3. Calibrate the threshold — or fine-tune the model on genuine/attack clips from our own camera.
