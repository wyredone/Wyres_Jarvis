import assert from "node:assert/strict";
import test from "node:test";
import type { WizardContext } from "../context.js";
import { skipVoice, voice } from "./voice.js";

test("Windows voice is an honest non-fatal skip before any prompt or dependency work", async () => {
  const outcome = await voice({ dryRun: false } as WizardContext, "win32");
  assert.equal(outcome.status, "skipped");
  assert.deepEqual(outcome.notes, [
    "Voice isn't available on Windows yet — everything else works; voice lands in a future update.",
  ]);

  const skipped = await skipVoice(undefined, "win32");
  assert.deepEqual(skipped, outcome);
});
