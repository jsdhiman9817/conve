import { describe, expect, it } from "vitest";
import {
  MAX_DOCUMENT_BYTES,
  parseUploadedDocument,
  validateUploadFile,
} from "@/lib/knowledge/parser";

describe("Document Upload Validator & Parser", () => {
  it("rejects unsupported extensions and oversized files", () => {
    expect(() => validateUploadFile("malware.exe", 100)).toThrow(/Unsupported file format/);
    expect(() => validateUploadFile("deck.pdf", MAX_DOCUMENT_BYTES + 1)).toThrow(
      /15 MB/
    );
    expect(() => validateUploadFile("empty.txt", 0)).toThrow(/empty/);
  });

  it("parses Markdown and JSON documents cleanly", async () => {
    const md = await parseUploadedDocument(
      "notes.md",
      Buffer.from("# Sponsorship Deck\r\n\r\nVerified partner benefits.", "utf8")
    );
    expect(md.extension).toBe("md");
    expect(md.text).toBe("# Sponsorship Deck\n\nVerified partner benefits.");

    const jsonDoc = await parseUploadedDocument(
      "facts.json",
      Buffer.from('{"event":"Ergons Summit","city":"Bengaluru"}', "utf8")
    );
    expect(jsonDoc.extension).toBe("json");
    expect(jsonDoc.text).toContain('"event": "Ergons Summit"');
  });
});
