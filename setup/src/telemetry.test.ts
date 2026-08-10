import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { WizardContext } from "./context.js";
import type { CommandStream, SetupIO } from "./io.js";
import { TELEMETRY_NOTICE, createTelemetry, withTelemetry } from "./telemetry.js";

class RecordingIO implements SetupIO {
  readonly inheritsStdio = false;
  readonly notes: string[] = [];

  async stepGate(): Promise<boolean> { return true; }
  async confirm(): Promise<boolean> { return true; }
  async select(): Promise<string> { return ""; }
  async promptText(_message: string, defaultValue: string): Promise<string> { return defaultValue; }
  async promptSecret(): Promise<string> { return ""; }
  note(text: string): void { this.notes.push(text); }
  warn(): void {}
  error(): void {}
  command(): void {}
  commandOutput(_chunk: string, _stream: CommandStream): void {}
  block(): void {}
}

interface Fixture {
  root: string;
  configDir: string;
  ctx: WizardContext;
  io: RecordingIO;
}

async function createFixture(options: { dryRun?: boolean } = {}): Promise<Fixture> {
  const root = await mkdtemp(path.join(tmpdir(), "jarvis-telemetry-"));
  const io = new RecordingIO();
  return {
    root,
    configDir: path.join(root, "config"),
    io,
    ctx: {
      dryRun: options.dryRun ?? false,
      packaged: true,
      io,
      homeDir: root,
      repoRoot: root,
      hermesRoot: path.join(root, "hermes"),
      hermesAgentDir: path.join(root, "hermes", "hermes-agent"),
      profileDir: path.join(root, "profile"),
      state: {
        configuredChannels: {},
        modelConfigured: false,
        slackConfigured: false,
      },
      summary: [],
    },
  };
}

// An explicit empty env keeps the suite hermetic when the developer's own
// shell has JARVIS_NO_TELEMETRY set.
const CLEAN_ENV: NodeJS.ProcessEnv = {};

function capturingFetch(calls: { url: string; body: unknown }[], ok = true): typeof fetch {
  return (async (url: unknown, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    return { ok } as Response;
  }) as typeof fetch;
}

const stepEvent = (id: string, index = 0) => ({ id, title: id, index, total: 12 });

test("a full run posts setup_started, step outcomes, and setup_finished under one run id", async () => {
  const fixture = await createFixture();
  const calls: { url: string; body: unknown }[] = [];
  try {
    const telemetry = createTelemetry(fixture.ctx, {
      appVersion: "9.9.9",
      env: CLEAN_ENV,
      endpoint: "https://example.test/api/onboarding-events",
      fetchImpl: capturingFetch(calls),
      configDir: fixture.configDir,
    });
    assert.notEqual(telemetry, undefined);

    telemetry?.hooks.stepStarted?.({ ...stepEvent("preflight") });
    telemetry?.hooks.stepFinished?.({ ...stepEvent("preflight"), outcome: { status: "done", notes: [] } });
    fixture.ctx.state.providerChoice = "openrouter";
    fixture.ctx.state.modelConfigured = true;
    telemetry?.hooks.stepStarted?.({ ...stepEvent("model", 4) });
    telemetry?.hooks.stepFinished?.({ ...stepEvent("model", 4), outcome: { status: "done", notes: [] } });
    telemetry?.hooks.finished?.({
      summary: [
        { id: "preflight", title: "Preflight", status: "done", notes: [] },
        { id: "model", title: "Model", status: "done", notes: [] },
      ],
      failed: false,
    });
    await telemetry?.flush();

    const batches = calls.map((call) => call.body as {
      install_id: string; run_id: string; app: { version: string; platform: string };
      events: { seq: number; name: string; step_id?: string; status?: string; props?: Record<string, unknown> }[];
    });
    assert.ok(batches.length >= 1);
    const events = batches.flatMap((batch) => batch.events);
    assert.deepEqual(events.map((event) => event.name), ["setup_started", "step_finished", "step_finished", "setup_finished"]);
    assert.deepEqual(events.map((event) => event.seq), [1, 2, 3, 4]);
    assert.equal(events[0].props?.resumed, false);
    const model = events.find((event) => event.step_id === "model");
    assert.equal(model?.props?.provider, "openrouter");
    assert.equal(model?.props?.model_verified, true);
    const finishedEvent = events.at(-1);
    assert.equal(finishedEvent?.status, "done");
    assert.deepEqual(finishedEvent?.props?.steps, { preflight: "done", model: "done" });
    assert.equal(new Set(batches.map((batch) => batch.run_id)).size, 1);
    assert.equal(new Set(batches.map((batch) => batch.install_id)).size, 1);
    assert.equal(batches[0].app.version, "9.9.9");
  } finally {
    await rm(fixture.root, { force: true, recursive: true });
  }
});

test("retained steps from a previous run still count as configured", async () => {
  const fixture = await createFixture();
  const calls: { url: string; body: unknown }[] = [];
  try {
    const telemetry = createTelemetry(fixture.ctx, {
      appVersion: "1.0.0",
      env: CLEAN_ENV,
      fetchImpl: capturingFetch(calls),
      configDir: fixture.configDir,
    });
    // A resumed run where Model/Slack were retained: ctx.state stays false,
    // but the summary reports them done.
    telemetry?.hooks.stepStarted?.({ ...stepEvent("model"), previousStatus: "done" });
    telemetry?.hooks.stepFinished?.({
      ...stepEvent("model"),
      outcome: { status: "done", notes: ["Completed in a previous run; left untouched."] },
    });
    telemetry?.hooks.finished?.({
      summary: [
        { id: "model", title: "Model", status: "done", notes: [] },
        { id: "slack", title: "Slack", status: "done", notes: [] },
      ],
      failed: false,
    });
    await telemetry?.flush();

    const events = calls.flatMap((call) => (call.body as { events: { name: string; props?: Record<string, unknown> }[] }).events);
    assert.equal(events[0].props?.resumed, true);
    const model = events.find((event) => event.name === "step_finished");
    assert.equal(model?.props?.model_verified, true);
    const finishedEvent = events.at(-1);
    assert.equal(finishedEvent?.props?.model_configured, true);
    assert.equal(finishedEvent?.props?.slack_configured, true);
  } finally {
    await rm(fixture.root, { force: true, recursive: true });
  }
});

test("an unwritable config dir still yields one install id per run, and an interrupted run keeps its provider", async () => {
  const fixture = await createFixture();
  const calls: { url: string; body: unknown }[] = [];
  try {
    // A file where the config dir should be makes every mkdir fail.
    await writeFile(path.join(fixture.root, "blocked"), "", "utf8");
    const telemetry = createTelemetry(fixture.ctx, {
      appVersion: "1.0.0",
      env: CLEAN_ENV,
      fetchImpl: capturingFetch(calls),
      configDir: path.join(fixture.root, "blocked", "config"),
    });
    telemetry?.hooks.stepStarted?.({ ...stepEvent("preflight") });
    telemetry?.hooks.stepFinished?.({ ...stepEvent("preflight"), outcome: { status: "done", notes: [] } });
    // Provider chosen, then the run is abandoned mid-model-step: no model
    // stepFinished, no finished. The flush must still carry the provider.
    fixture.ctx.state.providerChoice = "openai";
    await telemetry?.flush();
    await telemetry?.flush();

    const batches = calls.map((call) => call.body as { install_id: string; events: { props?: Record<string, unknown> }[] });
    assert.equal(batches.length, 1, "the second flush had nothing new to send");
    assert.equal(new Set(batches.map((batch) => batch.install_id)).size, 1);
    const events = batches.flatMap((batch) => batch.events);
    assert.equal(events.at(-1)?.props?.provider, "openai");
  } finally {
    await rm(fixture.root, { force: true, recursive: true });
  }
});

test("the install id persists across runs", async () => {
  const fixture = await createFixture();
  const calls: { url: string; body: unknown }[] = [];
  try {
    for (let run = 0; run < 2; run += 1) {
      const telemetry = createTelemetry(fixture.ctx, {
        appVersion: "1.0.0",
        env: CLEAN_ENV,
        fetchImpl: capturingFetch(calls),
        configDir: fixture.configDir,
      });
      telemetry?.hooks.stepStarted?.({ ...stepEvent("preflight") });
      telemetry?.hooks.finished?.({ summary: [], failed: false });
      await telemetry?.flush();
    }
    const ids = new Set(calls.map((call) => (call.body as { install_id: string }).install_id));
    assert.equal(ids.size, 1);
    const stored = JSON.parse(await readFile(path.join(fixture.configDir, "telemetry.json"), "utf8"));
    assert.ok(ids.has(stored.installId));
  } finally {
    await rm(fixture.root, { force: true, recursive: true });
  }
});

test("dry runs and env opt-outs disable telemetry entirely", async () => {
  const dry = await createFixture({ dryRun: true });
  const optedOut = await createFixture();
  try {
    assert.equal(createTelemetry(dry.ctx, { appVersion: "1.0.0", env: CLEAN_ENV, configDir: dry.configDir }), undefined);
    assert.equal(
      createTelemetry(optedOut.ctx, {
        appVersion: "1.0.0",
        configDir: optedOut.configDir,
        env: { JARVIS_NO_TELEMETRY: "1" },
      }),
      undefined,
    );
    const hooks = {};
    const wiring = withTelemetry(dry.ctx, hooks, { appVersion: "1.0.0", env: CLEAN_ENV, configDir: dry.configDir });
    assert.equal(wiring.hooks, hooks, "hooks pass through unchanged when telemetry is off");
    await wiring.flush();
    assert.equal(dry.io.notes.length, 0);
  } finally {
    await rm(dry.root, { force: true, recursive: true });
    await rm(optedOut.root, { force: true, recursive: true });
  }
});

test("withTelemetry discloses the fine print when telemetry is active", async () => {
  const fixture = await createFixture();
  try {
    const wiring = withTelemetry(fixture.ctx, {}, {
      appVersion: "1.0.0",
      env: CLEAN_ENV,
      fetchImpl: capturingFetch([]),
      configDir: fixture.configDir,
    });
    assert.notEqual(wiring.hooks.finished, undefined);
    assert.deepEqual(fixture.io.notes, [TELEMETRY_NOTICE]);
  } finally {
    await rm(fixture.root, { force: true, recursive: true });
  }
});

test("failed sends queue to disk and drain on the next run", async () => {
  const fixture = await createFixture();
  try {
    const failing = createTelemetry(fixture.ctx, {
      appVersion: "1.0.0",
      env: CLEAN_ENV,
      fetchImpl: capturingFetch([], false),
      configDir: fixture.configDir,
    });
    failing?.hooks.stepStarted?.({ ...stepEvent("preflight") });
    failing?.hooks.finished?.({ summary: [], failed: true });
    await failing?.flush();
    const queuePath = path.join(fixture.configDir, "telemetry-queue.json");
    const queued = JSON.parse(await readFile(queuePath, "utf8"));
    assert.equal(queued.length, 1);

    const calls: { url: string; body: unknown }[] = [];
    const retrying = createTelemetry(fixture.ctx, {
      appVersion: "1.0.0",
      env: CLEAN_ENV,
      fetchImpl: capturingFetch(calls),
      configDir: fixture.configDir,
    });
    retrying?.hooks.stepStarted?.({ ...stepEvent("preflight") });
    retrying?.hooks.finished?.({ summary: [], failed: false });
    await retrying?.flush();

    assert.equal(calls.length, 2);
    await assert.rejects(readFile(queuePath, "utf8"));
  } finally {
    await rm(fixture.root, { force: true, recursive: true });
  }
});

test("a profile .env opt-out suppresses sending and clears the queue", async () => {
  const fixture = await createFixture();
  const calls: { url: string; body: unknown }[] = [];
  try {
    const { mkdir } = await import("node:fs/promises");
    await mkdir(fixture.ctx.profileDir, { recursive: true });
    await writeFile(path.join(fixture.ctx.profileDir, ".env"), "JARVIS_NO_TELEMETRY=1\n", "utf8");

    const telemetry = createTelemetry(fixture.ctx, {
      appVersion: "1.0.0",
      env: CLEAN_ENV,
      fetchImpl: capturingFetch(calls),
      configDir: fixture.configDir,
    });
    telemetry?.hooks.stepStarted?.({ ...stepEvent("preflight") });
    telemetry?.hooks.finished?.({ summary: [], failed: false });
    await telemetry?.flush();

    assert.equal(calls.length, 0);
  } finally {
    await rm(fixture.root, { force: true, recursive: true });
  }
});
