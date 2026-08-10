import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { WizardContext } from "./context.js";
import { removeEnv, removeEnvText } from "./env-file.js";

function dryRunContext(profileDir: string): WizardContext {
  return {
    dryRun: true,
    profileDir,
    io: { note(): void {} },
  } as unknown as WizardContext;
}

test("removeEnvText removes a present key", () => {
  assert.equal(removeEnvText("KEEP=1\nDROP=2\n", ["DROP"]), "KEEP=1\n");
});

test("removeEnvText returns the input unchanged when the key is absent", () => {
  const existing = "# config\n\nKEEP=1\n";
  assert.strictEqual(removeEnvText(existing, ["MISSING"]), existing);
});

test("removeEnvText preserves comments and blank lines", () => {
  const existing = "# heading\n\nDROP=2\n\nKEEP=1\n# footer\n";
  assert.equal(removeEnvText(existing, ["DROP"]), "# heading\n\n\nKEEP=1\n# footer\n");
});

test("removeEnvText returns an empty string when all keys are removed", () => {
  assert.equal(removeEnvText("FIRST=1\nSECOND=2\n", ["FIRST", "SECOND"]), "");
});

test("removeEnv writes nothing in dry-run mode", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "jarvis-env-file-dry-run-"));
  const envPath = path.join(root, ".env");
  const existing = "KEEP=1\nDROP=2\n";
  try {
    await writeFile(envPath, existing, "utf8");

    await removeEnv(dryRunContext(root), envPath, ["DROP"]);

    assert.equal(await readFile(envPath, "utf8"), existing);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
