import path from "node:path";
import { type StepOutcome, type WizardContext } from "../context.js";
import { readEnvFile } from "../env-file.js";
import { hermesRootPointerPath } from "../hermes-root-pointer.js";
import { isPlatformDefaultHermesRoot } from "../hermes-root.js";

export async function summary(ctx: WizardContext): Promise<StepOutcome> {
  const rows = ctx.summary.map((step) => {
    const notes = step.notes.join(" ").replace(/\|/g, "/");
    return `| ${step.title} | ${step.status} | ${notes} |`;
  });
  ctx.io.block("Setup Summary", ["| Step | Result | Notes |", "|---|---|---|", ...rows]);
  const hermesPaths = [`Hermes root: ${ctx.hermesRoot}`];
  if (!isPlatformDefaultHermesRoot(ctx.hermesRoot, process.env, { homeDir: ctx.homeDir })) {
    hermesPaths.push(`Hermes root pointer: ${hermesRootPointerPath(process.env, { homeDir: ctx.homeDir })}`);
  }
  ctx.io.block("Hermes Paths", hermesPaths);
  const options = { apiServerConfigured: await apiServerConfigured(ctx) };
  ctx.io.block("Next Actions", nextActions(ctx, options).map((action) => `- ${action}`));

  return {
    status: "done",
    notes: ["Printed setup summary and next actions."],
  };
}

/**
 * The API Server step can be skipped (and a dry run writes nothing), so the
 * HUD's automatic pairing must only be promised when the .env actually holds a
 * key to adopt.
 */
async function apiServerConfigured(ctx: WizardContext): Promise<boolean> {
  if (ctx.dryRun) return false;
  const env = await readEnvFile(path.join(ctx.profileDir, ".env"));
  return env.API_SERVER_ENABLED === "true" && env.API_SERVER_KEY !== undefined && env.API_SERVER_KEY !== "";
}

export function nextActions(ctx: WizardContext, options: { apiServerConfigured: boolean }): string[] {
  const actions: string[] = [
    "Open the HUD from the repository root: pnpm run hud",
    "Use terminal chat any time: hermes -p jarvis chat -q \"hello\"",
  ];

  if (ctx.io.inheritsStdio) {
    if (ctx.state.apiServerKeyGenerated !== undefined) {
      actions.push("Paste the API_SERVER_KEY shown above into the HUD settings pane.");
    } else {
      actions.push(`For HUD pairing, read API_SERVER_KEY from ${path.join(ctx.profileDir, ".env")}.`);
    }
  } else if (options.apiServerConfigured) {
    actions.push("HUD pairing is automatic — the gateway key is applied for you, nothing to paste.");
  } else {
    actions.push(
      `Chat needs the API server: rerun setup and run its API Server step, or set API_SERVER_ENABLED=true and API_SERVER_KEY in ${path.join(ctx.profileDir, ".env")}.`,
    );
  }

  if (ctx.state.slackConfigured) {
    actions.push("DM the Slack bot, then watch #jarvis-office for the office greeting and morning brief.");
  } else {
    actions.push("Connect Slack when ready: playbooks/slack.md");
  }

  if (!ctx.state.modelConfigured) {
    actions.push("Mint an AI provider key and rerun this wizard or follow playbooks/models.md.");
  }

  actions.push("For revenue, ads, content, and support keys, use playbooks/stripe.md, playbooks/revenuecat.md, playbooks/meta-ads.md, playbooks/postiz.md, and playbooks/email.md.");

  return actions;
}

export async function skipSummary(): Promise<StepOutcome> {
  return {
    status: "skipped",
    notes: ["Summary skipped."],
  };
}
