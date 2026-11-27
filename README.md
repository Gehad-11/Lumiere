# Lumière — Smart Hotel Concierge & Operations

A full-stack luxury hotel concierge, automated multi-agent guest request routing platform, department staff operations queue, and Duty Manager Command Center.

## Core Capabilities

### Role-Separated Portals & Authentication
- **Guest Portal** — Self-registration or room + last-name sign-in scoped strictly to the guest's allocated suite. Includes the AI Suite Concierge chat, live request tracker with resolution verification/reopening, and a 28-item **Hotel Services & Amenities** directory (In-Room Dining tray ordering, Housekeeping, Spa & Wellness, Concierge Transfers, Maintenance, and Security).
- **Staff Operations Queue** — Self-registration or staff roster sign-in with real-time 5-second auto-polling, department/priority/status filtering, ticket lifecycle actions (`Pending → Assigned → In Progress → Resolved`), urgent audio chime alerts, and **Service Worker Web Push Notifications** so staff receive background browser alerts for new urgent tickets even when the tab is unfocused.
- **Duty Manager Command Center (Admin)** — Executive oversight dashboard featuring:
  - Live KPI strip (Open Tickets, Active Urgent & Escalated, Avg Resolution Time, Guest Sentiment Index, SLA Compliance).
  - **Interactive D3 Department Bottleneck & Response Heatmap** visualizing ticket influx, elapsed response times, SLA breaches, and bottleneck pressure across all 6 hotel departments (`Housekeeping`, `Maintenance`, `Room Service`, `Concierge`, `Front Desk`, `Security`) by both **Time Window** and **Priority Tier**, complete with marginal totals, gradient scale legend, and interactive cell inspector.
  - **Live Escalation & Guest Recovery Feed** with Duty Manager resolution/de-escalation workflow.
  - **Department Workload & Sentiment Analytics** (Recharts) and chronological **Operations Audit Log**.
- **AI Studio Hub** — Authenticated Gemini-powered multimodal assistant featuring conversational chat, Google Search grounding, voice transcription, and real-time Gemini Live audio interaction.

### Experience & Localization
- Full bilingual support for **English (LTR)** and **Arabic (RTL)**.
- Complete **Light** and **Dark** themes.
- Automated RAG knowledge retrieval over hotel policies/amenities and SLA monitoring with automatic escalation for urgent, frustrated/angry, or overdue requests.

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, D3.js, Recharts, Lucide Icons, Motion, Service Worker Web Push API
- **Backend:** Node.js, Express, TypeScript (`tsx`), WebSockets (`ws`), `web-push`
- **AI:** `@google/genai` SDK (multi-agent concierge & triage pipeline, search grounding, audio transcription, Live API)
- **Databases:** SQLite (`better-sqlite3`) for operational hotel data & sessions, Cloud SQL PostgreSQL (`pg` + Drizzle ORM) for user persistence

## Project Structure

```text
├── public/
│   └── sw.js                     # Service Worker for background Web Push alerts
├── server/
│   ├── agents/                   # Gemini client, concierge/triage pipeline, SLA escalation engine
│   ├── auth/                     # RBAC middleware, password hashing, session auth
│   ├── db/                       # SQLite repository, schema, and seed data
│   ├── live/                     # WebSocket proxy for Gemini Live API
│   ├── notifications/            # VAPID Web Push dispatch service
│   ├── rag/                      # Hotel knowledge base & retriever
│   ├── routes/                   # REST API routes (auth, guest, staff, manager, AI, push)
│   └── tests/api.test.ts         # Automated API & lifecycle test suite
├── src/
│   ├── components/               # Portal pages, D3 DepartmentHeatmap, TopNav, LoginPortal
│   ├── data/                     # Hotel services catalog
│   ├── db/                       # Drizzle schema & Cloud SQL PostgreSQL client
│   ├── i18n/                     # English & Arabic translations
│   └── utils/                    # API client, push registration, audio chime, time formatting
├── server.ts                     # Express + Vite server entry point (port 3000)
└── .env.example                  # Environment variable template
```

## Getting Started

### Prerequisites
- Node.js 20+
- npm

### Installation
```bash
npm install
```

### Environment Variables
Copy `.env.example` to `.env` and configure the required values:

```bash
cp .env.example .env
```

Key variables:
- `GEMINI_API_KEY` — Required for Gemini AI concierge, triage, transcription, search, and Live API features.
- `PORT` — Server port (defaults to `3000`).
- `DATABASE_PATH` — Local SQLite file path (defaults to `./lumiere.db`).
- `ADMIN_PASSCODE` — Optional server-side Duty Manager passcode override (otherwise configured on first run).
- `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` — Optional Web Push keys (auto-generated and persisted if omitted).

### Running Locally
```bash
npm run dev
```
The app and API server run together on `http://localhost:3000`.

### Scripts
- `npm run dev` — Start Express + Vite development server on port 3000
- `npm run build` — Build production frontend bundle (`dist/`)
- `npm start` — Run production server (`node server.ts`)
- `npm run lint` — Run TypeScript type check (`tsc --noEmit`)
- `npm test` — Run backend API, RBAC, SLA, Push, and D3 heatmap aggregation tests
