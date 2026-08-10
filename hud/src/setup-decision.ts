import { promises as fs } from "node:fs";
import path from "node:path";
import type { SetupProgress } from "@jarvis/setup/engine";

/**
 * Files only a successful `hermes profile install` leaves in the profile
 * directory. Everything else the wizard touches early — .env, operations.md,
 * knowledge/, skills/, cron/, demo/ — is also written by steps that run *after*
 * a failed profile install, so none of them prove setup ever finished.
 */
const INSTALLED_PROFILE_MARKERS = ["SOUL.md", "config.yaml"];

export interface SetupDecisionInput {
  forced: boolean;
  packagedContentMissing: boolean;
  profileDir: string;
  readProgress: (profileDir: string) => Promise<SetupProgress | undefined>;
  exists: (filePath: string) => Promise<boolean>;
}

export async function shouldRunSetupFor(input: SetupDecisionInput): Promise<boolean> {
  if (input.packagedContentMissing) return false;
  if (input.forced) return true;

  const progress = await input.readProgress(input.profileDir);
  if (progress !== undefined) return !progress.completed;

  // No readable state file: either an install that predates it (pre-v1.3.0) or a
  // modern run that died — or corrupted its state — mid-wizard. Boot the
  // dashboard only for a profile Hermes actually installed *and* keyed.
  return !(await installedProfileLooksComplete(input));
}

async function installedProfileLooksComplete(input: SetupDecisionInput): Promise<boolean> {
  const required = [".env", ...INSTALLED_PROFILE_MARKERS];
  const present = await Promise.all(
    required.map((name) => input.exists(path.join(input.profileDir, name))),
  );
  return present.every(Boolean);
}

export async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}
