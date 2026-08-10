import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { readHermesRootPointer } from "./hermes-root-pointer.js";
import {
  hermesRootPointerPath,
  isPlatformDefaultHermesRoot,
  resolveHermesRoot,
} from "./hermes-root.js";

const missingPointer = (): never => {
  throw new Error("ENOENT");
};
const POSIX_DEFAULT_DIRECTORY = ".hermes";

test("resolveHermesRoot honors HERMES_HOME on Windows", () => {
  const homeDir = String.raw`C:\Users\Jarvis`;
  const hermesHome = String.raw`D:\Hermes`;
  assert.equal(
    resolveHermesRoot(
      { HERMES_HOME: `  ${hermesHome}  `, LOCALAPPDATA: String.raw`C:\ignored` },
      { platform: "win32", homeDir },
    ),
    path.win32.resolve(hermesHome),
  );
});

test("resolveHermesRoot honors HERMES_HOME on POSIX", () => {
  const homeDir = "/home/jarvis";
  assert.equal(
    resolveHermesRoot({ HERMES_HOME: "  /srv/jarvis-hermes  " }, { platform: "linux", homeDir }),
    "/srv/jarvis-hermes",
  );
});

test("resolveHermesRoot expands a tilde-prefixed HERMES_HOME on POSIX", () => {
  assert.equal(
    resolveHermesRoot(
      { HERMES_HOME: "~/managed/hermes" },
      { platform: "linux", homeDir: "/home/jarvis" },
    ),
    "/home/jarvis/managed/hermes",
  );
});

test("resolveHermesRoot expands a tilde-prefixed HERMES_HOME on Windows", () => {
  const homeDir = String.raw`C:\Users\Jarvis`;
  assert.equal(
    resolveHermesRoot(
      { HERMES_HOME: String.raw`~\managed\hermes` },
      { platform: "win32", homeDir },
    ),
    path.win32.join(homeDir, "managed", "hermes"),
  );
});

test("resolveHermesRoot converts a profile HERMES_HOME to its root", () => {
  assert.equal(
    resolveHermesRoot(
      { HERMES_HOME: "/srv/jarvis-hermes/profiles/jarvis" },
      { platform: "darwin", homeDir: "/Users/jarvis" },
    ),
    "/srv/jarvis-hermes",
  );
});

test("hermesRootPointerPath uses the Windows roaming-app-data directory", () => {
  const appData = String.raw`D:\Profiles\Jarvis\Roaming`;
  assert.equal(
    hermesRootPointerPath(
      { APPDATA: `  ${appData}  ` },
      { platform: "win32", homeDir: String.raw`C:\Users\Jarvis` },
    ),
    path.win32.join(appData, "jarvis", "hermes-root"),
  );
});

test("resolveHermesRoot uses LOCALAPPDATA on Windows", () => {
  const homeDir = String.raw`C:\Users\Jarvis`;
  const localAppData = path.win32.join(homeDir, "AppData", "Local");
  assert.equal(
    resolveHermesRoot(
      { LOCALAPPDATA: localAppData },
      { platform: "win32", homeDir, readFileSync: missingPointer },
    ),
    path.win32.join(localAppData, "hermes"),
  );
});

test("resolveHermesRoot falls back to homedir/AppData/Local on Windows", () => {
  const homeDir = String.raw`C:\Users\Jarvis`;
  assert.equal(
    resolveHermesRoot({}, { platform: "win32", homeDir, readFileSync: missingPointer }),
    path.win32.join(homeDir, "AppData", "Local", "hermes"),
  );
});

for (const empty of ["", "   "]) {
  test(`resolveHermesRoot treats LOCALAPPDATA=${JSON.stringify(empty)} as unset`, () => {
    const homeDir = String.raw`C:\Users\Jarvis`;
    assert.equal(
      resolveHermesRoot(
        { LOCALAPPDATA: empty },
        { platform: "win32", homeDir, readFileSync: missingPointer },
      ),
      path.win32.join(homeDir, "AppData", "Local", "hermes"),
    );
  });
}

test("resolveHermesRoot uses the home-directory default on POSIX", () => {
  const homeDir = "/home/jarvis";
  assert.equal(
    resolveHermesRoot({}, { platform: "linux", homeDir, readFileSync: missingPointer }),
    path.posix.join(homeDir, POSIX_DEFAULT_DIRECTORY),
  );
});

for (const empty of ["", "   "]) {
  test(`resolveHermesRoot treats HERMES_HOME=${JSON.stringify(empty)} as unset`, () => {
    const homeDir = "/home/jarvis";
    assert.equal(
      resolveHermesRoot(
        { HERMES_HOME: empty },
        { platform: "linux", homeDir, readFileSync: missingPointer },
      ),
      path.posix.join(homeDir, POSIX_DEFAULT_DIRECTORY),
    );
  });
}

test("resolveHermesRoot ignores a whitespace-only persisted pointer", () => {
  const homeDir = "/home/jarvis";
  assert.equal(
    resolveHermesRoot(
      {},
      { platform: "linux", homeDir, readFileSync: () => "  \n" },
    ),
    path.posix.join(homeDir, POSIX_DEFAULT_DIRECTORY),
  );
});

test("resolveHermesRoot reads the persisted pointer before the platform default", () => {
  const homeDir = mkdtempSync(path.join(os.tmpdir(), "jarvis-hermes-pointer-"));
  try {
    const target = path.join(homeDir, "persisted-hermes");
    mkdirSync(path.join(target, "profiles"), { recursive: true });
    const pointerPath = hermesRootPointerPath({}, { platform: process.platform, homeDir });
    mkdirSync(path.dirname(pointerPath), { recursive: true });
    writeFileSync(pointerPath, `  ${target}\n`, "utf8");

    assert.equal(
      resolveHermesRoot({}, { platform: process.platform, homeDir }),
      target,
      "the pointer beats the platform default",
    );
  } finally {
    rmSync(homeDir, { force: true, recursive: true });
  }
});

test("readHermesRootPointer accepts only the first line of a valid absolute target", () => {
  const root = String.raw`D:\Hermes Root`;
  assert.equal(
    readHermesRootPointer(
      {},
      {
        platform: "win32",
        homeDir: String.raw`C:\Users\Jarvis`,
        readFileSync: () => `  ${root}  \r\nC:\ignored`,
        existsSync: (candidate) => candidate === path.win32.join(root, "profiles"),
      },
    ),
    root,
  );
});

test("resolveHermesRoot ignores a relative persisted pointer", () => {
  assert.equal(
    resolveHermesRoot(
      {},
      {
        platform: "linux",
        homeDir: "/home/jarvis",
        readFileSync: () => "relative/hermes\n",
        existsSync: () => true,
      },
    ),
    "/home/jarvis/.hermes",
  );
});

test("resolveHermesRoot ignores a pointer target without profiles", () => {
  assert.equal(
    resolveHermesRoot(
      {},
      {
        platform: "win32",
        homeDir: String.raw`C:\Users\Jarvis`,
        readFileSync: () => String.raw`D:\BrokenHermes`,
        existsSync: () => false,
      },
    ),
    String.raw`C:\Users\Jarvis\AppData\Local\hermes`,
  );
});

test("isPlatformDefaultHermesRoot compares Windows paths case-insensitively", () => {
  assert.equal(
    isPlatformDefaultHermesRoot(
      String.raw`c:\users\jarvis\appdata\local\HERMES`,
      { LOCALAPPDATA: String.raw`C:\Users\Jarvis\AppData\Local` },
      { platform: "win32", homeDir: String.raw`C:\Users\Jarvis` },
    ),
    true,
  );
});

test("resolveHermesRoot gives HERMES_HOME precedence over the persisted pointer", () => {
  let pointerRead = false;
  assert.equal(
    resolveHermesRoot(
      { HERMES_HOME: "/srv/environment-hermes" },
      {
        platform: "linux",
        homeDir: "/home/jarvis",
        readFileSync: () => {
          pointerRead = true;
          return "/srv/persisted-hermes\n";
        },
      },
    ),
    "/srv/environment-hermes",
  );
  assert.equal(pointerRead, false, "the environment override bypasses the persisted pointer");
});
