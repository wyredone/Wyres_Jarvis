import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { WizardContext } from "./context.js";
import {
  augmentedPath,
  bundledUvPath,
  commandExists,
  handoffHermesEnvironment,
  hermesExecutablePath,
  hermesVenvExecutablePath,
  prepareCommand,
  spawnEnvironment,
  venvPythonPath,
} from "./system.js";

const windowsRoot = String.raw`C:\Users\First Last\AppData\Local\hermes`;
const windowsContext = {
  hermesRoot: windowsRoot,
  hermesAgentDir: path.win32.join(windowsRoot, "hermes-agent"),
} as WizardContext;

test("Windows Python and uv helpers use native layouts", () => {
  assert.equal(
    venvPythonPath(windowsContext, "win32"),
    path.win32.join(windowsRoot, "hermes-agent", "venv", "Scripts", "python.exe"),
  );
  assert.equal(
    bundledUvPath(windowsContext, "win32"),
    path.win32.join(windowsRoot, "bin", "uv.exe"),
  );
});

test("Hermes executable uses the venv binary when present and PATH fallback otherwise", async () => {
  const hermesRoot = await mkdtemp(path.join(tmpdir(), "jarvis-hermes-executable-"));
  const ctx = {
    hermesRoot,
    hermesAgentDir: path.join(hermesRoot, "hermes-agent"),
  } as WizardContext;
  const executable = hermesVenvExecutablePath(ctx, process.platform);

  try {
    assert.equal(hermesVenvExecutablePath(ctx, process.platform), executable);
    assert.equal(hermesExecutablePath(ctx, process.platform), "hermes");
    await mkdir(path.dirname(executable), { recursive: true });
    await writeFile(executable, "", "utf8");
    assert.equal(hermesExecutablePath(ctx, process.platform), executable);
  } finally {
    await rm(hermesRoot, { force: true, recursive: true });
  }
});

test("Darwin command probes receive the augmented Homebrew PATH", () => {
  let probePath = "";
  const darwinContext = {
    hermesRoot: "/Users/jarvis/.hermes",
    hermesAgentDir: "/Users/jarvis/.hermes/hermes-agent",
  } as WizardContext;
  const available = commandExists(darwinContext, "brew", {
    platform: "darwin",
    baseEnv: { PATH: "/usr/bin" },
    homeDir: "/Users/jarvis",
    execPath: "/usr/local/node/bin/node",
    probe: (_command, _args, env) => {
      probePath = env.PATH ?? "";
      return 0;
    },
  });

  assert.equal(available, true);
  assert.ok(probePath.split(path.posix.delimiter).includes("/opt/homebrew/bin"));
});

test("Windows spawn environment prepends all Hermes-managed tool directories", () => {
  const baseEnv = {
    Path: String.raw`C:\Windows\System32;C:\Existing`,
    PNPM_HOME: String.raw`D:\pnpm`,
  };
  const result = spawnEnvironment(windowsContext, undefined, {
    platform: "win32",
    baseEnv,
    homeDir: String.raw`C:\Users\First Last`,
    execPath: String.raw`C:\Program Files\nodejs\node.exe`,
  });
  const entries = (result.PATH ?? "").split(path.win32.delimiter);

  assert.equal(result.HERMES_HOME, windowsRoot);
  assert.deepEqual(entries.slice(0, 6), [
    path.win32.join(windowsRoot, "hermes-agent", "venv", "Scripts"),
    path.win32.join(windowsRoot, "bin"),
    path.win32.join(windowsRoot, "git", "cmd"),
    path.win32.join(windowsRoot, "git", "bin"),
    path.win32.join(windowsRoot, "git", "usr", "bin"),
    path.win32.join(windowsRoot, "node"),
  ]);
  assert.ok(entries.includes(String.raw`C:\Program Files\nodejs`));
  assert.ok(entries.includes(String.raw`C:\Windows\System32`));
  assert.equal("Path" in result, false, "duplicate case-insensitive PATH keys are removed");
});

test("spawn environment preserves an explicit caller PATH", () => {
  const result = spawnEnvironment(windowsContext, { PATH: "/caller/bin" }, {
    platform: "darwin",
    baseEnv: { PATH: "/usr/bin" },
  });

  assert.equal(result.PATH, "/caller/bin");
});

test("Windows Hermes handoff updates the current process-shaped environment", () => {
  const targetEnv: NodeJS.ProcessEnv = { Path: String.raw`C:\Windows\System32` };
  handoffHermesEnvironment(windowsContext, {
    platform: "win32",
    targetEnv,
    homeDir: String.raw`C:\Users\First Last`,
    execPath: String.raw`C:\Program Files\nodejs\node.exe`,
  });

  assert.equal(targetEnv.HERMES_HOME, windowsRoot);
  assert.equal(targetEnv.PATH?.split(";")[0], path.win32.join(windowsRoot, "hermes-agent", "venv", "Scripts"));
  assert.equal("Path" in targetEnv, false);
});

test("prepareCommand invokes a Windows pnpm.cmd shim through escaped cmd.exe", () => {
  const prepared = prepareCommand(
    "pnpm",
    ["exec", "electron-builder", "--config", String.raw`C:\Repo With Spaces\hud\package.json`],
    {
      platform: "win32",
      env: { ComSpec: String.raw`C:\Windows\System32\cmd.exe` },
      resolveCommand: () => String.raw`C:\Program Files\nodejs\pnpm.cmd`,
    },
  );

  assert.equal(prepared.command, String.raw`C:\Windows\System32\cmd.exe`);
  assert.deepEqual(prepared.args.slice(0, 3), ["/d", "/s", "/c"]);
  assert.equal(prepared.windowsVerbatimArguments, true);
  assert.match(prepared.args[3] ?? "", /Program\^ Files/);
  assert.match(prepared.args[3] ?? "", /Repo\^ With\^ Spaces/);
});

test("prepareCommand leaves a resolved Windows executable shell-free", () => {
  const executable = String.raw`C:\Tools\hermes.exe`;
  assert.deepEqual(
    prepareCommand("hermes", ["gateway", "status"], {
      platform: "win32",
      resolveCommand: () => executable,
    }),
    { command: executable, args: ["gateway", "status"] },
  );
});

test("augmentedPath retains POSIX development fallbacks", () => {
  const ctx = {
    hermesRoot: "/home/jarvis/.hermes",
    hermesAgentDir: "/home/jarvis/.hermes/hermes-agent",
  } as WizardContext;
  const result = augmentedPath(ctx, { PATH: "/usr/bin" }, {
    platform: "linux",
    homeDir: "/home/jarvis",
    execPath: "/opt/node/bin/node",
  });
  assert.deepEqual(result.split(":").slice(0, 3), [
    "/home/jarvis/.hermes/hermes-agent/venv/bin",
    "/home/jarvis/.hermes/bin",
    "/opt/node/bin",
  ]);
});
