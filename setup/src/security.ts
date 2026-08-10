import path from "node:path";
import type { WizardContext } from "./context.js";

const MAX_ARGUMENT_LENGTH = 256 * 1024;
const MAX_ARGUMENT_COUNT = 512;

const ALLOWED_BARE_COMMANDS = new Set([
  "bash",
  "brew",
  "ditto",
  "git",
  "hermes",
  "hermes.exe",
  "ldconfig",
  "open",
  "pgrep",
  "pnpm",
  "pnpm.cmd",
  "powershell.exe",
  "ps",
  "pwsh",
  "python",
  "python.exe",
  "python3",
  "rundll32.exe",
  "taskkill.exe",
  "uv",
  "uv.exe",
  "xdg-open",
]);

const HERMES_MANAGED_EXECUTABLES = new Set([
  "git",
  "git.exe",
  "hermes",
  "hermes.exe",
  "python",
  "python.exe",
  "python3",
  "uv",
  "uv.exe",
]);

export interface CommandSecurityOptions {
  /** Test-only override so Windows path policy can be exercised on any host. */
  platform?: NodeJS.Platform;
}

export class SecurityPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SecurityPolicyError";
  }
}

export function assertCommandInvocationAllowed(
  ctx: WizardContext,
  command: string,
  args: string[],
  options: CommandSecurityOptions = {},
): void {
  const platform = options.platform ?? process.platform;
  assertSafeCommandText(command);
  assertSafeArguments(args);

  const commandName = executableName(command, platform).toLowerCase();
  if (isBareCommand(command, platform)) {
    if (!ALLOWED_BARE_COMMANDS.has(commandName)) {
      throw new SecurityPolicyError(`Command is not on the JARVIS execution allowlist: ${commandName || command}`);
    }
  } else if (isAbsoluteCommand(command, platform)) {
    if (!isTrustedManagedExecutable(ctx, command, commandName, platform)) {
      throw new SecurityPolicyError(`Executable path is outside JARVIS-managed locations: ${command}`);
    }
  } else {
    throw new SecurityPolicyError(`Relative executable paths are not allowed: ${command}`);
  }
}

export function validateExternalUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SecurityPolicyError("External URL is malformed.");
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new SecurityPolicyError("External URLs containing embedded credentials are not allowed.");
  }

  if (parsed.protocol === "https:") return parsed;
  if (parsed.protocol === "http:" && isLoopbackHost(parsed.hostname)) return parsed;

  throw new SecurityPolicyError(`External URL protocol is not allowed: ${parsed.protocol}`);
}

function assertSafeCommandText(command: string): void {
  if (command.trim() === "") throw new SecurityPolicyError("Command cannot be empty.");
  if (command.includes("\0")) throw new SecurityPolicyError("Command contains a NUL byte.");
  if (/[\r\n]/.test(command)) throw new SecurityPolicyError("Command contains a line break.");
  if (command.length > 32_768) throw new SecurityPolicyError("Command path is unreasonably long.");
}

function assertSafeArguments(args: string[]): void {
  if (args.length > MAX_ARGUMENT_COUNT) {
    throw new SecurityPolicyError(`Command has too many arguments (${args.length}).`);
  }
  for (const [index, arg] of args.entries()) {
    if (arg.includes("\0")) throw new SecurityPolicyError(`Command argument ${index} contains a NUL byte.`);
    if (arg.length > MAX_ARGUMENT_LENGTH) {
      throw new SecurityPolicyError(`Command argument ${index} exceeds the JARVIS safety limit.`);
    }
  }
}

function isBareCommand(command: string, platform: NodeJS.Platform): boolean {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  return !pathApi.isAbsolute(command) && !/[\\/]/.test(command);
}

function isAbsoluteCommand(command: string, platform: NodeJS.Platform): boolean {
  return (platform === "win32" ? path.win32 : path.posix).isAbsolute(command);
}

function executableName(command: string, platform: NodeJS.Platform): string {
  return (platform === "win32" ? path.win32 : path.posix).basename(command);
}

function isTrustedManagedExecutable(
  ctx: WizardContext,
  command: string,
  commandName: string,
  platform: NodeJS.Platform,
): boolean {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  if (HERMES_MANAGED_EXECUTABLES.has(commandName)) {
    if (isPathInside(command, ctx.hermesRoot, pathApi, platform)) return true;
    if (isPathInside(command, ctx.hermesAgentDir, pathApi, platform)) return true;
  }

  if (platform === "win32" && commandName.endsWith(".exe")) {
    const buildOutput = pathApi.join(ctx.repoRoot, "hud", "dist-app");
    if (isPathInside(command, buildOutput, pathApi, platform)) return true;
  }

  return false;
}

function isPathInside(
  candidate: string,
  root: string,
  pathApi: typeof path.posix | typeof path.win32,
  platform: NodeJS.Platform,
): boolean {
  const candidateResolved = pathApi.resolve(candidate);
  const rootResolved = pathApi.resolve(root);
  const relative = pathApi.relative(rootResolved, candidateResolved);
  if (relative === "") return true;
  if (relative.startsWith("..") || pathApi.isAbsolute(relative)) return false;

  if (platform === "win32") {
    const normalizedCandidate = candidateResolved.toLowerCase();
    const normalizedRoot = `${rootResolved.toLowerCase()}${pathApi.sep}`;
    return normalizedCandidate.startsWith(normalizedRoot);
  }
  return candidateResolved.startsWith(`${rootResolved}${pathApi.sep}`);
}

function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return normalized === "localhost" || normalized === "127.0.0.1" || normalized === "::1";
}
