import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { WizardError, type StepOutcome, type WizardContext } from "../context.js";
import { pathExists } from "../fs-utils.js";
import {
  bundledUvPath,
  commandExists,
  confirmManualRun,
  formatCommand,
  handoffHermesEnvironment,
  hermesExecutablePath,
  managedGitPath,
  runCommand,
  type CommandResult,
} from "../system.js";
import { validateExternalUrl } from "../security.js";
import { warn } from "../ui.js";

export const HERMES_VERSION = "v2026.7.1";
export const WINDOWS_INSTALLER_URL = `https://raw.githubusercontent.com/NousResearch/hermes-agent/${HERMES_VERSION}/scripts/install.ps1`;
export const UNIX_INSTALLER_URL = `https://raw.githubusercontent.com/NousResearch/hermes-agent/${HERMES_VERSION}/scripts/install.sh`;

interface HermesOverrides {
  platform?: NodeJS.Platform;
  commandAvailable?: (command: string) => boolean;
}

type HermesRunner = typeof runCommand;

export async function hermes(
  ctx: WizardContext,
  overrides: HermesOverrides = {},
): Promise<StepOutcome> {
  const platform = overrides.platform ?? process.platform;
  const commandAvailable = overrides.commandAvailable
    ?? ((command: string) => commandExists(ctx, command, { platform }));
  const notes: string[] = [];
  const agentDirExists = await pathExists(ctx.hermesAgentDir);
  const hermesInstalled = ctx.dryRun ? agentDirExists : commandAvailable(hermesExecutablePath(ctx, platform));

  if (agentDirExists || hermesInstalled) {
    notes.push("Hermes is already installed.");
  } else {
    const powershell = ["powershell.exe", "pwsh"].find(commandAvailable) ?? "powershell.exe";
    const install = await installHermesFromPinnedScript(ctx, platform, powershell);
    const manualDisplay = platform === "win32"
      ? `${powershell} -NoProfile -ExecutionPolicy Bypass -File <downloaded install.ps1> -Tag ${HERMES_VERSION} -NonInteractive`
      : `bash <downloaded install.sh> --branch ${HERMES_VERSION} --non-interactive`;
    if (install.status !== 0) {
      if (!(await confirmManualRun(ctx, manualDisplay))) {
        throw new WizardError(
          "Hermes installer did not complete.",
          "Check network access and rerun jarvis-setup; the official installer is safe to rerun.",
        );
      }
      notes.push("Hermes was installed in a terminal, as you confirmed.");
    } else {
      notes.push(
        platform === "win32"
          ? `Hermes ${HERMES_VERSION} installed from the official Windows installer.`
          : "Hermes installed from the official installer.",
      );
    }
  }

  if (!ctx.dryRun) handoffHermesEnvironment(ctx, { platform });

  const pinNotes = await pinHermes(ctx, platform);
  notes.push(...pinNotes);

  return { status: "done", notes };
}

export function windowsInstallerInvocation(
  ctx: WizardContext,
  installerPath: string,
  powershell = "powershell.exe",
): { command: string; args: string[]; display: string } {
  const args = [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    installerPath,
    "-Tag",
    HERMES_VERSION,
    "-NonInteractive",
    "-HermesHome",
    ctx.hermesRoot,
    "-InstallDir",
    ctx.hermesAgentDir,
  ];
  return { command: powershell, args, display: formatCommand(powershell, args) };
}

async function installHermesFromPinnedScript(
  ctx: WizardContext,
  platform: NodeJS.Platform,
  powershell: string,
): Promise<CommandResult> {
  const installerUrl = platform === "win32" ? WINDOWS_INSTALLER_URL : UNIX_INSTALLER_URL;
  validateExternalUrl(installerUrl);

  if (ctx.dryRun) {
    const placeholder = platform === "win32" ? "<downloaded install.ps1>" : "<downloaded install.sh>";
    return platform === "win32"
      ? runCommand(ctx, powershell, windowsInstallerInvocation(ctx, placeholder, powershell).args, { stream: true })
      : runCommand(ctx, "bash", [placeholder, "--branch", HERMES_VERSION, "--non-interactive"], { stream: true });
  }

  const response = await fetch(installerUrl, { redirect: "follow" });
  if (!response.ok) {
    return {
      status: 1,
      stdout: "",
      stderr: `Pinned Hermes installer download failed with HTTP ${response.status}.`,
    };
  }
  validateExternalUrl(response.url);

  const body = await response.text();
  if (body.length === 0 || body.length > 2_000_000) {
    return { status: 1, stdout: "", stderr: "Pinned Hermes installer response had an unexpected size." };
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "jarvis-hermes-installer-"));
  const installerPath = path.join(tempDir, platform === "win32" ? "install.ps1" : "install.sh");
  try {
    await fs.writeFile(installerPath, body, { encoding: "utf8", mode: 0o700 });
    if (platform === "win32") {
      const invocation = windowsInstallerInvocation(ctx, installerPath, powershell);
      return runCommand(ctx, invocation.command, invocation.args, { stream: true });
    }
    return runCommand(
      ctx,
      "bash",
      [installerPath, "--branch", HERMES_VERSION, "--non-interactive"],
      { stream: true },
    );
  } finally {
    await fs.rm(tempDir, { force: true, recursive: true });
  }
}

export async function pinHermes(
  ctx: WizardContext,
  platform: NodeJS.Platform,
  run: HermesRunner = runCommand,
  exists: (filePath: string) => Promise<boolean> = pathExists,
): Promise<string[]> {
  const notes: string[] = [];
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const managedGit = managedGitPath(ctx, platform);
  const git = platform === "win32" && await exists(managedGit) ? managedGit : "git";
  if (ctx.dryRun) {
    await run(
      ctx,
      git,
      ["-C", ctx.hermesAgentDir, "fetch", "--tags", "--depth", "1", "origin", "tag", HERMES_VERSION],
      { stream: false },
    );
    await run(ctx, git, ["-C", ctx.hermesAgentDir, "checkout", HERMES_VERSION], {
      stream: false,
    });
    notes.push(`[dry-run] would best-effort pin Hermes to ${HERMES_VERSION}.`);
    return notes;
  }

  if (!(await exists(ctx.hermesAgentDir))) {
    notes.push("Hermes agent directory was not found after install; pinning skipped.");
    return notes;
  }

  if (!(await exists(pathApi.join(ctx.hermesAgentDir, ".git")))) {
    notes.push("Hermes agent directory is not a git checkout; pinning skipped.");
    return notes;
  }

  await run(
    ctx,
    git,
    ["-C", ctx.hermesAgentDir, "fetch", "--tags", "--depth", "1", "origin", "tag", HERMES_VERSION],
    { stream: false },
  );

  const checkout = await run(
    ctx,
    git,
    ["-C", ctx.hermesAgentDir, "checkout", HERMES_VERSION],
    { stream: false },
  );
  if (checkout.status !== 0) {
    const warning = `WARNING: Hermes pin to ${HERMES_VERSION} failed. The installed version is still active; do not assume this buyer is on the supported pin.`;
    warn(ctx, warning);
    notes.push(warning);
    return notes;
  }

  notes.push(`Hermes pinned to ${HERMES_VERSION}.`);

  const uvPath = bundledUvPath(ctx, platform);
  const venvPath = pathApi.join(ctx.hermesAgentDir, "venv");
  if ((await exists(uvPath)) && (await exists(pathApi.join(ctx.hermesAgentDir, "pyproject.toml")))) {
    const sync = await run(ctx, uvPath, ["sync", "--extra", "all", "--locked", "--inexact"], {
      cwd: ctx.hermesAgentDir,
      env: { VIRTUAL_ENV: venvPath, UV_PROJECT_ENVIRONMENT: venvPath },
      stream: true,
    });
    if (sync.status === 0) {
      notes.push("Hermes virtual environment synced after pin.");
    } else {
      notes.push("Hermes virtual environment sync did not complete; continue only if hermes commands work.");
    }
  } else {
    notes.push("Hermes virtual environment sync was not needed.");
  }

  return notes;
}

export async function skipHermes(): Promise<StepOutcome> {
  return {
    status: "skipped",
    notes: ["Hermes install was skipped; profile steps need an existing hermes command."],
  };
}
