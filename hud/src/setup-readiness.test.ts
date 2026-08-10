import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { preparePackagedSetupContent } from "./setup-readiness.js";

test("packaged content preparation failure reports the destination and opens the dashboard", async () => {
  const bundledRoot = path.resolve("/bundled/jarvis-content");
  const hermesRoot = path.resolve("/user/hermes");
  const errorBoxes: Array<{ title: string; content: string }> = [];

  const result = await preparePackagedSetupContent({
    bundledRoot,
    hermesRoot,
    prepare: async () => {
      throw new Error("disk is full");
    },
    showErrorBox: (title, content) => errorBoxes.push({ title, content }),
  });

  assert.deepEqual(result, { setupMode: false, repoRoot: bundledRoot });
  assert.equal(errorBoxes.length, 1);
  assert.match(errorBoxes[0]?.content ?? "", /disk is full/);
  assert.ok(errorBoxes[0]?.content.includes(path.join(hermesRoot, "jarvis-content")));
  assert.match(errorBoxes[0]?.content ?? "", /dashboard will open instead/i);
});
