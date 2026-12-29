"use client";

import React, { useEffect, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import { ErrorBanner } from "@/components/ui/StateViews";
import type { AIProfile } from "@/types/domain";

type ProfileFormState = Omit<
  AIProfile,
  "id" | "user_id" | "is_archived" | "last_used_at" | "created_at" | "updated_at"
>;

const EMPTY_FORM: ProfileFormState = {
  name: "",
  description: "",
  conversation_objective: "",
  user_introduction: "",
  organization_name: "",
  user_role: "",
  organization_details: "",
  mission_vision: "",
  products_services: "",
  events_achievements: "",
  audience_info: "",
  previous_activities: "",
  current_projects: "",
  expected_topics: "",
  desired_outcomes: "",
  important_points: "",
  anticipated_questions: "",
  user_questions: "",
  negotiation_requirements: "",
  budget_partnership_details: "",
  preferred_language: "English",
  english_complexity: "clear_natural",
  formality_level: "professional",
  response_length: "concise",
  professional_tone: "warm_confident",
  speaking_style: "natural_spoken",
  custom_instructions: "",
};

const STARTER_PRESETS: Array<{ label: string; patch: Partial<ProfileFormState> }> = [
  {
    label: "Sponsorship Assistant",
    patch: {
      name: "Sponsorship Assistant",
      description: "Structure sponsor value, audience fit, and tier deliverables accurately.",
      conversation_objective: "Present sponsorship opportunities clearly and answer sponsor questions truthfully.",
      expected_topics: "Audience reach, sponsorship tiers, brand visibility deliverables, timeline",
      desired_outcomes: "Secure sponsor interest and agree on next follow-up step.",
      english_complexity: "clear_natural",
      formality_level: "professional",
    },
  },
  {
    label: "Technical Interview",
    patch: {
      name: "Technical Interview Assistant",
      description: "Concise, structured answers grounded in real projects and experience.",
      conversation_objective: "Explain system design choices, trade-offs, and verified project impact.",
      expected_topics: "Architecture, problem-solving, debugging, teamwork, role fit",
      english_complexity: "clear_natural",
      formality_level: "professional",
    },
  },
  {
    label: "English Practice",
    patch: {
      name: "English Conversation Practice",
      description: "Everyday clear, natural spoken English coaching.",
      conversation_objective: "Respond smoothly in natural, easy-to-speak English.",
      english_complexity: "simple",
      formality_level: "balanced",
      response_length: "brief",
    },
  },
];

export function ProfileEditorModal({
  initialProfile,
  onClose,
  onSaved,
}: {
  initialProfile?: AIProfile | null;
  onClose: () => void;
  onSaved: (profile: AIProfile) => void;
}) {
  const [form, setForm] = useState<ProfileFormState>(
    initialProfile
      ? {
          name: initialProfile.name,
          description: initialProfile.description,
          conversation_objective: initialProfile.conversation_objective,
          user_introduction: initialProfile.user_introduction,
          organization_name: initialProfile.organization_name,
          user_role: initialProfile.user_role,
          organization_details: initialProfile.organization_details,
          mission_vision: initialProfile.mission_vision,
          products_services: initialProfile.products_services,
          events_achievements: initialProfile.events_achievements,
          audience_info: initialProfile.audience_info,
          previous_activities: initialProfile.previous_activities,
          current_projects: initialProfile.current_projects,
          expected_topics: initialProfile.expected_topics,
          desired_outcomes: initialProfile.desired_outcomes,
          important_points: initialProfile.important_points,
          anticipated_questions: initialProfile.anticipated_questions,
          user_questions: initialProfile.user_questions,
          negotiation_requirements: initialProfile.negotiation_requirements,
          budget_partnership_details: initialProfile.budget_partnership_details,
          preferred_language: initialProfile.preferred_language,
          english_complexity: initialProfile.english_complexity,
          formality_level: initialProfile.formality_level,
          response_length: initialProfile.response_length,
          professional_tone: initialProfile.professional_tone,
          speaking_style: initialProfile.speaking_style,
          custom_instructions: initialProfile.custom_instructions,
        }
      : EMPTY_FORM
  );
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [activeTab, setActiveTab] = useState<
    "basic" | "background" | "requirements" | "style" | "instructions"
  >("basic");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) {
      dialog.showModal();
    }
    const handleClose = () => {
      dialog.returnValue = "";
      onClose();
    };
    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };
    const handlePointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const handlePointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    };
    dialog.addEventListener("close", handleClose);
    dialog.addEventListener("pointerdown", handlePointerDown);
    dialog.addEventListener("pointerup", handlePointerUp);
    return () => {
      dialog.removeEventListener("close", handleClose);
      dialog.removeEventListener("pointerdown", handlePointerDown);
      dialog.removeEventListener("pointerup", handlePointerUp);
      if (dialog.open) dialog.close();
    };
  }, [onClose]);

  const setField = <K extends keyof ProfileFormState>(
    key: K,
    value: ProfileFormState[K]
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      setError("Profile name is required.");
      setActiveTab("basic");
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const url = initialProfile
        ? `/api/profiles/${initialProfile.id}`
        : "/api/profiles";
      const method = initialProfile ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = (await res.json()) as { profile?: AIProfile; error?: string };
      if (!res.ok || !data.profile) {
        setError(data.error || "Failed to save profile.");
        return;
      }
      onSaved(data.profile);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error saving profile.");
    } finally {
      setSaving(false);
    }
  };

  const tabs = [
    { id: "basic" as const, label: "Basic Info" },
    { id: "background" as const, label: "Background" },
    { id: "requirements" as const, label: "Requirements" },
    { id: "style" as const, label: "Communication" },
    { id: "instructions" as const, label: "Custom Instructions" },
  ];

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="profile-modal-title"
      className="m-auto w-[calc(100%-1.5rem)] max-w-3xl max-h-[92vh] rounded-xl border border-border-subtle bg-surface-2 p-0 text-[var(--text-primary)] open:flex open:flex-col overflow-hidden"
    >
      <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
        <div>
          <h1 id="profile-modal-title" className="text-base font-medium">
            {initialProfile ? `Edit profile: ${initialProfile.name}` : "Create AI profile"}
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Information inside this profile stays isolated from other profiles.
          </p>
        </div>
        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          className="btn-ghost p-1.5"
          aria-label="Close modal"
        >
          <X className="h-4 w-4" strokeWidth={1.5} />
        </button>
      </div>

      {!initialProfile && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border-subtle bg-surface-0 px-5 py-2.5">
          <span className="text-xs text-[var(--text-muted)]">
            Starter presets
          </span>
          {STARTER_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => setForm((prev) => ({ ...prev, ...preset.patch }))}
              className="rounded-lg border border-border-subtle bg-surface-2 px-2.5 py-1 text-xs text-[var(--text-primary)] hover:border-border-strong transition-colors duration-150"
            >
              {preset.label}
            </button>
          ))}
        </div>
      )}

      <div className="flex gap-1 overflow-x-auto border-b border-border-subtle px-5 pt-2">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`shrink-0 border-b-2 px-3 py-2 text-xs font-medium transition-colors duration-150 ${
              activeTab === tab.id
                ? "border-[var(--accent)] text-[var(--text-primary)]"
                : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

        <form onSubmit={handleSubmit} className="flex flex-1 flex-col overflow-hidden">
          <div className="flex-1 space-y-4 overflow-y-auto p-5">
            {error && <ErrorBanner message={error} />}

            {activeTab === "basic" && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                    Profile Name *
                  </label>
                  <input
                    required
                    value={form.name}
                    onChange={(e) => setField("name", e.target.value)}
                    placeholder="e.g., Ergons Sponsorship Assistant"
                    className="input-field"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                    Profile Description
                  </label>
                  <input
                    value={form.description}
                    onChange={(e) => setField("description", e.target.value)}
                    placeholder="Brief purpose of this assistant profile"
                    className="input-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                    Organization / Company Name
                  </label>
                  <input
                    value={form.organization_name}
                    onChange={(e) => setField("organization_name", e.target.value)}
                    placeholder="Organization name"
                    className="input-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                    Your Role
                  </label>
                  <input
                    value={form.user_role}
                    onChange={(e) => setField("user_role", e.target.value)}
                    placeholder="e.g., Partnerships Lead / Candidate"
                    className="input-field"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                    Conversation Objective
                  </label>
                  <textarea
                    rows={2}
                    value={form.conversation_objective}
                    onChange={(e) => setField("conversation_objective", e.target.value)}
                    placeholder="What is the primary goal of conversations using this profile?"
                    className="input-field"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                    User Introduction
                  </label>
                  <textarea
                    rows={3}
                    value={form.user_introduction}
                    onChange={(e) => setField("user_introduction", e.target.value)}
                    placeholder="How you introduce yourself naturally"
                    className="input-field"
                  />
                </div>
              </div>
            )}

            {activeTab === "background" && (
              <div className="space-y-4">
                {[
                  ["organization_details", "Organization Details", "Core facts about your organization"],
                  ["mission_vision", "Mission & Vision", "Purpose and long-term direction"],
                  ["products_services", "Products or Services", "What you build or offer"],
                  ["events_achievements", "Events & Verified Achievements", "Only verified milestones and numbers"],
                  ["audience_info", "Audience Information", "Who your community, users, or customers are"],
                  ["previous_activities", "Previous Activities", "Past events, campaigns, or collaborations"],
                  ["current_projects", "Current Projects", "Active initiatives and upcoming timeline"],
                ].map(([key, label, placeholder]) => (
                  <div key={key}>
                    <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                      {label}
                    </label>
                    <textarea
                      rows={2}
                      value={form[key as keyof ProfileFormState] as string}
                      onChange={(e) =>
                        setField(key as keyof ProfileFormState, e.target.value as never)
                      }
                      placeholder={placeholder}
                      className="input-field"
                    />
                  </div>
                ))}
              </div>
            )}

            {activeTab === "requirements" && (
              <div className="space-y-4">
                {[
                  ["expected_topics", "Expected Discussion Topics", "Topics likely to come up"],
                  ["desired_outcomes", "Desired Outcomes", "What a successful call achieves"],
                  ["important_points", "Important Points to Communicate", "Must-mention facts or value points"],
                  ["anticipated_questions", "Questions the Other Person May Ask", "Common or tough questions expected"],
                  ["user_questions", "Questions You Want to Ask", "Discovery or clarifying questions to ask them"],
                  ["negotiation_requirements", "Negotiation Requirements", "Boundaries, non-negotiables, flexibility"],
                  ["budget_partnership_details", "Budget & Partnership Details", "Verified pricing, tiers, or constraints"],
                ].map(([key, label, placeholder]) => (
                  <div key={key}>
                    <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                      {label}
                    </label>
                    <textarea
                      rows={2}
                      value={form[key as keyof ProfileFormState] as string}
                      onChange={(e) =>
                        setField(key as keyof ProfileFormState, e.target.value as never)
                      }
                      placeholder={placeholder}
                      className="input-field"
                    />
                  </div>
                ))}
              </div>
            )}

            {activeTab === "style" && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                    Preferred Language
                  </label>
                  <input
                    value={form.preferred_language}
                    onChange={(e) => setField("preferred_language", e.target.value)}
                    className="input-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                    English Complexity
                  </label>
                  <select
                    value={form.english_complexity}
                    onChange={(e) =>
                      setField(
                        "english_complexity",
                        e.target.value as ProfileFormState["english_complexity"]
                      )
                    }
                    className="input-field"
                  >
                    <option value="simple">Simple &amp; Easy to Speak</option>
                    <option value="clear_natural">Clear &amp; Natural</option>
                    <option value="executive">Executive &amp; Nuanced</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                    Formality Level
                  </label>
                  <select
                    value={form.formality_level}
                    onChange={(e) =>
                      setField(
                        "formality_level",
                        e.target.value as ProfileFormState["formality_level"]
                      )
                    }
                    className="input-field"
                  >
                    <option value="casual">Casual</option>
                    <option value="balanced">Balanced</option>
                    <option value="professional">Professional</option>
                    <option value="formal">Formal</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                    Response Length
                  </label>
                  <select
                    value={form.response_length}
                    onChange={(e) =>
                      setField(
                        "response_length",
                        e.target.value as ProfileFormState["response_length"]
                      )
                    }
                    className="input-field"
                  >
                    <option value="brief">Brief (1-2 sentences)</option>
                    <option value="concise">Concise (2-4 sentences)</option>
                    <option value="detailed">Detailed</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                    Professional Tone
                  </label>
                  <input
                    value={form.professional_tone}
                    onChange={(e) => setField("professional_tone", e.target.value)}
                    placeholder="e.g., warm_confident, collaborative"
                    className="input-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                    Preferred Speaking Style
                  </label>
                  <input
                    value={form.speaking_style}
                    onChange={(e) => setField("speaking_style", e.target.value)}
                    placeholder="e.g., natural_spoken, direct"
                    className="input-field"
                  />
                </div>
              </div>
            )}

            {activeTab === "instructions" && (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                  Custom Instructions for the AI Copilot
                </label>
                <textarea
                  rows={10}
                  value={form.custom_instructions}
                  onChange={(e) => setField("custom_instructions", e.target.value)}
                  placeholder="Describe exactly how the AI should behave, words to avoid, truthfulness boundaries, and specific positioning rules..."
                  className="input-field font-mono text-xs leading-relaxed"
                />
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-border-subtle bg-surface-0 px-5 py-3.5">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="btn-secondary"
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />}
              {initialProfile ? "Save changes" : "Create profile"}
            </button>
          </div>
        </form>
    </dialog>
  );
}
