import type { StepStatus, WizardContext } from "./context.js";
import type { SecretPromptGuide, SetupChoice } from "./io.js";
import { sanitizeSecret } from "./secret-text.js";

export function greetingLine(): string {
  return `${timeGreeting()}, sir. Your new staff is nearly assembled.`;
}

export function timeGreeting(date = new Date()): string {
  const hour = date.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export function officeGreeting(date = new Date()): string {
  return `${timeGreeting(date)}, sir. The office is open — your staff and I are at your service. My morning brief arrives at 08:00.`;
}

export function note(ctx: WizardContext, message: string): void {
  ctx.io.note(message);
}

export function warn(ctx: WizardContext, message: string): void {
  ctx.io.warn(message);
}

export async function askStepGate(
  ctx: WizardContext,
  title: string,
  previousStatus?: StepStatus,
): Promise<boolean> {
  if (ctx.dryRun) {
    note(ctx, `[dry-run] would offer S to skip ${title}; continuing with defaults.`);
    return true;
  }

  return ctx.io.stepGate(title, previousStatus);
}

export async function confirm(
  ctx: WizardContext,
  message: string,
  defaultValue: boolean,
): Promise<boolean> {
  if (ctx.dryRun) {
    const suffix = defaultValue ? "[Y/n]" : "[y/N]";
    note(ctx, `[dry-run] would ask: ${message} ${suffix}; default ${defaultValue ? "yes" : "no"}.`);
    return defaultValue;
  }

  return ctx.io.confirm(message, defaultValue);
}

export async function select<T extends string>(
  ctx: WizardContext,
  message: string,
  choices: SetupChoice<T>[],
  defaultKey: T,
): Promise<T> {
  if (ctx.dryRun) {
    const chosen = choices.find((choice) => choice.key === defaultKey);
    note(ctx, `[dry-run] would ask: ${message}; default ${chosen?.label ?? defaultKey}.`);
    return defaultKey;
  }

  const answer = await ctx.io.select(message, choices, defaultKey);
  return choices.find((choice) => choice.key === answer)?.key ?? defaultKey;
}

export async function promptText(
  ctx: WizardContext,
  message: string,
  defaultValue = "",
): Promise<string> {
  if (ctx.dryRun) {
    note(ctx, `[dry-run] would ask: ${message}; default ${defaultValue === "" ? "blank" : defaultValue}.`);
    return defaultValue;
  }

  return ctx.io.promptText(message, defaultValue);
}

export async function promptSecret(
  ctx: WizardContext,
  message: string,
  guide?: SecretPromptGuide,
): Promise<string> {
  if (ctx.dryRun) {
    note(ctx, `[dry-run] would ask for ${message}; input hidden; default blank.`);
    return "";
  }

  // Pasted keys arrive with stray newlines and zero-width characters that
  // .trim() cannot reach; they would reach the .env and fail as a silent 401.
  return sanitizeSecret(await ctx.io.promptSecret(message, guide));
}
