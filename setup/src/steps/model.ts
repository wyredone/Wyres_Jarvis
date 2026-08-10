import path from "node:path";
import { WizardError, type StepOutcome, type WizardContext } from "../context.js";
import { readEnvFile, removeEnv, upsertEnv } from "../env-file.js";
import { redactSecrets } from "../redact.js";
import type { SecretPromptGuide } from "../io.js";
import { confirm, promptSecret, select, warn } from "../ui.js";
import { hermesExecutablePath, runCommand } from "../system.js";

type ProviderKey = "anthropic" | "openrouter" | "openai";

const PROVIDERS: Record<ProviderKey, {
  label: string;
  envKey: string;
  model: string;
}> = {
  anthropic: {
    label: "Anthropic",
    envKey: "ANTHROPIC_API_KEY",
    model: "anthropic/claude-sonnet-5",
  },
  openrouter: {
    label: "OpenRouter",
    envKey: "OPENROUTER_API_KEY",
    model: "openrouter/anthropic/claude-sonnet-5",
  },
  openai: {
    label: "OpenAI",
    envKey: "OPENAI_API_KEY",
    model: "openai/gpt-5.5",
  },
};

/**
 * Buyers who stall here overwhelmingly do not have a key yet — they have never
 * minted one. Shown on the hub page rather than a per-provider deep link so the
 * URL a customer reads is the URL they land on.
 */
const KEY_GUIDE: SecretPromptGuide = {
  text: "Don't have a key yet? 2-minute guide:",
  linkText: "jarvis-agent.tech/guides/api-keys",
  url: "https://jarvis-agent.tech/guides/api-keys",
};

interface ModelOverrides {
  run?: typeof runCommand;
}

export async function model(
  ctx: WizardContext,
  overrides: ModelOverrides = {},
): Promise<StepOutcome> {
  const notes: string[] = [];
  const envPath = path.join(ctx.profileDir, ".env");
  const env = await readEnvFile(envPath);
  const run = overrides.run ?? runCommand;
  const provider = await select<ProviderKey>(
    ctx,
    "Choose the model provider Jarvis should use.",
    [
      { key: "anthropic", hotkey: "1", label: "Anthropic", description: "default Claude lane" },
      { key: "openrouter", hotkey: "2", label: "OpenRouter", description: "one key for many models" },
      { key: "openai", hotkey: "3", label: "OpenAI", description: "use existing OpenAI billing" },
    ],
    "anthropic",
  );

  const selected = PROVIDERS[provider];
  ctx.state.providerChoice = provider;
  const existingKey = env[selected.envKey];
  const hasExistingKey = existingKey !== undefined && existingKey !== "";
  const hasOtherProviderKey = ctx.state.modelConfigured
    || Object.values(PROVIDERS).some(({ envKey }) => envKey !== selected.envKey && (env[envKey] ?? "").trim() !== "");
  const promptMessage = `${selected.label} API key${hasExistingKey ? " (a key is already saved - leave blank to keep it)" : ""}`;
  let key = (await promptSecret(ctx, promptMessage, KEY_GUIDE)).trim();
  // Dry-run answers every prompt with its default, which would make this
  // retry loop spin forever; a dry run falls through to the skipped outcome.
  while (key === "" && !hasExistingKey && !hasOtherProviderKey && !ctx.dryRun) {
    warn(ctx, "Jarvis cannot run without a provider key — every agent needs it to think.");
    const tryAgain = await confirm(ctx, `Enter the ${selected.label} API key now? Choose no to finish setup without one.`, true);
    if (!tryAgain) {
      notes.push(noProviderKeyNote(selected.envKey));
      return { status: "skipped", notes };
    }
    key = (await promptSecret(ctx, promptMessage, KEY_GUIDE)).trim();
  }

  if (key === "") {
    if (!hasExistingKey) {
      notes.push(hasOtherProviderKey
        ? "No new key entered; kept the existing provider key and configured model live."
        : noProviderKeyNote(selected.envKey));
      return { status: "skipped", notes };
    }
    await removeEnv(ctx, envPath, ["JARVIS_DEMO"]);
    notes.push(`Kept the existing ${selected.envKey}.`);
  } else {
    await upsertEnv(
      ctx,
      envPath,
      { [selected.envKey]: key },
      { secretKeys: [selected.envKey] },
    );
    await removeEnv(ctx, envPath, ["JARVIS_DEMO"]);
    notes.push(`${selected.envKey} stored in the profile .env.`);
  }

  const config = await run(
    ctx,
    hermesExecutablePath(ctx),
    ["-p", "jarvis", "config", "set", "model.default", selected.model],
    { stream: true },
  );
  if (config.status !== 0) {
    throw new WizardError(
      "Hermes did not accept the model.default setting.",
      `Run hermes -p jarvis config set model.default ${selected.model} after checking the profile.`,
    );
  }
  notes.push(`model.default set to ${selected.model}.`);

  while (true) {
    const verify = await run(ctx, hermesExecutablePath(ctx), ["-p", "jarvis", "chat", "-q", "Reply: ok"], {
      stream: false,
    });
    if (verify.status === 0) {
      const reply = (verify.stdout.trim() || verify.stderr.trim() || "ok").split(/\r?\n/).slice(-1)[0] ?? "ok";
      notes.push(`Hermes verification reply: ${reply}`);
      ctx.state.modelConfigured = true;
      return { status: "done", notes };
    }

    notes.push("Model verification failed; Jarvis is not marked as model-configured.");
    const excerpt = verificationFailureExcerpt(verify.stderr, verify.stdout);
    if (excerpt !== "") {
      notes.push(`Verification output excerpt: ${excerpt}`);
    }

    const retry = await confirm(ctx, "Retry model verification now? Choose no to skip it explicitly.", true);
    if (!retry) {
      notes.push("Model verification was explicitly skipped. Check the provider key, then rerun the wizard or the verification chat.");
      return { status: "skipped", notes };
    }
    notes.push("Retrying model verification.");
  }
}

export async function skipModel(ctx: WizardContext): Promise<StepOutcome> {
  const env = await readEnvFile(path.join(ctx.profileDir, ".env"));
  const hasProviderKey = ctx.state.modelConfigured
    || Object.values(PROVIDERS).some(({ envKey }) => (env[envKey] ?? "").trim() !== "");
  return {
    status: "skipped",
    notes: [hasProviderKey
      ? "Model setup skipped; kept the existing provider key or configured model live."
      : noProviderKeyNote("A model provider key")],
  };
}

function noProviderKeyNote(subject: string): string {
  return `${subject} was not provided, so Jarvis stays offline until one is added. Mint a key with your provider, then use RUN SETUP AGAIN in HUD settings (or rerun the wizard) to finish this step.`;
}

function verificationFailureExcerpt(stderr: string, stdout: string): string {
  return redactSecrets([stderr, stdout].join("\n").trim()).slice(0, 200);
}
