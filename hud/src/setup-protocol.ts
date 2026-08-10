import type { SecretPromptGuide, StepOutcome, StepStatus, StepSummary } from "@jarvis/setup/engine";

export type { SecretPromptGuide };

export type SetupPromptKind = "gate" | "confirm" | "select" | "text" | "secret";

export interface SetupPromptChoice {
  key: string;
  label: string;
  description: string;
  hotkey: string;
}

export interface SetupPrompt {
  promptId: string;
  kind: SetupPromptKind;
  message: string;
  choices?: SetupPromptChoice[];
  defaultValue?: string | boolean;
  secret?: boolean;
  /** Optional muted help line rendered under the field, with one clickable link. */
  guide?: SecretPromptGuide;
}

export type SetupAnswerValue = string | boolean;

export interface SetupAnswer {
  promptId: string;
  value: SetupAnswerValue;
}

export interface SetupStepInfo {
  id: string;
  title: string;
}

export type SetupEvent =
  | { type: "steps"; steps: SetupStepInfo[]; dryRun: boolean }
  | { type: "step-started"; id: string; index: number; total: number; previousStatus?: StepStatus }
  | { type: "note"; stepId: string; text: string }
  | { type: "warn"; stepId: string; text: string }
  | { type: "error"; stepId: string; text: string }
  | { type: "command"; stepId: string; text: string }
  | { type: "command-output"; stepId: string; stream: "stdout" | "stderr"; chunk: string }
  | { type: "block"; stepId: string; title: string; lines: string[] }
  | { type: "step-finished"; id: string; outcome: StepOutcome }
  | { type: "finished"; summary: StepSummary[]; failed: boolean };
