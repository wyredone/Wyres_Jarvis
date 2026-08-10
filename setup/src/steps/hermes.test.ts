import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import type { WizardContext } from "../context.js";
import {
  HERMES_VERSION,
  UNIX_INSTALLER_URL,
  WINDOWS_INSTALLER_URL,
  pinHermes,
  windowsInstallerInvocation,
} from "./hermes.js";

const hermesRoot = String.raw`C:\Users\First O'Brien\AppData\Local\hermes`;
const ctx = {
  dryRun: false,
  hermesRoot,
  hermesAgentDir: path.win32.join(hermesRoot, "hermes-agent"),
} as WizardContext;

test("Windows Hermes invocation executes a downloaded script file without inline PowerShell", () => {
  const installerPath = String.raw`C:\Temp\jarvis-hermes\install.ps1`;
  const invocation = windowsInstallerInvocation(ctx, installerPath);

  assert.equal(invocation.command, "powershell.exe");
  assert.deepEqual(invocation.args, [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    installerPath,
    "-Tag",
    HERMES_VERSION,
    "-NonInteractive",
    "-HermesHome",
    hermesRoot,
    "-InstallDir",
    ctx.hermesAgentDir,
  ]);
  assert.ok(!invocation.args.includes("-Command"));
});

test("Hermes installer URLs are pinned to the supported release on raw GitHub", () => {
  assert.equal(
    WINDOWS_INSTALLER_URL,
    `https://raw.githubusercontent.com/NousResearch/hermes-agent/${HERMES_VERSION}/scripts/install.ps1`,
  );
  assert.equal(
    UNIX_INSTALLER_URL,
    `https://raw.githubusercontent.com/NousResearch/hermes-agent/${HERMES_VERSION}/scripts/install.sh`,
  );
});

test("Windows pinning runs a locked sync even when the installer already created venv", async () => {
  const calls: { command: string; args: string[]; env?: NodeJS.ProcessEnv }[] = [];
  const notes = await pinHermes(
    ctx,
    "win32",
    async (_runCtx, command, args, options) => {
      calls.push({ command, args, env: options?.env });
      return { status: 0, stdout: "", stderr: "" };
    },
    async () => true,
  );

  const sync = calls.find((call) => call.args[0] === "sync");
  assert.ok(sync, "uv sync runs after checkout even though venv exists");
  assert.deepEqual(sync.args, ["sync", "--extra", "all", "--locked", "--inexact"]);
  assert.equal(sync.command, path.win32.join(hermesRoot, "bin", "uv.exe"));
  assert.equal(sync.env?.VIRTUAL_ENV, path.win32.join(ctx.hermesAgentDir, "venv"));
  assert.equal(sync.env?.UV_PROJECT_ENVIRONMENT, path.win32.join(ctx.hermesAgentDir, "venv"));
  assert.ok(calls.every((call) => call.command !== "git"), "PortableGit is addressed by its managed path");
  assert.match(notes.join(" "), /virtual environment synced after pin/);
});
