import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { WizardError, createContext, type StepStatus } from "./context.js";
import { STEPS, runSetup, type StepDefinition } from "./engine.js";
import { hermesRootPointerPath } from "./hermes-root-pointer.js";
import { platformDefaultHermesRoot } from "./hermes-root.js";
import { readSetupProgressAt, writeSetupProgress } from "./setup-state.js";
import { installApp } from "./steps/install-app.js";
import type { CommandStream, SetupChoice, SetupIO } from "./io.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const hostHermesEnvironment = (homeDir: string): Record<string, string> =>
  process.platform === "win32"
    ? {
        APPDATA: path.join(homeDir, "AppData", "Roaming"),
        LOCALAPPDATA: path.join(homeDir, "AppData", "Local"),
      }
    : {};

async function withEnvironment<T>(
  overrides: Record<string, string>,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = new Map(Object.keys(overrides).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(overrides)) process.env[key] = value;
  try {
    return await operation();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

class FakeIO implements SetupIO {
  readonly inheritsStdio = false;
  readonly notes: string[] = [];
  readonly prompts: string[] = [];
  readonly blocks: string[] = [];

  /** Runs fresh steps, declines to rerun steps a previous run already finished. */
  async stepGate(title: string, previousStatus?: StepStatus): Promise<boolean> {
    this.prompts.push(`gate:${title}:${previousStatus ?? "new"}`);
    return previousStatus !== "done";
  }

  async confirm(message: string, defaultValue: boolean): Promise<boolean> {
    this.prompts.push(`confirm:${message}`);
    return defaultValue;
  }

  async select(message: string, _choices: SetupChoice[], defaultKey: string): Promise<string> {
    this.prompts.push(`select:${message}`);
    return defaultKey;
  }

  async promptText(message: string, defaultValue: string): Promise<string> {
    this.prompts.push(`text:${message}`);
    return defaultValue;
  }

  async promptSecret(message: string): Promise<string> {
    this.prompts.push(`secret:${message}`);
    return "sk-should-never-be-echoed";
  }

  note(text: string): void {
    this.notes.push(text);
  }

  warn(text: string): void {
    this.notes.push(text);
  }

  error(text: string): void {
    this.notes.push(text);
  }

  command(text: string): void {
    this.notes.push(text);
  }

  commandOutput(chunk: string, _stream: CommandStream): void {
    this.notes.push(chunk);
  }

  block(title: string, lines: string[]): void {
    this.blocks.push(title);
    this.notes.push(...lines);
  }
}

test("runSetup drives every step through the injected IO in dry-run", async () => {
  const io = new FakeIO();
  const profileDir = await mkdtemp(path.join(tmpdir(), "jarvis-setup-engine-"));
  const ctx = createContext({ dryRun: true, io, repoRoot });
  ctx.hermesRoot = path.join(profileDir, ".hermes");
  ctx.hermesAgentDir = path.join(ctx.hermesRoot, "hermes-agent");
  ctx.profileDir = path.join(ctx.hermesRoot, "profiles", "jarvis");

  const started: string[] = [];
  const finished: string[] = [];
  try {
    const result = await runSetup(ctx, {
      stepStarted: (event) => started.push(event.id),
      stepFinished: (event) => finished.push(`${event.id}:${event.outcome.status}`),
    });

    assert.deepEqual(started, STEPS.map((step) => step.id));
    assert.equal(finished.length, STEPS.length);
    assert.equal(result.failed, false);
    assert.equal(result.summary.length, STEPS.length);
    assert.ok(io.blocks.includes("Setup Summary"), "the summary step emits its table as a block");
    assert.ok(io.blocks.includes("Hermes Paths"), "the summary prints the resolved Hermes root");
    const installApp = result.summary.find((step) => step.id === "install-app");
    const installDescription = process.platform === "darwin"
      ? "[dry-run] would copy"
      : process.platform === "win32"
        ? "[dry-run] would launch"
        : "[dry-run] would replace";
    assert.equal(installApp?.status, "done", "the app install step runs between service and hello");
    assert.ok(
      installApp?.notes.some((note) => note.includes(installDescription)),
      "the app install step describes the install without performing it",
    );
    assert.ok(io.notes.some((line) => line.startsWith("[dry-run]")), "dry-run notes reach the IO");
    assert.ok(
      io.notes.every((line) => !line.includes("sk-should-never-be-echoed")),
      "secret answers are never echoed back through output sinks",
    );
    assert.equal(
      await readSetupProgressAt(ctx.profileDir),
      undefined,
      "a dry run writes no resume state",
    );
  } finally {
    await rm(profileDir, { force: true, recursive: true });
  }
});

test("runSetup offers a fast path for steps already marked done", async () => {
  const io = new FakeIO();
  const profileDir = await mkdtemp(path.join(tmpdir(), "jarvis-setup-resume-"));
  const ctx = createContext({ dryRun: false, io, repoRoot });
  ctx.profileDir = profileDir;
  await writeSetupProgress(ctx, { version: 1, steps: { preflight: "done" }, completed: false });

  try {
    const seen: (StepStatus | undefined)[] = [];
    await runSetup({ ...ctx, dryRun: true }, {
      stepStarted: (event) => {
        if (event.id === "preflight") seen.push(event.previousStatus);
      },
    });
    assert.deepEqual(seen, ["done"]);
  } finally {
    await rm(profileDir, { force: true, recursive: true });
  }
});

test("runSetup retains a done step instead of running its skip handler", async () => {
  const io = new FakeIO();
  const profileDir = await mkdtemp(path.join(tmpdir(), "jarvis-setup-retain-"));
  const ctx = createContext({ dryRun: false, io, repoRoot });
  ctx.profileDir = profileDir;
  ctx.homeDir = profileDir;
  await writeSetupProgress(ctx, { version: 1, steps: { ok: "done" }, completed: false });

  let skipCalls = 0;
  let runCalls = 0;
  const ok: StepDefinition = {
    id: "ok",
    title: "Ok",
    run: async () => {
      runCalls += 1;
      return { status: "done", notes: ["ran"] };
    },
    // Real skip handlers carry meaning, e.g. skipModel reporting the missing provider key.
    skip: async () => {
      skipCalls += 1;
      return { status: "skipped", notes: ["skipped"] };
    },
  };

  try {
    const result = await runSetup(ctx, {}, [ok]);

    assert.equal(skipCalls, 0, "the skip handler must not run for a retained step");
    assert.equal(runCalls, 0, "the step itself must not rerun");
    assert.equal(result.summary[0]?.status, "done");
    assert.deepEqual(result.summary[0]?.notes, ["Completed in a previous run; left untouched."]);
    assert.equal((await readSetupProgressAt(profileDir))?.steps.ok, "done", "the persisted status stays done");
  } finally {
    await rm(profileDir, { force: true, recursive: true });
  }
});

test("runSetup still calls the skip handler for a step that never ran", async () => {
  const io = new FakeIO();
  const profileDir = await mkdtemp(path.join(tmpdir(), "jarvis-setup-skip-"));
  const ctx = createContext({ dryRun: false, io, repoRoot });
  ctx.profileDir = profileDir;
  ctx.homeDir = profileDir;

  let skipCalls = 0;
  const fresh: StepDefinition = {
    id: "fresh",
    title: "Fresh",
    run: async () => ({ status: "done", notes: ["ran"] }),
    skip: async () => {
      skipCalls += 1;
      return { status: "skipped", notes: ["skipped"] };
    },
  };
  // A fresh step is gated to run by FakeIO, so decline it explicitly.
  io.stepGate = async () => false;

  try {
    const result = await runSetup(ctx, {}, [fresh]);
    assert.equal(skipCalls, 1);
    assert.equal(result.summary[0]?.status, "skipped");
  } finally {
    await rm(profileDir, { force: true, recursive: true });
  }
});

test("runSetup marks the run completed only when no step failed", async () => {
  const io = new FakeIO();
  const profileDir = await mkdtemp(path.join(tmpdir(), "jarvis-setup-completion-"));
  try {
    await withEnvironment(hostHermesEnvironment(profileDir), async () => {
      const ctx = createContext({ dryRun: false, io, repoRoot });
      ctx.profileDir = profileDir;
      ctx.homeDir = profileDir;
      ctx.hermesRoot = path.join(profileDir, "custom-hermes");
      ctx.hermesAgentDir = path.join(ctx.hermesRoot, "hermes-agent");

      const ok: StepDefinition = {
        id: "ok",
        title: "Ok",
        run: async () => ({ status: "done", notes: ["fine"] }),
      };
      const boom: StepDefinition = {
        id: "boom",
        title: "Boom",
        run: async () => {
          throw new WizardError("Boom failed.", "Try again.");
        },
      };

      await runSetup(ctx, {}, [ok]);
      const finished = await readSetupProgressAt(profileDir);
      assert.deepEqual(finished, { version: 1, steps: { ok: "done" }, completed: true });
      assert.equal(
        await readFile(
          hermesRootPointerPath(process.env, { platform: process.platform, homeDir: profileDir }),
          "utf8",
        ),
        `${path.resolve(ctx.hermesRoot)}\n`,
        "a successful run persists the exact Hermes root used by the wizard",
      );

      await runSetup(ctx, {}, [ok, boom]);
      const stalled = await readSetupProgressAt(profileDir);
      assert.equal(stalled?.completed, false, "a failed run stays incomplete");
      assert.equal(stalled?.steps.boom, "failed");
    });
  } finally {
    await rm(profileDir, { force: true, recursive: true });
  }
});

test("an install-app failure is skipped so the setup run completes", async () => {
  const io = new FakeIO();
  const profileDir = await mkdtemp(path.join(tmpdir(), "jarvis-setup-install-app-failure-"));
  const ctx = createContext({ dryRun: false, io, repoRoot });
  ctx.profileDir = profileDir;
  ctx.homeDir = profileDir;
  const installStep: StepDefinition = {
    id: "install-app",
    title: "Install App",
    run: (runCtx) => installApp(runCtx, process.platform, async () => {
      throw new WizardError("electron-builder could not download NSIS.", "Check the proxy.");
    }),
  };

  try {
    const result = await runSetup(ctx, {}, [installStep]);
    const progress = await readSetupProgressAt(profileDir);

    assert.equal(result.failed, false);
    assert.equal(result.summary[0]?.status, "skipped");
    assert.equal(progress?.completed, true);
    assert.equal(progress?.steps["install-app"], "skipped");
  } finally {
    await rm(profileDir, { force: true, recursive: true });
  }
});

test("runSetup warns but remains successful when the root pointer cannot be written", async () => {
  const io = new FakeIO();
  const profileDir = await mkdtemp(path.join(tmpdir(), "jarvis-setup-pointer-warning-"));
  const blockedHome = path.join(profileDir, "not-a-directory");
  await writeFile(blockedHome, "file", "utf8");

  try {
    await withEnvironment(hostHermesEnvironment(blockedHome), async () => {
      const ctx = createContext({ dryRun: false, io, repoRoot });
      ctx.profileDir = profileDir;
      ctx.homeDir = blockedHome;
      ctx.hermesRoot = path.join(profileDir, "custom-hermes");
      ctx.hermesAgentDir = path.join(ctx.hermesRoot, "hermes-agent");

      const result = await runSetup(ctx, {}, [
        { id: "ok", title: "Ok", run: async () => ({ status: "done", notes: ["fine"] }) },
      ]);

      assert.equal(result.failed, false);
      assert.ok(io.notes.some((line) => line.includes("Hermes root pointer could not be updated")));
    });
  } finally {
    await rm(profileDir, { force: true, recursive: true });
  }
});

test("runSetup removes a stale pointer when Hermes uses the platform default", async () => {
  const io = new FakeIO();
  const homeDir = await mkdtemp(path.join(tmpdir(), "jarvis-setup-default-pointer-"));
  try {
    await withEnvironment(hostHermesEnvironment(homeDir), async () => {
      const hermesRoot = platformDefaultHermesRoot(process.env, {
        platform: process.platform,
        homeDir,
      });
      const profileDir = path.join(hermesRoot, "profiles", "jarvis");
      const pointerPath = hermesRootPointerPath(process.env, {
        platform: process.platform,
        homeDir,
      });
      await mkdir(path.dirname(pointerPath), { recursive: true });
      await writeFile(pointerPath, `${path.join(homeDir, "stale-hermes")}\n`, "utf8");
      const ctx = createContext({ dryRun: false, io, repoRoot });
      ctx.homeDir = homeDir;
      ctx.hermesRoot = hermesRoot;
      ctx.hermesAgentDir = path.join(ctx.hermesRoot, "hermes-agent");
      ctx.profileDir = profileDir;

      const result = await runSetup(ctx, {}, [
        { id: "ok", title: "Ok", run: async () => ({ status: "done", notes: ["fine"] }) },
      ]);

      assert.equal(result.failed, false);
      await assert.rejects(readFile(pointerPath, "utf8"), { code: "ENOENT" });
    });
  } finally {
    await rm(homeDir, { force: true, recursive: true });
  }
});
