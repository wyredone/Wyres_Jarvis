import { WizardError, type StepOutcome, type StepStatus, type StepSummary, type WizardContext } from "./context.js";
import { readSetupProgress, writeSetupProgress, type SetupProgress } from "./setup-state.js";
import { apiServer, skipApiServer } from "./steps/api-server.js";
import { composeRoles, skipComposeRoles } from "./steps/compose-roles.js";
import { hello, skipHello } from "./steps/hello.js";
import { hermes, skipHermes } from "./steps/hermes.js";
import { installApp, skipInstallApp } from "./steps/install-app.js";
import { model, skipModel } from "./steps/model.js";
import { migrateProfileVoiceConfig } from "./profile-migrate.js";
import { preflight, skipPreflight } from "./steps/preflight.js";
import { profile, skipProfile } from "./steps/profile.js";
import { service, skipService } from "./steps/service.js";
import { skipSlack, slack } from "./steps/slack.js";
import { skipSummary, summary } from "./steps/summary.js";
import { skipVoice, voice } from "./steps/voice.js";
import { askStepGate } from "./ui.js";
import { removeHermesRootPointer, writeHermesRootPointer } from "./hermes-root-pointer.js";
import { isPlatformDefaultHermesRoot } from "./hermes-root.js";

export { createContext, WizardError } from "./context.js";
export type { StepOutcome, StepStatus, StepSummary, WizardContext, WizardState } from "./context.js";
export { readEnvFile } from "./env-file.js";
export type { EnvMap } from "./env-file.js";
export { resolveHermesRoot } from "./hermes-root.js";
export type { CommandStream, SecretPromptGuide, SetupChoice, SetupIO } from "./io.js";
export { redactSecrets } from "./redact.js";
export { readSetupProgress, readSetupProgressAt, setupStateFilePath, setupStatePath } from "./setup-state.js";
export type { SetupProgress } from "./setup-state.js";
export { TELEMETRY_NOTICE, createTelemetry, withTelemetry } from "./telemetry.js";
export type { Telemetry, TelemetryOptions } from "./telemetry.js";

export interface StepDefinition {
  id: string;
  title: string;
  run: (ctx: WizardContext) => Promise<StepOutcome>;
  skip?: (ctx: WizardContext) => Promise<StepOutcome>;
}

export const STEPS: StepDefinition[] = [
  { id: "preflight", title: "Preflight", run: preflight, skip: skipPreflight },
  { id: "hermes", title: "Hermes", run: hermes, skip: skipHermes },
  { id: "profile", title: "Profile", run: profile, skip: skipProfile },
  { id: "compose-roles", title: "Compose Roles", run: composeRoles, skip: skipComposeRoles },
  { id: "model", title: "Model", run: model, skip: skipModel },
  { id: "slack", title: "Slack", run: slack, skip: skipSlack },
  { id: "api-server", title: "API Server", run: apiServer, skip: skipApiServer },
  { id: "voice", title: "Voice", run: voice, skip: skipVoice },
  { id: "service", title: "Service", run: service, skip: skipService },
  { id: "install-app", title: "Install App", run: installApp, skip: skipInstallApp },
  { id: "hello", title: "Hello", run: hello, skip: skipHello },
  { id: "summary", title: "Summary", run: summary, skip: skipSummary },
];

export interface StepProgressEvent {
  id: string;
  title: string;
  index: number;
  total: number;
  previousStatus?: StepStatus;
}

export interface SetupResult {
  summary: StepSummary[];
  failed: boolean;
}

export interface SetupHooks {
  stepStarted?: (event: StepProgressEvent) => void;
  stepFinished?: (event: StepProgressEvent & { outcome: StepOutcome }) => void;
  finished?: (result: SetupResult) => void;
}

export async function runSetup(
  ctx: WizardContext,
  hooks: SetupHooks = {},
  steps: StepDefinition[] = STEPS,
): Promise<SetupResult> {
  const progress = await readSetupProgress(ctx);
  progress.completed = false;
  ctx.summary.length = 0;

  // Pre-v1.3.2 profiles need their voice config repaired even when every
  // step is retained or skipped — an updated bundle is often rerun with all
  // steps already marked done, so this cannot live behind a step gate. The
  // Voice step runs the same repair loudly; here a failure must not block
  // setup, but it must show up in the ledger rather than vanish.
  try {
    await migrateProfileVoiceConfig(ctx);
  } catch (error) {
    const outcome = renderError(error);
    ctx.summary.push({
      id: "profile-repair",
      title: "Profile Repair",
      status: "skipped",
      notes: ["The automatic voice-config repair could not run.", ...outcome.notes],
    });
  }

  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    const event: StepProgressEvent = {
      id: step.id,
      title: step.title,
      index,
      total: steps.length,
      previousStatus: progress.steps[step.id],
    };
    hooks.stepStarted?.(event);

    const shouldRun = await askStepGate(ctx, step.title, event.previousStatus);
    const outcome = shouldRun
      ? await runStep(ctx, step)
      : event.previousStatus === "done"
        ? retainStep()
        : await skipStep(ctx, step);

    ctx.summary.push({ id: step.id, title: step.title, ...outcome });
    progress.steps[step.id] = outcome.status;
    await persistProgress(ctx, progress);
    hooks.stepFinished?.({ ...event, outcome });

    if (outcome.status === "failed" && outcome.fatal === true) break;
  }

  const result: SetupResult = {
    summary: [...ctx.summary],
    failed: ctx.summary.some((step) => step.status === "failed"),
  };
  progress.completed = !result.failed;
  await persistProgress(ctx, progress);
  if (progress.completed && !ctx.dryRun) {
    try {
      if (isPlatformDefaultHermesRoot(ctx.hermesRoot, process.env, { homeDir: ctx.homeDir })) {
        removeHermesRootPointer(process.env, { homeDir: ctx.homeDir });
      } else {
        writeHermesRootPointer(ctx.hermesRoot, process.env, { homeDir: ctx.homeDir });
      }
    } catch {
      ctx.io.warn(
        "Setup completed, but the Hermes root pointer could not be updated; GUI launches without HERMES_HOME may use the platform default.",
      );
    }
  }
  hooks.finished?.(result);
  return result;
}

async function persistProgress(ctx: WizardContext, progress: SetupProgress): Promise<void> {
  try {
    await writeSetupProgress(ctx, progress);
  } catch {
    // Progress is a convenience; a failed write must never fail setup.
  }
}

async function runStep(ctx: WizardContext, step: StepDefinition): Promise<StepOutcome> {
  try {
    return await step.run(ctx);
  } catch (error) {
    return renderError(error);
  }
}

/**
 * Declining to rerun an already-done step keeps its earlier result. Skip handlers
 * carry meaning — skipModel inspects the profile for a provider key — so they
 * must not run here.
 */
function retainStep(): StepOutcome {
  return { status: "done", notes: ["Completed in a previous run; left untouched."] };
}

async function skipStep(ctx: WizardContext, step: StepDefinition): Promise<StepOutcome> {
  try {
    return step.skip === undefined
      ? { status: "skipped", notes: [`${step.title} skipped.`] }
      : await step.skip(ctx);
  } catch (error) {
    return renderError(error);
  }
}

function renderError(error: unknown): StepOutcome {
  if (error instanceof WizardError) {
    return {
      status: "failed",
      notes: [`${error.message} Fix: ${error.hint}`],
      fatal: error.fatal,
    };
  }

  const message = error instanceof Error ? error.message : String(error);
  return {
    status: "failed",
    notes: [`${message} Fix: rerun jarvis-setup after correcting the issue above.`],
  };
}
