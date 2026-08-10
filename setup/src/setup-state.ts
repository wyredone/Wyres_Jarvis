import fs from "node:fs/promises";
import path from "node:path";
import { pathExists, readJsonIfExists } from "./fs-utils.js";
import type { StepStatus, WizardContext } from "./context.js";

export const SETUP_STATE_VERSION = 1;

export interface SetupProgress {
  version: number;
  steps: Record<string, StepStatus>;
  /** True once a full run reached the end without a failed step. */
  completed: boolean;
}

export function setupStateFilePath(profileDir: string): string {
  return path.join(profileDir, "setup-state.json");
}

export function setupStatePath(ctx: WizardContext): string {
  return setupStateFilePath(ctx.profileDir);
}

/** Undefined when no readable state of this version exists, which reads as "never ran". */
export async function readSetupProgressAt(profileDir: string): Promise<SetupProgress | undefined> {
  try {
    const stored = await readJsonIfExists<Partial<SetupProgress> | undefined>(
      setupStateFilePath(profileDir),
      undefined,
    );
    if (stored === undefined) return undefined;
    if (stored.version !== SETUP_STATE_VERSION || typeof stored.steps !== "object" || stored.steps === null) {
      return undefined;
    }
    return {
      version: SETUP_STATE_VERSION,
      steps: { ...stored.steps },
      completed: stored.completed === true,
    };
  } catch {
    return undefined;
  }
}

export async function readSetupProgress(ctx: WizardContext): Promise<SetupProgress> {
  return (
    (await readSetupProgressAt(ctx.profileDir)) ?? {
      version: SETUP_STATE_VERSION,
      steps: {},
      completed: false,
    }
  );
}

/**
 * No write happens before `hermes profile install` has created the profile
 * directory: Hermes treats ANY existing target dir as an existing profile and
 * refuses to install over it without --force, so pre-creating the dir here
 * would break every fresh install at the profile step. The write is atomic
 * (temp + rename), preventing a truncated file from becoming
 * indistinguishable from "setup never ran".
 */
export async function writeSetupProgress(ctx: WizardContext, progress: SetupProgress): Promise<void> {
  if (ctx.dryRun) return;
  if (!(await pathExists(ctx.profileDir))) return;
  const target = setupStatePath(ctx);
  const tmpPath = `${target}.tmp`;
  await fs.writeFile(tmpPath, `${JSON.stringify(progress, null, 2)}\n`, "utf8");
  await fs.rename(tmpPath, target);
}
