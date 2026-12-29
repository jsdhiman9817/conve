-- ==============================================================================
-- AI Live Conversation Copilot - Initial Supabase PostgreSQL + pgvector Schema
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;

-- Updated-at trigger helper
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ------------------------------------------------------------------------------
-- 1. User Settings
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_settings (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  theme text NOT NULL DEFAULT 'dark' CHECK (theme IN ('dark', 'light')),
  default_ai_provider text,
  default_ai_model text,
  default_stt_provider text DEFAULT 'browser_speech',
  default_input_language text NOT NULL DEFAULT 'en-US',
  default_response_language text NOT NULL DEFAULT 'English',
  save_transcripts boolean NOT NULL DEFAULT true,
  show_consent_notice boolean NOT NULL DEFAULT true,
  auto_scroll_transcript boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_user_settings_updated_at
  BEFORE UPDATE ON public.user_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage own settings"
  ON public.user_settings FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ------------------------------------------------------------------------------
-- 2. API Configurations (AES-256-GCM Encrypted Keys)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.api_configurations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category text NOT NULL CHECK (category IN ('ai', 'stt')),
  provider text NOT NULL,
  label text,
  encrypted_api_key text,
  key_preview text,
  base_url text,
  default_model text,
  is_active boolean NOT NULL DEFAULT true,
  last_test_status text NOT NULL DEFAULT 'untested' CHECK (last_test_status IN ('untested', 'connected', 'error')),
  last_test_message text,
  last_tested_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, category, provider)
);

CREATE TRIGGER trg_api_configurations_updated_at
  BEFORE UPDATE ON public.api_configurations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.api_configurations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage own API configurations"
  ON public.api_configurations FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ------------------------------------------------------------------------------
-- 3. AI Profiles (Strictly Isolated Context Containers)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  conversation_objective text NOT NULL DEFAULT '',
  user_introduction text NOT NULL DEFAULT '',
  organization_name text NOT NULL DEFAULT '',
  user_role text NOT NULL DEFAULT '',
  organization_details text NOT NULL DEFAULT '',
  mission_vision text NOT NULL DEFAULT '',
  products_services text NOT NULL DEFAULT '',
  events_achievements text NOT NULL DEFAULT '',
  audience_info text NOT NULL DEFAULT '',
  previous_activities text NOT NULL DEFAULT '',
  current_projects text NOT NULL DEFAULT '',
  expected_topics text NOT NULL DEFAULT '',
  desired_outcomes text NOT NULL DEFAULT '',
  important_points text NOT NULL DEFAULT '',
  anticipated_questions text NOT NULL DEFAULT '',
  user_questions text NOT NULL DEFAULT '',
  negotiation_requirements text NOT NULL DEFAULT '',
  budget_partnership_details text NOT NULL DEFAULT '',
  preferred_language text NOT NULL DEFAULT 'English',
  english_complexity text NOT NULL DEFAULT 'clear_natural' CHECK (english_complexity IN ('simple', 'clear_natural', 'executive')),
  formality_level text NOT NULL DEFAULT 'professional' CHECK (formality_level IN ('casual', 'balanced', 'professional', 'formal')),
  response_length text NOT NULL DEFAULT 'concise' CHECK (response_length IN ('brief', 'concise', 'detailed')),
  professional_tone text NOT NULL DEFAULT 'warm_confident',
  speaking_style text NOT NULL DEFAULT 'natural_spoken',
  custom_instructions text NOT NULL DEFAULT '',
  is_archived boolean NOT NULL DEFAULT false,
  last_used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_ai_profiles_user_id ON public.ai_profiles(user_id, is_archived, updated_at DESC);

CREATE TRIGGER trg_ai_profiles_updated_at
  BEFORE UPDATE ON public.ai_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.ai_profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage own AI profiles"
  ON public.ai_profiles FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ------------------------------------------------------------------------------
-- 4. Knowledge Items (Manual Facts, FAQs, Templates, etc.)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.knowledge_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.ai_profiles(id) ON DELETE CASCADE,
  item_type text NOT NULL CHECK (item_type IN ('fact', 'note', 'faq', 'approved_answer', 'statistic', 'link')),
  classification text NOT NULL DEFAULT 'confirmed_fact' CHECK (
    classification IN (
      'confirmed_fact',
      'awaiting_verification',
      'assumption',
      'missing_info',
      'hypothetical_example',
      'approved_template'
    )
  ),
  title text NOT NULL,
  content text NOT NULL,
  source_url text,
  embedding vector(1536),
  tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', coalesce(title, '') || ' ' || coalesce(content, ''))) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_knowledge_items_profile ON public.knowledge_items(user_id, profile_id);
CREATE INDEX idx_knowledge_items_tsv ON public.knowledge_items USING GIN (tsv);
CREATE INDEX idx_knowledge_items_embedding ON public.knowledge_items USING hnsw (embedding vector_cosine_ops);

CREATE TRIGGER trg_knowledge_items_updated_at
  BEFORE UPDATE ON public.knowledge_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.knowledge_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage own knowledge items"
  ON public.knowledge_items FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ------------------------------------------------------------------------------
-- 5. Knowledge Documents & Chunks
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.knowledge_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.ai_profiles(id) ON DELETE CASCADE,
  file_name text NOT NULL,
  file_type text NOT NULL,
  file_size integer NOT NULL,
  classification text NOT NULL DEFAULT 'confirmed_fact' CHECK (
    classification IN (
      'confirmed_fact',
      'awaiting_verification',
      'assumption',
      'missing_info',
      'hypothetical_example',
      'approved_template'
    )
  ),
  status text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'ready', 'failed')),
  error_message text,
  chunk_count integer NOT NULL DEFAULT 0,
  char_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_knowledge_documents_profile ON public.knowledge_documents(user_id, profile_id);

CREATE TRIGGER trg_knowledge_documents_updated_at
  BEFORE UPDATE ON public.knowledge_documents
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.knowledge_documents ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage own knowledge documents"
  ON public.knowledge_documents FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS public.knowledge_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.ai_profiles(id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES public.knowledge_documents(id) ON DELETE CASCADE,
  chunk_index integer NOT NULL,
  content text NOT NULL,
  token_estimate integer NOT NULL DEFAULT 0,
  embedding vector(1536),
  tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_knowledge_chunks_profile ON public.knowledge_chunks(user_id, profile_id, document_id);
CREATE INDEX idx_knowledge_chunks_tsv ON public.knowledge_chunks USING GIN (tsv);
CREATE INDEX idx_knowledge_chunks_embedding ON public.knowledge_chunks USING hnsw (embedding vector_cosine_ops);

ALTER TABLE public.knowledge_chunks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage own knowledge chunks"
  ON public.knowledge_chunks FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ------------------------------------------------------------------------------
-- 6. Pre-Conversation Preparation Chat
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.prep_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.ai_profiles(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT 'New Preparation Chat',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_prep_conversations_profile ON public.prep_conversations(user_id, profile_id, updated_at DESC);

CREATE TRIGGER trg_prep_conversations_updated_at
  BEFORE UPDATE ON public.prep_conversations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.prep_conversations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage own prep conversations"
  ON public.prep_conversations FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS public.prep_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.prep_conversations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL,
  sources jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_prep_messages_conversation ON public.prep_messages(conversation_id, created_at ASC);

ALTER TABLE public.prep_messages ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage own prep messages"
  ON public.prep_messages FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ------------------------------------------------------------------------------
-- 7. Knowledge Readiness Reports
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.readiness_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.ai_profiles(id) ON DELETE CASCADE,
  readiness_score integer NOT NULL DEFAULT 0 CHECK (readiness_score >= 0 AND readiness_score <= 100),
  status text NOT NULL CHECK (status IN ('incomplete', 'needs_verification', 'ready')),
  summary text NOT NULL DEFAULT '',
  checklist jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_readiness_reports_profile ON public.readiness_reports(user_id, profile_id, created_at DESC);

CREATE TRIGGER trg_readiness_reports_updated_at
  BEFORE UPDATE ON public.readiness_reports
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.readiness_reports ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage own readiness reports"
  ON public.readiness_reports FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ------------------------------------------------------------------------------
-- 8. Mock Meeting & Practice Sessions
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mock_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.ai_profiles(id) ON DELETE CASCADE,
  counterpart_role text NOT NULL,
  scenario_notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_mock_sessions_profile ON public.mock_sessions(user_id, profile_id, updated_at DESC);

CREATE TRIGGER trg_mock_sessions_updated_at
  BEFORE UPDATE ON public.mock_sessions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.mock_sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage own mock sessions"
  ON public.mock_sessions FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS public.mock_turns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.mock_sessions(id) ON DELETE CASCADE,
  turn_index integer NOT NULL,
  speaker text NOT NULL CHECK (speaker IN ('partner', 'user')),
  content text NOT NULL,
  feedback jsonb,
  promoted_to_knowledge boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_mock_turns_session ON public.mock_turns(session_id, turn_index ASC);

ALTER TABLE public.mock_turns ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage own mock turns"
  ON public.mock_turns FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ------------------------------------------------------------------------------
-- 9. Live Conversation Sessions & Transcript Segments
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.live_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  profile_id uuid REFERENCES public.ai_profiles(id) ON DELETE SET NULL,
  title text NOT NULL DEFAULT 'Live Conversation',
  stt_provider text NOT NULL,
  ai_provider text NOT NULL,
  ai_model text NOT NULL,
  input_language text NOT NULL DEFAULT 'en-US',
  response_language text NOT NULL DEFAULT 'English',
  response_style text NOT NULL DEFAULT 'natural_spoken',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  memory_state jsonb NOT NULL DEFAULT '{}'::jsonb,
  summary text NOT NULL DEFAULT '',
  user_notes text NOT NULL DEFAULT '',
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_live_sessions_user ON public.live_sessions(user_id, created_at DESC);

CREATE TRIGGER trg_live_sessions_updated_at
  BEFORE UPDATE ON public.live_sessions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.live_sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage own live sessions"
  ON public.live_sessions FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS public.transcript_segments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.live_sessions(id) ON DELETE CASCADE,
  speaker_label text NOT NULL DEFAULT 'Speaker',
  text text NOT NULL,
  started_ms integer NOT NULL DEFAULT 0,
  is_final boolean NOT NULL DEFAULT true,
  ai_suggestion text,
  facts_used jsonb NOT NULL DEFAULT '[]'::jsonb,
  latency_metrics jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_transcript_segments_session ON public.transcript_segments(session_id, started_ms ASC, created_at ASC);

ALTER TABLE public.transcript_segments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage own transcript segments"
  ON public.transcript_segments FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ------------------------------------------------------------------------------
-- 10. Hybrid Vector + Full-Text Knowledge Retrieval RPC (Strictly Profile-Scoped)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.match_profile_knowledge(
  p_profile_id uuid,
  p_query_text text,
  p_query_embedding vector(1536) DEFAULT NULL,
  p_match_count integer DEFAULT 8
)
RETURNS TABLE (
  source_id uuid,
  source_kind text,
  title text,
  classification text,
  content text,
  score double precision
)
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  WITH combined AS (
    SELECT
      ki.id AS source_id,
      'item'::text AS source_kind,
      ki.title,
      ki.classification,
      ki.content,
      (
        CASE
          WHEN p_query_embedding IS NOT NULL AND ki.embedding IS NOT NULL
            THEN (1.0 - (ki.embedding <=> p_query_embedding)) * 0.72
          ELSE 0.0
        END
        +
        CASE
          WHEN length(trim(p_query_text)) > 0
            THEN LEAST(ts_rank_cd(ki.tsv, websearch_to_tsquery('english', p_query_text)), 1.0) * 0.28
          ELSE 0.0
        END
      )::double precision AS score
    FROM public.knowledge_items ki
    WHERE ki.user_id = auth.uid()
      AND ki.profile_id = p_profile_id

    UNION ALL

    SELECT
      kc.id AS source_id,
      'document_chunk'::text AS source_kind,
      kd.file_name || ' (Part ' || (kc.chunk_index + 1)::text || ')' AS title,
      kd.classification,
      kc.content,
      (
        CASE
          WHEN p_query_embedding IS NOT NULL AND kc.embedding IS NOT NULL
            THEN (1.0 - (kc.embedding <=> p_query_embedding)) * 0.72
          ELSE 0.0
        END
        +
        CASE
          WHEN length(trim(p_query_text)) > 0
            THEN LEAST(ts_rank_cd(kc.tsv, websearch_to_tsquery('english', p_query_text)), 1.0) * 0.28
          ELSE 0.0
        END
      )::double precision AS score
    FROM public.knowledge_chunks kc
    INNER JOIN public.knowledge_documents kd ON kd.id = kc.document_id
    WHERE kc.user_id = auth.uid()
      AND kc.profile_id = p_profile_id
      AND kd.status = 'ready'
  )
  SELECT
    source_id,
    source_kind,
    title,
    classification,
    content,
    score
  FROM combined
  ORDER BY score DESC
  LIMIT GREATEST(p_match_count, 1);
$$;
