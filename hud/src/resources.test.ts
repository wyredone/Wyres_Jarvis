import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PACKAGED_CONTENT_DIRECTORY, readElectronRuntime, resolveRepoRoot } from "./resources.js";
import fs from "node:fs";

test("resolveRepoRoot uses the workspace root in development", () => {
  const expected = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  assert.deepEqual(resolveRepoRoot({ isPackaged: false }), {
    repoRoot: expected,
    packaged: false,
  });
});

test("resolveRepoRoot uses bundled jarvis-content when packaged", () => {
  const resourcesPath = path.resolve("/opt/jarvis/resources");
  assert.deepEqual(resolveRepoRoot({ isPackaged: true, resourcesPath }), {
    repoRoot: path.join(resourcesPath, PACKAGED_CONTENT_DIRECTORY),
    packaged: true,
  });
});

test("setup-host can be imported under plain Node without loading Electron", async () => {
  const setupHost = await import("./setup-host.js");
  assert.equal(typeof setupHost.createSetupHost, "function");
});

test("missing Electron is treated as a development runtime", () => {
  const missing = Object.assign(new Error("Cannot find module 'electron'"), { code: "MODULE_NOT_FOUND" });
  assert.deepEqual(
    readElectronRuntime(() => {
      throw missing;
    }),
    { isPackaged: false, resourcesPath: process.cwd() },
  );
});

test("Electron loader failures other than MODULE_NOT_FOUND are not hidden", () => {
  assert.throws(
    () => readElectronRuntime(() => {
      throw Object.assign(new Error("broken Electron install"), { code: "EACCES" });
    }),
    /broken Electron install/,
  );
});

test("the packaged-content marker stays in lockstep with the HUD version", () => {
  const hudRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const appPackage = JSON.parse(fs.readFileSync(path.join(hudRoot, "package.json"), "utf8")) as { version: string };
  const marker = JSON.parse(fs.readFileSync(path.join(hudRoot, "build", "jarvis-content.json"), "utf8")) as {
    version: string;
  };
  assert.equal(marker.version, appPackage.version);
});

test("examples are packaged without checkout dependencies", () => {
  const hudRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const appPackage = JSON.parse(fs.readFileSync(path.join(hudRoot, "package.json"), "utf8")) as {
    build: { extraResources: Array<{ from: string; filter?: string[] }> };
  };
  const examples = appPackage.build.extraResources.find((resource) => resource.from === "../examples");

  assert.ok(examples, "examples must be included in jarvis-content");
  assert.ok(examples.filter?.includes("!**/node_modules/**"), "examples/node_modules must not be packaged");
});
