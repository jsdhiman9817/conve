import { NextResponse } from "next/server";
import { chunkText } from "@/lib/knowledge/chunker";
import { parseUploadedDocument, validateUploadFile } from "@/lib/knowledge/parser";
import { generateEmbeddingIfAvailable } from "@/lib/knowledge/retriever";
import { invalidateProfileCaches } from "@/lib/live/context-cache";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getAuthenticatedContext } from "@/lib/supabase/server";
import type { KnowledgeClassification } from "@/types/domain";

const VALID_CLASSIFICATIONS = new Set<KnowledgeClassification>([
  "confirmed_fact",
  "awaiting_verification",
  "assumption",
  "missing_info",
  "hypothetical_example",
  "approved_template",
]);

export async function POST(request: Request) {
  const { supabase, user, configured } = await getAuthenticatedContext();
  if (!configured || !supabase) {
    return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const limit = checkRateLimit(`upload:${user.id}`, 10, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Upload rate limit reached. Try again in ${limit.retryAfterSec}s.` },
      { status: 429 }
    );
  }

  const formData = await request.formData().catch(() => null);
  if (!formData) {
    return NextResponse.json({ error: "Invalid multipart form data." }, { status: 400 });
  }

  const file = formData.get("file");
  const profileId = String(formData.get("profileId") || "").trim();
  const classificationRaw = String(
    formData.get("classification") || "confirmed_fact"
  ).trim() as KnowledgeClassification;

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file provided." }, { status: 400 });
  }
  if (!profileId) {
    return NextResponse.json({ error: "profileId is required." }, { status: 400 });
  }
  const classification = VALID_CLASSIFICATIONS.has(classificationRaw)
    ? classificationRaw
    : "confirmed_fact";

  const { data: profile } = await supabase
    .from("ai_profiles")
    .select("id")
    .eq("id", profileId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!profile) {
    return NextResponse.json({ error: "Profile not found." }, { status: 404 });
  }

  try {
    validateUploadFile(file.name, file.size);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid upload file." },
      { status: 400 }
    );
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  let parsedDoc;
  try {
    parsedDoc = await parseUploadedDocument(file.name, buffer);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to parse document." },
      { status: 400 }
    );
  }

  const { data: docRow, error: docInsertError } = await supabase
    .from("knowledge_documents")
    .insert({
      user_id: user.id,
      profile_id: profileId,
      file_name: file.name,
      file_type: parsedDoc.extension,
      file_size: buffer.byteLength,
      classification,
      status: "processing",
      char_count: parsedDoc.charCount,
    })
    .select("*")
    .single();

  if (docInsertError || !docRow) {
    return NextResponse.json(
      { error: docInsertError?.message || "Failed to create document record." },
      { status: 500 }
    );
  }

  try {
    const chunks = chunkText(parsedDoc.text);
    const chunkRows: Array<{
      user_id: string;
      profile_id: string;
      document_id: string;
      chunk_index: number;
      content: string;
      token_estimate: number;
      embedding: number[] | null;
    }> = [];

    const EMBEDDING_BATCH_SIZE = 5;
    for (let i = 0; i < chunks.length; i += EMBEDDING_BATCH_SIZE) {
      const batch = chunks.slice(i, i + EMBEDDING_BATCH_SIZE);
      const embeddings = await Promise.all(
        batch.map((chunk) =>
          generateEmbeddingIfAvailable(supabase, user.id, chunk.content)
        )
      );
      batch.forEach((chunk, idx) => {
        chunkRows.push({
          user_id: user.id,
          profile_id: profileId,
          document_id: docRow.id,
          chunk_index: chunk.index,
          content: chunk.content,
          token_estimate: chunk.tokenEstimate,
          embedding: embeddings[idx],
        });
      });
    }

    if (chunkRows.length > 0) {
      const { error: chunkErr } = await supabase
        .from("knowledge_chunks")
        .insert(chunkRows);

      if (chunkErr) {
        throw new Error(chunkErr.message);
      }
    }

    const { data: updatedDoc } = await supabase
      .from("knowledge_documents")
      .update({
        status: "ready",
        chunk_count: chunkRows.length,
      })
      .eq("id", docRow.id)
      .select("*")
      .single();

    invalidateProfileCaches(user.id, profileId);
    return NextResponse.json({ document: updatedDoc }, { status: 201 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to index document chunks.";
    await supabase
      .from("knowledge_documents")
      .update({ status: "failed", error_message: message })
      .eq("id", docRow.id);

    return NextResponse.json({ error: message }, { status: 500 });
  }
}
