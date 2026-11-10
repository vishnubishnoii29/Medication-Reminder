# MediMind.ai Remaining Features Plan

> **For agentic workers:** Execute inline (native), one commit per task, test-first for server code. Follow the Global Constraints of `2026-11-10-medimind-completion.md` (CommonJS server, `/api/v1`, no attribution trailers, lint/build/tests green before each commit).

**Goal:** Build the four features the user selected: custom weekday picker, email verification, account export/deletion, Web Push. SMS and paid hosting are explicitly skipped.

## Decisions

- **Custom days:** `Reminder.daysOfWeek: [Number]` (0 = Sunday ... 6 = Saturday, user's timezone). `frequency: 'custom'` requires at least one day (400 otherwise). Legacy `custom` reminders with no days keep running daily.
- **Email verification is a soft gate:** unverified users can log in and use the app; reminder *emails* are only sent to verified addresses. New users get `emailVerified: false`; legacy users (field absent) count as verified, so nobody is locked out or loses emails. Token: 32 random bytes, SHA-256 stored, 24 h expiry, link `${CLIENT_URL}/verify-email/:token`.
- **Export/deletion:** `GET /auth/export` returns all of the caller's data as JSON (no password/token fields). `DELETE /auth/me` requires `{ password }` and removes the user plus their medicines, reminders, adherence logs, chat sessions and push subscriptions.
- **Web Push:** `web-push` library, VAPID keys from env (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`); unset means the feature reports `enabled: false` and nothing is sent. `PushSubscription` model unique on `endpoint`; expired subscriptions (404/410) are deleted. The service worker skips showing a notification when an app tab is visible (the in-app toast already covers it).

## Tasks

1. **Custom day picker** — `models/Reminder.js`, `controllers/reminderController.js`, `services/schedule.js` (`runsOn`), `src/pages/Reminders.jsx`. Tests: schedule (custom days, legacy empty = daily), API (custom needs days, range 0-6).
2. **Export + deletion** — `controllers/authController.js` (`exportData`, `deleteMe`), `routes/v1/authRoutes.js`, `src/pages/Settings.jsx` (new "Data & Privacy" tab). Tests: export shape and isolation, delete needs the right password and removes every collection's data for that user only.
3. **Email verification** — `models/User.js`, `authController.js` (`verifyEmail`, `resendVerification`), `services/cronService.js` (`shouldEmail`), `src/pages/Auth/VerifyEmail.jsx`, `App.jsx`, `Layout.jsx` banner. Tests: register stores a hashed token and emails the link, verify flips the flag, bad/expired token 400, resend, unverified users get no reminder email.
4. **Web Push** — `models/PushSubscription.js`, `services/pushService.js`, `routes/v1/pushRoutes.js`, `cronService.js` hook, `public/sw.js`, `src/config/push.js`, Settings toggle, `render.yaml`, `.env.example`, README. Tests: subscribe upsert/ownership, send fan-out, stale subscription cleanup, disabled when keys unset.
5. **Docs and final check** — README and CLAUDE.md, full lint/build/test run.
