import type { AIProviderCatalogItem } from "./types";
import type { STTProviderId } from "@/types/domain";

export const AI_PROVIDER_CATALOG: AIProviderCatalogItem[] = [
  {
    id: "openai",
    name: "OpenAI",
    description: "Fast streaming chat and native 1536-dim embeddings.",
    defaultModel: "gpt-4o-mini",
    models: [
      { id: "gpt-4o-mini", label: "GPT-4o Mini", note: "Ultra-low latency for live drafting" },
      { id: "gpt-4o", label: "GPT-4o", note: "High-reasoning flagship" },
      { id: "gpt-4.1-mini", label: "GPT-4.1 Mini", note: "Fast instruction following" },
      { id: "gpt-4.1", label: "GPT-4.1", note: "Deep preparation & critique" },
    ],
    supportsEmbeddings: true,
    supportsBaseUrl: false,
    pricingNote: "Billed directly by OpenAI to your API account.",
  },
  {
    id: "gemini",
    name: "Google Gemini",
    description: "Gemini Flash & Pro streaming with 1536-dim embeddings.",
    defaultModel: "gemini-flash-latest",
    models: [
      { id: "gemini-flash-latest", label: "Gemini Flash (Latest)", note: "Auto-tracks active low-latency Flash" },
      { id: "gemini-pro-latest", label: "Gemini Pro (Latest)", note: "Auto-tracks active reasoning Pro" },
      { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash", note: "Stable fast Flash" },
      { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash", note: "Stable Flash" },
      { id: "gemini-3.1-pro-preview", label: "Gemini 3.1 Pro Preview", note: "Deep analysis & readiness checks" },
    ],
    supportsEmbeddings: true,
    supportsBaseUrl: false,
    pricingNote: "Billed directly by Google AI Studio / Vertex to your API key.",
  },
  {
    id: "anthropic",
    name: "Anthropic Claude",
    description: "Natural conversational phrasing with strong truthfulness adherence.",
    defaultModel: "claude-3-5-haiku-20241022",
    models: [
      { id: "claude-3-5-haiku-20241022", label: "Claude 3.5 Haiku", note: "Low-latency live replies" },
      { id: "claude-sonnet-4-20250514", label: "Claude Sonnet 4", note: "Nuanced preparation & critique" },
    ],
    supportsEmbeddings: false,
    supportsBaseUrl: false,
    pricingNote: "Billed directly by Anthropic. Pair with OpenAI or Gemini for vector embeddings.",
  },
  {
    id: "nvidia",
    name: "NVIDIA NIM (Free Developer API)",
    description: "Free developer tier via build.nvidia.com with fast Llama & Mistral inference.",
    defaultModel: "meta/llama-3.3-70b-instruct",
    models: [
      { id: "meta/llama-3.3-70b-instruct", label: "Llama 3.3 70B Instruct", note: "Balanced quality & speed" },
      { id: "meta/llama-3.1-8b-instruct", label: "Llama 3.1 8B Instruct", note: "Ultra-low latency" },
      { id: "mistralai/mistral-small-24b-instruct", label: "Mistral Small 24B", note: "Fast conversational replies" },
      { id: "qwen/qwen2.5-72b-instruct", label: "Qwen 2.5 72B Instruct", note: "Strong reasoning & multilingual" },
    ],
    supportsEmbeddings: false,
    supportsBaseUrl: false,
    pricingNote: "Free developer API credits available at build.nvidia.com (nvapi-... key).",
  },
  {
    id: "openai_compatible",
    name: "OpenAI-Compatible (Groq / OpenRouter / Local)",
    description: "Connect Groq, OpenRouter, Together, or a local vLLM/Ollama server.",
    defaultModel: "llama-3.3-70b-versatile",
    models: [
      { id: "llama-3.3-70b-versatile", label: "Llama 3.3 70B (Groq)", note: "Sub-200ms token streaming" },
      { id: "openai/gpt-4o-mini", label: "GPT-4o Mini (OpenRouter)", note: "Via OpenRouter" },
    ],
    supportsEmbeddings: false,
    supportsBaseUrl: true,
    pricingNote: "Billed by your chosen compatible endpoint provider.",
  },
];

export interface STTProviderCatalogItem {
  id: STTProviderId;
  name: string;
  description: string;
  requiresKey: boolean;
  transport: "websocket_relay" | "http_chunked" | "browser_native";
  supportsPartial: boolean;
  supportsDiarization: boolean;
  supportedLanguages: { code: string; label: string }[];
  pricingNote: string;
}

export const STT_PROVIDER_CATALOG: STTProviderCatalogItem[] = [
  {
    id: "deepgram",
    name: "Deepgram Nova (Streaming WS)",
    description: "Sub-300ms streaming partials, final utterances, and speaker diarization.",
    requiresKey: true,
    transport: "websocket_relay",
    supportsPartial: true,
    supportsDiarization: true,
    supportedLanguages: [
      { code: "en-US", label: "English (US)" },
      { code: "en-IN", label: "English (India)" },
      { code: "en-GB", label: "English (UK)" },
      { code: "hi", label: "Hindi" },
      { code: "multi", label: "Multilingual (English + Hindi)" },
    ],
    pricingNote: "Billed directly by Deepgram per audio minute.",
  },
  {
    id: "openai_realtime",
    name: "OpenAI Realtime Transcription (Streaming WS)",
    description: "OpenAI gpt-4o-transcribe / whisper-1 streaming with server VAD.",
    requiresKey: true,
    transport: "websocket_relay",
    supportsPartial: true,
    supportsDiarization: false,
    supportedLanguages: [
      { code: "en", label: "English" },
      { code: "hi", label: "Hindi" },
    ],
    pricingNote: "Billed directly by OpenAI to your API key.",
  },
  {
    id: "openai_whisper",
    name: "OpenAI Whisper (Chunked HTTPS Fallback)",
    description: "Reliable 1.4s chunked transcription over HTTPS when WebSockets are unavailable.",
    requiresKey: true,
    transport: "http_chunked",
    supportsPartial: false,
    supportsDiarization: false,
    supportedLanguages: [
      { code: "en", label: "English" },
      { code: "hi", label: "Hindi" },
    ],
    pricingNote: "Billed directly by OpenAI (whisper-1 / gpt-4o-mini-transcribe).",
  },
  {
    id: "groq_whisper",
    name: "Groq Whisper Large v3 Turbo (Fast HTTPS)",
    description: "Ultra-fast 1s chunked transcription via Groq LPU (~4-5x faster than standard Whisper).",
    requiresKey: true,
    transport: "http_chunked",
    supportsPartial: false,
    supportsDiarization: false,
    supportedLanguages: [
      { code: "en", label: "English" },
      { code: "hi", label: "Hindi" },
      { code: "multi", label: "Multilingual" },
    ],
    pricingNote: "Uses your Groq API key (gsk_...) at whisper-large-v3-turbo rates.",
  },
  {
    id: "browser_speech",
    name: "Browser Web Speech API",
    description: "Built-in browser speech recognition with zero API key required (Chrome/Edge).",
    requiresKey: false,
    transport: "browser_native",
    supportsPartial: true,
    supportsDiarization: false,
    supportedLanguages: [
      { code: "en-US", label: "English (US)" },
      { code: "en-IN", label: "English (India)" },
      { code: "hi-IN", label: "Hindi (India)" },
    ],
    pricingNote: "Free browser-native recognition; audio is processed by your browser vendor.",
  },
];
