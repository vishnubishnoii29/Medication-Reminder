# Running MediMind for free, all month

MediMind runs on free tiers only. This page explains how it stays up, what the real limits are, and how
to check that it is working. Free hosting is **best-effort**: it can be a minute slow after a restart
and the providers can change their terms. Nothing here costs money, and every failure mode below is an
*outage*, never a bill.

## The one number that matters

Render gives **750 free instance hours per month, shared by every free web service in the account**
(45,000 minutes). A service that is asleep uses none; one kept awake all month uses 744 hours in a
31-day month. So the design is:

| Part | Where | Cost | Notes |
|---|---|---|---|
| Frontend | Render Static Site | free | does not use instance hours |
| API + reminder scheduler + risk model | **one** Render free web service | 744 h/month | the only always-on service |
| Database | MongoDB Atlas free cluster | free | 512 MB; paused after 30 days with no connections, the per-minute scheduler keeps it active |
| Email | Brevo | free | 300 emails a day |
| Chat | Gemini API free tier | free | limits are shown per project in Google AI Studio; chat falls back to a canned reply when the quota is used |
| Keep-alive | Cloudflare Worker cron (+ optional UptimeRobot) | free | see below |

That leaves about **6 spare hours** in a 31-day month, so **do not run a second free web service in the
same Render account**. This is why the risk model is evaluated inside the Node server (it is exported
from Python as JSON, see `ml/`) instead of running as a separate Python service: a second service woken
a few times a day would push the account past 750 hours and Render would suspend all free services
until the next month.

If you want more margin, use the quiet window below.

## Keep the server awake

Render puts a free web service to sleep after 15 minutes without traffic, and the reminder scheduler
runs inside that process, so a sleeping server sends no reminders. Ping `/health` every 5 minutes.

### 1. Cloudflare Worker (recommended, you own it)

```bash
cd ops/keepalive-worker
npx wrangler login
npx wrangler deploy
npx wrangler secret put SERVER_URL      # https://<your-service>.onrender.com
npx wrangler tail                       # watch the pings
```

The Cloudflare free plan allows 100,000 requests a day and 5 cron triggers per account; this uses one
trigger and about 288 requests a day. The cron expression lives in `ops/keepalive-worker/wrangler.toml`.

**Quiet window (optional).** To let the server sleep at night, skip those hours in the cron. For
example `*/5 0-17,23 * * *` (UTC) is awake except 23:30-04:29 IST. That saves about 120 hours a month
(about 620 used, 130 spare) but reminders due while it sleeps are caught up only if they fall inside
the 10-minute catch-up window after it wakes. If you use the quiet window, do **not** also ping from
UptimeRobot, because UptimeRobot's free plan cannot be scheduled.

### 2. UptimeRobot (alerts, optional second pinger)

Create a free **keyword** monitor on `https://<your-service>.onrender.com/health`, interval 5 minutes,
keyword `"db":"connected"`. You get an email when the server is down **or** cut off from MongoDB.
Its free plan is 50 monitors at 5-minute checks; check their terms page for current conditions.

Do not use a scheduled GitHub Actions workflow for this: GitHub disables scheduled workflows after 60
days without repository activity, and delays them under load.

## What happens when something goes wrong

| Event | Effect | Why it is safe |
|---|---|---|
| Server restarts or sleeps for a few minutes | Reminders due in the gap are sent when it is back, up to **10 minutes late** (`CATCHUP_MINUTES`) | the schedule remembers what already fired, so nothing is sent twice |
| Down longer than that | Those reminders are skipped | they are *not* logged as missed doses, the server was down, not the patient |
| MongoDB unreachable at start | The process exits so Render restarts it | otherwise it would sit "healthy" with no scheduler |
| Both pingers fail | Server sleeps after 15 min; the next visit or ping wakes it (about a minute) | nothing is lost except those minutes |
| Render hours run out | Render suspends the free service until next month | no charge; add a quiet window or remove other free services |
| Gemini quota used | Chat answers with a canned reply | no charge as long as billing is not enabled on that Google project |

## Check that it is working

1. **Day 3 after deploy:** Render dashboard, Usage. Instance hours should be about 72 (24 hours a day for one service). About 144 means a second service is awake: find and delete it.
2. **Day 3:** the Worker log (`npx wrangler tail`) shows a ping every 5 minutes with `"ok":true,"db":"connected"`.
3. **Send yourself a real reminder** two minutes ahead and watch it arrive. Restart the service from the Render dashboard and confirm a reminder due during the restart still arrives.
4. **Each month:** glance at Atlas (storage under 512 MB) and Render (hours under 750).

## Before you deploy: Render account audit

- List every service under Render and delete anything you do not need: all free web services share the same 750 hours.
- Make sure no payment card is attached to Render or to the Google project that owns the Gemini key, so an overage cannot be billed.
- Set `JWT_SECRET` (auto-generated by `render.yaml`), `MONGO_URI`, `CLIENT_URL`, `GEMINI_API_KEY`, `BREVO_API_KEY` and the `VAPID_*` keys in the Render dashboard.
- In Atlas, allow `0.0.0.0/0` (Render's free outbound addresses change) and use a long random database password.
