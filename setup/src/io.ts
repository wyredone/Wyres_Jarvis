import type { StepStatus } from "./context.js";

export interface SetupChoice<T extends string = string> {
  key: T;
  label: string;
  description: string;
  hotkey: string;
}

export type CommandStream = "stdout" | "stderr";

/**
 * An optional help line shown with a secret prompt: one sentence plus one link.
 * The link is kept separate from the sentence so a graphical frontend can make
 * it clickable while a terminal simply prints it.
 */
export interface SecretPromptGuide {
  /** The sentence before the link. */
  text: string;
  /** The link exactly as a customer should read it, without a scheme. */
  linkText: string;
  /** The absolute https URL `linkText` resolves to. */
  url: string;
}

/** Every prompt and every line of output a step produces flows through this interface. */
export interface SetupIO {
  /** True when child processes may inherit this process's stdio, as in a real terminal. */
  readonly inheritsStdio: boolean;
  stepGate(title: string, previousStatus?: StepStatus): Promise<boolean>;
  confirm(message: string, defaultValue: boolean): Promise<boolean>;
  select(message: string, choices: SetupChoice[], defaultKey: string): Promise<string>;
  promptText(message: string, defaultValue: string): Promise<string>;
  promptSecret(message: string, guide?: SecretPromptGuide): Promise<string>;
  note(text: string): void;
  warn(text: string): void;
  error(text: string): void;
  /** The exact command about to run; frontends without inherited stdio show it verbatim. */
  command(text: string): void;
  commandOutput(chunk: string, stream: CommandStream): void;
  /** A titled block of preformatted lines, used by the summary step. */
  block(title: string, lines: string[]): void;
}
