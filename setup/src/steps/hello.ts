import path from "node:path";
import { type StepOutcome, type WizardContext } from "../context.js";
import { readEnvFile } from "../env-file.js";
import { slackApi } from "../slack-api.js";
import { officeGreeting } from "../ui.js";

export async function hello(ctx: WizardContext): Promise<StepOutcome> {
  const notes: string[] = [];
  const env = await readEnvFile(path.join(ctx.profileDir, ".env"));
  const botToken = env.SLACK_BOT_TOKEN;
  const homeChannel = env.SLACK_HOME_CHANNEL ?? ctx.state.slackHomeChannelId;
  const greeting = officeGreeting();

  if (ctx.dryRun) {
    notes.push(`[dry-run] would ${botToken !== undefined && homeChannel !== undefined ? "post the greeting to #jarvis-office" : "print the greeting in the terminal"}.`);
    notes.push(greeting);
    return { status: "done", notes };
  }

  if (botToken !== undefined && homeChannel !== undefined) {
    const response = await slackApi("chat.postMessage", botToken, {
      channel: homeChannel,
      text: greeting,
    });
    if (response.ok) {
      notes.push("Greeting posted to #jarvis-office.");
    } else {
      notes.push(`Slack greeting was not posted: ${response.error ?? "unknown_error"}.`);
      notes.push(greeting);
    }
  } else {
    notes.push(greeting);
  }

  return { status: "done", notes };
}

export async function skipHello(): Promise<StepOutcome> {
  return {
    status: "skipped",
    notes: ["Greeting skipped."],
  };
}

