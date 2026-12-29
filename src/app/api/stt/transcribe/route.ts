import { NextResponse } from "next/server";
import { getCachedSTTCredential } from "@/lib/live/context-cache";
import { getAuthenticatedContext } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const { supabase, user, configured } = await getAuthenticatedContext();
  if (!configured || !supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const incoming = await request.formData().catch(() => null);
  if (!incoming) {
    return NextResponse.json({ error: "Invalid audio form data." }, { status: 400 });
  }

  const rawProvider = String(incoming.get("provider") || "openai_whisper");
  const sttProvider =
    rawProvider === "groq_whisper" ? "groq_whisper" : "openai_whisper";

  let cred;
  try {
    cred = await getCachedSTTCredential(supabase, user.id, sttProvider);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : `${sttProvider === "groq_whisper" ? "Groq" : "OpenAI"} Whisper key missing.`,
      },
      { status: 400 }
    );
  }

  const audioFile = incoming.get("audio");
  const language = String(incoming.get("language") || "en").slice(0, 10);
  if (!(audioFile instanceof Blob)) {
    return NextResponse.json({ error: "Audio blob is required." }, { status: 400 });
  }

  const isGroq = sttProvider === "groq_whisper";
  const upstreamUrl = isGroq
    ? "https://api.groq.com/openai/v1/audio/transcriptions"
    : "https://api.openai.com/v1/audio/transcriptions";

  const upstreamForm = new FormData();
  upstreamForm.append("file", audioFile, "audio.wav");
  upstreamForm.append(
    "model",
    cred.model || (isGroq ? "whisper-large-v3-turbo" : "whisper-1")
  );
  if (language && language !== "multi") {
    upstreamForm.append("language", language);
  }

  const res = await fetch(upstreamUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cred.apiKey}`,
    },
    body: upstreamForm,
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    return NextResponse.json(
      {
        error: `${isGroq ? "Groq" : "OpenAI"} Whisper HTTP ${res.status}: ${errText.slice(0, 200)}`,
      },
      { status: res.status }
    );
  }

  const data = (await res.json()) as { text?: string };
  return NextResponse.json({ text: data.text ?? "" });
}
