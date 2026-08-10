import assert from "node:assert/strict";
import test from "node:test";
import type { WizardContext } from "../context.js";
import { preflight, skipPreflight } from "./preflight.js";

const ctx = { dryRun: false } as WizardContext;

test("Windows preflight requires PowerShell but not git, curl, or tar", async () => {
  const probed: string[] = [];
  const outcome = await preflight(ctx, {
    platform: "win32",
    commandAvailable: (command) => {
      probed.push(command);
      return command === "powershell.exe";
    },
    run: async () => {
      throw new Error("Windows preflight must not run git");
    },
  });

  assert.equal(outcome.status, "done");
  assert.deepEqual(probed, ["powershell.exe"]);
  assert.match(outcome.notes.join(" "), /PortableGit/);
});

test("Windows preflight accepts pwsh when Windows PowerShell is unavailable", async () => {
  const outcome = await preflight(ctx, {
    platform: "win32",
    commandAvailable: (command) => command === "pwsh",
  });
  assert.equal(outcome.status, "done");
  assert.match(outcome.notes.join(" "), /pwsh is available/);
});

test("macOS preflight explains the developer-tools dialog when git cannot run", async () => {
  await assert.rejects(
    preflight(ctx, {
      platform: "darwin",
      commandAvailable: (command) => ["git", "curl"].includes(command),
      run: async () => ({ status: 1, stdout: "", stderr: "developer tools required" }),
    }),
    (error: unknown) => error instanceof Error
      && /git was found, but it could not run/.test(error.message)
      && "hint" in error
      && /click Install, wait for it to finish/.test(String(error.hint)),
  );
});

test("POSIX preflight actually probes git --version", async () => {
  const commands: string[] = [];
  const outcome = await preflight(ctx, {
    platform: "linux",
    commandAvailable: (command) => ["git", "curl"].includes(command),
    run: async (_runCtx, command, args) => {
      commands.push([command, ...args].join(" "));
      return { status: 0, stdout: "git version 2.50.0\n", stderr: "" };
    },
  });
  assert.equal(outcome.status, "done");
  assert.deepEqual(commands, ["git --version"]);
});

test("skipped Windows preflight does not claim git and curl are required", async () => {
  const outcome = await skipPreflight(undefined, "win32");
  assert.doesNotMatch(outcome.notes.join(" "), /git|curl/);
  assert.match(outcome.notes.join(" "), /PowerShell/);
});
