# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

MediMind.ai — a medication reminder app. One always-on Node service (API + reminder scheduler + risk model) plus a static frontend; the model is trained offline in Python:

- **Frontend** (repo root): React 19 + Vite + Tailwind 3, `src/`
- **Backend** (`server/`): Express 5 (CommonJS) + MongoDB/Mongoose + Socket.io + node-cron
- **ML training** (`ml/`): scikit-learn script that trains the missed-dose forest and exports it as JSON to `server/ml/missed_dose_model.json`; not deployed. `ops/keepalive-worker/` is a Cloudflare Worker that pings `/health` every 5 minutes (see `docs/ALWAYS-ON.md`).

Note the root `package.json` is `"type": "module"` while `server/` is CommonJS, and each has its own `package.json`/lockfile.

## Commands

Frontend (repo root):
- `npm run dev` — Vite dev server on :5173
- `npm run build` — production build to `dist/`
- `npm run lint` — ESLint (flat config in `eslint.config.js`)

Backend (`cd server`):
- `npm run dev` (nodemon) / `npm start` (`node index.js`) — port 5000
- `npm run seed` / `npm run seed:clear` — populate test data (see `server/SEEDING.md`)
- `npm test` runs Jest + Supertest (`server/tests/`; DB tests use `mongodb-memory-server` via `tests/helpers/db.js`, which downloads a `mongod` binary on first run). CI (`.github/workflows/ci.yml`) runs lint, build and both test suites.

ML training (`cd ml`):
- `pip install -r requirements.txt && python train_model.py [--csv adherence.csv] [--write-fixtures]` regenerates `server/ml/missed_dose_model.json` (and the Jest parity fixtures with `--write-fixtures`)
- `python -m pytest` runs `ml/tests/`; `cd ops/keepalive-worker && npm test` runs the Worker tests

Whole stack on Windows: `run.bat` (untracked, local) starts a bundled `.mongo/` mongod, the server, and Vite.

Config: copy `server/.env.example` to `server/.env` (`MONGO_URI`, `JWT_SECRET`, `CLIENT_URL`, `GEMINI_API_KEY`). Frontend uses `VITE_API_URL` (default `http://localhost:5000`) via `src/config/api.js`. Deployment: everything on Render via `render.yaml` (static web + Node + Python), database on MongoDB Atlas. `JWT_SECRET` is mandatory (server exits without it, and exits if the first MongoDB connection fails so the host restarts it). Auth is `Authorization: Bearer` only (no cookie), tokens last 7 days (`JWT_EXPIRES_IN`) and `POST /auth/logout` revokes earlier tokens (`User.tokensInvalidBefore`). Rate limits: `middleware/rateLimiters.js` (20 per 15 min on the credential routes only; chat `CHAT_MESSAGES_PER_HOUR` per user). Chat messages are at most 2000 characters, sessions 200 messages. Cron work is `tick()` in `cronService.js`: a reminder is marked fired before it is sent. `isDue` (`services/schedule.js`) also catches up reminders missed by a sleeping or restarting server, up to `CATCHUP_MINUTES` (default 10) late, never twice; older ones are skipped, not logged as missed.

## Architecture

- **Entry points**: `server/index.js` creates the HTTP server, attaches Socket.io, connects Mongo, and only then calls `cronService.init(io)`. `server/app.js` holds the Express app (helmet, CORS limited to `CLIENT_URL`, a custom NoSQL-injection sanitizer that strips `$`/`.` keys, auth rate limiter on `/api/v1/auth`).
- **API** is `/api/v1/*` (`server/routes/v1/*`, `authController.protect`/`restrictTo`); `/health` is unauthenticated. Role is never client-settable at registration; promote admins with `node scripts/make-admin.js <email>`.
- **Reminders**: `services/cronService.js` runs every minute and matches each active `Reminder.time` string (`'08:00 AM'`) against the current time in the *user's* `settings.timezone` (`utils/timezone.js`), then emits `reminder_alert` over Socket.io and emails via `services/emailService.js` (log-only when SMTP env vars are unset).
- **Adherence**: `routes/v1/adherenceRoutes.js` — `POST /adherence` confirms the dose from `reminder.lastTriggered` (one `AdherenceLog` per fired dose, unique on `(reminder, scheduledFor)`; also consumes inventory via `services/inventoryService.js`), `GET /adherence/today` lists today's schedule. `services/schedule.js` (`isDue`/`runsOn`, pure) applies frequency + snooze; `services/missedDoseService.js` logs unanswered doses as `missed` after `MISSED_GRACE_MINUTES` (default 60). `POST /reminders/:id/snooze` takes 5/10/15 minutes. `custom` frequency runs on `Reminder.daysOfWeek` (0 = Sunday, user timezone; legacy custom reminders without days run daily).
- **Notifications**: on each firing `cronService` emits the socket alert, then `services/pushService.js` (Web Push via `web-push` 3.x, CJS: 4.x is ESM-only; off unless `VAPID_*` env vars are set; stale 404/410 subscriptions are deleted), then email. `services/notificationPolicy.js` decides `shouldPush`/`shouldEmail`; unverified emails (`User.emailVerified === false`) get no reminder email, legacy users without the field count as verified. The service worker is `public/sw.js`.
- **Account**: `POST /auth/verify-email/:token`, `POST /auth/resend-verification`, `GET /auth/export`, `DELETE /auth/me`; `services/accountService.js` lists every user-owned model, so register new ones in `USER_OWNED` there. `User` hides credential/token fields in `toJSON`.
- **Sockets**: `sockets/index.js` only authenticates the JWT handshake and joins the user to a room named by their user id; chat itself goes over REST (`chatController.js`), not sockets.
- **AI**: `services/aiService.js` `getPrediction` evaluates the exported forest in-process (`services/riskModel.js`; scikit-learn's float32 comparison is reproduced with `Math.fround`, and `tests/riskModel.test.js` checks it against `tests/fixtures/model-parity.json`). Inputs: three weekly adherence rates plus the user's local hour and weekday (`hourInTz`, Monday = 0). Bad input or a missing model gives an "Unavailable" result (`fallback: true`, no probability or confidence). `confidence` is derived from the probability and `trained_on` comes from the model file; the screens label a synthetic model as a sample-data estimate. There is deliberately NO second always-on service: Render's free tier has 750 instance hours a month for the whole account, so only the Node server may stay awake. `analyzeChat` uses Gemini over REST (`GEMINI_API_KEY`, `GEMINI_MODEL`) with a fallback when no key is set.
- **Frontend**: `src/App.jsx` routes to pages in `src/pages/` (Auth/, Dashboard, Medicines, Reminders, Analytics, Chatbot, Settings, AdminDashboard); `ProtectedRoute` guards authenticated routes; `Layout` is the shell.
