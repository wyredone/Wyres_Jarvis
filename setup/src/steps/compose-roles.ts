import fs from "node:fs/promises";
import path from "node:path";
import { type StepOutcome, type WizardContext } from "../context.js";
import { confirm } from "../ui.js";
import {
  copyDirectoryContents,
  ensureDir,
  pathExists,
  readJsonIfExists,
  readTextIfExists,
  writeTextIfChanged,
} from "../fs-utils.js";
import { hermesExecutablePath, runCommand } from "../system.js";

interface Role {
  id: string;
  title: string;
}

interface CronJobsFile {
  jobs?: RoleCronJob[];
}

interface RoleCronJob {
  id?: string;
  name?: string;
  prompt?: string;
  skills?: string[];
  skill?: string;
  deliver?: string;
  schedule?: {
    expr?: string;
  };
}

interface CronMarker {
  jobs: string[];
}

const ROLES: Role[] = [
  { id: "sarah", title: "Sarah" },
  { id: "tom", title: "Tom" },
  { id: "bobby", title: "Bobby" },
  { id: "scout", title: "Scout" },
  { id: "ava", title: "Ava" },
];

export async function composeRoles(ctx: WizardContext): Promise<StepOutcome> {
  const notes: string[] = [];
  await ensureDir(ctx, path.join(ctx.profileDir, "skills"));
  await ensureDir(ctx, path.join(ctx.profileDir, "knowledge"));
  await ensureDir(ctx, path.join(ctx.profileDir, "cron"));

  const demoTarget = path.join(ctx.profileDir, "demo");
  if (await pathExists(demoTarget)) {
    notes.push("Demo fixtures were already present in the profile.");
  } else if (ctx.dryRun) {
    notes.push(`[dry-run] would copy demo fixtures to ${demoTarget}.`);
  } else {
    await fs.cp(path.join(ctx.repoRoot, "demo"), demoTarget, {
      preserveTimestamps: true,
      recursive: true,
    });
    notes.push("Copied demo fixtures into the profile.");
  }

  let operations = (await readTextIfExists(path.join(ctx.profileDir, "operations.md"))) ?? "# Operations manual\n";
  const markerPath = path.join(ctx.profileDir, "cron", "jarvis-setup-registered.json");
  const marker = await readJsonIfExists<CronMarker>(markerPath, { jobs: [] });
  const registered = new Set(marker.jobs);

  for (const role of ROLES) {
    const roleDir = path.join(ctx.repoRoot, "agents", role.id);
    const skillsCopied = await copyDirectoryContents(
      ctx,
      path.join(roleDir, "skills"),
      path.join(ctx.profileDir, "skills"),
    );
    notes.push(`${role.title}: copied ${skillsCopied} skill item${skillsCopied === 1 ? "" : "s"}.`);

    const knowledgeCopied = await copyDirectoryContents(
      ctx,
      path.join(roleDir, "knowledge"),
      path.join(ctx.profileDir, "knowledge", role.id),
    );
    notes.push(`${role.title}: copied ${knowledgeCopied} knowledge item${knowledgeCopied === 1 ? "" : "s"}.`);

    if (role.id === "tom") {
      const reposPath = path.join(ctx.profileDir, "knowledge", "tom", "repos.md");
      const repos = await readTextIfExists(reposPath);
      if (repos !== undefined) {
        const reposChanged = await writeTextIfChanged(
          ctx,
          reposPath,
          repos.replaceAll("{{JARVIS_REPO_ROOT}}", ctx.repoRoot),
          "Tom repository paths",
        );
        notes.push(reposChanged ? "Tom: wrote the extracted repository root into repos.md." : "Tom: repository paths were already materialized.");
      }
    }

    const soul = await fs.readFile(path.join(roleDir, "SOUL.md"), "utf8");
    operations = mergeRoleIntoOperations(operations, role.id, role.title, extractPersonaSection(soul));

    const jobNotes = await registerRoleJobs(ctx, role, registered, markerPath);
    notes.push(...jobNotes);
  }

  const operationsChanged = await writeTextIfChanged(
    ctx,
    path.join(ctx.profileDir, "operations.md"),
    operations,
    "operations role merge",
  );
  notes.push(operationsChanged ? "Merged role personas into operations.md." : "Role personas were already present in operations.md.");

  await persistCronMarker(ctx, markerPath, registered);

  return { status: "done", notes };
}

export function extractPersonaSection(soul: string): string {
  const withoutTitle = soul.replace(/^# .*(?:\r?\n)+/, "");
  const [persona = ""] = withoutTitle.split(/\r?\n##\s+/);
  return persona.trim();
}

export function mergeRoleIntoOperations(
  existing: string,
  roleId: string,
  roleTitle: string,
  persona: string,
): string {
  const start = `<!-- jarvis-setup:role:${roleId}:start -->`;
  const end = `<!-- jarvis-setup:role:${roleId}:end -->`;
  const block = `${start}\n### ${roleTitle}\n\n${persona.trim()}\n${end}`;
  const markerPattern = new RegExp(
    `\\n*${escapeRegExp(start)}[\\s\\S]*?${escapeRegExp(end)}\\n*`,
    "g",
  );
  const withoutExistingBlock = existing.trimEnd().replace(markerPattern, "\n\n").replace(/\n{3,}/g, "\n\n").trimEnd();
  const rolesHeader = /^## Roles\s*$/m.exec(withoutExistingBlock);

  if (rolesHeader === null) {
    return `${withoutExistingBlock}\n\n## Roles\n\n${block}\n`;
  }

  const headerEnd = rolesHeader.index + rolesHeader[0].length;
  const afterHeader = withoutExistingBlock.slice(headerEnd);
  const nextSection = /\n##\s+/.exec(afterHeader);
  const insertAt = nextSection === null ? withoutExistingBlock.length : headerEnd + nextSection.index;
  const before = withoutExistingBlock.slice(0, insertAt).trimEnd();
  const after = withoutExistingBlock.slice(insertAt).trimStart();

  return `${before}\n\n${block}${after === "" ? "" : `\n\n${after}`}\n`;
}

async function registerRoleJobs(
  ctx: WizardContext,
  role: Role,
  registered: Set<string>,
  markerPath: string,
): Promise<string[]> {
  const notes: string[] = [];
  const jobsPath = path.join(ctx.repoRoot, "agents", role.id, "cron", "jobs.json");
  if (!(await pathExists(jobsPath))) {
    notes.push(`${role.title}: no cron jobs file found.`);
    return notes;
  }

  const jobsFile = await readJsonIfExists<CronJobsFile>(jobsPath, { jobs: [] });
  const jobs = jobsFile.jobs ?? [];
  if (jobs.length === 0) {
    notes.push(`${role.title}: no schedule to register.`);
    return notes;
  }

  const enableSchedule = await confirm(ctx, `Enable ${role.title}'s schedule now?`, false);
  if (!enableSchedule) {
    notes.push(`${role.title}: schedule left disabled; it can be enabled later.`);
    return notes;
  }

  for (const job of jobs) {
    const jobName = job.name ?? job.id ?? `${role.id}-job`;
    const jobId = job.id ?? `${role.id}:${jobName}`;
    if (registered.has(jobId)) {
      notes.push(`${role.title}: cron job ${jobName} was already registered by setup.`);
      continue;
    }

    const expr = job.schedule?.expr;
    const prompt = job.prompt;
    const skill = job.skills?.[0] ?? job.skill;
    if (expr === undefined || prompt === undefined || skill === undefined) {
      notes.push(`${role.title}: cron job ${jobName} is incomplete and was skipped.`);
      continue;
    }

    const result = await runCommand(
      ctx,
      hermesExecutablePath(ctx),
      [
        "-p",
        "jarvis",
        "cron",
        "create",
        expr,
        prompt,
        "--name",
        jobName,
        "--skill",
        skill,
        "--deliver",
        job.deliver ?? "slack",
      ],
      { stream: true },
    );

    if (result.status === 0) {
      registered.add(jobId);
      await persistCronMarker(ctx, markerPath, registered);
      notes.push(`${role.title}: registered cron job ${jobName}.`);
    } else {
      notes.push(`${role.title}: cron job ${jobName} did not register; rerun setup after fixing Hermes cron.`);
    }
  }

  return notes;
}

async function persistCronMarker(ctx: WizardContext, markerPath: string, registered: Set<string>): Promise<void> {
  if (ctx.dryRun) {
    return;
  }

  await fs.writeFile(markerPath, JSON.stringify({ jobs: [...registered].sort() }, null, 2) + "\n", "utf8");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function skipComposeRoles(): Promise<StepOutcome> {
  return {
    status: "skipped",
    notes: ["Role composition was skipped; Sarah, Tom, Bobby, Scout, and Ava were not merged into Jarvis."],
  };
}
