# Test results — revision of 9 Nov 2026

Environment: Node 22, Chromium (Playwright) with a **software GPU (SwiftShader)**. Real GPUs are much faster; the recordings are choppier than the app on event hardware.

## Unit tests (`npm test`) — 22/22 pass
New flow (session starts at question 1; correct → BONE_RESULT → MILESTONE; wrong → FEEDBACK, never the repair scene), milestone numbering by earned steps (4 primary + failed recovery → messages 1,2,3,4), gap/pore targets per state saved with the state, scoring examples (140 / 140 + backup / 112 / 0), backups, resume, server replay against tampering, ranking ties, Excel export (Unicode, text mobiles, formula neutralisation).

## Browser acceptance (`tests/e2e.mjs`) — 49/49
Full run: 47/49. Both failures were one single-sample check ("animation starts from the previous state") that sampled after the software renderer had already finished the animation. It was replaced by a per-frame gap/pore **trajectory** check, and the recorded section re-run 13/13. For example, step 1 traced 10 frames from gap/pore 1/1 → 0.8/0.9 with 4 intermediate frames, both values decreasing together.

Covered: landing on FAMILY_INTRO with independent layer motion; exact invitation text; Begin Her Journey → registration; Start Quiz → question 1 with the damaged hip above it; correct answer → question UI gone, hip fills the viewport, milestone only after the animation; wrong answer → inline feedback with gap and pores unchanged and no step message; successful backup completes the same step once; fifth step reaches gap 0 / pores 0.5; family shown only once; New Participant returns to the family and clears personal data; timing excludes animation/milestone/feedback; double tap and repeated Enter; refresh mid-animation, on a backup and after resize restore the saved state; stacked layout and full-viewport animation at 390×844, 768×1024, 1366×768, 1920×1080, 3840×2160; reduced motion; 2D fallback; missing family artwork; offline queue and resync; server re-scoring; real .xlsx export.

## Real anatomy (BodyParts3D), glass bone, pen stream and full heal — latest
Full acceptance run on the licensed anatomical model: 49/51. Both failures were the gap/pore trajectory check, which needs intermediate frames; on the software GPU the heavier real mesh renders slower than one frame per animation. The check now also samples the animation's own timeline at fixed fractions (independent of renderer speed), and the recorded section was re-run 15/15. Covered: story, invitation, registration, stacked quiz, full-viewport repair with milestone only afterwards, inline wrong-answer feedback, backups, scoring examples, message numbering, timing, double tap and Enter, refresh/resize restore, five viewports with pen and fracture in frame, reduced motion, 2D fallback, missing artwork, offline sync, server re-scoring, Excel export, and full heal after step 5 (intact femur, no fragments, pores closed).

## Pore reduction (`tools/measure-pores.py`, `evidence/pores/`)
States 0–5 rendered with the same camera, zoom, lighting and bone position. Two fixed regions away from the fracture gap; dark (brown) pore openings measured as mean equivalent diameter relative to state 0. Targets are art direction, not clinical data.

| State | Femoral shaft | Pubic ramus (pelvis) | Target |
|---|---|---|---|
| 0 | 1.00 | 1.00 | 1.0 |
| 1 | 0.75 | 0.88 | 0.8 |
| 2 | 0.57 | 0.58 | 0.6 |
| 3 | 0.37 | 0.43 | 0.4 |
| 4 | 0.20 | 0.25 | 0.2 |
| 5 (healed) | 0 | 0 | 0 |

Pore openings shrink after every success in both regions, independent of the fracture closing, and are gone once healed. Pore colour is held constant so the measurement reflects size only.

## Evidence files
- `evidence/rec-opening-story.mp4` — family story → invitation → registration → stacked quiz.
- `evidence/rec-first-backup-fifth.mp4` — first success, wrong answer + successful backup, fifth step, results.
- `evidence/pores/six-state-contact-sheet.png`, `six-states-light-and-dark.png`, `pore-measurements.json`, `state0–5.png`.
- `evidence/anatomical-hip-overview.png` — the real-anatomy glass hip, broken and healed, dark and light stage.
- `evidence/pen-stream-and-heal-frames.png` — step 1 (light stage) and step 5 heal (dark stage), frame by frame.
- `evidence/09-story-*`, `10-quiz-*`, `11-anim-*` — each required viewport.

## Not verified here
Real-device GPUs, Safari/iOS, multi-kiosk load, production HTTPS deployment, medical/regulatory review.


## Update 9 Nov: pen injection and thank-you badge

- Unit tests: 22/22 pass.
- Browser tests: 73/73 pass (`docs/evidence/e2e-results.json`), including the new `badge` section: the doctor's name with "Dr." added only when missing, the exact thank-you line, no horizontal scroll at 390 px and 1366 px, and the badge cleared for the next participant.
- Screenshots: `evidence/results-badge-1366.png`, `evidence/results-badge-390.png`.

## Update 9 Nov (2): still landing photo, photographed pen, downloadable badge

- Unit tests: 22/22 pass. Browser tests: 80/80 pass (`docs/evidence/e2e-results.json`).
- Landing page: the canvas is unchanged after 1.5 s (no motion), the invitation shows at once, and the statement reads "The lady is suffering from an Osteoporotic Fracture."
- Badge: no "Hip Challenge" wording. **Download badge** saves a 1080×1350 PNG named `Forteo-thank-you-badge-<name>.png`, checked at 1366 px and 390 px (`evidence/badge-download-*.png`).
- Pen: injection frames rendered with the photographed pen (`evidence/pen-stream-and-heal-frames.png`).

## Update 23 Nov: email registration, leaderboard, Forteo logo removed

- Unit tests: 25/25 pass, including email validation, the public leaderboard order (more correct beats faster; equal correct → faster first), that it never returns email or mobile, and migration of an old database with an affiliation column.
- Browser tests: 90/90 pass. The new `leaderboard` section checks:
  - the form asks only for name, email and mobile, and refuses an invalid email
  - ranking order on the results screen (server data)
  - the current doctor is highlighted with their correct count
  - no contact details are shown
  - the `#leaderboard` booth screen, its Back button and the "View leaderboard" button
  - no horizontal scroll at 390 px
  - no Forteo logo image on any screen
- Screenshots: `evidence/results-leaderboard.png`, `evidence/leaderboard-screen.png`, `evidence/leaderboard-390.png`.

## Update 25 Nov: logo on yellow, Admin tab, coloured bone backdrop

- Unit tests 25/25 and browser tests 90/90 pass.

## Update 25 Nov (2): question timer, lifelike bone, lighter backdrop

- Unit tests 25/25; browser tests 93/93 (the leaderboard section was re-run after its rank lookup was fixed for a busy test database). New `timer` section: the timer runs, stops on submit at the recorded answer time (within 0.1 s) and restarts at zero.

## Update 26 Nov: Reset button; name + mobile only; capitalised home page

- Unit tests 26/26; browser tests 101/101.
- New `reset` section: Reset on first and results pages, wrong password refused, board empties, doctors who play afterwards are ranked. Excel export: current round on Results, demos on Before reset.
- Registration form has only name and mobile; home page text is capitalised.

## Update 26 Nov (3): client questions loaded

- Unit tests 26/26 (tests now read the answer key from the question file). Browser tests: story, record and scoring sections 30/30, then robust → badge 73/73. One earlier run stopped on a page-reload timeout in the test browser; that section passed on rerun.
- Layout of the longest question (Q5): `evidence/q5-1366.png` fits; `evidence/q5-390.png` scrolls on a phone.

## Update 26 Nov (4): glass bone restored

- Animation section (record) 15/15 after restoring the glass bone; pores shrink each step (`evidence/pore-steps.png`).
