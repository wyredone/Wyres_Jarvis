import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { preparePackagedContent } from "./packaged-content.js";

const workspaceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

async function fixture(version: string): Promise<{ bundledRoot: string; hermesRoot: string; cleanup(): Promise<void> }> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "jarvis-packaged-content-"));
  const bundledRoot = path.join(root, "bundled");
  const hermesRoot = path.join(root, "hermes");
  await fs.mkdir(bundledRoot, { recursive: true });
  await fs.writeFile(
    path.join(bundledRoot, "jarvis-content.json"),
    `${JSON.stringify({ name: "jarvis-content", version }, null, 2)}\n`,
  );
  for (const entry of ["agents", "playbooks", "demo", "examples", "slack"]) {
    await fs.mkdir(path.join(bundledRoot, entry), { recursive: true });
    await fs.writeFile(path.join(bundledRoot, entry, `${entry}.txt`), `${entry}-${version}\n`);
  }
  return {
    bundledRoot,
    hermesRoot,
    cleanup: () => fs.rm(root, { force: true, recursive: true }),
  };
}

test("packaged content is copied into a fresh Hermes root", async (t) => {
  const f = await fixture("1.0.0");
  t.after(f.cleanup);

  const result = await preparePackagedContent(f.bundledRoot, f.hermesRoot);

  assert.equal(result.refreshed, true);
  assert.equal(result.repoRoot, path.join(f.hermesRoot, "jarvis-content"));
  assert.equal(await fs.readFile(path.join(result.repoRoot, "agents", "agents.txt"), "utf8"), "agents-1.0.0\n");
  assert.equal(await fs.readFile(path.join(result.repoRoot, "examples", "examples.txt"), "utf8"), "examples-1.0.0\n");
});

test("an idempotent rerun leaves the current copy byte-for-byte untouched", async (t) => {
  const f = await fixture("1.0.0");
  t.after(f.cleanup);
  const first = await preparePackagedContent(f.bundledRoot, f.hermesRoot);
  const copiedFile = path.join(first.repoRoot, "playbooks", "playbooks.txt");
  const before = await fs.stat(copiedFile);

  const second = await preparePackagedContent(f.bundledRoot, f.hermesRoot);
  const after = await fs.stat(copiedFile);

  assert.equal(second.refreshed, false);
  assert.equal(after.ino, before.ino);
  assert.equal(after.mtimeMs, before.mtimeMs);
});

test("a stale version refreshes all managed content", async (t) => {
  const f = await fixture("1.0.0");
  t.after(f.cleanup);
  const first = await preparePackagedContent(f.bundledRoot, f.hermesRoot);
  await fs.writeFile(path.join(first.repoRoot, "agents", "obsolete.txt"), "old\n");
  await fs.writeFile(
    path.join(f.bundledRoot, "jarvis-content.json"),
    `${JSON.stringify({ name: "jarvis-content", version: "2.0.0" }, null, 2)}\n`,
  );
  for (const entry of ["agents", "playbooks", "demo", "examples", "slack"]) {
    await fs.writeFile(path.join(f.bundledRoot, entry, `${entry}.txt`), `${entry}-2.0.0\n`);
  }

  const refreshed = await preparePackagedContent(f.bundledRoot, f.hermesRoot);

  assert.equal(refreshed.refreshed, true);
  assert.equal(await fs.readFile(path.join(refreshed.repoRoot, "demo", "demo.txt"), "utf8"), "demo-2.0.0\n");
  await assert.rejects(fs.access(path.join(refreshed.repoRoot, "agents", "obsolete.txt")));
});

test("refresh never clobbers Hermes user data or unrelated content", async (t) => {
  const f = await fixture("2.0.0");
  t.after(f.cleanup);
  const repoRoot = path.join(f.hermesRoot, "jarvis-content");
  await fs.mkdir(path.join(f.hermesRoot, "profiles", "jarvis"), { recursive: true });
  await fs.writeFile(path.join(f.hermesRoot, "profiles", "jarvis", ".env"), "SECRET=user-data\n");
  await fs.mkdir(repoRoot, { recursive: true });
  await fs.writeFile(path.join(repoRoot, "owner-notes.txt"), "keep me\n");
  await fs.writeFile(path.join(repoRoot, "jarvis-content.json"), '{"name":"jarvis-content","version":"1.0.0"}\n');

  await preparePackagedContent(f.bundledRoot, f.hermesRoot);

  assert.equal(
    await fs.readFile(path.join(f.hermesRoot, "profiles", "jarvis", ".env"), "utf8"),
    "SECRET=user-data\n",
  );
  assert.equal(await fs.readFile(path.join(repoRoot, "owner-notes.txt"), "utf8"), "keep me\n");
});

async function filesUnder(root: string): Promise<string[]> {
  const entries = await fs.readdir(root, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const entryPath = path.join(root, entry.name);
    return entry.isDirectory() ? filesUnder(entryPath) : [entryPath];
  }));
  return nested.flat();
}

test("every repository-root reference in agents resolves inside staged content", async (t) => {
  const f = await fixture("1.0.0");
  t.after(f.cleanup);

  for (const entry of ["agents", "examples"]) {
    await fs.rm(path.join(f.bundledRoot, entry), { force: true, recursive: true });
    await fs.cp(path.join(workspaceRoot, entry), path.join(f.bundledRoot, entry), {
      recursive: true,
      filter: (source) => !source.split(path.sep).includes("node_modules"),
    });
  }

  const staged = await preparePackagedContent(f.bundledRoot, f.hermesRoot);
  const stagedRealRoot = await fs.realpath(staged.repoRoot);
  let referenceCount = 0;

  for (const agentFile of await filesUnder(path.join(staged.repoRoot, "agents"))) {
    const contents = await fs.readFile(agentFile, "utf8");
    for (const match of contents.matchAll(/\{\{JARVIS_REPO_ROOT\}\}\/([^\s`"'|)\]}]+)/g)) {
      referenceCount += 1;
      const relativeReference = match[1] ?? "";
      const candidateRealPath = await fs.realpath(path.resolve(staged.repoRoot, relativeReference));
      const relativeToStage = path.relative(stagedRealRoot, candidateRealPath);
      assert.ok(
        relativeToStage !== ".." && !relativeToStage.startsWith(`..${path.sep}`) && !path.isAbsolute(relativeToStage),
        `${agentFile} points outside staged content: ${relativeReference}`,
      );
    }
  }

  assert.ok(referenceCount > 0, "the guard must discover at least one repository-root reference");
});
