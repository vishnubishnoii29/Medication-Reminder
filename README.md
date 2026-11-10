# MediMind.ai

[![CI](https://github.com/vishnubishnoii29/Medication-Reminder/actions/workflows/ci.yml/badge.svg)](https://github.com/vishnubishnoii29/Medication-Reminder/actions/workflows/ci.yml)

A medication reminder web app: schedule medicines, get reminded on time (in-app, Web Push and email),
confirm or snooze each dose, and see your adherence over time. A small machine-learning model
estimates how likely you are to miss a dose, and a chat assistant answers general medication questions.

It is a portfolio project that runs entirely on free tiers (see [Running it for free](docs/ALWAYS-ON.md)).
It is a demonstration, **not medical advice** and not a medical device.

<!-- Live demo: add the deployed URL here after the first deploy. -->

## Features

- **Reminders** per medicine and per user timezone: daily, weekly, monthly or chosen weekdays, with 5, 10 and 15 minute snooze.
- **Dose tracking**: confirm a dose as taken; doses nobody confirms are logged as missed after a grace period. Taking a dose uses one unit of the medicine's inventory and warns on low stock.
- **Alerts** by live in-app notification (Socket.io), Web Push (works with the app closed) and email.
- **Analytics**: adherence rate, weekly trend and best and worst times, from the real taken and missed logs.
- **Missed-dose risk**: a random forest over past adherence, hour and weekday. See [the model](#the-risk-model).
- **Chat assistant** (Gemini) for general information, with a visible disclaimer and per-user limits.
- **Accounts**: email verification, password reset, full data export and permanent account deletion.
- **Admin panel** with platform statistics (admins are promoted by script, never by registration).

## How it fits together

```mermaid
flowchart LR
  Browser["React app (Vite)"] -- REST + Socket.io --> API["Node API (Express)"]
  API --> DB[("MongoDB")]
  API -- "every minute" --> Sched["Reminder scheduler (node-cron)"]
  Sched --> Push["Web Push"] & Mail["Brevo email"]
  API --> Risk["Risk model (JSON forest)"]
  API --> Gemini["Gemini API (chat)"]
  Train["ml/train_model.py (scikit-learn)"] -. "exports model JSON" .-> Risk
```

One Node process serves the API, runs the scheduler and evaluates the risk model, so production needs a
single always-on service. Training is done offline in Python.

| Folder | What is in it |
|---|---|
| `src/` | React 19 + Vite + Tailwind frontend |
| `server/` | Express 5 API, Mongoose models, scheduler, services, Jest tests |
| `ml/` | Training script for the risk model and its tests (not deployed) |
| `ops/keepalive-worker/` | Cloudflare Worker that keeps the free host awake |
| `docs/ALWAYS-ON.md` | Free-tier budget, keep-alive, failure modes, how to verify |

## Run it locally

You need Node 20+ and MongoDB (local or an Atlas free cluster).

```bash
# backend
cd server
cp .env.example .env      # set MONGO_URI and JWT_SECRET (required); the rest is optional
npm install
npm run seed              # optional: two demo accounts with 30 days of made-up history
npm run dev               # http://localhost:5000

# frontend (new terminal, repo root)
npm install
npm run dev               # http://localhost:5173
```

Seeded demo accounts (made-up data, public passwords, for local use only):
`demo@medimind.example` / `Demo@12345` and `sample@medimind.example` / `Sample@12345`.

Optional settings in `server/.env`: `GEMINI_API_KEY` (chat), `BREVO_API_KEY` and `EMAIL_FROM` (email; without them the
messages are only logged), `VAPID_*` (Web Push, generate with `npx web-push generate-vapid-keys`).

## Tests

```bash
cd server && npm test            # Jest + Supertest, in-memory MongoDB (downloads mongod on first run)
npm run lint && npm run build    # frontend, from the repo root
cd ml && pip install -r requirements.txt && python -m pytest
cd ops/keepalive-worker && npm test
```

CI runs all of these on every push.

## Deploy for free

`render.yaml` describes the whole stack (static site + one Node web service); the database is MongoDB Atlas.
Fill the secrets Render asks for, then follow [docs/ALWAYS-ON.md](docs/ALWAYS-ON.md): it explains the
750-hour Render limit, why there is only one always-on service, how the keep-alive works, and how to check it.

Admin user: register normally, then `cd server && node scripts/make-admin.js you@example.com`.

## The risk model

`ml/train_model.py` trains a small scikit-learn random forest (25 trees, depth 6) and exports it as
JSON to `server/ml/missed_dose_model.json`. The Node server evaluates the trees itself (`server/services/riskModel.js`);
a test checks that it matches scikit-learn's output on 300 random inputs to 9 decimal places.

**The shipped model is trained on synthetic data**: made-up labels from a simple rule (misses rise with
low past adherence, at night and at weekends). It demonstrates the pipeline; it does not predict real
behaviour, and the app says so next to the number. Retrain on real logs with:

```bash
cd server && node scripts/export-adherence.js ../adherence.csv
cd ../ml && python train_model.py --csv ../adherence.csv --write-fixtures
```

(it needs at least 200 rows containing both outcomes, otherwise it falls back to synthetic data.)

## How adherence and reminders work

1. Every minute the scheduler fires the reminders that are due (frequency and snooze aware) and records `lastTriggered`.
2. A reminder due while the server was asleep or restarting is still sent, up to 10 minutes late, and never twice. Older ones are skipped, not counted as missed.
3. The user confirms **Taken** or **Snooze**. If nothing is confirmed within `MISSED_GRACE_MINUTES` (default 60) the dose is logged as `missed`.
4. Analytics and the risk estimate read those logs.

Reminder times are wall-clock strings such as `08:00 AM`, evaluated in each user's timezone (default `Asia/Kolkata`).
Known limits: a snoozed reminder logs only its latest firing, around daylight-saving changes a time in the skipped
hour does not fire that day, and SMS reminders are not implemented.

## API (`/api/v1`)

- **Auth**: `POST /auth/register`, `/auth/login`, `/auth/logout`, `/auth/forgotpassword`, `PATCH /auth/resetpassword/:token`, `POST /auth/verify-email/:token`, `/auth/resend-verification`, `GET /auth/me`, `PATCH /auth/updateMe`
- **Your data**: `GET /auth/export`, `DELETE /auth/me` (`{ password }`)
- **Medicines** `GET|POST /medicines`, `GET|PUT|DELETE /medicines/:id`; **Reminders** `GET|POST /reminders`, `PUT|PATCH|DELETE /reminders/:id`, `POST /reminders/:id/snooze`
- **Adherence** `POST /adherence`, `GET /adherence/today`; **Analytics** `GET /analytics`, `POST /analytics/predict`
- **Push** `GET /push/public-key`, `POST /push/subscribe`, `/push/unsubscribe`; **Chat** `/chat`; **Admin** `GET /admin/stats`
- **Health** `GET /health` (no auth; reports whether MongoDB is connected)

## Security and privacy

- Passwords: bcrypt (cost 12), at most 72 bytes; login and password routes are rate limited, chat is limited per account.
- Auth is a Bearer token (7 days); logging out invalidates earlier tokens. No auth cookie is set.
- Every query is scoped to the signed-in user, writable fields are allow-listed, and request bodies are size-limited and sanitised against NoSQL operators.
- Users can export or permanently delete everything they own from Settings.
- The chat sends your messages to Google's Gemini API; on the free tier Google may use them to improve its products, so do not enter real health information in a demo.

## Limitations (honest list)

- Free hosting is best-effort: a cold start takes about a minute and the providers can change their terms.
- The token is kept in `localStorage`, so a cross-site scripting bug would expose it.
- The risk model is trained on synthetic data, and the chat assistant can be wrong.

## License

MIT, see [LICENSE](LICENSE).
