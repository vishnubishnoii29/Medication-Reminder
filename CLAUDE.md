# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

MediMind.ai — a medication reminder app made of three independently run services in one repo:

- **Frontend** (repo root): React 19 + Vite + Tailwind 3, `src/`
- **Backend** (`server/`): Express 5 (CommonJS) + MongoDB/Mongoose + Socket.io + node-cron
- **AI microservice** (`ai_service/`): Flask app serving a scikit-learn model (`model.pkl`) for missed-dose risk

Note the root `package.json` is `"type": "module"` while `server/` is CommonJS, and each has its own `package.json`/lockfile.

## Commands

Frontend (repo root):
- `npm run dev` — Vite dev server on :5173
- `npm run build` — production build to `dist/`
- `npm run lint` — ESLint (flat config in `eslint.config.js`)

Backend (`cd server`):
- `npm run dev` (nodemon) / `npm start` (`node index.js`) — port 5000
- `npm run seed` / `npm run seed:clear` — populate test data (see `server/SEEDING.md`)
- `npm test` runs Jest + Supertest (`server/tests/`, no DB needed). CI (`.github/workflows/ci.yml`) runs lint, build and both test suites.

AI service (`cd ai_service`):
- `pip install -r requirements.txt && python app.py` — port 5001
- `python -m pytest` runs `ai_service/tests/`; `python train_model.py` regenerates `model.pkl`

Whole stack on Windows: `run.bat` (untracked, local) starts a bundled `.mongo/` mongod, the AI service from `ai_service/.venv`, the server, and Vite.

Config: copy `server/.env.example` to `server/.env` (`MONGO_URI`, `JWT_SECRET`, `CLIENT_URL`, `PYTHON_AI_URL`, `GEMINI_API_KEY`). Frontend uses `VITE_API_URL` (default `http://localhost:5000`) via `src/config/api.js`. Deployment: everything on Render via `render.yaml` (static web + Node + Python), database on MongoDB Atlas. `JWT_SECRET` is mandatory (server exits without it).

## Architecture

- **Entry points**: `server/index.js` creates the HTTP server, attaches Socket.io, connects Mongo, and only then calls `cronService.init(io)`. `server/app.js` holds the Express app (helmet, CORS limited to `CLIENT_URL`, a custom NoSQL-injection sanitizer that strips `$`/`.` keys, auth rate limiter on `/api/v1/auth`).
- **API** is `/api/v1/*` (`server/routes/v1/*`, `authController.protect`/`restrictTo`); `/health` is unauthenticated. Role is never client-settable at registration; promote admins with `node scripts/make-admin.js <email>`.
- **Reminders**: `services/cronService.js` runs every minute and matches each active `Reminder.time` string (`'08:00 AM'`) against the current time in the *user's* `settings.timezone` (`utils/timezone.js`), then emits `reminder_alert` over Socket.io and emails via `services/emailService.js` (log-only when SMTP env vars are unset).
- **Sockets**: `sockets/index.js` only authenticates the JWT handshake and joins the user to a room named by their user id; chat itself goes over REST (`chatController.js`), not sockets.
- **AI**: `services/aiService.js` has two paths — `getPrediction` POSTs to the Flask `/api/predict` (features: mean past adherence, hour, weekday) and silently falls back to a canned "Low risk" result if the service is down; `analyzeChat` uses Gemini over REST (`GEMINI_API_KEY`, `GEMINI_MODEL`) with a fallback when no key is set.
- **Frontend**: `src/App.jsx` routes to pages in `src/pages/` (Auth/, Dashboard, Medicines, Reminders, Analytics, Chatbot, Settings, AdminDashboard); `ProtectedRoute` guards authenticated routes; `Layout` is the shell.
