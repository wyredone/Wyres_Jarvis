import { WizardError, type StepOutcome, type WizardContext } from "../context.js";
import { commandExists, platformLabel, runCommand, type CommandResult } from "../system.js";

interface PreflightOverrides {
  platform?: NodeJS.Platform;
  commandAvailable?: (command: string) => boolean;
  run?: (ctx: WizardContext, command: string, args: string[]) => Promise<CommandResult>;
}

export async function preflight(
  ctx: WizardContext,
  overrides: PreflightOverrides = {},
): Promise<StepOutcome> {
  const platform = overrides.platform ?? process.platform;
  const commandAvailable = overrides.commandAvailable
    ?? ((command: string) => commandExists(ctx, command, { platform }));
  const run = overrides.run
    ?? ((runCtx: WizardContext, command: string, args: string[]) => runCommand(runCtx, command, args, { stream: false }));
  if (ctx.dryRun) {
    return {
      status: "done",
      notes: [
        platform === "win32"
          ? `[dry-run] would check OS, Node ${process.version}, and PowerShell; the Hermes installer supplies its own PortableGit.`
          : `[dry-run] would check OS, Node ${process.version}, run git --version, check curl, and inspect optional Homebrew.`,
      ],
    };
  }

  const notes: string[] = [];
  notes.push(`OS: ${platformLabel()}.`);

  const major = Number.parseInt(process.versions.node.split(".")[0] ?? "0", 10);
  if (major < 22) {
    throw new WizardError(
      `Node ${process.version} is too old.`,
      "Install Node 22 or newer, then rerun jarvis-setup.",
      { fatal: true },
    );
  }
  notes.push(`Node ${process.version} meets the >=22 requirement.`);

  if (platform === "win32") {
    const powershell = ["powershell.exe", "pwsh"].find(commandAvailable);
    if (powershell === undefined) {
      throw new WizardError(
        "PowerShell was not found.",
        "Enable Windows PowerShell or install PowerShell 7, then rerun JARVIS setup.",
        { fatal: true },
      );
    }
    notes.push(`${powershell} is available; the Hermes installer will provision PortableGit and its own download tools.`);
    return { status: "done", notes };
  }

  const missingRequired = ["git", "curl"].filter((command) => !commandAvailable(command));
  if (missingRequired.length > 0) {
    throw new WizardError(
      `Missing required command${missingRequired.length === 1 ? "" : "s"}: ${missingRequired.join(", ")}.`,
      "Install the missing command, then rerun jarvis-setup.",
      { fatal: true },
    );
  }
  const gitVersion = await run(ctx, "git", ["--version"]);
  if (gitVersion.status !== 0) {
    throw new WizardError(
      "git was found, but it could not run.",
      platform === "darwin"
        ? "macOS just showed an 'install developer tools' dialog — click Install, wait for it to finish, then rerun JARVIS setup."
        : "Finish installing or repairing git, confirm git --version works, then rerun JARVIS setup.",
      { fatal: true },
    );
  }
  notes.push(`${gitVersion.stdout.trim() || "git --version succeeded"}; curl is present.`);

  if (platform === "darwin" && !commandAvailable("brew")) {
    notes.push("Homebrew is not present; voice setup may need manual PortAudio installation.");
  } else if (platform === "darwin") {
    notes.push("Homebrew is present for optional voice dependencies.");
  }

  if (!["darwin", "linux"].includes(platform)) {
    notes.push("This OS is not one of the usual Hermes targets; continuing, but service setup may need manual work.");
  }

  return { status: "done", notes };
}

export async function skipPreflight(
  _ctx?: WizardContext,
  platform: NodeJS.Platform = process.platform,
): Promise<StepOutcome> {
  return {
    status: "skipped",
    notes: [
      platform === "win32"
        ? "Preflight checks skipped; Node and PowerShell are assumed present."
        : "Preflight checks skipped; Node, git, and curl are assumed present.",
    ],
  };
}
