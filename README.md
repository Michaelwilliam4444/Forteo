# Forteo Hip Challenge

Congress quiz for orthopaedic physicians. The landing page is the static brochure family photograph with the statement **"The lady is suffering from an Osteoporotic Fracture."** and the invitation **"Help the lady in her journey from Fracture to Prevention"**. **Begin Her Journey** opens registration; **Start Quiz** opens question 1 with the damaged glass hip above it. Each correct answer expands the glass hip to full screen: the Forteo pen (modelled on the client's photo, label side forward) loses its white cap, injects into the skin over the upper thigh, and a stream of light travels from the injection point to the fracture; the gap closes **and** the pore openings shrink, then "Step N done in her journey" appears. After the fifth step the fracture heals completely into one intact femur and the pores close. The results screen then shows a thank-you badge with the doctor's name, which can be downloaded as a PNG. Five steps, 28 points each (max 140), three shared backups, ranking and Excel export.

> Status: **working preview, not production-approved.** Questions, patient text and the pen asset are placeholders pending brand/medical approval. See `docs/ASSETS.md`.

## Run locally

Requires Node.js 22+.

```bash
npm install
cp .env.example .env        # set ADMIN_PASSWORD and SESSION_SECRET
export $(grep -v '^#' .env | xargs)
npm start                   # http://localhost:3000   admin: http://localhost:3000/admin
```

Chrome/Edge/Safari with WebGL2 gives the 3D scene. Without it the app shows a 2D bone fallback automatically (test with `/?force2d`).

## Project layout

```
shared/engine.js        Game rules: state machine, scoring, backups, server replay (pure, shared client+server)
shared/ranking.js       Ranking (score desc, time asc, exact ties share rank) + Africa/Cairo timestamps
server/server.js        Express API, admin auth, static hosting
server/db.js            SQLite schema (sessions, attempts)
server/export.js        .xlsx export (Results, Attempts, Operator log)
public/index.html       App shell; js/app.js = UI controller; js/family.js = opening story;
                        js/scene.js = glass hip (Three.js + ray-marched trabecular interior); js/fallback2d.js
public/config/questions.json   ALL editable content: questions, clinical copy, animation timing
public/admin/           Operator page
tools/import-anatomy.py  BodyParts3D STL meshes → signed-distance grids (tools/anatomy-cache/, regenerated, not shipped)
tools/anatomy.mjs, tools/build-model.mjs   Anatomical grids → glass shells, porous interiors, fracture pieces, healed femur → public/assets/model/
tools/sdf.mjs           Earlier procedural approximation (kept only for the fracture-edge noise)
tools/build-family.py   Family layers from the brochure cover photo → public/assets/family/
tools/calibrate-pores.py, tools/measure-pores.py   Pore calibration and six-state measurement
docs/PALETTE.md         Brand colours sampled from the brochure and logos
tests/                  engine + server unit tests (node:test), e2e.mjs (Playwright)
docs/evidence/          Screenshots, animation frames, e2e results, sample export
```

## How the flow is protected

States: `FAMILY_INTRO → REGISTER → QUESTION_PRIMARY`; then a **correct** answer goes `BONE_RESULT → MILESTONE → next question or RESULTS`, and a **wrong** answer goes `FEEDBACK → backup, next question or RESULTS`.

- `FAMILY_INTRO` runs only on first load or after **New Participant**. Nothing in the quiz can route back to it; the family artwork is never used as a quiz fallback.
- Each Submit carries a one-time question token. The reducer validates step, question and token, records one immutable attempt, awards the step at most once and sets `pendingTransition`. Duplicate taps/Enter are rejected.
- Score = 28 × awarded steps. The journey message number = awarded steps (not submissions or the question index), so after a lost step the next success still says the next step number.
- The hip shows `displayedVisualStep`; the animation interpolates from it to `targetVisualStep`. Gap and pore size are separate parameters driven by the same progress: gap `[1, .8, .6, .4, .2, 0]`, pore opening `[1, .8, .6, .4, .2, 0]` (art direction, not clinical data; pores close when healed). Both are saved and restored after refresh, resize and fullscreen changes.
- Animation completion and Skip both call one guarded `finalize(animationId)`. A participant generation counter cancels stale callbacks.
- Backups are reserved and consumed when presented; the ID is saved, so a refresh shows the same backup.

## Replacing content

**Questions:** edit `public/config/questions.json`. Keep exactly 5 `primaryQuestions` and 3 `backupQuestions`, each with a unique `id`, `text`, 4 `options` (`id`, `label`), `correctOptionId`, `rationale`, `reference`. Remove `"demo": true` once approved. **Change `version`** whenever answers change. The server keeps validating older sessions against any other JSON file left in `public/config/`, so copy the old file (e.g. `questions-demo-2026-11-08.json`) before editing if sessions already exist.

`clinicalCopy` holds the educational note, invitation, wrong-answer line and closing line, for medical review. `animation` holds durations in ms (correct 6 s + 1 s hold by default).

**Bone stage:** `visual.boneStage` in the same file: `"light"` (brochure, default) or `"dark"` (studio backdrop like the glass-hip reference). Add `?stage=dark` to the URL to compare.

**Family story:** layers are rebuilt by `tools/build-family.py` from the cover photo; timing and motion are in `public/js/family.js` (`STORY` and `pose()`). If the agency supplies a layered file or a matched hand-to-hip pose, export each person as a transparent WebP and update `family.json`.

**Pen:** replace `_buildPen()` in `public/js/scene.js` with the approved Lilly-free asset (glTF via `GLTFLoader`, or a textured plane from a transparent PNG).

**Hip model:** anatomy is BodyParts3D (CC BY-SA 2.1 JP). To rebuild: `git clone --depth 1 --filter=blob:none --no-checkout https://github.com/Kevin-Mattheus-Moerman/BodyParts3D` and check out the STL files listed in `docs/ASSETS.md`, then `python3 tools/import-anatomy.py <stl dir> tools/anatomy-cache` and `npm run build:model`. A commercial model can be swapped in the same way (export the same parts as STL).

## Admin and exports

`/admin` → sign in with `ADMIN_PASSWORD`. Search, filter completed / incomplete / interrupted, and **Export Excel**. Admin is disabled (503) until both `ADMIN_PASSWORD` and `SESSION_SECRET` are set. The session cookie is HttpOnly, SameSite=Strict, 8 h, Secure behind HTTPS. Login is rate-limited.

The workbook (`.xlsx`, generated by ExcelJS) contains:
- **Results**: completed sessions only, ranked. Rank, name, email, mobile (text cell), score, stages, backups, total answer seconds, completion time in UTC and Africa/Cairo, session ID, status, interruption flag.
- **Attempts**: one row per answer (session, stage, primary/backup, question, option, correct, points, seconds).
- **Operator log**: incomplete and interrupted sessions.

User text that starts with `= + - @` is prefixed with `'` to block formula injection.

## Data, sync and offline behaviour

- Each device keeps the active session in `localStorage` so a refresh resumes it, and keeps an **outbox** of session snapshots.
- Every snapshot is `PUT /api/sessions/:id` (idempotent). The server **replays the attempts against the configured questions** and stores only server-computed correctness, points, score and time. Client-claimed points are ignored; rewritten history is rejected (409).
- During network loss results stay queued, the results screen says so, and the outbox retries on reconnect and every 15 s. Limitation: if a device's browser storage is wiped before reconnecting, queued results on that device are lost. Sync before closing the event, and check the admin page.
- Browser storage is per-device only. The shared, cross-device record is the server database.
- Personal data is never shown on a public screen. No public leaderboard exists.

## Timing rules

The timer starts when the question and options are painted and enabled (after two animation frames) and stops on Submit. Registration, intro, loading, animation, feedback and transitions are excluded. All attempts (wrong and backup included) count. Stored in ms, shown in seconds. If a device is refreshed mid-question, the time before the refresh is lost and the session is flagged as interrupted for operator review.

## Deploy

Any Node host with a persistent disk works (Render, Railway, Fly.io, a VM, Azure App Service with a mounted volume):

1. `npm ci && npm start`, Node 22.
2. Mount a persistent volume and point `DB_FILE` at it.
3. Set `ADMIN_PASSWORD`, `SESSION_SECRET`, and serve over HTTPS (the app sets `trust proxy`).
4. Back up the SQLite file during and after the event (`sqlite3 forteo.db ".backup out.db"`).

For several kiosks at a venue with unreliable Wi-Fi, the offline queue covers short outages. For long ones, run the server on a local laptop on the venue LAN.

**No live HTTPS URL has been deployed yet.** That step needs hosting credentials from your side.

## Tests

```bash
npm test                                            # engine + server unit tests (21)
BASE=http://localhost:3000 ADMIN_PASSWORD=... node tests/e2e.mjs   # browser acceptance tests (needs Playwright + Chromium)
```

Latest results, screenshots and animation frames are in `docs/evidence/`.


## Update 23 Nov 2026

- **Registration** asks only for doctor name, email and mobile number (affiliation removed). Email is checked on the device and again on the server. Existing databases migrate automatically on start-up; earlier results are kept.
- **Leaderboard**: most correct answers first, then the fastest total answer time (the same rule as the admin ranking and Excel export).
  - Shown on every doctor's results screen (top 10, with the doctor highlighted and their own place added if outside the top 10).
  - A full-screen leaderboard opens from **View leaderboard** on the landing page, or at `/#leaderboard` for a booth display. It refreshes every 15 seconds.
  - Data comes from `GET /api/leaderboard` (names, correct answers, score and time only — never email or mobile). Offline, it shows results finished on that device.
- **Forteo logo removed** from every screen and from the downloadable badge (the badge medal now reads "THANK YOU"). The EVA Pharma logo remains. The pen keeps its photographed label.

## Update 25 Nov 2026

- EVA Pharma logo sits directly on the yellow bands (no white plate).
- **Admin tab** (top-left of the landing page) opens the leaderboard. It links to the password-protected admin dashboard and Excel export. The leaderboard also appears on every doctor's results screen after the last question, at the top of the right-hand column.
- The light bone stage now has a brand-coloured backdrop (blue with soft yellow and green glows) so the pale bone stands out. The on-stage notes are white for contrast.

## Update 25 Nov (2)

- Every question shows a live timer (same start and stop as the recorded answer time); it freezes on submit and feeds the leaderboard (most correct, then fastest).
- Bone: warm ivory, part-translucent cortex so it reads as real bone while the brown pores stay visible.
- Bone backdrop lightened to a pale blue-white with faint yellow and green glows.

## Update 26 Nov: Reset button

- **Reset** on the first page (next to the Admin tab) and on the results page. After the EVA Pharma team has tried the demo, Reset starts the leaderboard again from zero; doctors who play afterwards are ranked normally until someone presses Reset again.
- Reset needs the admin password, so a participant cannot wipe the board.
- Nothing is deleted: each Reset starts a new leaderboard round (`lb_round`). The admin Excel export puts the current round on **Results** and earlier rounds (e.g. demos) on **Before reset**.
- In the static preview (no server), Reset clears that browser's local list without a password.

## Update 26 Nov (2)

- Registration asks only for **doctor name and mobile number** (email removed; the server still accepts an email from older devices but no longer requires it). Email column removed from the admin table and Excel export.
- Home page text is shown with every word capitalised.

## Update 26 Nov (3): client questions

- `public/config/questions.json` now holds the client's EOA activation questions (Activation_EOA.docx): 5 main + 3 backup, answer keys P1 D, P2 B, P3 C, P4 A, P5 D; B1 D, B2 D, B3 B. No rationale or references were supplied, so wrong-answer feedback shows the standard line only. Medical/regulatory approval to be confirmed.

## Update 26 Nov (4): glass bone restored

- The bone is back to the clear glass shell over the porous interior (client screenshot). Its pores shrink with every correct answer (pore level 1, 0.8, 0.6, 0.4, 0.2, 0) and the bone is solid when healed (`evidence/pore-steps.png`). The ivory surface and the brown surface pits were removed.

## Update 1 Dec: download doctors' answers

- Leaderboard screen (Admin tab) → **Download doctors’ answers (Excel)**, protected by the admin password. Covers the current leaderboard round (after the last Reset). Three sheets:
  - *Answers by doctor*: one row per doctor (rank, name, mobile, score, correct count, total time), then each question’s chosen answer and ✓/✗ with time, coloured green/red.
  - *All answers*: one row per answer, with the question text, the doctor’s answer, the correct answer, the result and the time.
  - *Questions*: the answer key.
