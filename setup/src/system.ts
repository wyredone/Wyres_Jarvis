import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { redactSecrets } from "./redact.js";
import { assertCommandInvocationAllowed, validateExternalUrl } from "./security.js";
import { confirm, note } from "./ui.js";
import type { WizardContext } from "./context.js";

export interface CommandResult {
  status: number;
  stdout: string;
  stderr: string;
}

interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  stream?: boolean;
}

export interface SystemOverrides {
  platform?: NodeJS.Platform;
  baseEnv?: NodeJS.ProcessEnv;
  homeDir?: string;
  execPath?: string;
}

interface CommandExistsOverrides extends SystemOverrides {
  probe?: (command: string, args: string[], env: NodeJS.ProcessEnv) => number | null;
}

export interface PreparedCommand {
  command: string;
  args: string[];
  windowsVerbatimArguments?: boolean;
}

interface PrepareCommandOverrides {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  resolveCommand?: (command: string) => string | undefined;
}

export async function runCommand(
  ctx: WizardContext,
  command: string,
  args: string[],
  options: RunOptions = {},
): Promise<CommandResult> {
  assertCommandInvocationAllowed(ctx, command, args);

  if (ctx.dryRun) {
    note(ctx, `[dry-run] would run ${formatCommand(command, args)}${options.cwd ? ` in ${options.cwd}` : ""}.`);
    return { status: 0, stdout: "", stderr: "" };
  }

  const streaming = options.stream !== false;
  const inherit = streaming && ctx.io.inheritsStdio;
  if (streaming && !inherit) {
    ctx.io.command(formatCommand(command, args));
  }

  return new Promise<CommandResult>((resolve) => {
    const env = spawnEnvironment(ctx, options.env);
    const prepared = prepareCommand(command, args, { env, cwd: options.cwd });
    const child = spawn(prepared.command, prepared.args, {
      cwd: options.cwd,
      env,
      stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"],
      windowsVerbatimArguments: prepared.windowsVerbatimArguments,
    });

    let stdout = "";
    let stderr = "";

    if (!inherit) {
      child.stdout?.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        if (streaming) ctx.io.commandOutput(redactSecrets(text), "stdout");
        else stdout += text;
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        if (streaming) ctx.io.commandOutput(redactSecrets(text), "stderr");
        else stderr += text;
      });
    }

    child.on("error", (error) => {
      resolve({ status: 127, stdout, stderr: error.message });
    });
    child.on("close", (code) => {
      resolve({ status: code ?? 1, stdout, stderr });
    });
  });
}

/**
 * Frontends without inherited stdio cannot answer a child process that wants a
 * terminal (sudo, prompts). Offer the exact command for the buyer to run instead.
 */
export async function confirmManualRun(ctx: WizardContext, display: string): Promise<boolean> {
  if (ctx.dryRun || ctx.io.inheritsStdio) return false;
  ctx.io.command(display);
  ctx.io.warn("That command may need a real terminal. Run it yourself in Terminal, then confirm below.");
  return confirm(ctx, "I ran it in a terminal and it succeeded. Continue?", false);
}

export function commandExists(
  ctx: WizardContext,
  command: string,
  overrides: CommandExistsOverrides = {},
): boolean {
  const platform = overrides.platform ?? process.platform;
  const env = spawnEnvironment(ctx, undefined, overrides);
  if (overrides.probe !== undefined) return overrides.probe(command, [], env) === 0;
  return platform === "win32"
    ? resolveWindowsCommand(command, env) !== undefined
    : resolvePosixCommand(command, env) !== undefined;
}

/**
 * A GUI-launched Electron app, and a shell opened right after the Hermes
 * installer runs, can both miss the directories hermes and brew live in.
 * Explicit option env entries still win.
 */
export function spawnEnvironment(
  ctx: WizardContext,
  env?: NodeJS.ProcessEnv,
  overrides: SystemOverrides = {},
): NodeJS.ProcessEnv {
  const platform = overrides.platform ?? process.platform;
  const merged = { ...(overrides.baseEnv ?? process.env), ...env };
  const result = {
    ...merged,
    HERMES_HOME: env?.HERMES_HOME ?? ctx.hermesRoot,
    // A PATH supplied for this command is intentional and wins over augmentation.
    PATH: env?.PATH ?? augmentedPath(ctx, merged, overrides),
  };
  if (platform === "win32") removeDuplicateWindowsEnvKeys(result, "PATH");
  return result;
}

export function augmentedPath(
  ctx: WizardContext,
  env: NodeJS.ProcessEnv = process.env,
  overrides: SystemOverrides = {},
): string {
  const platform = overrides.platform ?? process.platform;
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const delimiter = platform === "win32" ? path.win32.delimiter : path.posix.delimiter;
  const homeDir = overrides.homeDir ?? os.homedir();
  const execPath = overrides.execPath ?? process.execPath;
  const current = readEnvValue(env, "PATH", platform) ?? "";
  const entries = current.split(delimiter).filter((entry) => entry !== "");
  const candidates = platform === "win32"
    ? [
        pathApi.join(ctx.hermesAgentDir, "venv", "Scripts"),
        pathApi.join(ctx.hermesRoot, "bin"),
        pathApi.join(ctx.hermesRoot, "git", "cmd"),
        pathApi.join(ctx.hermesRoot, "git", "bin"),
        pathApi.join(ctx.hermesRoot, "git", "usr", "bin"),
        pathApi.join(ctx.hermesRoot, "node"),
        pathApi.dirname(execPath),
        env.PNPM_HOME,
      ]
    : [
        pathApi.join(ctx.hermesAgentDir, "venv", "bin"),
        pathApi.join(ctx.hermesRoot, "bin"),
        // Where a version manager or corepack keeps pnpm next to this runtime.
        pathApi.dirname(execPath),
        env.PNPM_HOME,
        pathApi.join(homeDir, ".local", "bin"),
        "/opt/homebrew/bin",
        "/usr/local/bin",
      ];
  const seen = new Set<string>();
  return [...candidates, ...entries]
    .filter((entry): entry is string => entry !== undefined && entry !== "")
    .filter((entry) => {
      const key = platform === "win32" ? entry.toLowerCase() : entry;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .join(delimiter);
}

export function handoffHermesEnvironment(
  ctx: WizardContext,
  overrides: SystemOverrides & { targetEnv?: NodeJS.ProcessEnv } = {},
): void {
  const targetEnv = overrides.targetEnv ?? process.env;
  targetEnv.HERMES_HOME = ctx.hermesRoot;
  targetEnv.PATH = augmentedPath(ctx, targetEnv, { ...overrides, baseEnv: targetEnv });
  if ((overrides.platform ?? process.platform) === "win32") {
    removeDuplicateWindowsEnvKeys(targetEnv, "PATH");
  }
}

export async function openUrl(ctx: WizardContext, url: string): Promise<void> {
  const safeUrl = validateExternalUrl(url).toString();
  if (ctx.dryRun) {
    note(ctx, `[dry-run] would open ${safeUrl}.`);
    return;
  }

  const opener =
    process.platform === "darwin"
      ? { command: "open", args: [safeUrl] }
      : process.platform === "win32"
        ? { command: "rundll32.exe", args: ["url.dll,FileProtocolHandler", safeUrl] }
        : { command: "xdg-open", args: [safeUrl] };
  await runCommand(ctx, opener.command, opener.args, { stream: false });
}

export function formatCommand(command: string, args: string[]): string {
  return [command, ...args].map(shellQuote).join(" ");
}

export function shellQuote(value: string): string {
  if (/^[A-Za-z0-9_./:@%+=,-]+$/.test(value)) return value;
  return `'${value.replaceAll("'", "'\\''")}'`;
}

export function platformLabel(): string {
  return `${os.type()} ${os.release()} ${os.arch()}`;
}

export function bundledUvPath(
  ctx: WizardContext,
  platform: NodeJS.Platform = process.platform,
): string {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  return pathApi.join(ctx.hermesRoot, "bin", platform === "win32" ? "uv.exe" : "uv");
}

export function venvPythonPath(
  ctx: WizardContext,
  platform: NodeJS.Platform = process.platform,
): string {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  return platform === "win32"
    ? pathApi.join(ctx.hermesAgentDir, "venv", "Scripts", "python.exe")
    : pathApi.join(ctx.hermesAgentDir, "venv", "bin", "python");
}

export function hermesExecutablePath(
  ctx: WizardContext,
  platform: NodeJS.Platform = process.platform,
): string {
  const resolved = hermesVenvExecutablePath(ctx, platform);
  return fs.existsSync(resolved) ? resolved : "hermes";
}

export function hermesVenvExecutablePath(
  ctx: WizardContext,
  platform: NodeJS.Platform = process.platform,
): string {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  return platform === "win32"
    ? pathApi.join(ctx.hermesAgentDir, "venv", "Scripts", "hermes.exe")
    : pathApi.join(ctx.hermesAgentDir, "venv", "bin", "hermes");
}

export function managedGitPath(
  ctx: WizardContext,
  platform: NodeJS.Platform = process.platform,
): string {
  return platform === "win32"
    ? path.win32.join(ctx.hermesRoot, "git", "cmd", "git.exe")
    : "git";
}

/**
 * Node cannot execute .cmd/.bat shims directly on Windows. Resolve the shim,
 * quote it using cmd.exe's rules, and hand spawn an already-escaped command
 * line instead of enabling a general-purpose shell.
 */
export function prepareCommand(
  command: string,
  args: string[],
  overrides: PrepareCommandOverrides = {},
): PreparedCommand {
  const platform = overrides.platform ?? process.platform;
  if (platform !== "win32") return { command, args: [...args] };

  const env = overrides.env ?? process.env;
  const resolved = overrides.resolveCommand?.(command)
    ?? resolveWindowsCommand(command, env, overrides.cwd);
  if (resolved === undefined) return { command, args: [...args] };
  if (/\.(?:com|exe)$/i.test(resolved)) return { command: resolved, args: [...args] };

  const normalized = path.win32.normalize(resolved);
  const doubleEscape = /node_modules[\\/]\.bin[\\/][^\\/]+\.cmd$/i.test(normalized);
  const shellCommand = [escapeCmdCommand(normalized), ...args.map((arg) => escapeCmdArgument(arg, doubleEscape))].join(" ");
  return {
    command: readEnvValue(env, "COMSPEC", "win32") ?? "cmd.exe",
    args: ["/d", "/s", "/c", `"${shellCommand}"`],
    windowsVerbatimArguments: true,
  };
}

function resolvePosixCommand(command: string, env: NodeJS.ProcessEnv): string | undefined {
  if (/[\/]/.test(command)) {
    const candidate = path.posix.isAbsolute(command) ? command : path.posix.resolve(command);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      return undefined;
    }
  }

  for (const entry of (env.PATH ?? "").split(path.posix.delimiter)) {
    if (entry === "") continue;
    const candidate = path.posix.join(entry, command);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // Continue searching PATH.
    }
  }
  return undefined;
}

function resolveWindowsCommand(
  command: string,
  env: NodeJS.ProcessEnv,
  cwd: string = process.cwd(),
): string | undefined {
  const hasSeparator = /[\\/]/.test(command);
  const pathEntries = hasSeparator
    ? [""]
    : [cwd, ...(readEnvValue(env, "PATH", "win32") ?? "").split(path.win32.delimiter)];
  const extensions = path.win32.extname(command) !== ""
    ? [""]
    : (readEnvValue(env, "PATHEXT", "win32") ?? ".COM;.EXE;.BAT;.CMD").split(path.win32.delimiter);

  for (const rawEntry of pathEntries) {
    const entry = rawEntry.replace(/^"|"$/g, "");
    const base = hasSeparator
      ? (path.win32.isAbsolute(command) ? command : path.win32.resolve(cwd, command))
      : path.win32.join(entry, command);
    for (const extension of extensions) {
      const candidate = `${base}${extension}`;
      if (fs.existsSync(candidate)) return path.win32.resolve(candidate);
    }
  }
  return undefined;
}

const CMD_META_CHARS = /([()\][%!^"`<>&|;, *?])/g;

function escapeCmdCommand(value: string): string {
  return value.replace(CMD_META_CHARS, "^$1");
}

function escapeCmdArgument(value: string, doubleEscapeMetaChars: boolean): string {
  let escaped = value.replace(/(?=(\\+?)?)\1"/g, "$1$1\\\"");
  escaped = escaped.replace(/(?=(\\+?)?)\1$/g, "$1$1");
  escaped = `"${escaped}"`.replace(CMD_META_CHARS, "^$1");
  return doubleEscapeMetaChars ? escaped.replace(CMD_META_CHARS, "^$1") : escaped;
}

function readEnvValue(
  env: NodeJS.ProcessEnv,
  name: string,
  platform: NodeJS.Platform,
): string | undefined {
  if (platform !== "win32") return env[name];
  const key = Object.keys(env).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : env[key];
}

function removeDuplicateWindowsEnvKeys(env: NodeJS.ProcessEnv, keep: string): void {
  for (const key of Object.keys(env)) {
    if (key !== keep && key.toLowerCase() === keep.toLowerCase()) delete env[key];
  }
}
