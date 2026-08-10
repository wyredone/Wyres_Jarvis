import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { WizardError, type WizardContext } from "../context.js";
import type { SetupIO } from "../io.js";
import { installApp, isWindowsInstallerName, selectWindowsAppPids } from "./install-app.js";

test("Windows app install builds the NSIS target and describes launching its installer", async () => {
  const emitted: string[] = [];
  const io = {
    inheritsStdio: false,
    note: (text: string) => {
      emitted.push(text);
    },
  } as unknown as SetupIO;
  const repoRoot = path.resolve("/tmp/jarvis checkout");
  const ctx = {
    dryRun: true,
    io,
    repoRoot,
    homeDir: path.resolve("/tmp/home"),
  } as WizardContext;

  const outcome = await installApp(ctx, "win32");
  assert.equal(outcome.status, "done");
  assert.match(emitted.join(" "), /pnpm exec electron-builder --win nsis/);
  assert.match(outcome.notes.join(" "), /freshly built NSIS installer/);
  assert.match(outcome.notes.join(" "), /taskbar or Start menu/);
});

test("Windows installer discovery accepts NSIS executables only", () => {
  assert.equal(isWindowsInstallerName("JARVIS HUD Setup 1.3.2.exe"), true);
  assert.equal(isWindowsInstallerName("latest.yml"), false);
  assert.equal(isWindowsInstallerName("JARVIS HUD Setup.exe.blockmap"), false);
});

test("packaged setup skips app installation because the running app is already installed", async () => {
  let installerCalled = false;
  const ctx = {
    dryRun: false,
    packaged: true,
    io: { inheritsStdio: false },
  } as WizardContext;

  const outcome = await installApp(ctx, "win32", async () => {
    installerCalled = true;
    return { status: "done", notes: [] };
  });

  assert.equal(installerCalled, false);
  assert.equal(outcome.status, "skipped");
  assert.match(outcome.notes.join(" "), /already installed/);
});

test("Windows app shutdown preserves the current packaged process tree", () => {
  const selection = selectWindowsAppPids([
    { ProcessId: 100, ParentProcessId: 1, Name: "JARVIS HUD.exe" },
    { ProcessId: 101, ParentProcessId: 100, Name: "JARVIS HUD.exe" },
    { ProcessId: 102, ParentProcessId: 101, Name: "JARVIS HUD.exe" },
    { ProcessId: 200, ParentProcessId: 1, Name: "JARVIS HUD.exe" },
    { ProcessId: 201, ParentProcessId: 200, Name: "JARVIS HUD.exe" },
    { ProcessId: 300, ParentProcessId: 1, Name: "unrelated.exe" },
  ], 100);

  assert.deepEqual(selection, { pids: [200], preservedCurrentTree: true });
});

test("app installation failures become an honest non-fatal skip", async () => {
  const ctx = {
    dryRun: false,
    io: { inheritsStdio: false },
  } as WizardContext;
  const outcome = await installApp(ctx, "win32", async () => {
    throw new WizardError("electron-builder could not download NSIS.", "Check the proxy.");
  });

  assert.equal(outcome.status, "skipped");
  assert.match(outcome.notes.join(" "), /electron-builder could not download NSIS/);
  assert.match(outcome.notes.join(" "), /desktop app shortcut was not created/);
  assert.match(outcome.notes.join(" "), /still runs from the launcher or directly from this checkout/);
  assert.match(outcome.notes.join(" "), /Run pnpm run install-app any time to retry\./);
});
