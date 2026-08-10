import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import type { WizardContext } from "./context.js";
import {
  SecurityPolicyError,
  assertCommandInvocationAllowed,
  validateExternalUrl,
} from "./security.js";

const posixCtx = {
  repoRoot: "/opt/jarvis",
  hermesRoot: "/home/jarvis/.hermes",
  hermesAgentDir: "/home/jarvis/.hermes/hermes-agent",
} as WizardContext;

const windowsRoot = String.raw`C:\Users\Jarvis\AppData\Local\hermes`;
const windowsCtx = {
  repoRoot: String.raw`D:\Projects\Wyres_Jarvis`,
  hermesRoot: windowsRoot,
  hermesAgentDir: path.win32.join(windowsRoot, "hermes-agent"),
} as WizardContext;

test("command policy allows known bare commands and rejects unknown executables", () => {
  assert.doesNotThrow(() => assertCommandInvocationAllowed(posixCtx, "git", ["--version"]));
  assert.throws(
    () => assertCommandInvocationAllowed(posixCtx, "totally-unexpected-tool", []),
    SecurityPolicyError,
  );
});

test("command policy allows only expected managed absolute executable paths", () => {
  const managedPython = path.win32.join(windowsCtx.hermesAgentDir, "venv", "Scripts", "python.exe");
  assert.doesNotThrow(() =>
    assertCommandInvocationAllowed(windowsCtx, managedPython, ["--version"], { platform: "win32" }),
  );
  assert.throws(
    () => assertCommandInvocationAllowed(
      windowsCtx,
      String.raw`C:\Temp\python.exe`,
      ["--version"],
      { platform: "win32" },
    ),
    SecurityPolicyError,
  );
});

test("Windows build output may launch the freshly built installer but not arbitrary outside executables", () => {
  const installer = path.win32.join(windowsCtx.repoRoot, "hud", "dist-app", "JARVIS HUD Setup 1.3.12.exe");
  assert.doesNotThrow(() =>
    assertCommandInvocationAllowed(windowsCtx, installer, [], { platform: "win32" }),
  );
  assert.throws(
    () => assertCommandInvocationAllowed(
      windowsCtx,
      String.raw`D:\Downloads\JARVIS HUD Setup 1.3.12.exe`,
      [],
      { platform: "win32" },
    ),
    SecurityPolicyError,
  );
});

test("command arguments reject NUL bytes", () => {
  assert.throws(
    () => assertCommandInvocationAllowed(posixCtx, "git", ["status\0--porcelain"]),
    SecurityPolicyError,
  );
});

test("URL policy allows HTTPS and loopback HTTP only", () => {
  assert.equal(validateExternalUrl("https://api.slack.com/apps").protocol, "https:");
  assert.equal(validateExternalUrl("http://127.0.0.1:3000/health").protocol, "http:");
  assert.throws(() => validateExternalUrl("http://example.com"), SecurityPolicyError);
  assert.throws(() => validateExternalUrl("javascript:alert(1)"), SecurityPolicyError);
  assert.throws(() => validateExternalUrl("file:///etc/passwd"), SecurityPolicyError);
  assert.throws(() => validateExternalUrl("https://user:pass@example.com"), SecurityPolicyError);
});
