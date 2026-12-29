export type ThemeMode = "dark" | "light";

export type AIProviderId =
  | "openai"
  | "gemini"
  | "anthropic"
  | "nvidia"
  | "openai_compatible";

export type STTProviderId =
  | "deepgram"
  | "openai_realtime"
  | "openai_whisper"
  | "groq_whisper"
  | "browser_speech";

export type KnowledgeClassification =
  | "confirmed_fact"
  | "awaiting_verification"
  | "assumption"
  | "missing_info"
  | "hypothetical_example"
  | "approved_template";

export type KnowledgeItemType =
  | "fact"
  | "note"
  | "faq"
  | "approved_answer"
  | "statistic"
  | "link";

export type EnglishComplexity = "simple" | "clear_natural" | "executive";
export type FormalityLevel = "casual" | "balanced" | "professional" | "formal";
export type ResponseLength = "brief" | "concise" | "detailed";

export interface UserSettings {
  user_id: string;
  theme: ThemeMode;
  default_ai_provider: AIProviderId | null;
  default_ai_model: string | null;
  default_stt_provider: STTProviderId | null;
  default_input_language: string;
  default_response_language: string;
  save_transcripts: boolean;
  show_consent_notice: boolean;
  auto_scroll_transcript: boolean;
  updated_at?: string;
}

export interface APIConfigurationPublic {
  id: string;
  category: "ai" | "stt";
  provider: string;
  label: string | null;
  key_preview: string | null;
  has_key: boolean;
  base_url: string | null;
  default_model: string | null;
  is_active: boolean;
  last_test_status: "untested" | "connected" | "error";
  last_test_message: string | null;
  last_tested_at: string | null;
  updated_at: string;
}

export interface AIProfile {
  id: string;
  user_id: string;
  name: string;
  description: string;
  conversation_objective: string;
  user_introduction: string;
  organization_name: string;
  user_role: string;
  organization_details: string;
  mission_vision: string;
  products_services: string;
  events_achievements: string;
  audience_info: string;
  previous_activities: string;
  current_projects: string;
  expected_topics: string;
  desired_outcomes: string;
  important_points: string;
  anticipated_questions: string;
  user_questions: string;
  negotiation_requirements: string;
  budget_partnership_details: string;
  preferred_language: string;
  english_complexity: EnglishComplexity;
  formality_level: FormalityLevel;
  response_length: ResponseLength;
  professional_tone: string;
  speaking_style: string;
  custom_instructions: string;
  is_archived: boolean;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface KnowledgeItem {
  id: string;
  user_id: string;
  profile_id: string;
  item_type: KnowledgeItemType;
  classification: KnowledgeClassification;
  title: string;
  content: string;
  source_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface KnowledgeDocument {
  id: string;
  user_id: string;
  profile_id: string;
  file_name: string;
  file_type: string;
  file_size: number;
  classification: KnowledgeClassification;
  status: "processing" | "ready" | "failed";
  error_message: string | null;
  chunk_count: number;
  char_count: number;
  created_at: string;
  updated_at: string;
}

export interface RetrievedKnowledge {
  source_id: string;
  source_kind: "item" | "document_chunk" | "profile_field";
  title: string;
  classification: KnowledgeClassification;
  content: string;
  score: number;
}

export interface PrepConversation {
  id: string;
  user_id: string;
  profile_id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface PrepMessage {
  id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  sources: RetrievedKnowledge[];
  created_at: string;
}

export interface ReadinessChecklistItem {
  id: string;
  category:
    | "missing_info"
    | "contradiction"
    | "unverified_claim"
    | "unanswered_question"
    | "objection"
    | "negotiation"
    | "confirmation_needed";
  severity: "high" | "medium" | "low";
  title: string;
  description: string;
  suggested_action: string;
  resolved: boolean;
  resolution_note?: string;
}

export interface ReadinessReport {
  id: string;
  profile_id: string;
  readiness_score: number;
  status: "incomplete" | "needs_verification" | "ready";
  summary: string;
  checklist: ReadinessChecklistItem[];
  created_at: string;
  updated_at: string;
}

export interface MockFeedback {
  scores: {
    relevance: number;
    clarity: number;
    grammar: number;
    accuracy: number;
    professionalism: number;
    structure: number;
  };
  corrected_answer: string;
  natural_version: string;
  simple_english_version: string;
  explanation: string;
  suggested_followups: string[];
}

export interface MockSession {
  id: string;
  profile_id: string;
  counterpart_role: string;
  scenario_notes: string;
  status: "active" | "completed";
  created_at: string;
  updated_at: string;
}

export interface MockTurn {
  id: string;
  session_id: string;
  turn_index: number;
  speaker: "partner" | "user";
  content: string;
  feedback: MockFeedback | null;
  promoted_to_knowledge: boolean;
  created_at: string;
}

export interface SessionMemoryState {
  currentTopic: string;
  rollingSummary: string;
  answeredQuestions: string[];
  unansweredQuestions: string[];
  commitments: string[];
  constraints: string[];
  turnCount: number;
}

export interface LatencyMetrics {
  audioChunkMs?: number;
  sttDelayMs?: number;
  speechToTranscriptMs?: number;
  phraseToFirstDraftMs?: number;
  transcriptDeliveryMs?: number;
  contextRetrievalMs?: number;
  aiTtftMs?: number;
  questionToFinalizedMs?: number;
  endToEndMs?: number;
  apiFailures?: number;
  retryCount?: number;
  cachedFastHit?: boolean;
}

export interface LiveSession {
  id: string;
  user_id: string;
  profile_id: string | null;
  title: string;
  stt_provider: STTProviderId;
  ai_provider: AIProviderId;
  ai_model: string;
  input_language: string;
  response_language: string;
  response_style: string;
  status: "active" | "ended";
  memory_state: SessionMemoryState;
  summary: string;
  user_notes: string;
  started_at: string;
  ended_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TranscriptSegment {
  id: string;
  session_id: string;
  speaker_label: string;
  text: string;
  started_ms: number;
  is_final: boolean;
  ai_suggestion: string | null;
  facts_used: RetrievedKnowledge[];
  latency_metrics: LatencyMetrics | null;
  created_at: string;
}

export interface TranscriptEvent {
  type: "partial" | "final" | "status" | "error";
  text: string;
  speaker?: string;
  startedMs?: number;
  confidence?: number;
  speechFinal?: boolean;
  sttLatencyMs?: number;
  error?: string;
  status?: string;
}
