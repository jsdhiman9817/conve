import { describe, expect, it } from "vitest";
import {
  analyzeBriefInstructions,
  buildAdaptivePlaybookDirective,
  buildGreetingToIntroReply,
  buildInstantInterviewerStarter,
  combineSpokenAnswer,
  composeInterviewerBrief,
  computeInterviewerHoldMs,
  computeInterviewPhase,
  condenseInterviewerReaction,
  getLatestInterviewerQuestion,
  isInterviewerReadingOwnQuestion,
  isSimpleGreetingReply,
  parseInterviewerBrief,
  parseLiveInterviewerOutput,
  splitQuestionAndNote,
} from "@/lib/mock/interviewer";
import type { MockTurn } from "@/types/domain";

describe("AI Voice Interviewer helpers", () => {
  it("composes and parses host interviewer brief with role description, timing, Hinglish, and optional candidate name", () => {
    const composed = composeInterviewerBrief({
      interviewMode: "host_interviewer",
      candidateName: "Rahul",
      targetCompany: "Ergons Community",
      roleDescription: "Lead backend systems, APIs, and mentor junior builders",
      personalFocus: "College background, current work routine, mindset",
      focusTopics: "System design, Node.js scaling, PostgreSQL",
      interviewStyle: "challenging",
      englishLevel: "easy",
      durationMinutes: 20,
      allowHinglish: true,
      customDetails: "Check hands-on experience and weekly availability",
    });

    const parsed = parseInterviewerBrief(composed);
    expect(parsed.interviewMode).toBe("host_interviewer");
    expect(parsed.candidateName).toBe("Rahul");
    expect(parsed.targetCompany).toBe("Ergons Community");
    expect(parsed.roleDescription).toBe(
      "Lead backend systems, APIs, and mentor junior builders"
    );
    expect(parsed.personalFocus).toBe(
      "College background, current work routine, mindset"
    );
    expect(parsed.focusTopics).toBe("System design, Node.js scaling, PostgreSQL");
    expect(parsed.durationMinutes).toBe(20);
    expect(parsed.allowHinglish).toBe(true);
    expect(parsed.englishLevel).toBe("easy");
    expect(parsed.extraNotes).toBe(
      "Check hands-on experience and weekly availability"
    );
  });

  it("paces interview stages across intro, role skills, behavioral conflict, and candidate Q&A", () => {
    expect(
      computeInterviewPhase({
        elapsedMs: 30_000,
        durationMinutes: 15,
        candidateTurnsCount: 0,
      }).phase.id
    ).toBe("intro");

    expect(
      computeInterviewPhase({
        elapsedMs: 4 * 60_000,
        durationMinutes: 15,
        candidateTurnsCount: 2,
      }).phase.id
    ).toBe("role_deep_dive");

    expect(
      computeInterviewPhase({
        elapsedMs: 10 * 60_000,
        durationMinutes: 15,
        candidateTurnsCount: 5,
      }).phase.id
    ).toBe("behavioral_hr");

    expect(
      computeInterviewPhase({
        elapsedMs: 13.5 * 60_000,
        durationMinutes: 15,
        candidateTurnsCount: 7,
      }).phase.id
    ).toBe("candidate_qa");
  });

  it("uses fast low-latency hold windows on finalized utterances", () => {
    expect(computeInterviewerHoldMs("I built a Node API for payments.")).toBe(450);
    expect(computeInterviewerHoldMs("I handled frontend and")).toBe(950);
  });

  it("identifies the active question on screen and parses spoken output cleanly", () => {
    const turns: MockTurn[] = [
      {
        id: "1",
        session_id: "s1",
        turn_index: 0,
        speaker: "partner",
        content: "Tell me about yourself.",
        feedback: null,
        promoted_to_knowledge: false,
        created_at: "2026-12-29T00:00:00Z",
      },
      {
        id: "2",
        session_id: "s1",
        turn_index: 1,
        speaker: "user",
        content: "I am a backend dev.",
        feedback: null,
        promoted_to_knowledge: false,
        created_at: "2026-12-29T00:00:05Z",
      },
      {
        id: "3",
        session_id: "s1",
        turn_index: 2,
        speaker: "partner",
        content: "How would you design rate limiting?",
        feedback: null,
        promoted_to_knowledge: false,
        created_at: "2026-12-29T00:00:10Z",
      },
    ];

    const latest = getLatestInterviewerQuestion(turns);
    expect(latest.questionNumber).toBe(2);
    expect(latest.questionTurn?.content).toBe(
      "How would you design rate limiting?"
    );
    expect(combineSpokenAnswer("Hello", "world")).toBe("Hello world");
    expect(
      splitQuestionAndNote("Next Question: Test?\nNote: Quick note").nextQuestion
    ).toBe("Test?");
  });

  it("parses appreciation, correction, and candidate_question status markers", () => {
    const appreciated = parseLiveInterviewerOutput(
      "Great job leading those events! How did you get sponsors?\nStatus: Appreciated\nNote: Strong leadership."
    );
    expect(appreciated.reactionStatus).toBe("appreciated");

    const corrected = parseLiveInterviewerOutput(
      "Just to clarify, Ergons runs free builder meetups. How would you grow those?\nStatus: Corrected\nNote: Clarified model."
    );
    expect(corrected.reactionStatus).toBe("corrected");

    const qa = parseLiveInterviewerOutput(
      "Yes! Our Technical Head leads core product architecture and mentors 4 contributors. Do you have any other questions for me?\nStatus: Candidate Question\nNote: Answered candidate's role scope question."
    );
    expect(qa.reactionStatus).toBe("candidate_question");
    expect(qa.spokenResponse).toContain("Technical Head");
  });

  it("applies 100-150ms hold timings in turboMode for Mock Interviewer", () => {
    expect(
      computeInterviewerHoldMs("I built a Node API for payments", {
        turboMode: true,
        speechFinal: true,
      })
    ).toBe(100);
    expect(
      computeInterviewerHoldMs("We scaled Redis across three regions.", {
        turboMode: true,
      })
    ).toBe(100);
    expect(
      computeInterviewerHoldMs("I handled incident response there", {
        turboMode: true,
      })
    ).toBe(150);
    expect(
      computeInterviewerHoldMs("I handled incident response and", {
        turboMode: true,
      })
    ).toBe(400);
  });

  it("condenses unsolicited praise openers to crisp 1-2 word replies while keeping factual Q&A intact", () => {
    const parsed = parseLiveInterviewerOutput(
      "That's really impressive! How did you scale the API under load?\nStatus: Appreciated\nNote: Strong systems ownership."
    );
    expect(parsed.reactionStatus).toBe("appreciated");
    expect(parsed.spokenResponse).toBe(
      "Got it. How did you scale the API under load?"
    );

    expect(
      condenseInterviewerReaction(
        "I really appreciate how clearly you explained that. What metrics improved?",
        "followup"
      )
    ).toBe("Got it. What metrics improved?");

    expect(
      condenseInterviewerReaction(
        "Makes sense. How many contributors joined last quarter?",
        "followup"
      )
    ).toBe("Makes sense. How many contributors joined last quarter?");

    expect(
      condenseInterviewerReaction(
        "That's a great question! We run weekly mentorship circles for contributors.",
        "candidate_question"
      )
    ).toBe(
      "That's a great question! We run weekly mentorship circles for contributors."
    );
  });

  it("handles repeat, greeting transitions, and adaptive playbook directives", () => {
    const repeat = parseLiveInterviewerOutput(
      "Sure — how did you measure retention after launching your community event?\nStatus: Repeat\nNote: Restated same question clearly."
    );
    expect(repeat.reactionStatus).toBe("repeat");

    const greeting = parseLiveInterviewerOutput(
      "Great. To start, tell me a bit about yourself and what you are working on right now.\nStatus: Greeting\nNote: Transitioned from greeting to Q1."
    );
    expect(greeting.reactionStatus).toBe("greeting");

    expect(
      isSimpleGreetingReply("Hi good afternoon, I am doing fine thank you")
    ).toBe(true);
    expect(
      isSimpleGreetingReply("I am good and how are you?")
    ).toBe(true);
    expect(
      isSimpleGreetingReply("I built a distributed cache with Redis and Node.js")
    ).toBe(false);

    const introQ = buildGreetingToIntroReply({
      utterance: "I am good and how are you?",
      role: "Technical Head",
      company: "Ergons",
    });
    expect(introQ).toContain("doing great");
    expect(introQ.toLowerCase()).toContain("introduce yourself");
    expect(introQ).toContain("Technical Head");

    expect(
      buildInstantInterviewerStarter({
        utterance: "I am good and how are you?",
        hasAskedInterviewQuestion: false,
        role: "Technical Head",
      })
    ).toContain("introduce yourself");

    const playbook = buildAdaptivePlaybookDirective({
      playbookText: "Prefers crisp 1-2 line scenario follow-ups.",
      likedQuestions: ["What broke first in production and how did you debug it?"],
      skippedQuestions: ["Tell me your weaknesses."],
    });
    expect(playbook).toContain("PREFERRED QUESTION EXAMPLES");
    expect(playbook).toContain("REJECTED / SKIPPED QUESTIONS");
  });

  it("recognizes interviewer reading the suggested question aloud (even slightly reworded) without filtering candidate answers or repeat requests", () => {
    const suggested =
      "To start, please introduce yourself—tell me about your background, college or work, and why you want the Technical Head role at Ergons.";

    // Exact / near-exact reading aloud
    expect(
      isInterviewerReadingOwnQuestion(
        "Okay to start please introduce yourself tell me about your background college or work and why you want the Technical Head role at Ergons",
        [suggested]
      )
    ).toBe(true);

    // Slight rephrasing + STT noise on company name ("organs" vs "Ergons")
    expect(
      isInterviewerReadingOwnQuestion(
        "Tell me about your background, college and why do you want Technical Head role at organs?",
        [suggested]
      )
    ).toBe(true);

    // Mid-sentence chunked reading
    expect(
      isInterviewerReadingOwnQuestion(
        "please introduce yourself tell me about your background",
        [suggested]
      )
    ).toBe(true);

    // Real candidate answer echoing topic words MUST NOT be suppressed
    expect(
      isInterviewerReadingOwnQuestion(
        "My background is BTech CSE from Chandigarh University and I built an AI community app.",
        [suggested]
      )
    ).toBe(false);

    // Candidate repeat request MUST NOT be suppressed
    expect(
      isInterviewerReadingOwnQuestion(
        "Sorry sir, could you repeat the Technical Head question again?",
        [suggested]
      )
    ).toBe(false);
  });

  it("extracts priority questions & org facts from multi-line Additional Brief Instructions and supports custom durations", () => {
    const composed = composeInterviewerBrief({
      interviewMode: "host_interviewer",
      roleDescription: "Community Lead organizing developer meetups",
      durationMinutes: 42,
      customDetails: `Questions to ask:
1. Have you organized any developer meetup before?
2. How would you handle two volunteers disagreeing on an event budget?
Facts:
Stipend: Rs 5,000/month after 1-month trial.
Weekly commitment: 8 hours remote.`,
    });

    const parsed = parseInterviewerBrief(composed);
    expect(parsed.durationMinutes).toBe(42);
    expect(parsed.extraNotes).toContain("developer meetup");
    expect(parsed.extraNotes).toContain("Rs 5,000/month");

    const analysisBefore = analyzeBriefInstructions(parsed.extraNotes, []);
    expect(analysisBefore.preferredQuestions).toEqual([
      "Have you organized any developer meetup before?",
      "How would you handle two volunteers disagreeing on an event budget?",
    ]);
    expect(analysisBefore.remainingQuestions).toHaveLength(2);
    expect(analysisBefore.promptBlock).toContain("PRIORITY BRIEF QUESTIONS NOT ASKED YET");
    expect(analysisBefore.promptBlock).toContain("Rs 5,000/month");

    const analysisAfterFirst = analyzeBriefInstructions(parsed.extraNotes, [
      "Tell me if you have organized any developer meetup before.",
    ]);
    expect(analysisAfterFirst.coveredQuestions).toHaveLength(1);
    expect(analysisAfterFirst.remainingQuestions).toEqual([
      "How would you handle two volunteers disagreeing on an event budget?",
    ]);
  });
});
