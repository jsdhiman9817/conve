import { describe, expect, it } from "vitest";
import { selectFastDraftModel } from "@/lib/ai/auto-setup";
import {
  computeFinalizeHoldMs,
  detectConversationTopic,
  detectSlowNetworkConnection,
  evaluateEarlyDraftTrigger,
  evaluateSemanticCheckpoint,
  hasMaterialTopicShift,
  mergeStitchedUtterance,
  shouldForwardAudioChunk,
  shouldStitchWithPreviousUtterance,
} from "@/lib/live/turn-detector";

describe("Semantic Checkpoints & Instant Response Preview", () => {
  it("identifies conversation topics from initial forming speech", () => {
    expect(detectConversationTopic("What kind of collaboration are you")).toBe(
      "Sponsorship & Collaboration"
    );
    expect(detectConversationTopic("How big is your community audience")).toBe(
      "Audience & Reach"
    );
    expect(detectConversationTopic("What is your sponsorship budget range")).toBe(
      "Budget & Commercials"
    );
  });

  it("rejects tiny fragments and ambiguous filler-only partials", () => {
    const tiny = evaluateEarlyDraftTrigger({
      text: "So we",
      isFinal: false,
      confidence: 0.9,
      lastTriggeredText: "",
    });
    expect(tiny.shouldTrigger).toBe(false);

    const filler = evaluateSemanticCheckpoint({
      text: "uh um yeah so basically well",
      isFinal: false,
      confidence: 0.95,
      stageADraftedForUtterance: false,
      lastDraftInput: "",
    });
    expect(filler.shouldTrigger).toBe(false);
    expect(filler.reason).toBe("ambiguous_filler");
  });

  it("triggers Stage A Instant Draft once on forming question, then holds until checkpoint or final", () => {
    const stageA = evaluateSemanticCheckpoint({
      text: "What kind of collaboration are",
      isFinal: false,
      confidence: 0.92,
      stageADraftedForUtterance: false,
      lastDraftInput: "",
    });
    expect(stageA.shouldTrigger).toBe(true);
    expect(stageA.stage).toBe("stage_a_instant_draft");
    expect(stageA.detectedTopic).toBe("Sponsorship & Collaboration");

    // Minor continuation after Stage A does NOT restart generation on every word
    const minorContinue = evaluateSemanticCheckpoint({
      text: "What kind of collaboration are you looking",
      isFinal: false,
      confidence: 0.92,
      stageADraftedForUtterance: true,
      lastDraftInput: "What kind of collaboration are",
    });
    expect(minorContinue.shouldTrigger).toBe(false);

    // Completed question triggers Stage B Finalize
    const stageB = evaluateSemanticCheckpoint({
      text: "What kind of collaboration are you looking for from our company?",
      isFinal: true,
      stageADraftedForUtterance: true,
      lastDraftInput: "What kind of collaboration are",
    });
    expect(stageB.shouldTrigger).toBe(true);
    expect(stageB.stage).toBe("stage_b_final");
  });

  it("triggers Stage B refinement on material semantic shift and detects topic shift", () => {
    expect(
      hasMaterialTopicShift(
        "What deliverables do you offer sponsors",
        "Actually before that, how many verified attendees joined your last workshop and what was the ticket price?"
      )
    ).toBe(true);
  });

  it("selects fast same-provider sibling models for Stage A without changing OpenRouter models", () => {
    expect(selectFastDraftModel("openai", "gpt-4o")).toBe("gpt-4o-mini");
    expect(selectFastDraftModel("gemini", "gemini-pro-latest")).toBe(
      "gemini-flash-latest"
    );
    expect(selectFastDraftModel("nvidia", "meta/llama-3.3-70b-instruct")).toBe(
      "meta/llama-3.1-8b-instruct"
    );
    expect(selectFastDraftModel("openai_compatible", "openai/gpt-4o-mini")).toBe(
      "openai/gpt-4o-mini"
    );
  });

  it("stitches multi-part questions split by a 1-second pause into one utterance", () => {
    const stitch = shouldStitchWithPreviousUtterance({
      previousText: "Tell me about yourself",
      nextText: "and tell me about your Ergons community",
      gapMs: 1100,
      sameSpeaker: true,
    });
    expect(stitch).toBe(true);

    expect(
      mergeStitchedUtterance(
        "Tell me about yourself",
        "and tell me about your Ergons community"
      )
    ).toBe("Tell me about yourself and tell me about your Ergons community");

    expect(computeFinalizeHoldMs("Tell me about yourself")).toBeGreaterThanOrEqual(
      1200
    );
    expect(computeFinalizeHoldMs("What is your budget?")).toBeLessThanOrEqual(500);
    expect(computeFinalizeHoldMs("Here is our pricing tier.")).toBeLessThanOrEqual(550);
    expect(
      shouldStitchWithPreviousUtterance({
        previousText: "Tell me about yourself",
        nextText: "and tell me about your Ergons community",
        gapMs: 1100,
        sameSpeaker: false,
      })
    ).toBe(false);
  });

  it("gates silent PCM chunks and detects slow connections in Low-Bandwidth Mode", () => {
    expect(detectSlowNetworkConnection({ saveData: true })).toBe(true);
    expect(detectSlowNetworkConnection({ effectiveType: "3g" })).toBe(true);
    expect(detectSlowNetworkConnection({ effectiveType: "4g" })).toBe(false);

    // Normal mode always forwards
    expect(
      shouldForwardAudioChunk({
        lowBandwidthMode: false,
        lastSpeechEnergyAtMs: 1000,
        nowMs: 10000,
      })
    ).toBe(true);

    // Low-bandwidth forwards during hangover window (1500ms) for clean endpointing, drops long dead air
    expect(
      shouldForwardAudioChunk({
        lowBandwidthMode: true,
        lastSpeechEnergyAtMs: 5000,
        nowMs: 6200,
      })
    ).toBe(true);
    expect(
      shouldForwardAudioChunk({
        lowBandwidthMode: true,
        lastSpeechEnergyAtMs: 5000,
        nowMs: 7000,
      })
    ).toBe(false);
  });

  it("triggers Stage B on short 2-word final questions while ignoring 1-word fillers", () => {
    const shortQuestion = evaluateSemanticCheckpoint({
      text: "What's next?",
      isFinal: true,
      stageADraftedForUtterance: false,
      lastDraftInput: "",
    });
    expect(shortQuestion.shouldTrigger).toBe(true);
    expect(shortQuestion.stage).toBe("stage_b_final");

    const singleFiller = evaluateSemanticCheckpoint({
      text: "okay",
      isFinal: true,
      stageADraftedForUtterance: false,
      lastDraftInput: "",
    });
    expect(singleFiller.shouldTrigger).toBe(false);
  });

  it("uses 100-150ms hold timings when turboMode is enabled", () => {
    expect(
      computeFinalizeHoldMs("Tell me about yourself", {
        turboMode: true,
        speechFinal: true,
      })
    ).toBe(100);
    expect(
      computeFinalizeHoldMs("Can you share your roadmap?", {
        turboMode: true,
      })
    ).toBe(120);
    expect(
      computeFinalizeHoldMs("Sure let me walk through that", {
        turboMode: true,
      })
    ).toBe(150);
    expect(
      computeFinalizeHoldMs("We shipped that service and", {
        turboMode: true,
      })
    ).toBe(450);
  });

  it("routes Groq llama-3.3-70b-versatile to llama-3.1-8b-instant for fast Stage A drafts", () => {
    expect(
      selectFastDraftModel(
        "openai_compatible",
        "llama-3.3-70b-versatile",
        "https://api.groq.com/openai/v1"
      )
    ).toBe("llama-3.1-8b-instant");
    expect(
      selectFastDraftModel(
        "openai_compatible",
        "meta-llama/llama-3.3-70b-instruct",
        "https://openrouter.ai/api/v1"
      )
    ).toBe("meta-llama/llama-3.3-70b-instruct");
  });
});
