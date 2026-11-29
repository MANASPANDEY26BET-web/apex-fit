# Apex Fit 🏋️

An AI-powered Indian fitness coach web app — calculates your personalised calorie targets, meal plans (Indian food), workout schedules, and provides a live Gemini-powered AI coach chatbot.

## Features

- **Smart plan calculator** — BMR/TDEE, weight loss/gain tiers (1–15 kg/month), Indian meal plans
- **Indian food database** — 30+ items (veg & non-veg), 5-slot meal schedule
- **3D body-type picker** (Three.js)
- **Gemini AI coach** — streaming chat with full context (calories, workouts, goal)
- **Live web facts** — Google Search grounding for Indian Army/Police fitness standards
- **Calorie lookup** — type a food name, Gemini estimates kcal
- **Progress tracking** — workout timer, weight log, 7-day chart, streak counter
- **State persistence** — your data saved server-side per device (file-based, no DB needed)
- **Zero npm dependencies** — pure Node.js 18+ built-ins only

---

## Quick Start (local)

```bash
# 1. Put all project files in a folder (e.g. apex-fit/)
# 2. Your Gemini API key is already in .env — or update it:
#    GEMINI_API_KEY=your_key_here

node server.js
# → Open http://localhost:3000
```

Node 18+ is required. No `npm install` needed — there are no dependencies.

---

## Deploy to Vercel

### Option 1 — Vercel CLI (recommended)

```bash
npm i -g vercel          # install Vercel CLI once
vercel                   # deploy; follow the prompts
```

When Vercel asks for environment variables, add:
```
GEMINI_API_KEY = your_new_gemini_api_key
```

### Option 2 — GitHub + Vercel dashboard

1. Push this folder to a GitHub repository
2. Go to [vercel.com](https://vercel.com) → **New Project** → import your repo
3. In **Environment Variables** add `GEMINI_API_KEY` with your key
4. Click **Deploy** — done!

> **Note:** `vercel.json` is already configured. The `data/` directory (user state storage) is ephemeral on Vercel serverless — users will lose saved progress between deployments. For persistent storage, replace `lib/store.js` with a KV store (Vercel KV, Redis, etc.).

---

## Deploy to Render / Railway / Fly.io

These platforms support persistent file storage and long-running Node processes:

```bash
# Set environment variable on the platform dashboard:
GEMINI_API_KEY=your_key_here

# Start command:
node server.js
```

The `data/` folder will persist between restarts on these platforms.

---

## Project Structure

```
apex-fit/
├── server.js              # HTTP server (routes, rate limiting, file serving)
├── lib/
│   ├── config.js          # Loads .env, exports settings
│   ├── gemini.js          # Gemini API client (complete, stream, parseJson)
│   ├── ai.js              # AI logic (buildPlan, liveFacts, nutrition, chat)
│   ├── store.js           # File-based JSON state storage
│   └── validate.js        # Input sanitisation and validation
├── public/
│   ├── index.html         # Frontend (glassmorphism UI, Three.js, all client logic)
│   ├── apex-chat.css      # Chat widget styles
│   └── apex-integration.js # Backend integration (save/restore, AI plan, chat)
├── data/                  # Auto-created; stores user state (gitignored)
├── .env                   # Your API key (gitignored — never commit this)
├── .env.example           # Template for teammates
├── vercel.json            # Vercel deployment config
└── package.json
```

---

## Gemini API Key

Set your Gemini API key in Vercel Environment Variables. Do not commit it to GitHub. To get a new one:
1. Go to [Google AI Studio](https://aistudio.google.com/app/apikey)
2. Click **Create API key**
3. Add it to Vercel Project Settings → Environment Variables as `GEMINI_API_KEY`.

---

## Configuration (.env)

| Variable | Default | Description |
|---|---|---|
| `GEMINI_API_KEY` | *(required)* | Your Google AI Studio API key |
| `PORT` | `3000` | Server port (local dev only) |
| `GEMINI_MODEL` | `gemini-2.0-flash` | Main model for chat and meal plans |
| `GEMINI_FAST_MODEL` | `gemini-2.0-flash` | Model for quick calorie lookups |
| `ENABLE_WEB_SEARCH` | `true` | Allow Google Search grounding for live facts |
| `DAILY_AI_LIMIT` | `150` | Max AI calls per user per day |
| `TRUST_PROXY` | `false` | Set true behind Nginx/Render/Railway proxy |
| `CORS_ORIGIN` | *(blank)* | Allowed CORS origin (blank = no CORS headers) |
