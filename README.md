# 🧠 MediMind.ai - AI-Powered Medication Reminder & Health Assistant

![MediMind Banner]

> A production-level, intelligent healthcare SaaS platform built to solve medication non-adherence using advanced Machine Learning, real-time reminders, and an interactive AI Chatbot.

---

## 🌟 Overview

**MediMind.ai** is not just another alarm app. It is a comprehensive **AI-driven healthcare ecosystem** designed to learn user habits, predict missed medication doses before they happen, and actively assist users via a smart virtual assistant. 

Built with a premium **glassmorphism UI**, the platform matches the aesthetic quality of top-tier SaaS products like Stripe and Notion AI, making it perfect for an advanced **B.Tech AI/ML Major Project** or portfolio showcase.

---

## 🚀 Key Features

*   **🤖 AI/ML Prediction Engine**: Flask microservice with a scikit-learn RandomForest that estimates the probability of a missed dose from past adherence, hour and weekday. The bundled model is trained on **synthetic data**; retrain it on real logs (see *Retraining the model*).
*   **💬 Virtual Assistant**: Gemini-powered health chatbot over REST, with a canned reply if Gemini is unavailable. It gives general information, not medical advice.
*   **⏰ Reminder Engine**: `node-cron` fires reminders per user timezone and frequency (daily, weekly, monthly, or chosen weekdays), with 5/10/15-minute snooze, in-app alerts, Web Push (works with the app closed) and email. Doses nobody confirms are logged as missed after a grace period.
*   **📊 Analytics Dashboard**: Adherence rate, weekly trends and best/worst times from real Taken/Missed logs, drawn with Recharts. Marking a dose taken also uses one unit of inventory and warns on low stock.
*   **🎨 Premium SaaS UI/UX**: State-of-the-art Glassmorphism design, soft shadows, Framer Motion animations, and adaptive layouts.
*   **🛡️ Role-Based Admin Panel**: Comprehensive monitoring of system health, active users, and platform logs.

---

## 🛠️ Technology Stack

### Frontend (User Interface)
*   **React.js (Vite)**: Lightning-fast rendering and component management.
*   **Tailwind CSS (v3)**: Highly customizable utility-first styling for the premium UI.
*   **Framer Motion**: Complex physics-based animations and route transitions.
*   **Recharts**: Responsive data visualization.
*   **React Hook Form**: Performant form validation.
*   **Lucide React**: Modern iconography.
*   **Socket.io-client**: Real-time bidirectional event-based communication.

### Backend (Node.js API & Automation)
*   **Express.js**: Robust routing and middleware management.
*   **MongoDB & Mongoose**: Flexible NoSQL database for users, medicines, and logs.
*   **JSON Web Tokens (JWT)**: Secure, stateless authentication.
*   **Bcrypt.js**: Cryptographic password hashing.
*   **Node-Cron**: Automated server-side task scheduling.
*   **Socket.io**: Real-time alerts (`reminder_alert`, `low_stock`) pushed to each user's private room.

### AI/ML Microservice (Python)
*   **Flask**: Lightweight Python web framework for exposing the model.
*   **Scikit-Learn**: RandomForestClassifier for missed-dose risk.
*   **NumPy**: Feature handling and synthetic training data.

---

## 🏗️ Architecture & Workflow

The system is divided into three main pillars:

1.  **The Client Layer (React)**: Handles all user interactions, UI rendering, and state management. Communicates with the Node.js backend via Axios REST calls and Socket.io.
2.  **The Core Engine (Node.js)**: Manages business logic, database CRUD operations, authentication, and the active Cron scheduler. It acts as an API Gateway for the ML microservice.
3.  **The Intelligence Layer (Python)**: A standalone microservice that ingests behavioral data (time of day, past adherence, drug type) and outputs a "Risk Probability Score" and optimal schedule recommendations.

---

## 💻 Installation & Setup

### Prerequisites
*   Node.js (v18+)
*   Python (3.9+)
*   MongoDB Instance (Local or Atlas)

### Step 1: Clone the Repository
```bash
git clone https://github.com/yourusername/medimind-ai.git
cd medimind-ai
```

### Step 2: Setup the Frontend
```bash
# Install dependencies
npm install

# Start development server
npm run dev
```

### Step 3: Setup the Node.js Backend
```bash
cd server

# Install dependencies
npm install

# Create your env file, then set JWT_SECRET (required) and MONGO_URI
cp .env.example .env

# Start the server
node index.js
```

### Step 4: Setup the Python AI Microservice
```bash
cd ai_service

# Install Python requirements
pip install -r requirements.txt

# Start the Flask service
python app.py
```

---

## 🌐 Deployment (Render + MongoDB Atlas)

Everything runs on **Render** via the `render.yaml` blueprint (static frontend + Node API + Python AI); the database is **MongoDB Atlas** (free M0).

1. **Atlas**: create an M0 cluster, a database user, allow network access `0.0.0.0/0`, and copy the connection string (`mongodb+srv://...`).
2. **Render**: *New → Blueprint*, pick this repo. When prompted, fill the secrets:

| Service | Variable | Value |
|---|---|---|
| medimind-server | `MONGO_URI` | Atlas connection string |
| medimind-server | `CLIENT_URL` | URL of `medimind-web` |
| medimind-server | `PYTHON_AI_URL` | URL of `medimind-ai` |
| medimind-server and medimind-ai | `AI_SERVICE_KEY` | Same secret on both; the AI service refuses callers without it |
| medimind-server | `GEMINI_API_KEY` | Google AI Studio key (chatbot) |
| medimind-server | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Optional; enables Web Push. Generate with `npx web-push generate-vapid-keys`; `VAPID_SUBJECT` is `mailto:you@example.com`. |
| medimind-server | `BREVO_API_KEY`, `EMAIL_FROM` | Optional; emails are only logged if unset. (Render's free tier blocks SMTP, so use the Brevo API, not Gmail SMTP.) |
| medimind-web | `VITE_API_URL` | URL of `medimind-server` |

   `JWT_SECRET` is generated automatically. The server refuses to start without it.
3. **Keep reminders alive**: Render's free tier sleeps after ~15 min idle, which pauses the per-minute reminder cron, so **reminders will not fire while the server sleeps**. Mitigate it by setting the repo variables `SERVER_URL` and `AI_URL` (the bundled `keepalive.yml` workflow pings `/health` every 10 minutes; GitHub may delay scheduled runs) or by using a free uptime monitor (e.g. UptimeRobot, 5-minute interval). A paid always-on instance is the only reliable fix.
4. **Admin user**: register normally, then `cd server && node scripts/make-admin.js you@example.com` (with `MONGO_URI` set). Registration can never self-assign roles.

---

## 📄 API Overview (`/api/v1`)

*   **Auth**: `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `POST /auth/forgotpassword`, `PATCH /auth/resetpassword/:token`, `POST /auth/verify-email/:token`, `POST /auth/resend-verification`, `GET /auth/me`, `PATCH /auth/updateMe`
*   **Your data**: `GET /auth/export` (JSON download of everything you own), `DELETE /auth/me` (`{ password }`, permanently deletes the account and its data)
*   **Web Push**: `GET /push/public-key`, `POST /push/subscribe`, `POST /push/unsubscribe`
*   **Medicines**: `GET|POST /medicines`, `GET|PUT|DELETE /medicines/:id`
*   **Reminders**: `GET|POST /reminders`, `PUT|PATCH|DELETE /reminders/:id`, `POST /reminders/:id/snooze` (`{ minutes: 5|10|15 }`)
*   **Adherence**: `POST /adherence` (`{ reminderId }`, confirms the last fired dose), `GET /adherence/today`
*   **Analytics & AI**: `GET /analytics`, `POST /analytics/predict`
*   **Chat**: `/chat` (REST; Gemini-powered)
*   **Admin** (role `admin`): `GET /admin/stats`
*   **Health**: `GET /health` (server and AI service)

Reminder times are stored as wall-clock strings (e.g. `08:00 AM`) and evaluated in each user's `settings.timezone` (default `Asia/Kolkata`).

### How adherence works
1. Every minute the server fires the reminders that are due (frequency and snooze aware) and records `lastTriggered`.
2. The user confirms with **Taken** (or **Snooze**). Taken writes one `AdherenceLog` per fired dose and uses one unit of the medicine's inventory.
3. If nothing is confirmed within `MISSED_GRACE_MINUTES` (default 60), the dose is logged as `missed`.
4. Analytics and the AI risk estimate read these logs. SMS reminders are not implemented (they need an outside provider such as Twilio).
5. Known limitations: a snoozed reminder logs only its latest firing (the original firing is not recorded as missed), and around daylight-saving changes a time inside the skipped hour is not fired that day while a time in the repeated hour can fire twice.

### Email verification
New accounts get a confirmation link (valid 24 h). It is a *soft* gate: unverified users can use the app, but reminder **emails** are only sent to verified addresses (accounts created before this feature count as verified). The in-app banner offers a resend. Without `BREVO_API_KEY`/SMTP the link is only logged by the server.

### Web Push
Set the three `VAPID_*` variables (see `server/.env.example`), then each user turns it on under **Settings → Notifications**. A service worker (`public/sw.js`) shows the notification only when no MediMind tab is visible, so users are not alerted twice. Web Push needs HTTPS (localhost is allowed for development) and, on iOS, the app added to the Home Screen. Subscriptions the push service reports as expired are removed automatically.

### Retraining the model
The shipped `model.pkl` is trained on synthetic data (`/health` reports `trained_on`). Once you have real logs: `cd server && node scripts/export-adherence.js ../ai_service/adherence.csv`, then `cd ai_service && python train_model.py --csv adherence.csv`. It needs at least 200 rows with both outcomes, otherwise it falls back to synthetic data.

## 🧪 Tests
*   Server: `cd server && npm test` (Jest + Supertest; database tests use an in-memory MongoDB, which downloads a `mongod` binary on first run)
*   AI service: `cd ai_service && python -m pytest`
*   CI runs lint, build, and both suites on every push.

---

## 🔒 Security & Privacy

*   **Passwords**: Salted and hashed using `bcrypt` (Cost Factor: 12).
*   **Your data**: Users can export everything they own and permanently delete their account from Settings → Data & Privacy (password required).
*   **Routes**: Protected via custom JWT Middleware checking token validity on every secure request.
*   **Data Isolation**: All database queries strictly scope to `req.user.id`, and create/update endpoints whitelist writable fields so clients cannot reassign records to another user.

---

> Built with ❤️ for the future of healthcare.
