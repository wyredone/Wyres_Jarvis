import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import type { WizardContext } from "../context.js";
import { parseGatewayStatus, service } from "./service.js";

const root = String.raw`C:\Users\Jarvis\AppData\Local\hermes`;
const ctx = {
  dryRun: false,
  hermesRoot: root,
  hermesAgentDir: path.win32.join(root, "hermes-agent"),
} as WizardContext;

test("gateway status parser recognizes native Windows pythonw gateway output", () => {
  assert.equal(
    parseGatewayStatus("✓ Scheduled Task registered: HermesGateway-jarvis\n✓ Gateway process running (PID: 4210)"),
    "running",
  );
  assert.equal(parseGatewayStatus("✓ Scheduled Task registered\n✗ No gateway process detected"), "stopped");
  assert.equal(
    parseGatewayStatus("✗ No gateway process detected\nOther profile gateway is running"),
    "stopped",
  );
  assert.equal(parseGatewayStatus("task query did not return a usable state"), "unavailable");
});

test("Windows service health uses hermes gateway status before any process scan", async () => {
  const calls: { command: string; args: string[] }[] = [];
  const outcome = await service(ctx, {
    platform: "win32",
    run: async (_runCtx, command, args) => {
      calls.push({ command, args });
      if (args.at(-1) === "status" && args.includes("gateway")) {
        return { status: 0, stdout: "✓ Gateway process running (PID: 9001)\n", stderr: "" };
      }
      return { status: 0, stdout: "cron ready\n", stderr: "" };
    },
  });

  assert.equal(outcome.status, "done");
  assert.match(outcome.notes.join(" "), /gateway status reports the gateway running/);
  assert.ok(calls.some((call) => call.args.join(" ").endsWith("gateway status")));
  assert.ok(calls.every((call) => !/powershell|pwsh/i.test(call.command)));
  assert.ok(calls.every((call) => call.command === "hermes"));
});

test("Windows service falls back to a command-line CIM process scan only when status is unavailable", async () => {
  const calls: { command: string; args: string[] }[] = [];
  const outcome = await service(ctx, {
    platform: "win32",
    powershell: "pwsh",
    run: async (_runCtx, command, args) => {
      calls.push({ command, args });
      if (command === "pwsh") return { status: 0, stdout: "4210\n", stderr: "" };
      if (args.includes("gateway") && args.at(-1) === "status") {
        return { status: 1, stdout: "", stderr: "status unavailable" };
      }
      return { status: 0, stdout: "", stderr: "" };
    },
  });

  const fallback = calls.find((call) => call.command === "pwsh");
  assert.ok(fallback);
  assert.match(fallback.args.join(" "), /Get-CimInstance Win32_Process/);
  assert.match(outcome.notes.join(" "), /fallback process scan found a running gateway/);
});
