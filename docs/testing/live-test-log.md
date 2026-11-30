# HumanGuard — Live Test Log

Tester: ____________  Date: ____________  Laptop / webcam: ______________________  Browser: __________

Fill one row per session. "Anti-spoof" = the **attack score** on the decision card (or P(real) from the panel).

## Part A — Live console tests

| # | Scenario | Expected | Actual status | Anti-spoof (attack score) | Agent did something adaptive? | Notes |
|---|---|---|---|---|---|---|
| A1 | Real person, good light | PASS_CHECKS | | | | |
| A2 | Real person, good light (repeat) | PASS_CHECKS | | | | |
| A3 | Real person, dim light | Lighting guidance; PASS or INCONCLUSIVE | | | | |
| A4 | Real person, strong backlight (window behind) | Guidance / INCONCLUSIVE | | | | |
| A5 | Different person, good light | PASS_CHECKS | | | | |
| A6 | Printed photo held to camera | ESCALATE (or challenge failures) | | | | |
| A7 | Face photo on phone screen | ESCALATE | | | | |
| A8 | Face video playing on phone / tablet | ESCALATE | | | | |
| A9 | Deliberately fail one challenge (keep still) | Retry with a different challenge | | | | |
| A10 | Second person walks into view (×3) | Pauses; ESCALATE after 3 | | | | |
| A11 | Leave the frame mid-challenge | Pauses, resumes when back | | | | |
| A12 | Face half covered (hand / mask) | Quality warning / failure | | | | |
| A13 | Stop backend mid-session | Continues offline, "provisional" | | | | |

## Part B — Recorded dataset (for `ml/evaluation/evaluate_spoof.py`)

| Folder | Clips recorded | People / devices used | Lighting conditions |
|---|---|---|---|
| `ml/data/real` | | | |
| `ml/data/print` | | | |
| `ml/data/replay` | | | |

Evaluation output (paste):

```
```

## Observations

- What worked well:
- What failed or felt wrong:
- Any challenge that was too strict / too loose:
