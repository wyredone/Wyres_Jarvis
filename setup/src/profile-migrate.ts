import path from "node:path";
import { WizardError, type WizardContext } from "./context.js";
import { pathExists } from "./fs-utils.js";
import { runCommand, venvPythonPath } from "./system.js";

// Profiles seeded before v1.3.2 carry `stt.provider: auto` — an invalid
// explicit provider that disables STT entirely (Hermes auto-detects only when
// the key is absent) — and lack `voice.auto_tts`. Repair the live profile
// config in place; deliberate user choices (an explicit auto_tts: false, any
// other stt.provider) are left alone.
//
// The write is atomic and metadata-preserving: it follows a symlinked
// config.yaml to its target, keeps the original file mode (a 0600 config with
// secrets must not become 0644 via the umask), and replaces the file only
// after the new content is fully flushed. Comments are not preserved —
// the same trade-off `hermes config set` makes for this file.
const MIGRATE_VOICE_CONFIG_PY = `
import os, sys, yaml
path = os.path.realpath(sys.argv[1])
try:
    with open(path) as handle:
        config = yaml.safe_load(handle) or {}
except FileNotFoundError:
    sys.exit(0)
if not isinstance(config, dict):
    sys.exit(0)
changed = []
stt = config.get("stt")
if isinstance(stt, dict) and stt.get("provider") == "auto":
    del stt["provider"]
    stt.setdefault("enabled", True)
    changed.append("removed invalid stt.provider=auto so Hermes auto-detects local speech-to-text")
voice = config.get("voice")
if not isinstance(voice, dict):
    voice = {}
    config["voice"] = voice
if "auto_tts" not in voice:
    voice["auto_tts"] = True
    changed.append("enabled voice.auto_tts so replies are spoken aloud")
if changed:
    serialized = yaml.safe_dump(config, sort_keys=False)
    mode = os.stat(path).st_mode & 0o7777
    tmp_path = path + ".jarvis-migrate.tmp"
    fd = os.open(tmp_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
    try:
        with os.fdopen(fd, "w") as handle:
            handle.write(serialized)
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(tmp_path, mode)
        os.replace(tmp_path, path)
    except BaseException:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise
print("; ".join(changed))
`;

/**
 * Repair pre-v1.3.2 voice settings in the live profile config. Returns a
 * human-readable summary of what changed, or null when there was nothing to
 * do (no profile, no Hermes venv, or the config is already correct).
 * Throws WizardError when the repair ran and failed.
 */
export async function migrateProfileVoiceConfig(
  ctx: WizardContext,
  platform: NodeJS.Platform = process.platform,
): Promise<string | null> {
  if (ctx.dryRun) return null;
  const configPath = path.join(ctx.profileDir, "config.yaml");
  const python = venvPythonPath(ctx, platform);
  if (!(await pathExists(configPath)) || !(await pathExists(python))) return null;

  const result = await runCommand(ctx, python, ["-c", MIGRATE_VOICE_CONFIG_PY, configPath], {
    stream: false,
  });
  if (result.status !== 0) {
    throw new WizardError(
      "The profile voice-config repair did not complete.",
      `Open ${configPath}, delete any 'provider: auto' line under stt:, add 'auto_tts: true' under voice:, then rerun the Voice step.`,
    );
  }
  const changed = result.stdout.trim();
  return changed.length > 0 ? changed : null;
}
