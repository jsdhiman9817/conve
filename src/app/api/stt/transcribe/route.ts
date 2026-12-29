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

  let cred;
  try {
    cred = await getCachedSTTCredential(supabase, user.id, "openai_whisper");
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "OpenAI Whisper key missing." },
      { status: 400 }
    );
  }

  const incoming = await request.formData().catch(() => null);
  if (!incoming) {
    return NextResponse.json({ error: "Invalid audio form data." }, { status: 400 });
  }

  const audioFile = incoming.get("audio");
  const language = String(incoming.get("language") || "en").slice(0, 10);
  if (!(audioFile instanceof Blob)) {
    return NextResponse.json({ error: "Audio blob is required." }, { status: 400 });
  }

  const upstreamForm = new FormData();
  upstreamForm.append("file", audioFile, "audio.wav");
  upstreamForm.append("model", cred.model || "whisper-1");
  if (language && language !== "multi") {
    upstreamForm.append("language", language);
  }

  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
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
      { error: `Whisper API HTTP ${res.status}: ${errText.slice(0, 200)}` },
      { status: res.status }
    );
  }

  const data = (await res.json()) as { text?: string };
  return NextResponse.json({ text: data.text ?? "" });
}
