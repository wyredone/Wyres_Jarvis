import { constants as fsConstants } from "node:fs";
import {
  access,
  mkdir,
  mkdtemp,
  open,
  readdir,
  rm,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  resolve,
} from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const distDir = resolve(scriptDir, "..", "dist-app");
const payloadName = "app-64.7z";
const executableName = "JARVIS HUD.exe";

function isTargetInstaller(name) {
  return (
    /win-x64\.exe$/i.test(name) ||
    /^JARVIS HUD Setup .+\.exe$/i.test(name)
  );
}

async function cachedSevenZipCandidates(cacheRoot) {
  const toolsetRoot = join(cacheRoot, "7zip@1.0.0");
  let entries;

  try {
    entries = await readdir(toolsetRoot, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") {
      return [];
    }
    throw error;
  }

  const names = process.platform === "win32"
    ? ["7za.exe", "7zz.exe"]
    : ["7za", "7zz"];
  const candidates = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    for (const name of names) {
      candidates.push(join(toolsetRoot, entry.name, "bin", name));
    }
  }

  return candidates;
}

function defaultCacheRoots() {
  const roots = [];
  const configuredCache = process.env.ELECTRON_BUILDER_CACHE?.trim();

  if (configuredCache && isAbsolute(configuredCache)) {
    roots.push(configuredCache);
  }

  if (process.platform === "darwin") {
    roots.push(join(homedir(), "Library", "Caches", "electron-builder"));
  } else if (process.platform === "win32") {
    if (process.env.LOCALAPPDATA) {
      roots.push(join(process.env.LOCALAPPDATA, "electron-builder", "Cache"));
    }
    roots.push(join(tmpdir(), "electron-builder-cache"));
  } else {
    roots.push(
      process.env.XDG_CACHE_HOME
        ? join(process.env.XDG_CACHE_HOME, "electron-builder")
        : join(homedir(), ".cache", "electron-builder"),
    );
  }

  return [...new Set(roots)];
}

function canRunSevenZip(candidate) {
  const result = spawnSync(candidate, ["i"], {
    stdio: "ignore",
    windowsHide: true,
  });
  return !result.error && result.status === 0;
}

async function findSevenZip() {
  const candidates = [];
  const configuredBinary = process.env.ELECTRON_BUILDER_7ZIP_PATH?.trim();

  if (configuredBinary) {
    candidates.push(configuredBinary);
  }

  for (const cacheRoot of defaultCacheRoots()) {
    candidates.push(...await cachedSevenZipCandidates(cacheRoot));
  }

  candidates.push(
    ...(process.platform === "win32"
      ? ["7za.exe", "7zz.exe", "7z.exe"]
      : ["7za", "7zz", "7z"]),
  );

  for (const candidate of [...new Set(candidates)]) {
    if (canRunSevenZip(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    "7-Zip was not found. Run electron-builder first, or set " +
      "ELECTRON_BUILDER_7ZIP_PATH to its 7za/7zz executable.",
  );
}

function runSevenZip(sevenZip, args, context) {
  const result = spawnSync(sevenZip, args, {
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
    windowsHide: true,
  });

  if (!result.error && result.status === 0) {
    return;
  }

  const output = [result.stdout, result.stderr]
    .filter(Boolean)
    .join("\n")
    .trim()
    .split(/\r?\n/)
    .slice(-8)
    .join("\n");
  const reason = result.error?.message ?? `7-Zip exited with code ${result.status}`;
  throw new Error(`${context}: ${reason}${output ? `\n${output}` : ""}`);
}

async function findFilesNamed(root, expectedName) {
  let entries;

  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") {
      return [];
    }
    throw error;
  }

  const matches = [];
  for (const entry of entries) {
    const entryPath = join(root, entry.name);
    if (entry.isDirectory()) {
      matches.push(...await findFilesNamed(entryPath, expectedName));
    } else if (entry.isFile() && entry.name === expectedName) {
      matches.push(entryPath);
    }
  }
  return matches;
}

function machineDescription(machine) {
  const descriptions = new Map([
    [0x014c, "x86"],
    [0x8664, "x86-64"],
    [0xaa64, "ARM64"],
  ]);
  return descriptions.get(machine) ?? "unknown";
}

async function assertPe32PlusX64(executablePath) {
  const file = await open(executablePath, "r");

  try {
    const { size } = await file.stat();
    const dosHeader = Buffer.alloc(64);
    const dosRead = await file.read(dosHeader, 0, dosHeader.length, 0);

    if (dosRead.bytesRead < dosHeader.length || dosHeader.toString("ascii", 0, 2) !== "MZ") {
      throw new Error(`${executableName} does not have a valid DOS/PE header`);
    }

    const peOffset = dosHeader.readUInt32LE(0x3c);
    if (peOffset < 64 || peOffset + 26 > size) {
      throw new Error(`${executableName} has an invalid PE header offset`);
    }

    const peHeader = Buffer.alloc(26);
    const peRead = await file.read(peHeader, 0, peHeader.length, peOffset);
    if (
      peRead.bytesRead < peHeader.length ||
      !peHeader.subarray(0, 4).equals(Buffer.from([0x50, 0x45, 0x00, 0x00]))
    ) {
      throw new Error(`${executableName} does not have a valid PE signature`);
    }

    const machine = peHeader.readUInt16LE(4);
    const optionalHeaderMagic = peHeader.readUInt16LE(24);

    if (machine !== 0x8664 || optionalHeaderMagic !== 0x020b) {
      throw new Error(
        `${executableName} is machine 0x${machine.toString(16).padStart(4, "0")} ` +
          `(${machineDescription(machine)}) with optional-header magic ` +
          `0x${optionalHeaderMagic.toString(16).padStart(4, "0")}; ` +
          "expected PE32+ x86-64 (machine 0x8664, magic 0x020b)",
      );
    }
  } finally {
    await file.close();
  }
}

async function verifyInstaller(sevenZip, installerPath) {
  const temporaryRoot = await mkdtemp(join(tmpdir(), "jarvis-win-artifact-"));
  const installerExtractDir = join(temporaryRoot, "installer");
  const payloadExtractDir = join(temporaryRoot, "payload");

  try {
    await mkdir(installerExtractDir, { recursive: true });
    runSevenZip(
      sevenZip,
      ["x", "-y", `-o${installerExtractDir}`, installerPath, `$PLUGINSDIR/${payloadName}`],
      `could not inspect ${basename(installerPath)}`,
    );

    const payloads = await findFilesNamed(installerExtractDir, payloadName);
    if (payloads.length !== 1) {
      throw new Error(
        `${basename(installerPath)} does not contain exactly one ${payloadName} ` +
          `(found ${payloads.length}); the installer is not a verified x64 artifact`,
      );
    }

    await mkdir(payloadExtractDir, { recursive: true });
    runSevenZip(
      sevenZip,
      ["x", "-y", `-o${payloadExtractDir}`, payloads[0], executableName],
      `could not inspect ${payloadName} in ${basename(installerPath)}`,
    );

    const executables = await findFilesNamed(payloadExtractDir, executableName);
    if (executables.length !== 1) {
      throw new Error(
        `${payloadName} in ${basename(installerPath)} does not contain exactly one ` +
          `${executableName} (found ${executables.length})`,
      );
    }

    await assertPe32PlusX64(executables[0]);
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

async function main() {
  await access(distDir, fsConstants.R_OK);
  const artifacts = (await readdir(distDir, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && isTargetInstaller(entry.name))
    .map((entry) => join(distDir, entry.name))
    .sort((left, right) => left.localeCompare(right));

  if (artifacts.length === 0) {
    throw new Error(
      `no Windows x64 installers found in ${distDir}; expected *win-x64.exe ` +
        "or JARVIS HUD Setup *.exe",
    );
  }

  const sevenZip = await findSevenZip();
  const failures = [];

  for (const artifact of artifacts) {
    try {
      await verifyInstaller(sevenZip, artifact);
      console.log(
        `[verify-win-artifact] OK: ${basename(artifact)} contains ${payloadName} ` +
          `with a PE32+ x86-64 ${executableName}`,
      );
    } catch (error) {
      failures.push(`${basename(artifact)}: ${error.message}`);
    }
  }

  if (failures.length > 0) {
    throw new Error(
      `${failures.length} Windows installer verification failure(s):\n- ` +
        failures.join("\n- "),
    );
  }

  console.log(`[verify-win-artifact] Verified ${artifacts.length} installer(s).`);
}

main().catch((error) => {
  console.error(`[verify-win-artifact] ERROR: ${error.message}`);
  process.exitCode = 1;
});
