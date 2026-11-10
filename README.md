# 🧠 MediMind.ai - AI-Powered Medication Reminder & Health Assistant

![MediMind Banner]

> A production-level, intelligent healthcare SaaS platform built to solve medication non-adherence using advanced Machine Learning, real-time reminders, and an interactive AI Chatbot.

---

## 🌟 Overview

**MediMind.ai** is not just another alarm app. It is a comprehensive **AI-driven healthcare ecosystem** designed to learn user habits, predict missed medication doses before they happen, and actively assist users via a smart virtual assistant. 

Built with a premium **glassmorphism UI**, the platform matches the aesthetic quality of top-tier SaaS products like Stripe and Notion AI, making it perfect for an advanced **B.Tech AI/ML Major Project** or portfolio showcase.

---

## 🚀 Key Features

*   **🤖 AI/ML Prediction Engine**: Python-based microservice that predicts the probability of missed doses based on behavioral trends.
*   **💬 Real-Time Virtual Assistant**: WebSocket-powered interactive chatbot that understands complex medical queries and provides schedule insights.
*   **⏰ Smart Notification System**: Intelligent reminder engine powered by `node-cron` with adaptive snooze and dynamic notification methods.
*   **📊 Advanced Analytics Dashboard**: Real-time adherence tracking, missed dose heatmaps, and weekly behavioral trends powered by Recharts.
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
*   **Socket.io**: Real-time WebSocket server for the chatbot.

### AI/ML Microservice (Python)
*   **Flask / FastAPI**: Lightweight Python web framework for exposing the model.
*   **Scikit-Learn**: Machine learning library for Logistic Regression / Random Forest models.
*   **NumPy & Pandas**: Data manipulation and feature engineering.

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

# Create a .env file
echo "PORT=5000" > .env
echo "MONGO_URI=mongodb://localhost:27017/medireminder" >> .env
echo "JWT_SECRET=$(node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\")" >> .env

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
| medimind-server | `GEMINI_API_KEY` | Google AI Studio key (chatbot) |
| medimind-server | `BREVO_API_KEY`, `EMAIL_FROM` | Optional; emails are only logged if unset. (Render's free tier blocks SMTP, so use the Brevo API, not Gmail SMTP.) |
| medimind-web | `VITE_API_URL` | URL of `medimind-server` |

   `JWT_SECRET` is generated automatically. The server refuses to start without it.
3. **Keep reminders alive**: Render's free tier sleeps after ~15 min idle, which pauses the per-minute reminder cron. Ping `https://<medimind-server>/health` every 5 minutes with a free uptime monitor (e.g. UptimeRobot).
4. **Admin user**: register normally, then `cd server && node scripts/make-admin.js you@example.com` (with `MONGO_URI` set). Registration can never self-assign roles.

---

## 📄 API Overview (`/api/v1`)

*   **Auth**: `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `POST /auth/forgotpassword`, `PATCH /auth/resetpassword/:token`, `GET /auth/me`, `PATCH /auth/updateMe`
*   **Medicines**: `GET|POST /medicines`, `GET|PUT|DELETE /medicines/:id`
*   **Reminders**: `GET|POST /reminders`, `PUT|PATCH|DELETE /reminders/:id`
*   **Analytics & AI**: `GET /analytics`, `POST /analytics/predict`
*   **Chat**: `/chat` (REST; Gemini-powered)
*   **Admin** (role `admin`): `GET /admin/stats`
*   **Health**: `GET /health` (server and AI service)

Reminder times are stored as wall-clock strings (e.g. `08:00 AM`) and evaluated in each user's `settings.timezone` (default `Asia/Kolkata`).

## 🧪 Tests
*   Server: `cd server && npm test` (Jest + Supertest, no DB required)
*   AI service: `cd ai_service && python -m pytest`
*   CI runs lint, build, and both suites on every push.

---

## 🔒 Security & Privacy

*   **Passwords**: Salted and hashed using `bcrypt` (Cost Factor: 10).
*   **Routes**: Protected via custom JWT Middleware checking token validity on every secure request.
*   **Data Isolation**: All database queries strictly scope to `req.user.id` to prevent cross-account data leakage.

---

> Built with ❤️ for the future of healthcare.
