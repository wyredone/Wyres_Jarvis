import path from "node:path";
import { WizardError, type StepOutcome, type WizardContext } from "../context.js";
import { copyDirectoryContents, copyFileIfMissing, ensureDir, pathExists } from "../fs-utils.js";
import { hermesExecutablePath, hermesVenvExecutablePath, runCommand } from "../system.js";

interface ProfileOverrides {
  run?: typeof runCommand;
  exists?: (filePath: string) => Promise<boolean>;
}

export async function profile(
  ctx: WizardContext,
  overrides: ProfileOverrides = {},
): Promise<StepOutcome> {
  const notes: string[] = [];
  const jarvisAgentDir = path.join(ctx.repoRoot, "agents", "jarvis");
  const expectedHermesExecutable = hermesVenvExecutablePath(ctx);
  const run = overrides.run ?? runCommand;
  const exists = overrides.exists ?? pathExists;
  const markersPresent = await Promise.all(
    ["SOUL.md", "config.yaml"].map((name) => exists(path.join(ctx.profileDir, name))),
  );

  if (markersPresent.every(Boolean)) {
    return {
      status: "done",
      notes: [`Profile already installed at ${ctx.profileDir}; use \`hermes profile update\` to upgrade it.`],
    };
  }

  const partialProfileExists = await exists(ctx.profileDir);
  const installArgs = ["profile", "install", jarvisAgentDir, "--name", "jarvis", "--alias", "-y"];
  if (partialProfileExists) installArgs.push("--force");

  const install = await run(
    ctx,
    hermesExecutablePath(ctx),
    installArgs,
    { stream: true },
  );
  if (install.status !== 0) {
    throw new WizardError(
      "The JARVIS Hermes profile did not install.",
      `Confirm ${expectedHermesExecutable} exists, then rerun jarvis-setup.`,
    );
  }
  notes.push(
    partialProfileExists
      ? `Overwrote the partial profile directory at ${ctx.profileDir} with the jarvis Hermes profile.`
      : "Installed the jarvis Hermes profile from agents/jarvis.",
  );

  const knowledgeCount = await copyDirectoryContents(
    ctx,
    path.join(jarvisAgentDir, "knowledge"),
    path.join(ctx.profileDir, "knowledge"),
  );
  notes.push(`Copied ${knowledgeCount} Jarvis knowledge item${knowledgeCount === 1 ? "" : "s"} into the profile.`);

  const copiedOperations = await copyFileIfMissing(
    ctx,
    path.join(jarvisAgentDir, "operations.md"),
    path.join(ctx.profileDir, "operations.md"),
  );
  if (copiedOperations) notes.push("Seeded operations.md in the profile.");

  await ensureDir(ctx, path.join(ctx.profileDir, "workspace", "briefs"));
  await ensureDir(ctx, path.join(ctx.profileDir, "workspace", "reports"));
  await ensureDir(ctx, path.join(ctx.profileDir, "skills"));
  await ensureDir(ctx, path.join(ctx.profileDir, "cron"));
  await ensureDir(ctx, path.join(ctx.profileDir, "knowledge"));
  notes.push("Created workspace/briefs, workspace/reports, skills, cron, and knowledge directories.");

  return { status: "done", notes };
}

export async function skipProfile(ctx: WizardContext): Promise<StepOutcome> {
  return {
    status: "skipped",
    notes: [`Profile install was skipped; role composition assumes ${ctx.profileDir} already exists.`],
  };
}
