import assert from "node:assert/strict";
import test from "node:test";
import { setupStepIntros } from "./setup-copy.js";

test("setup copy describes native Windows requirements and launch surfaces", () => {
  const intros = setupStepIntros("Win32");
  assert.match(intros.preflight ?? "", /Node, and PowerShell/);
  assert.doesNotMatch(intros.preflight ?? "", /curl/);
  assert.match(intros.voice ?? "", /not available on Windows yet/);
  assert.match(intros["install-app"] ?? "", /taskbar or Start menu/);
  assert.doesNotMatch(intros["install-app"] ?? "", /Dock/);
});
