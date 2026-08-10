import path from "node:path";
import { readEnvFile } from "@jarvis/setup/engine";

export type PairingTrigger = "launch" | "setup-complete";

/**
 * Decides whether the HUD should adopt the gateway key found in the profile .env.
 * "setup-complete" means a GUI wizard run just SUCCEEDED, so the .env is the
 * source of truth and any differing key is adopted. "launch" covers a normal app
 * start and the boot-anyway path after a failed run: only self-heal an unpaired
 * HUD (an empty key) and never clobber a key the user typed into the settings
 * pane.
 */
export function apiKeyToAdopt(
  currentKey: string,
  envKey: string | undefined,
  trigger: PairingTrigger,
): string | undefined {
  if (envKey === undefined || envKey === "") return undefined;
  if (envKey === currentKey) return undefined;
  if (trigger === "launch" && currentKey !== "") return undefined;
  return envKey;
}

export async function readProfileApiServerKey(profileDir: string): Promise<string | undefined> {
  try {
    const env = await readEnvFile(path.join(profileDir, ".env"));
    const key = env.API_SERVER_KEY;
    return key === undefined || key === "" ? undefined : key;
  } catch {
    return undefined;
  }
}
