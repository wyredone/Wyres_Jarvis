import { BrowserWindow, Menu, app, clipboard, dialog, ipcMain, nativeImage, shell } from "electron";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHudStateServer, type HudStateServer } from "./state-server.js";
import { getTranscript, listSessions } from "./history.js";
import { DEFAULT_SETTINGS, normalizeSettings, type HudSettings } from "./settings.js";
import { readSetupProgressAt } from "@jarvis/setup/engine";
import { resolveHermesRoot } from "@jarvis/setup/hermes-root";
import { preparePackagedContent } from "./packaged-content.js";
import { resolveRepoRoot } from "./resources.js";
import { preparePackagedSetupContent } from "./setup-readiness.js";
import { fileExists, shouldRunSetupFor } from "./setup-decision.js";
import { createSetupHost, type SetupHost } from "./setup-host.js";
import { apiKeyToAdopt, readProfileApiServerKey, type PairingTrigger } from "./pairing.js";
import { buildContextMenuTemplate } from "./context-menu.js";
import type { SetupAnswer, SetupEvent, SetupPrompt } from "./setup-protocol.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const { repoRoot: bundledRepoRoot, packaged } = resolveRepoRoot({
  isPackaged: app.isPackaged,
  resourcesPath: process.resourcesPath,
});
const iconPath = path.resolve(__dirname, "../build/icon.png");

app.setName("JARVIS HUD");
const dryRun = process.argv.includes("--dry-run");
const setupForced = process.argv.includes("--setup") || process.env.JARVIS_SETUP === "1";

let settings: HudSettings = { ...DEFAULT_SETTINGS };
let settingsPath = "";
let stateServer: HudStateServer | null = null;
let setupHost: SetupHost | null = null;
// Serializes wizard-driven key adoptions so shutdown can await the last one.
let pendingAdoption: Promise<void> = Promise.resolve();
let setupMode = false;
let setupRepoRoot = bundledRepoRoot;
let stopping = false;

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1920,
    height: 1080,
    backgroundColor: "#07090f",
    show: false,
    icon: iconPath,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.resolve(__dirname, "preload.cjs"),
    },
  });

  applyWindowMode(mainWindow);
  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
  });

  void mainWindow.loadFile(pageFor(setupMode));
}

/**
 * Electron has no built-in context menu, so right-clicking the wizard's API-key
 * field did nothing. Registered app-wide rather than per-window so the HUD's own
 * settings fields (index.html #api-key) get it too. Keyboard paste already works
 * on every platform via Electron's default application menu — do not replace or
 * null out that menu, or Cmd+V on macOS stops working.
 */
function registerContextMenu(): void {
  app.on("web-contents-created", (_event, contents) => {
    contents.on("context-menu", (_contextEvent, params) => {
      const template = buildContextMenuTemplate(params);
      if (template.length === 0) return;
      Menu.buildFromTemplate(template).popup({
        window: BrowserWindow.fromWebContents(contents) ?? undefined,
        frame: params.frame ?? undefined,
        x: params.x,
        y: params.y,
      });
    });
  });
}

function pageFor(setup: boolean): string {
  return path.resolve(__dirname, setup ? "../src/setup.html" : "../src/index.html");
}

/**
 * Setup mode is forced by flag or env. Otherwise an unfinished wizard run wins,
 * so quitting mid-setup returns here instead of a half-configured dashboard.
 * With no state file at all we require positive proof of a finished install —
 * a Hermes-installed profile plus its .env — because the wizard writes .env
 * long before it finishes.
 */
async function shouldRunSetup(): Promise<boolean> {
  return shouldRunSetupFor({
    forced: setupForced,
    packagedContentMissing: packaged && !(await repoContentExists()),
    profileDir: jarvisProfileDir(),
    readProgress: readSetupProgressAt,
    exists: fileExists,
  });
}

function jarvisProfileDir(): string {
  return path.join(resolveHermesRoot(), "profiles", "jarvis");
}

async function repoContentExists(): Promise<boolean> {
  try {
    const [agentTemplate, playbooks, demo, sampleApp, marker] = await Promise.all([
      fs.stat(path.join(bundledRepoRoot, "agents", "jarvis")),
      fs.stat(path.join(bundledRepoRoot, "playbooks")),
      fs.stat(path.join(bundledRepoRoot, "demo")),
      fs.stat(path.join(bundledRepoRoot, "examples", "sample-app")),
      fs.stat(path.join(bundledRepoRoot, "jarvis-content.json")),
    ]);
    return agentTemplate.isDirectory()
      && playbooks.isDirectory()
      && demo.isDirectory()
      && sampleApp.isDirectory()
      && marker.isFile();
  } catch {
    return false;
  }
}

function effectiveSettings(): HudSettings {
  return {
    ...settings,
    demoMode: settings.demoMode || process.env.JARVIS_DEMO === "1",
    kiosk: settings.kiosk || process.argv.includes("--kiosk"),
  };
}

function applyWindowMode(window: BrowserWindow): void {
  const kiosk = !setupMode && effectiveSettings().kiosk;
  window.setFullScreen(kiosk);
  window.setMenuBarVisibility(!kiosk);
}

function broadcastSettings(): void {
  const next = effectiveSettings();
  for (const window of BrowserWindow.getAllWindows()) {
    applyWindowMode(window);
    window.webContents.send("settings:changed", next);
  }
}

function broadcast(channel: string, payload: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(channel, payload);
  }
}

async function loadSettings(): Promise<void> {
  try {
    settings = normalizeSettings(JSON.parse(await fs.readFile(settingsPath, "utf8")));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") {
      console.warn("Unable to load HUD settings, using defaults.", error);
    }
    settings = { ...DEFAULT_SETTINGS };
  }
}

async function saveSettings(next: HudSettings): Promise<void> {
  await fs.mkdir(path.dirname(settingsPath), { recursive: true });
  const tmpPath = `${settingsPath}.tmp`;
  await fs.writeFile(tmpPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  await fs.rename(tmpPath, settingsPath);
}

/**
 * Pairs the HUD with the gateway key the wizard wrote into the profile .env.
 * The adopted key is kept in memory even when persisting it fails, so chat
 * still works this session. broadcastSettings() is a no-op with no windows open.
 */
async function adoptApiServerKey(trigger: PairingTrigger): Promise<void> {
  if (dryRun) return;
  const envKey = await readProfileApiServerKey(jarvisProfileDir());
  const next = apiKeyToAdopt(settings.apiKey, envKey, trigger);
  if (next === undefined) return;
  settings = normalizeSettings({ ...settings, apiKey: next });
  try {
    await saveSettings(settings);
  } catch (error) {
    console.warn("Unable to persist the adopted API server key.", error);
  }
  broadcastSettings();
}

async function startStateServer(): Promise<void> {
  if (stateServer) return;
  stateServer = createHudStateServer({
    storageDir: app.getPath("userData"),
    port: effectiveSettings().stateServerPort,
    demoMode: effectiveSettings().demoMode,
  });
  await stateServer.start();
}

async function launchHud(): Promise<void> {
  if (!setupMode) return;
  setupMode = false;
  setupHost?.cancel();
  // The renderer enables BOOT HUD off the broadcast finished event, which can
  // beat a slow adoption write — settle it before reading settings here.
  await pendingAdoption;
  // Empty-only heal: this path also serves BOOT HUD ANYWAY after a failed run,
  // which must never clobber a working key with one the run never touched.
  await adoptApiServerKey("launch");
  await startStateServer();
  const [window] = BrowserWindow.getAllWindows();
  if (window === undefined) {
    createWindow();
    return;
  }
  applyWindowMode(window);
  await window.loadFile(pageFor(false));
}

function relaunchIntoSetup(): void {
  const args = process.argv.slice(1).filter((arg) => arg !== "--setup");
  args.push("--setup");
  app.relaunch({ args });
  app.quit();
}

function registerIpc(): void {
  ipcMain.handle("settings:get", () => effectiveSettings());
  ipcMain.handle("settings:save", async (_event, patch: Partial<HudSettings>) => {
    settings = normalizeSettings({ ...settings, ...patch });
    await saveSettings(settings);
    stateServer?.setDemoMode(effectiveSettings().demoMode);
    broadcastSettings();
    return effectiveSettings();
  });
  // Hermes archives are small and read-only, so the synchronous reads finish in
  // a millisecond or two; keeping them on the main process avoids handing the
  // renderer a filesystem path it could wander away from.
  ipcMain.handle("history:list-sessions", (_event, role: string, offset: unknown) =>
    listSessions(String(role ?? ""), { offset: typeof offset === "number" ? offset : 0 }),
  );
  ipcMain.handle("history:get-transcript", (_event, role: string, sessionId: string) =>
    getTranscript(String(role ?? ""), String(sessionId ?? "")),
  );
  ipcMain.handle("shell:open-external", async (_event, url: string) => {
    const protocol = safeProtocol(url);
    if (protocol !== "http:" && protocol !== "https:") return;
    await shell.openExternal(url);
  });
  // Backs the wizard's PASTE button. Reading the clipboard in the renderer
  // would need a permission dance on file:// pages; a main-process read is one
  // line and behaves identically on macOS, Windows and Linux.
  ipcMain.handle("clipboard:read-text", () => clipboard.readText());
  ipcMain.handle("setup:rerun", async () => {
    const options = {
      type: "question" as const,
      message: "Run setup again?",
      detail: "JARVIS will close and reopen in the setup screen, and the current dashboard session will end.",
      buttons: ["Run Setup", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    };
    const focusedWindow = BrowserWindow.getFocusedWindow();
    const result = focusedWindow === null
      ? await dialog.showMessageBox(options)
      : await dialog.showMessageBox(focusedWindow, options);
    if (result.response === 0) relaunchIntoSetup();
  });
}

function registerSetupIpc(): void {
  setupHost = createSetupHost({
    dryRun,
    packaged,
    repoRoot: setupRepoRoot,
    appVersion: app.getVersion(),
    emitEvent: (event: SetupEvent) => {
      // Pair the moment the API Server step lands: the .env is authoritative
      // right then, even if a later step fails and the user picks BOOT HUD
      // ANYWAY or just quits. Skipped counts too — a skip leaves an earlier
      // run's .env key in place, and adoption no-ops when the .env has none.
      if (event.type === "step-finished" && event.id === "api-server" && event.outcome.status !== "failed") {
        pendingAdoption = pendingAdoption
          .then(() => adoptApiServerKey("setup-complete"))
          .catch((error) => {
            console.warn("Unable to adopt the API server key from setup.", error);
          });
      }
      broadcast("setup:event", event);
    },
    emitPrompt: (prompt: SetupPrompt) => broadcast("setup:prompt", prompt),
  });

  ipcMain.handle("setup:start", async () => {
    if (setupHost === null) return { failed: true };
    const result = await setupHost.start();
    // The finish screen must not appear before the pairing write settles.
    await pendingAdoption;
    return result;
  });
  ipcMain.on("setup:answer", (_event, answer: SetupAnswer) => {
    setupHost?.answer(answer.promptId, answer.value);
  });
  ipcMain.handle("setup:launch-hud", async () => {
    await launchHud();
  });
}

function safeProtocol(url: string): string {
  try {
    return new URL(url).protocol;
  } catch {
    return "";
  }
}

app
  .whenReady()
  .then(async () => {
    // Dev runs use the bare electron binary, whose dock icon is Electron's;
    // packaged builds get the bundle icon from electron-builder instead.
    if (process.platform === "darwin" && !app.isPackaged) {
      const icon = nativeImage.createFromPath(iconPath);
      if (!icon.isEmpty()) app.dock?.setIcon(icon);
    }

    const userData = app.getPath("userData");
    settingsPath = path.join(userData, "settings.json");
    await loadSettings();

    setupMode = await shouldRunSetup();
    if (setupMode && packaged) {
      const prepared = await preparePackagedSetupContent({
        bundledRoot: bundledRepoRoot,
        hermesRoot: resolveHermesRoot(),
        prepare: preparePackagedContent,
        showErrorBox: (title, content) => dialog.showErrorBox(title, content),
      });
      setupMode = prepared.setupMode;
      setupRepoRoot = prepared.repoRoot;
    }
    if (!setupMode) await adoptApiServerKey("launch");
    registerIpc();
    registerContextMenu();
    if (setupMode) {
      registerSetupIpc();
    } else {
      await startStateServer();
    }

    createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  })
  .catch((error) => {
    console.error("Unable to start JARVIS HUD.", error);
    process.exitCode = 1;
  });

// Setup is a one-shot flow: closing its window ends the session on every
// platform rather than stranding a half-unwound run behind an empty dock icon.
app.on("window-all-closed", () => {
  setupHost?.cancel();
  if (setupMode || process.platform !== "darwin") {
    app.quit();
  }
});

let setupDrained = false;
app.on("before-quit", (event) => {
  setupHost?.cancel();
  // A cancelled setup run still has to persist its telemetry (abandoned runs
  // are the signal). Electron won't wait for pending promises, so quitting is
  // deferred until the host settles — capped so a wedged flush can't trap the
  // process. The cancel above rejects all prompts, so settling is quick.
  if (setupHost !== null && !setupDrained) {
    setupDrained = true;
    event.preventDefault();
    const cap = new Promise<void>((resolve) => setTimeout(resolve, 5000));
    const host = setupHost;
    // Drain the host BEFORE reading pendingAdoption: an API-step finish during
    // the drain enqueues a new adoption, and a snapshot taken now would miss it.
    const drain = (async () => {
      await host.idle();
      await pendingAdoption;
    })();
    void Promise.race([drain, cap]).finally(() => {
      app.quit();
    });
    return;
  }
  if (!stateServer || stopping) {
    return;
  }

  event.preventDefault();
  stopping = true;
  void stateServer
    .stop()
    .catch((error) => {
      console.error("Unable to stop HUD state server cleanly.", error);
    })
    .finally(() => {
      app.quit();
    });
});
