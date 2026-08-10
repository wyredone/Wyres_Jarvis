import path from "node:path";
import { type StepOutcome, type WizardContext } from "../context.js";
import { readEnvFile, upsertEnv } from "../env-file.js";
import { readTextIfExists, writeTextIfChanged } from "../fs-utils.js";
import { listSlackChannels, slackApi } from "../slack-api.js";
import { openUrl } from "../system.js";
import { confirm, note, promptSecret, promptText, warn } from "../ui.js";

const CHANNELS = ["jarvis-office", "support", "dev", "ads", "research", "content", "approvals"];

const ROLE_CHANNELS: Record<string, string> = {
  Jarvis: "jarvis-office",
  Sarah: "support",
  Tom: "dev",
  Bobby: "ads",
  Scout: "research",
  Ava: "content",
};

export async function slack(ctx: WizardContext): Promise<StepOutcome> {
  const notes: string[] = [];
  warn(ctx, "Slack is optional, but skipping it removes the phone brief and remote approvals.");
  const configure = await confirm(ctx, "Configure Slack now?", false);
  if (!configure) {
    notes.push(SLACK_SKIP_NOTE);
    return { status: "skipped", notes };
  }

  printWalkthrough(ctx);
  await openUrl(ctx, "https://api.slack.com/apps");

  const botToken = (await promptSecret(ctx, "Slack bot token xoxb-")).trim();
  const appToken = (await promptSecret(ctx, "Slack app token xapp-")).trim();
  const memberId = (await promptText(ctx, "Your Slack member ID", "")).trim();

  if (botToken === "" || appToken === "" || memberId === "") {
    notes.push(SLACK_SKIP_NOTE);
    return { status: "skipped", notes };
  }

  await upsertEnv(
    ctx,
    path.join(ctx.profileDir, ".env"),
    {
      SLACK_APP_TOKEN: appToken,
      SLACK_ALLOWED_USERS: memberId,
      SLACK_BOT_TOKEN: botToken,
      SLACK_OWNER_MEMBER_ID: memberId,
    },
    { secretKeys: ["SLACK_APP_TOKEN", "SLACK_BOT_TOKEN"] },
  );
  notes.push("Slack tokens and owner member ID stored in the profile .env.");

  if (ctx.dryRun) {
    notes.push("[dry-run] would validate Slack auth, create office channels, and write channel IDs into knowledge/org.md.");
    return { status: "done", notes };
  }

  const auth = await slackApi("auth.test", botToken);
  if (auth.ok) {
    notes.push("Slack bot token validated with auth.test.");
  } else {
    notes.push(`Slack auth.test returned ${auth.error ?? "unknown_error"}; continue after checking the bot token.`);
  }

  const createdIds: Record<string, string> = {};
  let printedScopeHint = false;
  for (const channel of CHANNELS) {
    const response = await slackApi("conversations.create", botToken, {
      name: channel,
      is_private: "false",
    });
    if (response.ok && response.channel?.id !== undefined) {
      createdIds[channel] = response.channel.id;
      notes.push(`#${channel} created.`);
      continue;
    }
    if (response.error === "name_taken") {
      notes.push(`#${channel} already exists.`);
      continue;
    }
    if (response.error === "missing_scope") {
      if (!printedScopeHint) {
        notes.push(slackScopeHint(response.needed));
        printedScopeHint = true;
      }
      continue;
    }
    notes.push(`#${channel} was not created: ${response.error ?? "unknown_error"}.`);
  }

  const existingIds = await listSlackChannels(botToken);
  const channelIds = { ...existingIds, ...createdIds };
  ctx.state.configuredChannels = channelIds;

  const orgPath = path.join(ctx.profileDir, "knowledge", "org.md");
  const orgText = (await readTextIfExists(orgPath)) ?? (await readTextIfExists(path.join(ctx.repoRoot, "agents", "jarvis", "knowledge", "org.md"))) ?? "";
  const updatedOrg = updateOrgChannels(orgText, channelIds);
  await writeTextIfChanged(ctx, orgPath, updatedOrg, "Slack channel map");
  notes.push("knowledge/org.md channel table updated.");

  const homeChannel = channelIds["jarvis-office"];
  if (homeChannel !== undefined) {
    await upsertEnv(ctx, path.join(ctx.profileDir, ".env"), { SLACK_HOME_CHANNEL: homeChannel });
    ctx.state.slackConfigured = true;
    ctx.state.slackHomeChannelId = homeChannel;
    notes.push("SLACK_HOME_CHANNEL set to the #jarvis-office channel ID.");
  } else {
    notes.push("SLACK_HOME_CHANNEL was not set because #jarvis-office could not be resolved.");
  }

  return { status: "done", notes };
}

export function updateOrgChannels(orgText: string, channelIds: Record<string, string>): string {
  const lines = orgText.split(/\r?\n/).map((line) => {
    if (!line.startsWith("|")) return line;
    const cells = line.split("|").map((cell) => cell.trim());
    const role = cells[1];
    if (role === undefined || ROLE_CHANNELS[role] === undefined) return line;
    const channelId = channelIds[ROLE_CHANNELS[role]];
    if (channelId === undefined) return line;
    cells[3] = channelId;
    return `| ${cells[1]} | ${cells[2]} | ${cells[3]} | ${cells[4]} | ${cells[5]} |`;
  });

  const approvalsId = channelIds.approvals;
  let text = lines.join("\n").trimEnd();
  if (approvalsId !== undefined) {
    text = text.replace(
      /Approvals mirror: #approvals(?: \([^)]+\))?\./,
      `Approvals mirror: #approvals (${approvalsId}).`,
    );
  }
  return `${text}\n`;
}

export async function skipSlack(): Promise<StepOutcome> {
  return {
    status: "skipped",
    notes: [SLACK_SKIP_NOTE],
  };
}

const SLACK_SKIP_NOTE = "Slack skipped; no phone brief or remote approvals until playbooks/slack.md is completed.";

function printWalkthrough(ctx: WizardContext): void {
  note(ctx, "Slack walkthrough from playbooks/slack.md:");
  note(ctx, "1. Open https://api.slack.com/apps and create an app from a manifest.");
  note(ctx, `2. Paste the contents of ${path.join(ctx.repoRoot, "slack", "jarvis-manifest.json")}.`);
  note(ctx, "3. Generate an app-level token with connections:write.");
  note(ctx, "4. Install the app to the workspace and copy the xoxb bot token.");
  note(ctx, "5. Copy your Slack member ID from your profile menu.");
  note(ctx, "6. Paste xoxb, xapp, and member ID here; setup will create the office channels.");
}

function slackScopeHint(needed?: string): string {
  return `Slack is missing scope ${needed ?? "channels:manage or channels:read"}; add the scopes from playbooks/slack.md, reinstall the app, and rerun this step.`;
}

export async function loadSlackStateFromEnv(ctx: WizardContext): Promise<void> {
  const env = await readEnvFile(path.join(ctx.profileDir, ".env"));
  if (env.SLACK_BOT_TOKEN !== undefined && env.SLACK_HOME_CHANNEL !== undefined) {
    ctx.state.slackConfigured = true;
    ctx.state.slackHomeChannelId = env.SLACK_HOME_CHANNEL;
  }
}
