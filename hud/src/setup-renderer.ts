import type { StepOutcome, StepStatus, StepSummary } from "@jarvis/setup/engine";
import type { JarvisBridge } from "./preload.cjs";
import { setupStepIntros } from "./setup-copy.js";
import type { SecretPromptGuide, SetupEvent, SetupPrompt, SetupPromptChoice, SetupStepInfo } from "./setup-protocol.js";
import { sanitizeSecret, secretHint } from "./secret-input.js";

declare global {
  interface Window {
    jarvis?: JarvisBridge;
  }
}

const bridge = window.jarvis;
const STEP_INTROS = setupStepIntros(bridge?.platform ?? "");

const STATUS_LABELS: Record<StepStatus | "pending" | "running", string> = {
  pending: "PENDING",
  running: "RUNNING",
  done: "DONE",
  skipped: "SKIPPED",
  failed: "FAILED",
};

const URL_PATTERN = /https?:\/\/[^\s<>()"']+/g;

const els = {
  steps: must<HTMLElement>("steps"),
  log: must<HTMLElement>("log"),
  status: must<HTMLElement>("status"),
  dryRun: must<HTMLElement>("dry-run"),
};

const chips = new Map<string, HTMLElement>();
const tiles = new Map<string, HTMLElement>();
const outputs = new Map<string, HTMLDetailsElement>();

boot();

function boot(): void {
  if (bridge === undefined) {
    appendLine("J.A.R.V.I.S.", "The setup bridge is unavailable, sir. Launch the HUD with pnpm run hud so the preload script is in place.", "error");
    return;
  }

  bridge.onSetupEvent(handleEvent);
  bridge.onSetupPrompt(renderPrompt);
  void startSetup();
}

async function startSetup(): Promise<void> {
  try {
    await bridge?.startSetup();
  } catch (error) {
    appendLine("J.A.R.V.I.S.", `Setup could not run: ${errorMessage(error)}`, "error");
  }
}

function handleEvent(event: SetupEvent): void {
  switch (event.type) {
    case "steps":
      renderSteps(event.steps, event.dryRun);
      break;
    case "step-started":
      startStep(event.id, event.index, event.total, event.previousStatus);
      break;
    case "note":
      appendLine("J.A.R.V.I.S.", event.text);
      break;
    case "warn":
      appendLine("J.A.R.V.I.S.", event.text, "warn");
      break;
    case "error":
      appendLine("J.A.R.V.I.S.", event.text, "error");
      break;
    case "command":
      appendCommand(event.stepId, event.text);
      break;
    case "command-output":
      appendCommandOutput(event.stepId, event.chunk);
      break;
    case "block":
      appendBlock(event.title, event.lines);
      break;
    case "step-finished":
      finishStep(event.id, event.outcome);
      break;
    case "finished":
      renderFinish(event.summary, event.failed);
      break;
  }
}

function renderSteps(steps: SetupStepInfo[], dryRun: boolean): void {
  els.steps.replaceChildren();
  chips.clear();
  tiles.clear();
  outputs.clear();
  els.dryRun.hidden = !dryRun;
  els.status.className = "status";
  els.status.textContent = "● SETUP";

  steps.forEach((step, index) => {
    const tile = document.createElement("div");
    tile.className = "step";

    const number = document.createElement("span");
    number.className = "step-index";
    number.textContent = String(index + 1).padStart(2, "0");

    const title = document.createElement("span");
    title.className = "step-title";
    title.textContent = step.title.toUpperCase();

    const chip = document.createElement("span");
    chip.className = "chip";
    chip.append(document.createElement("i"));
    const chipText = document.createElement("span");
    chipText.textContent = STATUS_LABELS.pending;
    chip.append(chipText);

    tile.append(number, title, chip);
    els.steps.append(tile);
    chips.set(step.id, chip);
    tiles.set(step.id, tile);
  });

  if (els.log.childElementCount === 0) {
    appendLine("J.A.R.V.I.S.", "Good day, sir. I will walk you through twelve steps and narrate each one. Nothing runs until you say so.");
  }
}

function startStep(id: string, index: number, total: number, previousStatus?: StepStatus): void {
  for (const [stepId, tile] of tiles) {
    tile.classList.toggle("current", stepId === id);
  }
  setChip(id, "running");

  const title = tiles.get(id)?.querySelector(".step-title")?.textContent ?? id.toUpperCase();
  const divider = document.createElement("div");
  divider.className = "divider";
  const number = document.createElement("b");
  number.textContent = `${String(index + 1).padStart(2, "0")}/${total}`;
  divider.append(number, document.createTextNode(title));
  els.log.append(divider);

  const intro = STEP_INTROS[id];
  if (intro !== undefined) appendLine("J.A.R.V.I.S.", intro);
  if (previousStatus === "done") {
    appendLine("J.A.R.V.I.S.", "This step already completed on an earlier run, so skipping it is safe.");
  }
  scrollLog();
}

function finishStep(id: string, outcome: StepOutcome): void {
  setChip(id, outcome.status);
  const details = outputs.get(id);
  if (details !== undefined) details.open = false;

  const verdict =
    outcome.status === "done"
      ? "Done, sir."
      : outcome.status === "skipped"
        ? "Skipped, as instructed."
        : "That did not go to plan, sir.";
  appendLine("J.A.R.V.I.S.", verdict, outcome.status === "failed" ? "error" : undefined);
  scrollLog();
}

function setChip(id: string, status: StepStatus | "running" | "pending"): void {
  const chip = chips.get(id);
  if (chip === undefined) return;
  chip.className = `chip ${status}`;
  const label = chip.querySelector("span");
  if (label !== null) label.textContent = STATUS_LABELS[status];
}

function appendLine(speaker: string, text: string, variant?: "warn" | "error"): HTMLElement {
  const line = document.createElement("div");
  line.className = variant === undefined ? "line" : `line ${variant}`;

  const label = document.createElement("div");
  label.className = speaker === "YOU" ? "speaker you" : "speaker";
  label.textContent = speaker;

  const body = document.createElement("p");
  renderText(body, text);

  line.append(label, body);
  els.log.append(line);
  scrollLog();
  return line;
}

function appendCommand(stepId: string, text: string): void {
  const details = ensureOutput(stepId);
  const command = document.createElement("div");
  command.className = "cmd";
  command.textContent = `$ ${text}`;
  details.append(command);
  scrollLog();
}

function appendCommandOutput(stepId: string, chunk: string): void {
  const details = ensureOutput(stepId);
  let pre = details.querySelector("pre");
  if (pre === null) {
    pre = document.createElement("pre");
    details.append(pre);
  }
  pre.append(document.createTextNode(chunk));
  pre.scrollTop = pre.scrollHeight;
  scrollLog();
}

function ensureOutput(stepId: string): HTMLDetailsElement {
  const existing = outputs.get(stepId);
  if (existing !== undefined) return existing;

  const details = document.createElement("details");
  details.className = "output";
  details.open = true;
  const summary = document.createElement("summary");
  summary.textContent = "COMMAND OUTPUT";
  details.append(summary);
  els.log.append(details);
  outputs.set(stepId, details);
  return details;
}

function appendBlock(title: string, lines: string[]): void {
  const block = document.createElement("div");
  block.className = "block";
  const heading = document.createElement("h2");
  heading.textContent = title.toUpperCase();
  const pre = document.createElement("pre");
  pre.textContent = lines.join("\n");
  block.append(heading, pre);
  els.log.append(block);
  scrollLog();
}

function renderPrompt(prompt: SetupPrompt): void {
  const block = document.createElement("div");
  block.className = "prompt";

  const message = document.createElement("p");
  message.className = "prompt-message";
  renderText(message, prompt.message);
  block.append(message);

  const answer = (value: string | boolean, echo: string): void => {
    block.classList.add("answered");
    for (const control of block.querySelectorAll("button, input")) {
      (control as HTMLButtonElement | HTMLInputElement).disabled = true;
    }
    bridge?.answerPrompt(prompt.promptId, value);
    appendLine("YOU", echo);
  };

  if (prompt.kind === "gate") {
    const skipDefault = prompt.defaultValue === false;
    const row = document.createElement("div");
    row.className = "prompt-row";
    row.append(
      button(skipDefault ? "RUN AGAIN" : "RUN STEP", !skipDefault, () => answer(true, "Run it.")),
      button("SKIP", skipDefault, () => answer(false, "Skip it.")),
    );
    block.append(row);
  } else if (prompt.kind === "confirm") {
    const yesDefault = prompt.defaultValue !== false;
    const row = document.createElement("div");
    row.className = "prompt-row";
    row.append(
      button("YES", yesDefault, () => answer(true, "Yes.")),
      button("NO", !yesDefault, () => answer(false, "No.")),
    );
    block.append(row);
  } else if (prompt.kind === "select") {
    const options = document.createElement("div");
    options.className = "options";
    for (const choice of prompt.choices ?? []) {
      options.append(optionButton(choice, choice.key === prompt.defaultValue, () => {
        answer(choice.key, choice.label);
      }));
    }
    block.append(options);
  } else {
    const secret = prompt.kind === "secret";
    if (secret) block.classList.add("wide");

    const row = document.createElement("div");
    row.className = secret ? "prompt-row stacked" : "prompt-row";

    const field = document.createElement("div");
    field.className = "field";

    const input = document.createElement("input");
    input.type = secret ? "password" : "text";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.setAttribute("aria-label", prompt.message);
    const fallback = typeof prompt.defaultValue === "string" ? prompt.defaultValue : "";
    input.placeholder = secret
      ? "paste or type your key, blank to skip"
      : fallback === ""
        ? "blank to skip"
        : fallback;

    // A 108-character API key cannot fit in one line at a readable size, so the
    // hint — not the field width — is what tells the buyer the whole key landed.
    const hint = secret ? document.createElement("p") : null;
    if (hint !== null) {
      hint.className = "field-hint";
      hint.setAttribute("aria-live", "polite");
    }
    const refreshHint = (): void => {
      if (hint !== null) hint.textContent = secretHint(input.value);
    };

    const submit = (): void => {
      const typed = secret ? sanitizeSecret(input.value) : input.value.trim();
      const value = typed === "" ? fallback : typed;
      if (secret) {
        // Do not leave a revealed key sitting in the answered block.
        input.type = "password";
        input.value = "";
        if (hint !== null) hint.textContent = "";
      }
      answer(value, secret ? "••••••••" : value === "" ? "(left blank)" : value);
    };

    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        submit();
      }
    });
    if (hint !== null) input.addEventListener("input", refreshHint);

    field.append(input);
    if (hint !== null) field.append(hint);
    if (prompt.guide !== undefined) field.append(guideLine(prompt.guide));
    row.append(field);

    if (secret && hint !== null) {
      // One left-click to paste: right-click menus and Ctrl+V chords are hard
      // for buyers driving the app with an eye-tracker or on-screen keyboard.
      const paste = button("PASTE", false, () => {
        void (async () => {
          const text = sanitizeSecret((await bridge?.readClipboardText()) ?? "");
          if (text === "") {
            hint.textContent = "clipboard is empty - copy the key first";
            return;
          }
          input.value = text;
          refreshHint();
          input.focus();
        })().catch(() => {
          hint.textContent = "could not read the clipboard - try Ctrl+V instead";
        });
      });
      paste.setAttribute("aria-label", "Paste the key from the clipboard");

      const reveal = button("SHOW", false, () => {
        const masked = input.type === "password";
        input.type = masked ? "text" : "password";
        reveal.textContent = masked ? "HIDE" : "SHOW";
        input.focus();
      });
      reveal.setAttribute("aria-label", "Show or hide the key");

      row.append(paste, reveal);
    }

    row.append(button("SUBMIT", true, submit));
    block.append(row);
    els.log.append(block);
    scrollLog();
    input.focus();
    return;
  }

  els.log.append(block);
  scrollLog();
}

function button(label: string, primary: boolean, onClick: () => void): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.className = primary ? "text-btn primary" : "text-btn";
  element.textContent = label;
  element.addEventListener("click", onClick);
  return element;
}

function optionButton(choice: SetupPromptChoice, isDefault: boolean, onClick: () => void): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.className = "option";

  const hotkey = document.createElement("span");
  hotkey.className = "hotkey";
  hotkey.textContent = choice.hotkey.toUpperCase();

  const label = document.createElement("span");
  label.className = "option-label";
  label.textContent = choice.label;

  const description = document.createElement("span");
  description.className = "option-desc";
  description.textContent = isDefault ? `${choice.description} · default` : choice.description;

  element.append(hotkey, label, description);
  element.addEventListener("click", onClick);
  return element;
}

function renderFinish(summary: StepSummary[], failed: boolean): void {
  els.status.className = failed ? "status failed" : "status done";
  els.status.textContent = failed ? "● ATTENTION" : "● READY";

  const panel = document.createElement("div");
  panel.className = failed ? "finish failed" : "finish";

  const heading = document.createElement("h2");
  heading.textContent = failed ? "SETUP INCOMPLETE" : "SETUP COMPLETE";

  const message = document.createElement("p");
  message.textContent = failed
    ? "A few matters need your attention before the household is fully in order, sir. Setup will resume the next time you open JARVIS, and you can always reopen it from the settings gear."
    : "The household is in order, sir. Your staff is assembled and standing by.";

  panel.append(heading, message);

  if (failed) {
    const list = document.createElement("ul");
    for (const step of summary.filter((entry) => entry.status === "failed")) {
      for (const note of step.notes) {
        const item = document.createElement("li");
        renderText(item, `${step.title}: ${note}`);
        list.append(item);
      }
    }

    const support = document.createElement("p");
    support.className = "support";
    support.textContent = "Stuck? Email jarvis.agent.tech@pm.me — a real person reads and answers.";

    panel.append(list, support);
  }

  const row = document.createElement("div");
  row.className = "prompt-row";
  if (failed) {
    row.append(
      button("RETRY SETUP", true, () => {
        panel.remove();
        appendLine("J.A.R.V.I.S.", "Very good, sir. Running the sequence again; completed steps can be skipped.");
        void startSetup();
      }),
      button("BOOT HUD ANYWAY", false, () => {
        void bridge?.launchHud();
      }),
    );
  } else {
    row.append(
      button("BOOT HUD", true, () => {
        void bridge?.launchHud();
      }),
    );
  }
  panel.append(row);

  els.log.append(panel);
  scrollLog();
}

/**
 * The link is an anchor with no href on purpose: this page is loaded over
 * file://, so a real href would let a click (or a middle-click) navigate the
 * wizard window itself to the site. The main process opens it in the customer's
 * default browser instead, exactly as the log's own links do.
 */
function guideLine(guide: SecretPromptGuide): HTMLParagraphElement {
  const line = document.createElement("p");
  line.className = "field-guide";
  line.append(document.createTextNode(`${guide.text} `));

  const open = (): void => {
    void bridge?.openExternal(guide.url);
  };

  const link = document.createElement("a");
  link.textContent = guide.linkText;
  link.setAttribute("role", "link");
  link.tabIndex = 0;
  link.addEventListener("click", (event) => {
    event.preventDefault();
    open();
  });
  link.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    open();
  });

  line.append(link);
  return line;
}

function renderText(target: HTMLElement, text: string): void {
  let lastIndex = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const url = match[0];
    const index = match.index ?? 0;
    if (index > lastIndex) target.append(document.createTextNode(text.slice(lastIndex, index)));
    const link = document.createElement("a");
    link.textContent = url;
    link.addEventListener("click", (event) => {
      event.preventDefault();
      void bridge?.openExternal(url);
    });
    target.append(link);
    lastIndex = index + url.length;
  }
  if (lastIndex < text.length) target.append(document.createTextNode(text.slice(lastIndex)));
}

function scrollLog(): void {
  els.log.scrollTop = els.log.scrollHeight;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function must<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`Missing element #${id}`);
  return element as T;
}
