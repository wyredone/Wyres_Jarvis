import { contextBridge, ipcRenderer } from "electron";
import { pathToFileURL } from "url";
import type { HudSettings } from "./settings.js";
import type { SessionListResult, TranscriptResult } from "./history.js";
import type { SetupAnswerValue, SetupEvent, SetupPrompt } from "./setup-protocol.js";

export interface JarvisBridge {
  platform: NodeJS.Platform;
  getSettings(): Promise<HudSettings>;
  saveSettings(patch: Partial<HudSettings>): Promise<HudSettings>;
  onSettingsChanged(callback: (settings: HudSettings) => void): () => void;
  pathToFileUrl(filePath: string): string;
  openExternal(url: string): Promise<void>;
  readClipboardText(): Promise<string>;
  rerunSetup(): Promise<void>;
  listSessions(role: string, offset?: number): Promise<SessionListResult>;
  getTranscript(role: string, sessionId: string): Promise<TranscriptResult>;
  startSetup(): Promise<{ failed: boolean }>;
  launchHud(): Promise<void>;
  answerPrompt(promptId: string, value: SetupAnswerValue): void;
  onSetupEvent(callback: (event: SetupEvent) => void): () => void;
  onSetupPrompt(callback: (prompt: SetupPrompt) => void): () => void;
}

const bridge: JarvisBridge = {
  platform: process.platform,
  getSettings: () => ipcRenderer.invoke("settings:get") as Promise<HudSettings>,
  saveSettings: (patch) => ipcRenderer.invoke("settings:save", patch) as Promise<HudSettings>,
  onSettingsChanged: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, settings: HudSettings): void => {
      callback(settings);
    };
    ipcRenderer.on("settings:changed", handler);
    return () => {
      ipcRenderer.off("settings:changed", handler);
    };
  },
  pathToFileUrl: (filePath) => pathToFileURL(filePath).toString(),
  openExternal: (url) => ipcRenderer.invoke("shell:open-external", url) as Promise<void>,
  readClipboardText: () => ipcRenderer.invoke("clipboard:read-text") as Promise<string>,
  rerunSetup: () => ipcRenderer.invoke("setup:rerun") as Promise<void>,
  listSessions: (role, offset) => ipcRenderer.invoke("history:list-sessions", role, offset) as Promise<SessionListResult>,
  getTranscript: (role, sessionId) => ipcRenderer.invoke("history:get-transcript", role, sessionId) as Promise<TranscriptResult>,
  startSetup: () => ipcRenderer.invoke("setup:start") as Promise<{ failed: boolean }>,
  launchHud: () => ipcRenderer.invoke("setup:launch-hud") as Promise<void>,
  answerPrompt: (promptId, value) => {
    ipcRenderer.send("setup:answer", { promptId, value });
  },
  onSetupEvent: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, setupEvent: SetupEvent): void => {
      callback(setupEvent);
    };
    ipcRenderer.on("setup:event", handler);
    return () => {
      ipcRenderer.off("setup:event", handler);
    };
  },
  onSetupPrompt: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, prompt: SetupPrompt): void => {
      callback(prompt);
    };
    ipcRenderer.on("setup:prompt", handler);
    return () => {
      ipcRenderer.off("setup:prompt", handler);
    };
  },
};

contextBridge.exposeInMainWorld("jarvis", bridge);
