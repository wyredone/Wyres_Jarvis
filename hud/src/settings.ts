export interface HudSettings {
  apiKey: string;
  gatewayPort: number;
  stateServerPort: number;
  demoMode: boolean;
  kiosk: boolean;
}

export const DEFAULT_STATE_SERVER_PORT = 4870;

export const DEFAULT_SETTINGS: HudSettings = {
  apiKey: "",
  gatewayPort: 8642,
  stateServerPort: DEFAULT_STATE_SERVER_PORT,
  demoMode: false,
  kiosk: false,
};

export function normalizeSettings(raw: unknown): HudSettings {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ...DEFAULT_SETTINGS };
  }

  const source = raw as Record<string, unknown>;
  const port = typeof source.gatewayPort === "number" ? source.gatewayPort : Number(source.gatewayPort);
  const stateServerPort =
    typeof source.stateServerPort === "number" ? source.stateServerPort : Number(source.stateServerPort);

  return {
    apiKey: typeof source.apiKey === "string" ? source.apiKey : DEFAULT_SETTINGS.apiKey,
    gatewayPort: Number.isInteger(port) && port > 0 && port < 65_536 ? port : DEFAULT_SETTINGS.gatewayPort,
    stateServerPort:
      Number.isInteger(stateServerPort) && stateServerPort > 0 && stateServerPort < 65_536
        ? stateServerPort
        : DEFAULT_SETTINGS.stateServerPort,
    demoMode: typeof source.demoMode === "boolean" ? source.demoMode : DEFAULT_SETTINGS.demoMode,
    kiosk: typeof source.kiosk === "boolean" ? source.kiosk : DEFAULT_SETTINGS.kiosk,
  };
}
