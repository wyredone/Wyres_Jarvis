#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createContext } from "./context.js";
import { runSetup } from "./engine.js";
import { withTelemetry } from "./telemetry.js";
import { TerminalIO, banner, errorLine, printOutcome, stepHeading } from "./terminal-io.js";

function packageVersion(thisFile: string): string {
  try {
    const raw = fs.readFileSync(path.resolve(path.dirname(thisFile), "../package.json"), "utf8");
    return String(JSON.parse(raw).version ?? "unknown");
  } catch {
    return "unknown";
  }
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has("--dry-run");
  const thisFile = fileURLToPath(import.meta.url);
  const repoRoot = path.resolve(path.dirname(thisFile), "../..");
  const ctx = createContext({ dryRun, io: new TerminalIO(), repoRoot });

  banner();
  if (dryRun) {
    ctx.io.warn("Dry run: no commands that change the system, no files written, no browser opened, no network calls made.");
  }

  const telemetry = withTelemetry(ctx, {
    stepStarted: ({ index, total, title }) => {
      stepHeading(index + 1, total, title);
    },
    stepFinished: ({ outcome }) => {
      printOutcome(ctx.io, outcome);
    },
  }, { appVersion: packageVersion(thisFile) });
  let result;
  try {
    result = await runSetup(ctx, telemetry.hooks);
  } finally {
    // Also on the interrupt path: whatever was recorded is sent or queued.
    await telemetry.flush();
  }

  if (result.failed) {
    ctx.io.note("Stuck? Email jarvis.agent.tech@pm.me — a real person reads and answers.");
  }

  process.exitCode = result.failed ? 1 : 0;
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  errorLine(message);
  process.exitCode = 1;
});
