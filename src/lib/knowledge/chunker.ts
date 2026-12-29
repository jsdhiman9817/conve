export interface TextChunk {
  index: number;
  content: string;
  tokenEstimate: number;
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function chunkText(
  text: string,
  maxChars = 750,
  overlapChars = 120
): TextChunk[] {
  const cleaned = text.trim();
  if (!cleaned) return [];

  if (cleaned.length <= maxChars) {
    return [{ index: 0, content: cleaned, tokenEstimate: estimateTokens(cleaned) }];
  }

  const paragraphs = cleaned.split(/\n{2,}/);
  const segments: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    if (trimmed.length <= maxChars) {
      segments.push(trimmed);
      continue;
    }
    // Split oversized paragraphs by sentence boundaries
    const sentences = trimmed.split(/(?<=[.!?])\s+/);
    let current = "";
    for (const sentence of sentences) {
      if ((current + " " + sentence).trim().length <= maxChars) {
        current = (current + " " + sentence).trim();
      } else {
        if (current) segments.push(current);
        if (sentence.length <= maxChars) {
          current = sentence;
        } else {
          // Hard split very long single sentences
          for (let i = 0; i < sentence.length; i += maxChars - overlapChars) {
            segments.push(sentence.slice(i, i + maxChars));
          }
          current = "";
        }
      }
    }
    if (current) segments.push(current);
  }

  const chunks: TextChunk[] = [];
  let buffer = "";

  for (const seg of segments) {
    if (!buffer) {
      buffer = seg;
    } else if (buffer.length + 2 + seg.length <= maxChars) {
      buffer = `${buffer}\n\n${seg}`;
    } else {
      chunks.push({
        index: chunks.length,
        content: buffer,
        tokenEstimate: estimateTokens(buffer),
      });
      const overlap = buffer.slice(Math.max(0, buffer.length - overlapChars)).trim();
      buffer = overlap ? `${overlap}\n\n${seg}` : seg;
      if (buffer.length > maxChars + overlapChars) {
        buffer = seg;
      }
    }
  }

  if (buffer.trim()) {
    chunks.push({
      index: chunks.length,
      content: buffer.trim(),
      tokenEstimate: estimateTokens(buffer.trim()),
    });
  }

  return chunks;
}
