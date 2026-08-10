import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { WizardError, type WizardContext } from "../context.js";
import type { SetupIO } from "../io.js";
import type { CommandResult } from "../system.js";
import { profile } from "./profile.js";

interface ProfileFixture {
  root: string;
  ctx: WizardContext;
}

async function createFixture(): Promise<ProfileFixture> {
  const root = await mkdtemp(path.join(tmpdir(), "jarvis-profile-step-"));
  const repoRoot = path.join(root, "repo");
  const hermesRoot = path.join(root, "hermes");
  const profileDir = path.join(hermesRoot, "profiles", "jarvis");
  const agentDir = path.join(repoRoot, "agents", "jarvis");
  await mkdir(agentDir, { recursive: true });
  await writeFile(path.join(agentDir, "operations.md"), "# Operations\n", "utf8");
  return {
    root,
    ctx: {
      dryRun: false,
      packaged: false,
      io: { inheritsStdio: false } as SetupIO,
      homeDir: root,
      repoRoot,
      hermesRoot,
      hermesAgentDir: path.join(hermesRoot, "hermes-agent"),
      profileDir,
      state: {
        configuredChannels: {},
        modelConfigured: false,
        slackConfigured: false,
      },
      summary: [],
    },
  };
}

test("an installed profile returns done without invoking install", async () => {
  const fixture = await createFixture();
  let installCalls = 0;
  try {
    await mkdir(fixture.ctx.profileDir, { recursive: true });
    await writeFile(path.join(fixture.ctx.profileDir, "SOUL.md"), "# Soul\n", "utf8");
    await writeFile(path.join(fixture.ctx.profileDir, "config.yaml"), "model: test\n", "utf8");

    const outcome = await profile(fixture.ctx, {
      run: async (): Promise<CommandResult> => {
        installCalls += 1;
        return { status: 0, stdout: "", stderr: "" };
      },
    });

    assert.equal(outcome.status, "done");
    assert.equal(installCalls, 0);
    assert.match(outcome.notes.join(" "), /Profile already installed/);
    assert.match(outcome.notes.join(" "), /hermes profile update/);
  } finally {
    await rm(fixture.root, { force: true, recursive: true });
  }
});

test("a partial profile directory is installed over with --force", async () => {
  const fixture = await createFixture();
  const calls: string[][] = [];
  try {
    await mkdir(fixture.ctx.profileDir, { recursive: true });
    await writeFile(path.join(fixture.ctx.profileDir, ".env"), "EXISTING=value\n", "utf8");

    const outcome = await profile(fixture.ctx, {
      run: async (_ctx, _command, args): Promise<CommandResult> => {
        calls.push(args);
        return { status: 0, stdout: "", stderr: "" };
      },
    });

    assert.equal(outcome.status, "done");
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.at(-1), "--force");
    assert.match(outcome.notes.join(" "), /Overwrote the partial profile directory/);
    assert.equal(await readFile(path.join(fixture.ctx.profileDir, ".env"), "utf8"), "EXISTING=value\n");
  } finally {
    await rm(fixture.root, { force: true, recursive: true });
  }
});

test("a missing profile directory installs without --force", async () => {
  const fixture = await createFixture();
  const calls: string[][] = [];
  try {
    const outcome = await profile(fixture.ctx, {
      run: async (_ctx, _command, args): Promise<CommandResult> => {
        calls.push(args);
        return { status: 0, stdout: "", stderr: "" };
      },
    });

    assert.equal(outcome.status, "done");
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.includes("--force"), false);
    assert.deepEqual(calls[0]?.slice(-2), ["--alias", "-y"]);
  } finally {
    await rm(fixture.root, { force: true, recursive: true });
  }
});

test("an install failure still surfaces the profile WizardError", async () => {
  const fixture = await createFixture();
  try {
    await assert.rejects(
      profile(fixture.ctx, {
        run: async (): Promise<CommandResult> => ({ status: 1, stdout: "", stderr: "failed" }),
      }),
      (error: unknown) => {
        assert.ok(error instanceof WizardError);
        assert.equal(error.message, "The JARVIS Hermes profile did not install.");
        assert.match(error.hint, /rerun jarvis-setup/);
        return true;
      },
    );
  } finally {
    await rm(fixture.root, { force: true, recursive: true });
  }
});
