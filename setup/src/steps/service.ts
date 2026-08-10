import { WizardError, type StepOutcome, type WizardContext } from "../context.js";
import {
  commandExists,
  confirmManualRun,
  hermesExecutablePath,
  runCommand,
  type CommandResult,
} from "../system.js";

interface CommandOptions {
  stream: boolean;
}

type ServiceRunner = (
  ctx: WizardContext,
  command: string,
  args: string[],
  options: CommandOptions,
) => Promise<CommandResult>;

interface ServiceOverrides {
  platform?: NodeJS.Platform;
  run?: ServiceRunner;
  powershell?: string;
}

export async function service(
  ctx: WizardContext,
  overrides: ServiceOverrides = {},
): Promise<StepOutcome> {
  const platform = overrides.platform ?? process.platform;
  const run = overrides.run ?? runCommand;
  const hermes = hermesExecutablePath(ctx, platform);
  const notes: string[] = [];
  const install = await run(ctx, hermes, ["-p", "jarvis", "gateway", "install"], {
    stream: true,
  });
  if (install.status !== 0) {
    if (!(await confirmManualRun(ctx, "hermes -p jarvis gateway install"))) {
      throw new WizardError(
        "Hermes gateway service did not install.",
        "Run hermes -p jarvis gateway install after checking Hermes service permissions.",
      );
    }
    notes.push("Gateway service was installed in a terminal, as you confirmed.");
  } else {
    notes.push("Hermes gateway service install command completed.");
  }

  const gatewayStatus = await run(ctx, hermes, ["-p", "jarvis", "gateway", "status"], {
    stream: false,
  });
  const health = gatewayStatus.status === 0
    ? parseGatewayStatus(`${gatewayStatus.stdout}\n${gatewayStatus.stderr}`)
    : "unavailable";
  if (health === "running") {
    notes.push("Hermes gateway status reports the gateway running.");
  } else if (health === "stopped") {
    notes.push("Hermes gateway status responded, but did not report a running gateway.");
  } else {
    const found = await processScanFallback(ctx, platform, run, overrides.powershell);
    notes.push(
      found
        ? "Hermes gateway status was unavailable; the fallback process scan found a running gateway."
        : "Hermes gateway status was unavailable, and the fallback process scan did not confirm a running gateway.",
    );
  }

  const cronStatus = await run(ctx, hermes, ["-p", "jarvis", "cron", "status"], {
    stream: false,
  });
  notes.push(
    cronStatus.status === 0
      ? "Hermes cron status responded."
      : "Hermes cron status did not respond; gateway status remains the service health signal.",
  );

  return { status: "done", notes };
}

export function parseGatewayStatus(output: string): "running" | "stopped" | "unavailable" {
  const plain = output.replace(/\u001b\[[0-9;]*m/g, "");
  if (/\bgateway process running\b/i.test(plain)) return "running";
  if (/\bno gateway process detected\b/i.test(plain)) return "stopped";
  if (/\bgateway is running\b/i.test(plain)) return "running";
  if (/\bno gateway running\b/i.test(plain)) return "stopped";
  if (/\bgateway service is running\b/i.test(plain)) return "running";
  if (/\bgateway (?:service )?is (?:not running|stopped)\b/i.test(plain)) return "stopped";
  return "unavailable";
}

async function processScanFallback(
  ctx: WizardContext,
  platform: NodeJS.Platform,
  run: ServiceRunner,
  powershellOverride?: string,
): Promise<boolean> {
  if (platform === "win32") {
    const powershell = powershellOverride
      ?? ["powershell.exe", "pwsh"].find((command) => commandExists(ctx, command, { platform }))
      ?? "powershell.exe";
    const script = [
      "$gateway = Get-CimInstance Win32_Process |",
      "Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -match 'hermes_cli\\.main.*\\bgateway\\b' } |",
      "Select-Object -First 1;",
      "if ($null -ne $gateway) { Write-Output $gateway.ProcessId; exit 0 } else { exit 1 }",
    ].join(" ");
    const result = await run(ctx, powershell, ["-NoProfile", "-Command", script], { stream: false });
    return result.status === 0 && result.stdout.trim() !== "";
  }

  const result = await run(ctx, "pgrep", ["-f", "hermes.*gateway"], { stream: false });
  return result.status === 0 && result.stdout.trim() !== "";
}

export async function skipService(): Promise<StepOutcome> {
  return {
    status: "skipped",
    notes: ["Gateway service install skipped; run hermes -p jarvis gateway install later."],
  };
}
