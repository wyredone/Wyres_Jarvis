import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { apiKeyToAdopt, readProfileApiServerKey } from "./pairing.js";

async function withProfileDir(
  envContents: string | undefined,
  run: (profileDir: string) => Promise<void>,
): Promise<void> {
  const profileDir = await mkdtemp(path.join(tmpdir(), "jarvis-pairing-"));
  try {
    if (envContents !== undefined) {
      await writeFile(path.join(profileDir, ".env"), envContents, "utf8");
    }
    await run(profileDir);
  } finally {
    await rm(profileDir, { recursive: true, force: true });
  }
}

test("a missing key in the .env never triggers adoption", () => {
  assert.equal(apiKeyToAdopt("", undefined, "launch"), undefined);
  assert.equal(apiKeyToAdopt("", undefined, "setup-complete"), undefined);
  assert.equal(apiKeyToAdopt("current", undefined, "launch"), undefined);
  assert.equal(apiKeyToAdopt("current", undefined, "setup-complete"), undefined);
});

test("an empty key in the .env never triggers adoption", () => {
  assert.equal(apiKeyToAdopt("", "", "launch"), undefined);
  assert.equal(apiKeyToAdopt("current", "", "setup-complete"), undefined);
});

test("a key that already matches is not re-adopted", () => {
  assert.equal(apiKeyToAdopt("same", "same", "launch"), undefined);
  assert.equal(apiKeyToAdopt("same", "same", "setup-complete"), undefined);
});

test("launch pairs an unpaired HUD", () => {
  assert.equal(apiKeyToAdopt("", "fresh", "launch"), "fresh");
});

test("launch leaves a user-entered key alone", () => {
  assert.equal(apiKeyToAdopt("user-typed", "fresh", "launch"), undefined);
});

test("a finished GUI wizard adopts the key it just wrote", () => {
  assert.equal(apiKeyToAdopt("", "fresh", "setup-complete"), "fresh");
});

test("a finished GUI wizard replaces a stale key", () => {
  assert.equal(apiKeyToAdopt("stale", "fresh", "setup-complete"), "fresh");
});

test("a missing .env yields no key", async () => {
  await withProfileDir(undefined, async (profileDir) => {
    assert.equal(await readProfileApiServerKey(profileDir), undefined);
  });
});

test("an .env without the key yields no key", async () => {
  await withProfileDir("HERMES_MODEL=test\n", async (profileDir) => {
    assert.equal(await readProfileApiServerKey(profileDir), undefined);
  });
});

test("an .env with an empty key yields no key", async () => {
  await withProfileDir("API_SERVER_KEY=\n", async (profileDir) => {
    assert.equal(await readProfileApiServerKey(profileDir), undefined);
  });
});

test("a plain key value is read from the .env", async () => {
  await withProfileDir("# comment\nAPI_SERVER_KEY=abc123\nOTHER=1\n", async (profileDir) => {
    assert.equal(await readProfileApiServerKey(profileDir), "abc123");
  });
});

test("a quoted key value is unquoted", async () => {
  await withProfileDir("API_SERVER_KEY=\"abc\"\n", async (profileDir) => {
    assert.equal(await readProfileApiServerKey(profileDir), "abc");
  });
});
