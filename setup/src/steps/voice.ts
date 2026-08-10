import fs from "node:fs/promises";
import path from "node:path";
import { WizardError, type StepOutcome, type WizardContext } from "../context.js";
import { pathExists } from "../fs-utils.js";
import { migrateProfileVoiceConfig } from "../profile-migrate.js";
import { bundledUvPath, commandExists, runCommand, venvPythonPath } from "../system.js";
import { confirm } from "../ui.js";

export async function voice(
  ctx: WizardContext,
  platform: NodeJS.Platform = process.platform,
): Promise<StepOutcome> {
  const notes: string[] = [];
  if (platform === "win32") {
    return {
      status: "skipped",
      notes: ["Voice isn't available on Windows yet — everything else works; voice lands in a future update."],
    };
  }

  const enable = await confirm(ctx, "Install local voice support now?", false);
  if (!enable) {
    notes.push("Voice skipped; Jarvis remains available through terminal, Slack, and HUD.");
    return { status: "skipped", notes };
  }

  if (platform === "darwin") {
    if (commandExists(ctx, "brew", { platform })) {
      const portAudio = await runCommand(ctx, "brew", ["list", "portaudio"], { stream: false });
      if (portAudio.status !== 0) {
        const installPortAudio = await confirm(ctx, "PortAudio is missing. Install it with Homebrew now?", false);
        if (installPortAudio) {
          const brew = await runCommand(ctx, "brew", ["install", "portaudio"], { stream: true });
          notes.push(brew.status === 0 ? "PortAudio installed with Homebrew." : "PortAudio install did not complete.");
        } else {
          notes.push("PortAudio was not installed; microphone support may need it later.");
        }
      } else {
        notes.push("PortAudio is already installed.");
      }
    } else {
      notes.push("Homebrew is not installed; install PortAudio manually before using microphone input.");
    }
  } else if (platform === "linux") {
    const ldconfig = await runCommand(ctx, "ldconfig", ["-p"], { stream: false });
    if (ldconfig.status !== 0) {
      notes.push("Could not verify PortAudio (ldconfig unavailable); if microphone capture fails later, install libportaudio2 (Debian/Ubuntu: sudo apt-get install libportaudio2).");
    } else if (!ldconfig.stdout.includes("libportaudio")) {
      notes.push("PortAudio is missing; microphone capture needs it. Install it with your package manager (Debian/Ubuntu: sudo apt-get install libportaudio2), then rerun this step.");
    } else {
      notes.push("PortAudio (libportaudio) is present.");
    }
    if (await isWsl(platform)) {
      notes.push(
        "WSL detected: microphone input relies on WSLg audio passthrough (PULSE_SERVER, normally unix:/mnt/wslg/PulseServer). Test capture with `arecord -d 2 /tmp/t.wav` inside WSL first — a new physical microphone will not fix a broken passthrough.",
      );
    }
  }

  const uv = bundledUvPath(ctx, platform);
  if (!ctx.dryRun && !(await pathExists(uv))) {
    throw new WizardError(
      "Hermes bundled uv was not found.",
      `Reinstall Hermes or confirm ${uv} exists, then rerun the voice step.`,
    );
  }

  const venvPath = path.join(ctx.hermesAgentDir, "venv");
  const install = await runCommand(
    ctx,
    uv,
    ["pip", "install", "-e", ".[voice]", "faster-whisper", "edge-tts"],
    {
      cwd: ctx.hermesAgentDir,
      env: { VIRTUAL_ENV: venvPath },
      stream: true,
    },
  );
  if (install.status !== 0) {
    throw new WizardError(
      "Voice Python packages did not install.",
      "Check Hermes virtualenv health, then rerun jarvis-setup and choose the voice step.",
    );
  }

  const importCheck = await runCommand(
    ctx,
    venvPythonPath(ctx, platform),
    ["-c", "import sounddevice"],
    { stream: false },
  );
  if (importCheck.status !== 0) {
    throw new WizardError(
      "Voice packages installed, but sounddevice failed to import — microphone capture will not work yet.",
      platform === "darwin"
        ? "Install PortAudio (brew install portaudio), then rerun the Voice step."
        : "Install the PortAudio library (Debian/Ubuntu: sudo apt-get install libportaudio2), then rerun the Voice step.",
    );
  }
  if (platform === "linux" && !commandExists(ctx, "ffplay", { platform })) {
    throw new WizardError(
      "Voice packages installed, but ffplay is missing — spoken replies (MP3 from edge-tts) cannot be played.",
      "Install ffmpeg (Debian/Ubuntu: sudo apt-get install ffmpeg), then rerun the Voice step.",
    );
  }

  notes.push("Voice extras installed and sounddevice imports cleanly.");

  if (ctx.dryRun) {
    notes.push("[dry-run] would repair stt/voice settings in the live profile config if a pre-v1.3.2 profile is present.");
  } else {
    const repaired = await migrateProfileVoiceConfig(ctx, platform);
    if (repaired !== null) notes.push(`Repaired the live profile config: ${repaired}.`);
  }

  notes.push("Voice lives in the Hermes terminal: run /voice on, tap Ctrl+B, speak, and pause — the recording sends itself. The HUD chat itself stays typed.");
  return { status: "done", notes };
}

async function isWsl(platform: NodeJS.Platform): Promise<boolean> {
  if (platform !== "linux") return false;
  try {
    return (await fs.readFile("/proc/version", "utf8")).toLowerCase().includes("microsoft");
  } catch {
    return false;
  }
}

export async function skipVoice(
  _ctx?: WizardContext,
  platform: NodeJS.Platform = process.platform,
): Promise<StepOutcome> {
  return {
    status: "skipped",
    notes: [
      platform === "win32"
        ? "Voice isn't available on Windows yet — everything else works; voice lands in a future update."
        : "Voice skipped; install it later from playbooks/voice-fast.md.",
    ],
  };
}
