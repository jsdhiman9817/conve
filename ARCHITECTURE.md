# AI Live Conversation Copilot — Architecture Plan

## 1. System Overview
**AI Live Conversation Copilot** is a real-time, context-aware personal communication assistant built with Next.js App Router, TypeScript, Tailwind CSS, Supabase (Auth + PostgreSQL + pgvector), and a dedicated Node.js WebSocket streaming STT relay.

### Core Data Flow (Low-Latency Live Pipeline)
1. **Audio Capture (`src/lib/audio/`)**: `AudioContext` + `AudioWorkletNode` (with `ScriptProcessorNode` fallback) captures 16 kHz mono PCM16 frames in ~128 ms chunks, computing live RMS audio levels and exposing a pluggable `AudioSource` abstraction (microphone + optional desktop display/tab audio).
2. **Real-Time Speech-to-Text (`ws-server/` + `src/lib/speech/`)**:
   - Browser opens an authenticated WebSocket to the Node.js WS relay (`ws-server/index.ts`), passing a Supabase JWT access token in the initialization frame.
   - Server decrypts the user's stored STT key (AES-256-GCM) and proxies audio frames to **Deepgram Nova-2/Nova-3** or **OpenAI Realtime Transcription** (`gpt-4o-transcribe`), returning normalized `partial` and `final` transcript events with timestamps and speaker IDs.
   - Also supports **OpenAI Whisper / Gemini Chunked Audio** over HTTPS and **Browser Web Speech API** as client-side adapters without exposing keys.
3. **Early Context Analysis & Turn Detection (`src/lib/live/turn-detector.ts`)**:
   - Evaluates incoming partial & final transcripts using confidence/word-count thresholds, question detection, and debouncing (~450 ms) to trigger early AI response drafting while the speaker is still talking.
   - Cancels obsolete in-flight streams via `AbortController` when material topic shifts occur, while preserving sentence stability when the core prompt holds.
4. **Profile-Isolated RAG & Rolling Memory (`src/lib/knowledge/`, `src/lib/live/memory.ts`)**:
   - Every profile (`ai_profiles`) has isolated documents, chunks (`knowledge_chunks` with `pgvector` + PostgreSQL `tsvector` hybrid RRF search), and classified facts (`confirmed_fact`, `awaiting_verification`, `assumption`, `missing_info`, `hypothetical_example`, `approved_template`).
   - Rolling session memory tracks active topics, answered questions, commitments, and periodic summaries.
5. **Streaming AI Engine (`src/lib/ai/`)**:
   - Provider-independent `AIProviderAdapter` supporting **OpenAI**, **Google Gemini**, **Anthropic Claude**, and **OpenAI-Compatible** endpoints.
   - Strict truthfulness safeguards forbid inventing metrics, commitments, or unverified claims, surfacing which verified facts informed each draft.

## 2. Database & Security Model
- **Supabase PostgreSQL + pgvector** (`supabase/migrations/0001_initial_schema.sql`):
  - `user_settings`, `api_configurations` (AES-256-GCM encrypted API keys), `ai_profiles`, `knowledge_items`, `knowledge_documents`, `knowledge_chunks` (`vector(1536)` + `tsvector`), `prep_conversations`, `prep_messages`, `mock_sessions`, `mock_turns`, `live_sessions`, `transcript_segments`, `readiness_reports`.
  - Strict Row-Level Security (`auth.uid() = user_id`) on every table.
  - Zero secret keys in client JS, `localStorage`, URLs, or logs.

## 3. UI & PWA Architecture
- **Design System**: Minimal dark-first charcoal/black surfaces (`#09090b`, `#111113`, `#18181b`) with subtle indigo-violet/blue accents, crisp 1px borders, and an optional light theme.
- **Responsive Layouts**: Desktop 3-panel live room; mobile stacked/tabbed touch-friendly view with non-blocking audio capture.
- **PWA**: `manifest.webmanifest`, custom app icons, service worker (`public/sw.js`) for static shell caching, and `/offline` fallback page clearly stating internet is required for live AI & STT.
