import type { SessionMemoryState } from "@/types/domain";

export function createInitialSessionMemory(): SessionMemoryState {
  return {
    currentTopic: "Opening / Introduction",
    rollingSummary: "",
    answeredQuestions: [],
    unansweredQuestions: [],
    commitments: [],
    constraints: [],
    turnCount: 0,
  };
}

export function formatMemoryForPrompt(memory: SessionMemoryState): string {
  const lines: string[] = [
    `Current Topic: ${memory.currentTopic || "General discussion"}`,
  ];

  if (memory.rollingSummary) {
    lines.push(`Conversation Summary So Far: ${memory.rollingSummary}`);
  }
  if (memory.answeredQuestions.length > 0) {
    lines.push(
      `Already Discussed / Answered (do not repeat verbatim):\n- ${memory.answeredQuestions
        .slice(-5)
        .join("\n- ")}`
    );
  }
  if (memory.unansweredQuestions.length > 0) {
    lines.push(
      `Open / Unanswered Points:\n- ${memory.unansweredQuestions
        .slice(-5)
        .join("\n- ")}`
    );
  }
  if (memory.commitments.length > 0) {
    lines.push(
      `Confirmed Commitments / Next Steps:\n- ${memory.commitments
        .slice(-5)
        .join("\n- ")}`
    );
  }
  if (memory.constraints.length > 0) {
    lines.push(
      `Important Constraints Mentioned:\n- ${memory.constraints
        .slice(-5)
        .join("\n- ")}`
    );
  }

  return lines.join("\n\n");
}
