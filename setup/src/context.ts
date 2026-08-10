import os from "node:os";
import path from "node:path";
import { resolveHermesRoot } from "./hermes-root.js";
import type { SetupIO } from "./io.js";

export type StepStatus = "done" | "skipped" | "failed";

export interface StepOutcome {
  status: StepStatus;
  notes: string[];
  nextActions?: string[];
  fatal?: boolean;
}

export interface StepSummary extends StepOutcome {
  id: string;
  title: string;
}

export interface WizardState {
  apiServerKeyGenerated?: string;
  configuredChannels: Record<string, string>;
  modelConfigured: boolean;
  /** Provider picked on the model screen, recorded even when the run later stalls. */
  providerChoice?: string;
  slackConfigured: boolean;
  slackHomeChannelId?: string;
}

export interface WizardContext {
  dryRun: boolean;
  packaged: boolean;
  io: SetupIO;
  homeDir: string;
  repoRoot: string;
  hermesRoot: string;
  hermesAgentDir: string;
  profileDir: string;
  state: WizardState;
  summary: StepSummary[];
}

export class WizardError extends Error {
  readonly hint: string;
  readonly fatal: boolean;

  constructor(message: string, hint: string, options?: { fatal?: boolean }) {
    super(message);
    this.name = "WizardError";
    this.hint = hint;
    this.fatal = options?.fatal ?? false;
  }
}

export function createContext(options: {
  dryRun: boolean;
  packaged?: boolean;
  io: SetupIO;
  repoRoot: string;
}): WizardContext {
  const homeDir = os.homedir();
  const hermesRoot = resolveHermesRoot();
  const hermesAgentDir = path.join(hermesRoot, "hermes-agent");
  const profileDir = path.join(hermesRoot, "profiles", "jarvis");

  return {
    dryRun: options.dryRun,
    packaged: options.packaged ?? false,
    io: options.io,
    homeDir,
    repoRoot: options.repoRoot,
    hermesRoot,
    hermesAgentDir,
    profileDir,
    state: {
      configuredChannels: {},
      modelConfigured: false,
      slackConfigured: false,
    },
    summary: [],
  };
}

export function profilePath(ctx: WizardContext, ...parts: string[]): string {
  return path.join(ctx.profileDir, ...parts);
}
