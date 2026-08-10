import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { WizardContext } from "../context.js";
import { readEnvFile } from "../env-file.js";
import type { CommandStream, SetupChoice, SetupIO } from "../io.js";
import type { CommandResult } from "../system.js";
import { model, skipModel } from "./model.js";

class ModelIO implements SetupIO {
  readonly inheritsStdio = false;
  readonly prompts: string[] = [];

  constructor(
    private readonly provider: string,
    private readonly keys: string[],
    private readonly confirmAnswer = false,
  ) {}

  async stepGate(): Promise<boolean> { return true; }
  async confirm(): Promise<boolean> { return this.confirmAnswer; }
  async select(message: string, _choices: SetupChoice[], _defaultKey: string): Promise<string> {
    this.prompts.push(message);
    return this.provider;
  }
  async promptText(_message: string, defaultValue: string): Promise<string> { return defaultValue; }
  async promptSecret(message: string): Promise<string> {
    this.prompts.push(message);
    return this.keys.length > 1 ? (this.keys.shift() ?? "") : (this.keys[0] ?? "");
  }
  note(): void {}
  warn(): void {}
  error(): void {}
  command(): void {}
  commandOutput(_chunk: string, _stream: CommandStream): void {}
  block(): void {}
}

async function createContext(
  provider: string,
  keys: string | string[],
  confirmAnswer = false,
): Promise<{ root: string; ctx: WizardContext; io: ModelIO }> {
  const root = await mkdtemp(path.join(tmpdir(), "jarvis-model-step-"));
  const io = new ModelIO(provider, Array.isArray(keys) ? keys : [keys], confirmAnswer);
  return {
    root,
    io,
    ctx: {
      dryRun: false,
      packaged: false,
      io,
      homeDir: root,
      repoRoot: root,
      hermesRoot: path.join(root, "hermes"),
      hermesAgentDir: path.join(root, "hermes", "hermes-agent"),
      profileDir: root,
      state: {
        configuredChannels: {},
        modelConfigured: false,
        slackConfigured: false,
      },
      summary: [],
    },
  };
}

const successfulRun = async (
  _ctx: WizardContext,
  _command: string,
  args: string[],
): Promise<CommandResult> => ({
  status: 0,
  stdout: args.includes("chat") ? "ok\n" : "",
  stderr: "",
});

test("an existing key plus a blank answer keeps the key and removes demo mode", async () => {
  const fixture = await createContext("anthropic", "");
  try {
    await writeFile(path.join(fixture.root, ".env"), "ANTHROPIC_API_KEY=existing-key\nJARVIS_DEMO=1\n", "utf8");

    const outcome = await model(fixture.ctx, { run: successfulRun });
    const env = await readEnvFile(path.join(fixture.root, ".env"));

    assert.equal(outcome.status, "done");
    assert.equal(env.ANTHROPIC_API_KEY, "existing-key");
    assert.equal(env.JARVIS_DEMO, undefined);
    assert.ok(outcome.notes.includes("Kept the existing ANTHROPIC_API_KEY."));
    assert.ok(fixture.io.prompts.includes("Anthropic API key (a key is already saved - leave blank to keep it)"));
  } finally {
    await rm(fixture.root, { force: true, recursive: true });
  }
});

test("a new value overwrites an existing provider key", async () => {
  const fixture = await createContext("openrouter", "replacement-key");
  try {
    await writeFile(path.join(fixture.root, ".env"), "OPENROUTER_API_KEY=old-key\n", "utf8");

    const outcome = await model(fixture.ctx, { run: successfulRun });
    const env = await readEnvFile(path.join(fixture.root, ".env"));

    assert.equal(outcome.status, "done");
    assert.equal(env.OPENROUTER_API_KEY, "replacement-key");
  } finally {
    await rm(fixture.root, { force: true, recursive: true });
  }
});

test("declining to enter a key leaves the step incomplete without demo mode", async () => {
  const fixture = await createContext("openai", "");
  try {
    const outcome = await model(fixture.ctx, { run: successfulRun });
    const env = await readEnvFile(path.join(fixture.root, ".env"));

    assert.equal(outcome.status, "skipped");
    assert.equal(env.JARVIS_DEMO, undefined);
    assert.equal(env.OPENAI_API_KEY, undefined);
    assert.equal(fixture.ctx.state.modelConfigured, false);
    assert.match(outcome.notes.join(" "), /stays offline until one is added/);
    assert.match(outcome.notes.join(" "), /RUN SETUP AGAIN/);
  } finally {
    await rm(fixture.root, { force: true, recursive: true });
  }
});

test("a blank answer re-prompts when the user chooses to try again", async () => {
  const fixture = await createContext("anthropic", ["", "second-try-key"], true);
  try {
    const outcome = await model(fixture.ctx, { run: successfulRun });
    const env = await readEnvFile(path.join(fixture.root, ".env"));

    assert.equal(outcome.status, "done");
    assert.equal(env.ANTHROPIC_API_KEY, "second-try-key");
    assert.equal(fixture.io.prompts.filter((message) => message === "Anthropic API key").length, 2);
  } finally {
    await rm(fixture.root, { force: true, recursive: true });
  }
});

test("setting a real key removes a previously stored demo-mode flag", async () => {
  const fixture = await createContext("openai", "new-openai-key");
  try {
    await writeFile(path.join(fixture.root, ".env"), "JARVIS_DEMO=1\nUNCHANGED=yes\n", "utf8");

    const outcome = await model(fixture.ctx, { run: successfulRun });
    const env = await readEnvFile(path.join(fixture.root, ".env"));

    assert.equal(outcome.status, "done");
    assert.equal(env.OPENAI_API_KEY, "new-openai-key");
    assert.equal(env.JARVIS_DEMO, undefined);
    assert.equal(env.UNCHANGED, "yes");
  } finally {
    await rm(fixture.root, { force: true, recursive: true });
  }
});

test("the model step gate skip keeps an existing provider key live", async () => {
  const fixture = await createContext("anthropic", "");
  try {
    await writeFile(path.join(fixture.root, ".env"), "ANTHROPIC_API_KEY=existing-key\n", "utf8");

    const outcome = await skipModel(fixture.ctx);
    const env = await readEnvFile(path.join(fixture.root, ".env"));

    assert.equal(outcome.status, "skipped");
    assert.equal(env.ANTHROPIC_API_KEY, "existing-key");
    assert.equal(env.JARVIS_DEMO, undefined);
    assert.match(outcome.notes.join(" "), /kept the existing provider key/);
  } finally {
    await rm(fixture.root, { force: true, recursive: true });
  }
});

test("the model step gate skip without a key points at rerunning setup, not demo mode", async () => {
  const fixture = await createContext("anthropic", "");
  try {
    const outcome = await skipModel(fixture.ctx);
    const env = await readEnvFile(path.join(fixture.root, ".env"));

    assert.equal(outcome.status, "skipped");
    assert.equal(env.JARVIS_DEMO, undefined);
    assert.match(outcome.notes.join(" "), /stays offline until one is added/);
  } finally {
    await rm(fixture.root, { force: true, recursive: true });
  }
});

test("a blank answer with a different provider's key keeps that provider live", async () => {
  const fixture = await createContext("anthropic", "");
  try {
    await writeFile(path.join(fixture.root, ".env"), "OPENROUTER_API_KEY=existing-key\n", "utf8");

    const outcome = await model(fixture.ctx, { run: successfulRun });
    const env = await readEnvFile(path.join(fixture.root, ".env"));

    assert.equal(outcome.status, "skipped");
    assert.equal(env.OPENROUTER_API_KEY, "existing-key");
    assert.equal(env.JARVIS_DEMO, undefined);
    assert.match(outcome.notes.join(" "), /kept the existing provider key/);
    assert.doesNotMatch(outcome.notes.join(" "), /stays offline/);
  } finally {
    await rm(fixture.root, { force: true, recursive: true });
  }
});

test("an unknown select answer falls back to the Anthropic default", async () => {
  const fixture = await createContext("skip", "fallback-key");
  try {
    const outcome = await model(fixture.ctx, { run: successfulRun });
    const env = await readEnvFile(path.join(fixture.root, ".env"));

    assert.equal(outcome.status, "done");
    assert.equal(env.ANTHROPIC_API_KEY, "fallback-key");
  } finally {
    await rm(fixture.root, { force: true, recursive: true });
  }
});
