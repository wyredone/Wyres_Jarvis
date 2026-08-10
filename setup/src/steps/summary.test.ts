import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import type { WizardContext } from "../context.js";
import type { SetupIO } from "../io.js";
import { nextActions } from "./summary.js";

const profileDir = "/h/profiles/jarvis";

interface ContextOverrides {
  inheritsStdio: boolean;
  apiServerKeyGenerated?: string;
}

const contextFor = (overrides: ContextOverrides): WizardContext =>
  ({
    io: { inheritsStdio: overrides.inheritsStdio } as SetupIO,
    profileDir,
    state: {
      configuredChannels: {},
      modelConfigured: true,
      slackConfigured: true,
      apiServerKeyGenerated: overrides.apiServerKeyGenerated,
    },
  }) as unknown as WizardContext;

const pasteLine = "Paste the API_SERVER_KEY shown above into the HUD settings pane.";
const readEnvLine = `For HUD pairing, read API_SERVER_KEY from ${path.join(profileDir, ".env")}.`;
const automaticLine = "HUD pairing is automatic — the gateway key is applied for you, nothing to paste.";
const remediationLine = `Chat needs the API server: rerun setup and run its API Server step, or set API_SERVER_ENABLED=true and API_SERVER_KEY in ${path.join(profileDir, ".env")}.`;

test("the terminal wizard tells you to paste a freshly generated key", () => {
  const actions = nextActions(contextFor({ inheritsStdio: true, apiServerKeyGenerated: "secret" }), {
    apiServerConfigured: true,
  });

  assert.ok(actions.includes(pasteLine));
  assert.ok(!actions.includes(readEnvLine));
  assert.ok(!actions.includes(automaticLine));
});

test("the terminal wizard points at the .env when the key was retained", () => {
  const actions = nextActions(contextFor({ inheritsStdio: true }), { apiServerConfigured: true });

  assert.ok(actions.includes(readEnvLine));
  assert.ok(!actions.includes(pasteLine));
  assert.ok(!actions.includes(automaticLine));
});

test("the GUI wizard promises automatic pairing instead of manual steps", () => {
  const actions = nextActions(contextFor({ inheritsStdio: false, apiServerKeyGenerated: "secret" }), {
    apiServerConfigured: true,
  });

  assert.ok(actions.includes(automaticLine));
  assert.ok(!actions.includes(pasteLine));
  assert.ok(!actions.includes(readEnvLine));
});

test("the GUI wizard shows remediation when no API server key exists to adopt", () => {
  const actions = nextActions(contextFor({ inheritsStdio: false }), { apiServerConfigured: false });

  assert.ok(actions.includes(remediationLine));
  assert.ok(!actions.includes(automaticLine));
  assert.ok(!actions.includes(pasteLine));
  assert.ok(!actions.includes(readEnvLine));
});
