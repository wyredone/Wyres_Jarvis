import { STEPS, createContext, redactSecrets, runSetup, withTelemetry, type SecretPromptGuide, type SetupIO, type StepStatus } from "@jarvis/setup/engine";
import type { SetupAnswerValue, SetupEvent, SetupPrompt } from "./setup-protocol.js";

interface SetupHostOptions {
  dryRun: boolean;
  packaged: boolean;
  repoRoot: string;
  appVersion: string;
  emitEvent: (event: SetupEvent) => void;
  emitPrompt: (prompt: SetupPrompt) => void;
}

export interface SetupHost {
  start(): Promise<{ failed: boolean }>;
  answer(promptId: string, value: SetupAnswerValue): void;
  cancel(): void;
  /**
   * Resolves once no run is in flight — including its final telemetry flush.
   * Shutdown must await this: Electron does not wait for pending promises,
   * and quitting mid-flush drops the abandoned-run events.
   */
  idle(): Promise<void>;
}

interface PendingPrompt {
  resolve: (value: SetupAnswerValue) => void;
  reject: (error: Error) => void;
}

export function createSetupHost(options: SetupHostOptions): SetupHost {
  const pending = new Map<string, PendingPrompt>();
  let stepId = "";
  let promptSeq = 0;
  let cancelled = false;
  let running = false;
  let activeRun: Promise<unknown> | null = null;

  const ask = (prompt: Omit<SetupPrompt, "promptId">): Promise<SetupAnswerValue> => {
    if (cancelled) {
      return Promise.reject(new Error("Setup was closed before this answer arrived."));
    }
    promptSeq += 1;
    const promptId = `prompt-${promptSeq}`;
    return new Promise<SetupAnswerValue>((resolve, reject) => {
      pending.set(promptId, { resolve, reject });
      options.emitPrompt({ promptId, ...prompt });
    });
  };

  const truthy = (value: SetupAnswerValue): boolean => value === true || value === "true";

  const io: SetupIO = {
    inheritsStdio: false,
    async stepGate(title: string, previousStatus?: StepStatus): Promise<boolean> {
      const alreadyDone = previousStatus === "done";
      const answer = await ask({
        kind: "gate",
        message: alreadyDone
          ? `${title} is already done, sir. Shall I run it again?`
          : `Shall I run ${title}, sir?`,
        defaultValue: !alreadyDone,
      });
      return truthy(answer);
    },
    async confirm(message: string, defaultValue: boolean): Promise<boolean> {
      return truthy(await ask({ kind: "confirm", message, defaultValue }));
    },
    async select(message, choices, defaultKey): Promise<string> {
      const answer = await ask({
        kind: "select",
        message,
        choices: choices.map((choice) => ({
          key: choice.key,
          label: choice.label,
          description: choice.description,
          hotkey: choice.hotkey,
        })),
        defaultValue: defaultKey,
      });
      return typeof answer === "string" ? answer : defaultKey;
    },
    async promptText(message: string, defaultValue: string): Promise<string> {
      const answer = await ask({ kind: "text", message, defaultValue });
      return typeof answer === "string" ? answer : defaultValue;
    },
    async promptSecret(message: string, guide?: SecretPromptGuide): Promise<string> {
      const answer = await ask({ kind: "secret", message, secret: true, guide });
      return typeof answer === "string" ? answer : "";
    },
    note(text) {
      options.emitEvent({ type: "note", stepId, text: redactSecrets(text) });
    },
    warn(text) {
      options.emitEvent({ type: "warn", stepId, text: redactSecrets(text) });
    },
    error(text) {
      options.emitEvent({ type: "error", stepId, text: redactSecrets(text) });
    },
    command(text) {
      options.emitEvent({ type: "command", stepId, text: redactSecrets(text) });
    },
    commandOutput(chunk, stream) {
      options.emitEvent({ type: "command-output", stepId, stream, chunk: redactSecrets(chunk) });
    },
    block(title, lines) {
      options.emitEvent({ type: "block", stepId, title, lines: lines.map(redactSecrets) });
    },
  };

  return {
    async start(): Promise<{ failed: boolean }> {
      if (running) {
        throw new Error("Setup is already running.");
      }
      // A just-finished run may still be draining telemetry (activeRun covers
      // the flush). Two live telemetry instances would interleave writes to
      // the shared queue file and clobber each other's batches, so a retry
      // waits for the drain instead of racing it.
      if (activeRun !== null) {
        await activeRun;
        if (running) {
          throw new Error("Setup is already running.");
        }
      }
      running = true;
      cancelled = false;
      options.emitEvent({
        type: "steps",
        steps: STEPS.map((step) => ({ id: step.id, title: step.title })),
        dryRun: options.dryRun,
      });

      const ctx = createContext({
        dryRun: options.dryRun,
        packaged: options.packaged,
        io,
        repoRoot: options.repoRoot,
      });

      const telemetry = withTelemetry(ctx, {
        stepStarted: (event) => {
          stepId = event.id;
          options.emitEvent({
            type: "step-started",
            id: event.id,
            index: event.index,
            total: event.total,
            previousStatus: event.previousStatus,
          });
        },
        stepFinished: (event) => {
          options.emitEvent({ type: "step-finished", id: event.id, outcome: event.outcome });
        },
        finished: (finishedResult) => {
          options.emitEvent({
            type: "finished",
            summary: finishedResult.summary,
            failed: finishedResult.failed,
          });
        },
      }, { appVersion: options.appVersion });

      const run = (async () => {
        try {
          const result = await runSetup(ctx, telemetry.hooks);
          return { failed: result.failed };
        } catch (error) {
          // A cancelled run is a closed window, not a crash worth reporting back.
          if (cancelled) return { failed: true };
          throw error;
        } finally {
          running = false;
          // Also on the cancelled/interrupted path — abandoned runs are exactly
          // what this telemetry measures. Persist-first flushing means even a
          // quit racing this await leaves the events queued for the next run.
          await telemetry.flush();
        }
      })();
      activeRun = run.catch(() => {}).finally(() => {
        activeRun = null;
      });
      return run;
    },
    idle(): Promise<void> {
      return activeRun === null ? Promise.resolve() : activeRun.then(() => {});
    },
    answer(promptId, value) {
      const waiting = pending.get(promptId);
      if (waiting === undefined) return;
      pending.delete(promptId);
      waiting.resolve(value);
    },
    cancel() {
      cancelled = true;
      for (const [promptId, waiting] of pending) {
        pending.delete(promptId);
        waiting.reject(new Error("Setup was closed."));
      }
    },
  };
}
