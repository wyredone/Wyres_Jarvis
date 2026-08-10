import crypto from "node:crypto";
import path from "node:path";
import { type StepOutcome, type WizardContext } from "../context.js";
import { readEnvFile, upsertEnv } from "../env-file.js";

export async function apiServer(ctx: WizardContext): Promise<StepOutcome> {
  const envPath = path.join(ctx.profileDir, ".env");
  const env = await readEnvFile(envPath);
  const notes: string[] = [];

  if (env.API_SERVER_KEY !== undefined && env.API_SERVER_KEY !== "") {
    await upsertEnv(ctx, envPath, { API_SERVER_ENABLED: "true", API_SERVER_KEY: env.API_SERVER_KEY }, {
      secretKeys: ["API_SERVER_KEY"],
    });
    notes.push("API server enabled; existing API_SERVER_KEY retained.");
  } else {
    const key = ctx.dryRun ? "<generated-api-server-key>" : crypto.randomBytes(32).toString("base64url");
    await upsertEnv(ctx, envPath, { API_SERVER_ENABLED: "true", API_SERVER_KEY: key }, {
      secretKeys: ["API_SERVER_KEY"],
    });
    if (ctx.dryRun) {
      notes.push("[dry-run] would generate an API_SERVER_KEY for the HUD settings pane.");
    } else {
      ctx.state.apiServerKeyGenerated = key;
      notes.push(`API server enabled. HUD API key: ${key}`);
    }
  }

  return { status: "done", notes };
}

export async function skipApiServer(): Promise<StepOutcome> {
  return {
    status: "skipped",
    notes: ["API server setup skipped; the HUD will need API_SERVER_ENABLED and API_SERVER_KEY later."],
  };
}

