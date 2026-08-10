import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import pc from "picocolors";
import { WizardError, type StepOutcome, type StepStatus } from "./context.js";
import { greetingLine } from "./ui.js";
import type { CommandStream, SecretPromptGuide, SetupChoice, SetupIO } from "./io.js";

export function banner(): void {
  console.log("");
  console.log(pc.bold(pc.cyan("JARVIS")));
  console.log(pc.gray("Self-hosted AI chief-of-staff kit"));
  console.log(pc.gray("Hermes Agent profile distribution setup"));
  console.log("");
  console.log(pc.white(greetingLine()));
  console.log("");
}

export function stepHeading(index: number, total: number, title: string): void {
  console.log("");
  console.log(pc.bold(pc.cyan(`${index}/${total} ${title}`)));
}

export function success(message: string): void {
  console.log(`  ${pc.green(message)}`);
}

export function errorLine(message: string): void {
  console.log(`  ${pc.red(message)}`);
}

export function printOutcome(io: SetupIO, outcome: StepOutcome): void {
  const label =
    outcome.status === "done" ? pc.green("done") : outcome.status === "skipped" ? pc.yellow("skipped") : pc.red("failed");
  success(`Result: ${label}`);
  for (const line of outcome.notes) {
    if (outcome.status === "failed") errorLine(line);
    else io.note(line);
  }
}

export class TerminalIO implements SetupIO {
  readonly inheritsStdio = true;

  async stepGate(_title: string, previousStatus?: StepStatus): Promise<boolean> {
    if (previousStatus === "done") {
      const rerunKey = await readSingleKey(`${pc.gray("Already done. Press Enter to skip, or R to rerun.")} `);
      console.log("");
      return rerunKey.toLowerCase() === "r";
    }

    const key = await readSingleKey(`${pc.gray("Press Enter to run, or S to skip.")} `);
    console.log("");
    return key.toLowerCase() !== "s";
  }

  async confirm(message: string, defaultValue: boolean): Promise<boolean> {
    const suffix = defaultValue ? "[Y/n]" : "[y/N]";
    const answer = await question(`${message} ${pc.gray(suffix)} `);
    const normalized = answer.trim().toLowerCase();
    if (normalized === "") return defaultValue;
    return normalized === "y" || normalized === "yes";
  }

  async select(message: string, choices: SetupChoice[], defaultKey: string): Promise<string> {
    console.log(message);
    for (const choice of choices) {
      console.log(`  ${pc.cyan(choice.hotkey)} ${choice.label} ${pc.gray(choice.description)}`);
    }
    const key = await readSingleKey(`${pc.gray("Choose one key, or Enter for the default.")} `);
    console.log("");
    if (key === "\r" || key === "\n" || key === "") return defaultKey;
    const found = choices.find((choice) => choice.hotkey.toLowerCase() === key.toLowerCase());
    return found?.key ?? defaultKey;
  }

  async promptText(message: string, defaultValue: string): Promise<string> {
    const suffix = defaultValue === "" ? ` ${pc.gray("[blank to skip]")}` : ` ${pc.gray(`(${defaultValue})`)}`;
    const answer = await question(`${message}${suffix} `);
    return answer.trim() === "" ? defaultValue : answer.trim();
  }

  async promptSecret(message: string, guide?: SecretPromptGuide): Promise<string> {
    // Printed before the prompt, not after: a customer who does not have a key
    // yet needs the guide while the cursor is still waiting, not once they have
    // already given up on the step.
    if (guide !== undefined) {
      console.log(pc.gray(`${guide.text} ${guide.linkText}`));
    }

    const stream = input as NodeJS.ReadStream & { setRawMode?: (mode: boolean) => void };
    if (!input.isTTY || typeof stream.setRawMode !== "function") {
      return question(`${message} `);
    }

    output.write(`${message} ${pc.gray("[blank to skip]")} `);
    stream.setRawMode(true);
    input.resume();

    return new Promise<string>((resolve, reject) => {
      let value = "";

      const cleanup = (): void => {
        stream.setRawMode?.(false);
        input.off("data", onData);
        output.write("\n");
      };

      const onData = (chunk: Buffer): void => {
        const text = chunk.toString("utf8");
        for (const char of text) {
          if (char === "\u0003") {
            cleanup();
            reject(new WizardError("Setup stopped.", "Run jarvis-setup again; completed steps are safe to rerun."));
            return;
          }
          if (char === "\r" || char === "\n") {
            cleanup();
            resolve(value);
            return;
          }
          if (char === "\u007f" || char === "\b") {
            if (value.length > 0) {
              value = value.slice(0, -1);
              output.write("\b \b");
            }
            continue;
          }
          value += char;
          output.write("*");
        }
      };

      input.on("data", onData);
    });
  }

  note(text: string): void {
    console.log(`  ${pc.gray(text)}`);
  }

  warn(text: string): void {
    console.log(`  ${pc.yellow(text)}`);
  }

  error(text: string): void {
    errorLine(text);
  }

  command(_text: string): void {
    // Terminal runs inherit stdio, so the command and its output are already visible.
  }

  commandOutput(chunk: string, stream: CommandStream): void {
    if (stream === "stderr") process.stderr.write(chunk);
    else output.write(chunk);
  }

  block(title: string, lines: string[]): void {
    console.log("");
    console.log(pc.bold(title));
    for (const line of lines) {
      console.log(line);
    }
  }
}

async function question(prompt: string): Promise<string> {
  const rl = createInterface({ input, output });
  try {
    return await rl.question(prompt);
  } finally {
    rl.close();
  }
}

async function readSingleKey(prompt: string): Promise<string> {
  const stream = input as NodeJS.ReadStream & { setRawMode?: (mode: boolean) => void };
  if (!input.isTTY || typeof stream.setRawMode !== "function") {
    const answer = await question(prompt);
    return answer.slice(0, 1);
  }

  output.write(prompt);
  stream.setRawMode(true);
  input.resume();

  return new Promise<string>((resolve, reject) => {
    const cleanup = (): void => {
      stream.setRawMode?.(false);
      input.off("data", onData);
    };

    const onData = (chunk: Buffer): void => {
      const char = chunk.toString("utf8").slice(0, 1);
      if (char === "\u0003") {
        cleanup();
        reject(new WizardError("Setup stopped.", "Run jarvis-setup again; completed steps are safe to rerun."));
        return;
      }
      cleanup();
      resolve(char);
    };

    input.on("data", onData);
  });
}
