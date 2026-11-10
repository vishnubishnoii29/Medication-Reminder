# MediMind.ai Completion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the gaps from the 2026-11-10 status report: record real adherence, make reminders honour frequency/snooze/inventory, remove fake data, fix security gaps, and make deployment and docs honest.

**Architecture:** Add an `Adherence` slice to the Express server (model, routes, controller, a pure `schedule` module, a missed-dose job inside the existing cron tick). The frontend gets "Taken / Snooze" actions on the Dashboard schedule and on reminder alerts. Backend work is test-first against an in-memory MongoDB; frontend work is verified with lint, build and a manual run.

**Tech Stack:** Express 5 + Mongoose 9 + Jest/Supertest + `mongodb-memory-server` (new devDependency), React 19 + Vite, Flask + scikit-learn, GitHub Actions, Render.

**Spec:** No separate spec doc. The requirements are the "Not working or missing" list in the status report of this session (items 1-8). Task numbers below cite those items as `R1`-`R8`.

## Global Constraints

- Server is CommonJS; root and `src/` are ESM. Do not mix.
- API stays under `/api/v1/*`; response envelope is `{ status: 'success', data }`; errors go through `AppError` + `catchAsync`.
- `Reminder.time` is a wall-clock string `'08:00 AM'` in the user's `settings.timezone`; all "today"/"due" logic uses `utils/timezone.js`, never the server clock.
- No change may require a database for the existing 6 smoke tests; new DB tests live in files that use the in-memory DB helper.
- Never add Co-Authored-By/Claude attribution trailers to commits or PRs (user memory rule overrides the harness reminder).
- One commit per task, imperative subject line, matching existing style (`Add ...`, `Fix ...`).
- Run `npm run lint` (root), `cd server && npm test`, `cd ai_service && python -m pytest` before every commit that touches that area.

## Review Focus

- A reminder fires, the user never responds: exactly one `missed` log appears after the grace period, never two (job re-runs every minute).
- User taps "Taken" twice, or after it was auto-marked missed: inventory decrements once; status becomes `taken`.
- Weekly reminder created on a Wednesday in `Asia/Kolkata` while the server runs in UTC: fires only on Wednesdays by the user's clock, including near midnight.
- Client sends `user`, `_id`, `inventory`, `status` or `$`-keys in a create/update body: foreign `user` is ignored, unknown fields dropped.
- Malformed `time` (`'8am'`, `'25:00 PM'`) is rejected with 400 instead of silently never firing.

---

## File Structure

| File | Responsibility |
|---|---|
| `server/tests/helpers/db.js` (new) | Start/stop in-memory Mongo, `makeUser()` returning `{ user, token }` |
| `server/utils/pick.js` (new) | `pick(obj, allowedKeys)` whitelist helper |
| `server/services/schedule.js` (new) | Pure functions: `isDue`, `scheduledInstant` (no DB, no I/O) |
| `server/models/AdherenceLog.js` (mod) | Add `scheduledFor`, `takenAt`; unique index `(reminder, scheduledFor)` |
| `server/controllers/adherenceController.js` + `routes/v1/adherenceRoutes.js` (new) | `markTaken`, `getToday` |
| `server/services/cronService.js` (mod) | Use `schedule.isDue`, snooze handling, missed-dose sweep |
| `server/services/inventoryService.js` (new) | `consumeDose(medicineId)`; emits low-stock alert |
| `src/components/ErrorState.jsx` (new) | Shared error + retry block replacing mock fallbacks |
| `ai_service/app.py`, `train_model.py` (mod) | Drop stubs; optional CSV retrain |
| `.github/workflows/keepalive.yml` (new) | Ping `/health` on both Render services |

---

### Task 1: In-memory DB test harness (R7)

**Files:** Create `server/tests/helpers/db.js`; modify `server/package.json` (devDependency `mongodb-memory-server`); Test `server/tests/harness.test.js`.

**Interfaces:**
- Produces: `connect(): Promise<void>`, `clear(): Promise<void>`, `disconnect(): Promise<void>`, `makeUser(overrides?: object): Promise<{ user: UserDoc, token: string }>` (token signed with `JWT_SECRET`, usable as `Authorization: Bearer`).

- [ ] **Step 1: Write failing test** `harness.test.js`: `connect()` in `beforeAll`; `const { token } = await makeUser()`; `GET /api/v1/auth/me` with the token expects `200` and `res.body.data.email` defined.
- [ ] **Step 2:** `cd server && npm i -D mongodb-memory-server`, run `npx jest tests/harness.test.js` — expect FAIL (helper missing).
- [ ] **Step 3:** Implement helper; `makeUser` creates a User with unique email per call and default timezone `Asia/Kolkata`. Set `JWT_SECRET` in the helper if unset.
- [ ] **Step 4:** Run the test — expect PASS. Also run full `npm test` — existing 6 still pass.
- [ ] **Step 5:** Commit `Add in-memory Mongo test harness`.

### Task 2: Stop mass assignment and validate reminder time (R6)

**Files:** Create `server/utils/pick.js`; modify `server/controllers/reminderController.js`, `server/controllers/medicineController.js`, `server/models/Reminder.js`; Test `server/tests/ownership.test.js`.

**Interfaces:**
- Produces: `pick(obj: object, keys: string[]): object`.
- Allowed reminder fields: `medicine, title, time, frequency, notificationMethod, priority, status`. Allowed medicine fields: `name, dosage, type, frequency, instruction, priority, inventory, notes, status`.
- `Reminder.time` validator: regex `/^(0[1-9]|1[0-2]):[0-5]\d (AM|PM)$/`, message `'Time must look like 08:00 AM'`.

- [ ] **Step 1: Write failing tests** (two users A, B, each via `makeUser`): (a) A `PUT`s own reminder with body `{ user: B.id }` → reminder's `user` still A; (b) A `POST`s reminder with `{ medicine: B's medicine id }` → 400/404 (medicine must belong to A — add this check); (c) `POST` with `time: '8am'` and `'25:00 PM'` → 400; (d) A cannot `GET/PUT/DELETE` B's medicine → 404.
- [ ] **Step 2:** Run — expect (a), (b), (c) FAIL.
- [ ] **Step 3:** Implement `pick`; apply in create/update of both controllers (use `pick(req.body, ALLOWED)` then set `user`); in `createReminder`/`updateReminder` verify `Medicine.exists({ _id, user: req.user.id })` when `medicine` is supplied; add the model validator.
- [ ] **Step 4:** Run — expect PASS; run full server suite.
- [ ] **Step 5:** Commit `Whitelist reminder/medicine fields and validate reminder time`.

### Task 3: Dependency vulnerability sweep (R6)

**Files:** `package.json`, `package-lock.json`, `server/package.json`, `server/package-lock.json`.

- [ ] **Step 1:** Record baseline: `npm audit --omit=dev` in root and `server/` (currently 14 and 13 findings).
- [ ] **Step 2:** `npm audit fix` in each (no `--force`). If a remaining critical/high needs a breaking bump, list it in the commit body instead of forcing it.
- [ ] **Step 3:** Verify: root `npm run lint && npm run build`; `cd server && npm test`. Expected all pass; re-run audit and note the remaining count.
- [ ] **Step 4:** Commit `Update dependencies to clear audit findings`.

### Task 4: Adherence recording, inventory decrement, today view (R1, R4)

**Files:** Modify `server/models/AdherenceLog.js`, `server/index.js` (`app.set('io', io)`), `server/app.js` (mount route); create `server/controllers/adherenceController.js`, `server/routes/v1/adherenceRoutes.js`, `server/services/inventoryService.js`; Test `server/tests/adherence.test.js`.

**Interfaces:**
- `AdherenceLog` gains `scheduledFor: Date (required)` — the instant the reminder fired — and `takenAt: Date`; index `{ reminder: 1, scheduledFor: 1 }` **unique**; `status` enum stays `['taken','missed']`.
- `POST /api/v1/adherence` body `{ reminderId }` → uses `reminder.lastTriggered` as `scheduledFor`; upserts the log to `taken`, sets `takenAt = now`; `409` with message `'Nothing to confirm yet'` if the reminder has never fired; `404` for another user's reminder. Response `data` = the log.
- `GET /api/v1/adherence/today` → `data: [{ reminderId, title, medicine, time, status: 'taken'|'missed'|'pending'|'upcoming' }]` for reminders due on the user's local today (frequency rules from Task 5; until then treat all active as daily). `pending` = fired, no log yet; `upcoming` = time later today.
- `inventoryService.consumeDose(medicineId: ObjectId, io?: Server): Promise<{ currentQuantity: number, lowStock: boolean }>` — decrements `inventory.currentQuantity` by 1 (never below 0) via a single atomic `findOneAndUpdate`; when the result is `<= alertThreshold`, emits `low_stock { medicineId, name, currentQuantity }` to the user's room.

- [ ] **Step 1: Write failing tests:** (a) taken on a fired reminder creates one `taken` log and decrements stock 20→19; (b) calling it twice → still one log, stock still 19; (c) an existing `missed` log for the same instant flips to `taken` and decrements once; (d) never-fired reminder → 409; (e) other user's reminder → 404; (f) stock 6, threshold 5 → after taking, response includes `lowStock: true`; (g) `GET /today` returns `pending` for a fired-unanswered reminder and `taken` after (a).
- [ ] **Step 2:** Run — expect FAIL.
- [ ] **Step 3:** Implement. Decrement only when the log transitions into `taken` (use `findOneAndUpdate(..., { upsert: true, new: false })` and compare the previous status).
- [ ] **Step 4:** Run — expect PASS; full server suite.
- [ ] **Step 5:** Commit `Record taken doses, decrement inventory, add today view`.

### Task 5: Honour frequency and snooze in the scheduler (R4)

**Files:** Create `server/services/schedule.js`; modify `server/models/Reminder.js` (add `snoozedUntil: Date`), `server/controllers/reminderController.js` + `routes/v1/reminderRoutes.js` (snooze route), `server/services/cronService.js`; Test `server/tests/schedule.test.js`.

**Interfaces:**
- `isDue(reminder: { time, frequency, createdAt, lastTriggered, snoozedUntil }, now: Date, tz: string): boolean`. Rules: `daily` and `custom` → time matches today; `weekly` → time matches and local weekday equals weekday of `createdAt` in `tz`; `monthly` → time matches and local day-of-month equals that of `createdAt` (clamped to the month's last day); if `snoozedUntil` is set, due iff `now >= snoozedUntil` (and ignore the clock-time match); never due twice within 50 s of `lastTriggered`.
- `POST /api/v1/reminders/:id/snooze` body `{ minutes: 5|10|15 }` → sets `snoozedUntil = now + minutes`; other values → 400.
- `cronService` clears `snoozedUntil` when it fires, and calls `schedule.isDue` instead of its inline filter. The `custom` frequency is deliberately treated as `daily` (no day picker exists); note this in the Reminders UI help text in Task 8.

- [ ] **Step 1: Write failing tests** (pure, no DB): weekly created Wednesday 2026-11-04 10:00 IST is due Wed 2026-11-11 08:00 IST and not Thu; same instant evaluated with server in UTC near midnight (`2026-11-10T18:45Z` = Wed 00:15 IST) respects IST; monthly created on the 31st is due on Feb 28; snoozed reminder not due before `snoozedUntil`, due at it; within-50-seconds guard. Plus one DB test: snooze with `minutes: 7` → 400.
- [ ] **Step 2:** Run — expect FAIL.
- [ ] **Step 3:** Implement `schedule.js` using `utils/timezone.js` (extend it with `weekdayInTz(date, tz)` and `dayOfMonthInTz(date, tz)` if absent); wire into cron and add the route.
- [ ] **Step 4:** Run — expect PASS; full suite.
- [ ] **Step 5:** Commit `Honour reminder frequency and add snooze`.

### Task 6: Missed-dose sweep (R1)

**Files:** Modify `server/services/cronService.js`; create `server/services/missedDoseService.js`; Test `server/tests/missed.test.js`.

**Interfaces:**
- `markMissed(now: Date, graceMinutes = 60): Promise<number>` — for every active reminder with `lastTriggered <= now - grace` and no `AdherenceLog` for `(reminder, scheduledFor = lastTriggered)`, insert a `missed` log; returns count inserted. Idempotent via the unique index (swallow duplicate-key errors).
- Called once per cron tick after the fire loop; failures are logged, never thrown.

- [ ] **Step 1: Write failing tests:** fired 61 min ago, no log → returns 1 and one `missed` log; run again → returns 0; fired 30 min ago → 0; fired 61 min ago but already `taken` → 0; inactive reminder → 0.
- [ ] **Step 2:** Run — expect FAIL.
- [ ] **Step 3:** Implement and call from the cron tick.
- [ ] **Step 4:** Run — expect PASS; full suite.
- [ ] **Step 5:** Commit `Log missed doses after a grace period`.

### Task 7: Analytics and prediction run on real logs (R1, R3)

**Files:** Modify `server/controllers/analyticsController.js`, `server/services/aiService.js`; Test `server/tests/analytics.test.js`.

- [ ] **Step 1: Write failing tests** using seeded logs (mock `axios.post` in `aiService` with `jest.spyOn`): (a) `GET /api/v1/analytics` returns `adherence_rate` 75 for 3 taken + 1 missed; (b) `weekly_trends` has 7 entries, today's `percentage` correct in the user's timezone; (c) `POST /analytics/predict` sends `past_adherence_rates` of three weekly rates, defaulting to `0.9` only for weeks with no logs; (d) when axios rejects, response `data.prediction.using_real_ai === false` and `fallback === true` (add `fallback: true` to the canned result in `aiService.getPrediction`).
- [ ] **Step 2:** Run — expect (b) timezone and (d) FAIL.
- [ ] **Step 3:** Compute day buckets with `utils/timezone.js` (user tz) instead of server-local `toDateString`; drop the unused `age`/`active_medicines_count` from the payload.
- [ ] **Step 4:** Run — expect PASS; full suite.
- [ ] **Step 5:** Commit `Compute analytics in user timezone and flag fallback predictions`.

### Task 8: Taken/Snooze UI and browser notifications (R1, R4)

**Files:** Modify `src/pages/Dashboard.jsx` (Today's Schedule), `src/components/Layout.jsx` (alert handler), `src/pages/Reminders.jsx` (frequency help text); create `src/config/adherenceApi.js`.

**Interfaces:**
- Consumes: `GET /api/v1/adherence/today`, `POST /api/v1/adherence`, `POST /api/v1/reminders/:id/snooze` (Tasks 4-5), socket events `reminder_alert` and `low_stock`.
- Produces: `adherenceApi.today(token)`, `adherenceApi.markTaken(token, reminderId)`, `adherenceApi.snooze(token, reminderId, minutes)`.

- [ ] **Step 1:** Replace the Dashboard schedule source (currently `/medicines`, whose `status` never equals `taken`) with `adherenceApi.today`; render status chips for `taken|missed|pending|upcoming`; show **Taken** and **Snooze 10 min** buttons only for `pending`; refresh the list and stats after an action.
- [ ] **Step 2:** In `Layout.jsx`, on `reminder_alert` show a toast with the same two actions and, if `Notification.permission === 'granted'`, a native `Notification`; request permission once from a button in Settings → Notifications (no auto-prompt). On `low_stock` show a toast.
- [ ] **Step 3:** In `Reminders.jsx`, add the one-line note under frequency: "Custom runs daily for now."
- [ ] **Step 4:** Verify: `npm run lint && npm run build` pass. Manual: run the stack (`run.bat`), seed (`npm run seed`), create a reminder two minutes ahead, confirm alert → Taken flips the chip and drops the medicine count; leave one unanswered and confirm it shows `missed` after the grace period (temporarily set grace to 1 minute via `MISSED_GRACE_MINUTES` env, default 60 — add that env read in Task 6's call site).
- [ ] **Step 5:** Commit `Add Taken/Snooze actions and native notifications`.

### Task 9: Replace mock-data fallbacks with real error states (R3)

**Files:** Create `src/components/ErrorState.jsx` (props `{ message: string, onRetry: () => void }`); modify `src/pages/Reminders.jsx`, `src/pages/Medicines.jsx`, `src/pages/Dashboard.jsx`; prediction cards in `Dashboard.jsx` and `Analytics.jsx`.

- [ ] **Step 1:** Delete the hardcoded arrays in the three `catch` blocks and the module-level mock `weeklyAdherenceData`/`medicineDistribution` constants (use `stats.weekly_trends` / `stats.medicine_distribution`, empty-state text when no data).
- [ ] **Step 2:** On fetch failure render `<ErrorState>` with a retry that re-runs the fetch.
- [ ] **Step 3:** Prediction cards: when `prediction.fallback` is true show an "Estimate only — AI service unavailable" badge; replace the hardcoded `12%` default with `--`.
- [ ] **Step 4:** Verify: lint + build; manual: stop the server and confirm each page shows the error state, not fake medicines.
- [ ] **Step 5:** Commit `Show error states instead of mock data`.

### Task 10: Settings page honesty (R5)

**Files:** Modify `src/pages/Settings.jsx`; `src/pages/Reminders.jsx` (SMS option).

- [ ] **Step 1:** Remove the fake phone field, the avatar upload block, and the Devices/Privacy/Data tabs (and their `tabs` entries). Remove the SMS toggle and the `sms` option in the reminder form (no sender exists; keep the schema enum so old data still loads).
- [ ] **Step 2:** Wire the "System" theme button to `settings.theme = 'system'` (the server already accepts it) and resolve it with `matchMedia('(prefers-color-scheme: dark)')` where dark mode is applied.
- [ ] **Step 3:** Verify: lint + build; manual: switching themes persists after reload.
- [ ] **Step 4:** Commit `Remove placeholder settings and wire system theme`.

### Task 11: AI service honesty and optional retraining (R2)

**Files:** Modify `ai_service/app.py`, `server/services/aiService.js`, `ai_service/tests/test_app.py`; create `server/scripts/export-adherence.js`; modify `ai_service/train_model.py`.

**Interfaces:**
- Remove Flask `/api/chat` and `/api/analytics` stubs; in `aiService.analyzeChat` remove the Python fallback hop (Gemini failure → the existing canned "trouble connecting" message).
- `export-adherence.js` writes `adherence.csv` with header `avg_rate,hour,weekday,missed` (one row per log: user's trailing 3-week rate before `scheduledFor`, local hour, local weekday 0=Mon, 1 if missed).
- `train_model.py --csv <path>`: trains on the CSV when it has at least 200 rows, otherwise prints a warning and uses the synthetic generator; model metadata `trained_on: 'real'|'synthetic'` is returned by `/health`.

- [ ] **Step 1: Write failing tests** in `test_app.py`: `/api/chat` and `/api/analytics` return 404; `/health` includes `trained_on`.
- [ ] **Step 2:** Run `python -m pytest` — expect FAIL.
- [ ] **Step 3:** Implement the removals, the `--csv` path and the exporter (exporter needs no test beyond a manual run against the seeded DB).
- [ ] **Step 4:** `python -m pytest` and `cd server && npm test` pass; regenerate `model.pkl` with `python train_model.py` and confirm `/health` says `synthetic`.
- [ ] **Step 5:** Commit `Remove AI service stubs and support retraining on real logs`.

### Task 12: Deployment resilience, CI and README (R7, R8)

**Files:** Create `.github/workflows/keepalive.yml`; modify `.github/workflows/ci.yml`, `README.md`, `CLAUDE.md`, `server/.env.example`.

- [ ] **Step 1:** `keepalive.yml`: `schedule: cron '*/10 * * * *'` plus `workflow_dispatch`; `curl -fsS --max-time 60` the two URLs from repo variables `SERVER_URL` and `AI_URL` (skip with a notice if unset). Document that this only mitigates Render free-tier sleep and that GitHub may delay scheduled runs; a paid always-on instance is the real fix.
- [ ] **Step 2:** Add `MISSED_GRACE_MINUTES=60` to `.env.example`; CI needs no new step (the memory-server downloads its binary on first run — cache `~/.cache/mongodb-binaries` with `actions/cache` keyed on `server/package-lock.json`).
- [ ] **Step 3:** Rewrite README to match reality: REST chat (not WebSocket), RandomForest only, Flask only, no Pandas, snooze/missed/inventory behaviour, "model trained on synthetic data unless retrained", deployment steps, the `custom` frequency note. Add the adherence endpoints to CLAUDE.md's Architecture section.
- [ ] **Step 4:** Verify: push to a branch and confirm CI green; trigger `keepalive` manually once.
- [ ] **Step 5:** Commit `Add keep-alive workflow, cache test binary and rewrite README`.

---

## Self-review notes

- **Coverage:** R1 → T4, T6, T7, T8; R2 → T11; R3 → T7, T9; R4 → T4, T5, T8 (SMS removed in T10, Web Push deliberately out of scope); R5 → T10; R6 → T2, T3; R7 → T1 and per-task tests, T12 (frontend tests intentionally skipped: no framework installed, YAGNI for a student project); R8 → T12.
- **Out of scope (decided):** full Web Push with service worker/VAPID, SMS provider, email verification, account deletion/export, per-day custom schedules. Each is a separate project; say so if you want any added.
- **Interface consistency:** `scheduledFor` equals `reminder.lastTriggered` in T4, T6 and T7; `fallback: true` introduced in T7 and consumed in T9; `MISSED_GRACE_MINUTES` introduced in T6's call site, documented in T12.
- **Known risk:** `mongodb-memory-server` downloads a `mongod` binary on first run; if the corporate/campus network blocks it, point it at the existing `.mongo/` binary via `MONGOMS_SYSTEM_BINARY`.
