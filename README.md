# AI Live Conversation Copilot

A personal, real-time, context-aware AI communication copilot built with **Next.js App Router**, **TypeScript**, **Tailwind CSS**, **Supabase (Auth + PostgreSQL + pgvector)**, and a dedicated **Node.js WebSocket Streaming STT Relay**.

Designed for sponsorship discussions, partnership calls, technical/HR interviews, English conversation practice, and professional meetings across desktop and mobile browsers.

---

## Key Capabilities

- **Isolated AI Profiles**: Create, edit, duplicate, archive, and delete independent context profiles (organization info, objectives, negotiation boundaries, communication tone, custom instructions). Data from separate profiles is never mixed.
- **Knowledge Base & Hybrid RAG**: Upload `PDF`, `DOCX`, `TXT`, `MD`, `CSV`, and `JSON` files or add manual facts, FAQs, statistics, links, and approved templates. Documents are parsed, chunked, and indexed with **pgvector** + PostgreSQL full-text search across 6 strict truthfulness classifications (`confirmed_fact`, `awaiting_verification`, `assumption`, `missing_info`, `hypothetical_example`, `approved_template`).
- **Pre-Conversation Preparation Chat**: Streaming SSE chat grounded in the active profile's documents and facts with thread history, rename/clear/delete, copy, regenerate, shorter, more professional, simpler English, and explain-further actions.
- **Knowledge Readiness Check**: Audits each profile for missing information, contradictions, unverified claims, and potential objections, with interactive resolution directly into Confirmed Facts.
- **AI Mock Meetings & Practice Mode**: Role-play one question at a time against realistic counterparts (Corporate Sponsor, HR/Technical Interviewer, Startup Founder, etc.) with supportive 6-dimension feedback, natural/simple English rewrites, voice dictation, and one-click promotion to Approved Templates.
- **Live Conversation Room**:
  - Low-latency 16 kHz mono PCM16 audio capture via `AudioWorklet` (with `ScriptProcessorNode` fallback) + live RMS meter.
  - Provider-independent Speech Recognition: **Deepgram Nova** (streaming WS + diarization + English/Hindi), **OpenAI Realtime Transcription** (streaming WS), **OpenAI Whisper** (chunked HTTPS fallback), and **Browser Web Speech API**.
  - **Early Response Engine**: Begins streaming natural spoken English drafts while the other person is still talking once context thresholds are met, cancels stale drafts on material topic shifts, tracks rolling session memory, and enforces strict truthfulness safeguards.
  - Responsive 3-panel desktop layout and touch-friendly tabbed mobile layout with screen wake-lock support.
- **Encrypted Personal API Management**: AES-256-GCM server-side encryption for user-supplied OpenAI, Google Gemini, Anthropic, OpenAI-Compatible, and Deepgram keys. Keys are never exposed to client JS or `localStorage`.
- **PWA Support**: Web app manifest, icons, service worker for static shell caching, and `/offline` fallback notice.

---

## Architecture

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the complete system design.

- `src/app/` — Next.js App Router pages & REST/SSE API routes
- `src/lib/ai/` — Provider-independent AI adapters (`openai`, `gemini`, `anthropic`, `openai_compatible`)
- `src/lib/speech/` — Streaming STT client adapters (`WebSocketSpeechClient`, `WhisperChunkedSpeechClient`, `BrowserSpeechRecognitionClient`)
- `src/lib/audio/` — `AudioWorklet` PCM16 capture & WAV encoding
- `src/lib/knowledge/` — Backend document parser (`unpdf`, `mammoth`), chunker, and hybrid RAG retriever
- `src/lib/live/` — Early turn detector, topic-shift cancellation, and rolling memory manager
- `src/lib/crypto/` — AES-256-GCM key encryption and masking
- `ws-server/` — Standalone Node.js WebSocket STT relay server (`ws`)
- `supabase/migrations/` — PostgreSQL schema, `pgvector` indexes, RLS policies, and hybrid search RPC

---

## Local Setup

### 1. Prerequisites
- Node.js 20+ (tested on Node 22)
- `pnpm` (or `npm`)
- A Supabase project ([supabase.com](https://supabase.com))

### 2. Install Dependencies
```bash
pnpm install
```

### 3. Configure Supabase Database & pgvector
1. Open the SQL Editor in your Supabase project.
2. Run the entire migration file: [`supabase/migrations/0001_initial_schema.sql`](./supabase/migrations/0001_initial_schema.sql).
3. Ensure Email/Password authentication is enabled under **Authentication → Providers** in Supabase.

### 4. Configure Environment Variables
Copy `.env.example` to `.env.local`:
```bash
cp .env.example .env.local
```

Generate a 32-byte encryption key for API credentials:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Fill in `.env.local`:

| Variable | Required | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Your Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | Your Supabase public anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Optional | Optional server admin key |
| `APP_ENCRYPTION_KEY` | Yes | 64-char hex key for AES-256-GCM encryption of stored user API keys |
| `NEXT_PUBLIC_WS_URL` | Yes (for WS STT) | WebSocket relay URL (e.g. `ws://localhost:3001` or `wss://ws.yourdomain.com`) |
| `WS_PORT` | Yes (for WS STT) | Port for `ws-server/index.ts` (default `3001`) |
| `WS_ALLOWED_ORIGINS` | Yes (for WS STT) | Comma-separated allowed frontend origins |
| `OPENAI_API_KEY` / `GEMINI_API_KEY` / `ANTHROPIC_API_KEY` / `DEEPGRAM_API_KEY` | Optional | Optional server-side fallback keys for single-user personal deployments |

### 5. Run Locally
Runs both Next.js (`http://localhost:3000`) and the WebSocket STT relay (`ws://localhost:3001`):
```bash
pnpm dev
```

Or run them separately:
```bash
pnpm dev:next
pnpm dev:ws
```

### 6. Verification & Tests
```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

---

## Production Deployment

1. **Frontend & API Routes (Vercel)**:
   - Deploy the Next.js repository to Vercel over HTTPS (required for browser microphone access on non-localhost origins).
   - Set all environment variables from `.env.example` in Vercel Project Settings.
   - Set `NEXT_PUBLIC_WS_URL` to your deployed WebSocket relay `wss://...` URL.
2. **Persistent WebSocket Relay (`ws-server/index.ts`)**:
   - Vercel serverless functions do not maintain long-lived inbound WebSockets. Deploy `ws-server/index.ts` to a persistent Node host (Render, Railway, Fly.io, or a VPS with TLS termination):
     - Start command: `pnpm start:ws` (or `npx tsx ws-server/index.ts`)
     - Health check: `GET /health`
     - Set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `APP_ENCRYPTION_KEY`, `WS_PORT`, and `WS_ALLOWED_ORIGINS=https://your-vercel-app.vercel.app`.
   - Note: Even without deploying the WebSocket relay, **OpenAI Whisper (Chunked HTTPS)** and **Browser Web Speech API** work directly through Vercel/browser.
