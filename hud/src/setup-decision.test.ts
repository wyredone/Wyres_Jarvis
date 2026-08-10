import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { shouldRunSetupFor, type SetupDecisionInput } from "./setup-decision.js";

const profileDir = "/h/profiles/jarvis";

const decide = (overrides: Partial<SetupDecisionInput> = {}): Promise<boolean> =>
  shouldRunSetupFor({
    forced: false,
    packagedContentMissing: false,
    profileDir,
    readProgress: async () => undefined,
    exists: async () => false,
    ...overrides,
  });

const existsFor = (...names: string[]): SetupDecisionInput["exists"] => {
  const present = new Set(names);
  return async (filePath) => present.has(path.basename(filePath));
};

test("forced setup runs even when progress says setup completed", async () => {
  assert.equal(
    await decide({
      forced: true,
      readProgress: async () => ({ version: 1, steps: {}, completed: true }),
    }),
    true,
  );
});

test("missing packaged content opens the dashboard even when setup is forced", async () => {
  assert.equal(await decide({ forced: true, packagedContentMissing: true }), false);
});

test("completed progress opens the dashboard", async () => {
  assert.equal(
    await decide({
      readProgress: async () => ({ version: 1, steps: {}, completed: true }),
    }),
    false,
  );
});

test("unfinished progress returns to the wizard", async () => {
  assert.equal(
    await decide({
      readProgress: async () => ({ version: 1, steps: { profile: "failed" }, completed: false }),
    }),
    true,
  );
});

test("an interrupted install with only a .env returns to the wizard", async () => {
  assert.equal(await decide({ exists: existsFor(".env") }), true);
});

test("a pre-v1.3.0 install with all profile markers opens the dashboard", async () => {
  assert.equal(await decide({ exists: existsFor(".env", "SOUL.md", "config.yaml") }), false);
});

test("partial legacy profile markers do not prove setup completed", async () => {
  assert.equal(await decide({ exists: existsFor(".env", "SOUL.md") }), true);
});

test("an install with no progress or profile markers returns to the wizard", async () => {
  assert.equal(await decide(), true);
});

test("a corrupt state falls back to complete marker proof", async () => {
  const corruptState = async (): Promise<undefined> => undefined;

  assert.equal(
    await decide({
      readProgress: corruptState,
      exists: existsFor(".env", "SOUL.md", "config.yaml"),
    }),
    false,
  );
  assert.equal(
    await decide({ readProgress: corruptState, exists: existsFor(".env") }),
    true,
  );
});

test("wizard-created non-profile files do not prove setup completed", async () => {
  assert.equal(
    await decide({ exists: existsFor("operations.md", "knowledge", "skills") }),
    true,
  );
});
