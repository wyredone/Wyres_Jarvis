import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { WizardContext } from "./context.js";
import {
  readSetupProgressAt,
  setupStateFilePath,
  writeSetupProgress,
  type SetupProgress,
} from "./setup-state.js";

function minimalContext(profileDir: string, dryRun = false): WizardContext {
  return { dryRun, profileDir } as WizardContext;
}

test("writeSetupProgress round-trips setup progress", async () => {
  const profileDir = await mkdtemp(path.join(tmpdir(), "jarvis-setup-state-roundtrip-"));
  const progress: SetupProgress = {
    version: 1,
    steps: { preflight: "done", profile: "failed" },
    completed: false,
  };

  try {
    await writeSetupProgress(minimalContext(profileDir), progress);
    assert.deepEqual(await readSetupProgressAt(profileDir), progress);
  } finally {
    await rm(profileDir, { force: true, recursive: true });
  }
});

test("writeSetupProgress atomically replaces its temporary file", async () => {
  const profileDir = await mkdtemp(path.join(tmpdir(), "jarvis-setup-state-atomic-"));

  try {
    await writeSetupProgress(minimalContext(profileDir), {
      version: 1,
      steps: { preflight: "done" },
      completed: false,
    });
    const entries = await readdir(profileDir);
    assert.ok(entries.includes("setup-state.json"));
    assert.equal(entries.includes("setup-state.json.tmp"), false);
  } finally {
    await rm(profileDir, { force: true, recursive: true });
  }
});

test("readSetupProgressAt rejects unreadable or unsupported state", async () => {
  const profileDir = await mkdtemp(path.join(tmpdir(), "jarvis-setup-state-invalid-"));
  const statePath = setupStateFilePath(profileDir);

  try {
    await writeFile(statePath, '{"version":1', "utf8");
    assert.equal(await readSetupProgressAt(profileDir), undefined, "truncated JSON");

    await writeFile(statePath, "not JSON", "utf8");
    assert.equal(await readSetupProgressAt(profileDir), undefined, "invalid JSON");

    await writeFile(statePath, JSON.stringify({ version: 2, steps: {}, completed: true }), "utf8");
    assert.equal(await readSetupProgressAt(profileDir), undefined, "unsupported version");

    await writeFile(statePath, JSON.stringify({ version: 1, steps: null, completed: false }), "utf8");
    assert.equal(await readSetupProgressAt(profileDir), undefined, "invalid steps");

    await rm(statePath, { force: true });
    assert.equal(await readSetupProgressAt(profileDir), undefined, "missing file");
  } finally {
    await rm(profileDir, { force: true, recursive: true });
  }
});

test("dry-run progress writes nothing", async () => {
  const parentDir = await mkdtemp(path.join(tmpdir(), "jarvis-setup-state-dry-run-"));
  const profileDir = path.join(parentDir, "profiles", "jarvis");

  try {
    await writeSetupProgress(minimalContext(profileDir, true), {
      version: 1,
      steps: { preflight: "done" },
      completed: false,
    });
    assert.equal(await readSetupProgressAt(profileDir), undefined);
    await assert.rejects(readdir(profileDir), { code: "ENOENT" });
  } finally {
    await rm(parentDir, { force: true, recursive: true });
  }
});

test("writeSetupProgress stays silent when the profile directory is missing", async () => {
  const parentDir = await mkdtemp(path.join(tmpdir(), "jarvis-setup-state-create-"));
  const profileDir = path.join(parentDir, "hermes", "profiles", "jarvis");
  const progress: SetupProgress = {
    version: 1,
    steps: { preflight: "done" },
    completed: false,
  };

  // Hermes refuses `profile install` into ANY pre-existing directory, so the
  // state writer must never create the profile dir itself.
  try {
    await writeSetupProgress(minimalContext(profileDir), progress);
    await assert.rejects(readdir(profileDir), { code: "ENOENT" });
  } finally {
    await rm(parentDir, { force: true, recursive: true });
  }
});
