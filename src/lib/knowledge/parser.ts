import mammoth from "mammoth";

export const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024; // 15 MB

const ALLOWED_EXTENSIONS = new Set([
  "pdf",
  "docx",
  "txt",
  "md",
  "markdown",
  "csv",
  "json",
]);

export interface ParsedDocument {
  text: string;
  extension: string;
  charCount: number;
}

export function getFileExtension(fileName: string): string {
  const parts = fileName.toLowerCase().split(".");
  return parts.length > 1 ? (parts.pop() ?? "") : "";
}

export function validateUploadFile(fileName: string, size: number) {
  const ext = getFileExtension(fileName);
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error(
      `Unsupported file format ".${ext || "unknown"}". Allowed formats: PDF, DOCX, TXT, MD, CSV, JSON.`
    );
  }
  if (size <= 0) {
    throw new Error("Uploaded file is empty.");
  }
  if (size > MAX_DOCUMENT_BYTES) {
    throw new Error("File exceeds the 15 MB maximum upload limit.");
  }
  return ext;
}

export function normalizeExtractedText(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/\u0000/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function parseUploadedDocument(
  fileName: string,
  buffer: Buffer
): Promise<ParsedDocument> {
  const ext = validateUploadFile(fileName, buffer.byteLength);
  let rawText = "";

  if (ext === "pdf") {
    const { extractText } = await import("unpdf");
    const result = await extractText(new Uint8Array(buffer), { mergePages: true });
    rawText = Array.isArray(result.text) ? result.text.join("\n\n") : String(result.text ?? "");
  } else if (ext === "docx") {
    const result = await mammoth.extractRawText({ buffer });
    rawText = result.value ?? "";
  } else if (ext === "json") {
    const text = buffer.toString("utf8");
    try {
      const parsed = JSON.parse(text);
      rawText = JSON.stringify(parsed, null, 2);
    } catch {
      rawText = text;
    }
  } else {
    rawText = buffer.toString("utf8");
  }

  const normalized = normalizeExtractedText(rawText);
  if (!normalized) {
    throw new Error(
      "No readable text could be extracted from this document. If this is a scanned PDF, please upload a text-selectable PDF or paste key facts manually."
    );
  }

  return {
    text: normalized,
    extension: ext,
    charCount: normalized.length,
  };
}
