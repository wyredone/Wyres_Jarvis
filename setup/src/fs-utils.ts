import fs from "node:fs/promises";
import path from "node:path";
import { note } from "./ui.js";
import type { WizardContext } from "./context.js";

export async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function ensureDir(ctx: WizardContext, dirPath: string): Promise<void> {
  if (ctx.dryRun) {
    note(ctx, `[dry-run] would create directory ${dirPath}.`);
    return;
  }
  await fs.mkdir(dirPath, { recursive: true });
}

export async function copyDirectoryContents(
  ctx: WizardContext,
  sourceDir: string,
  targetDir: string,
): Promise<number> {
  if (!(await pathExists(sourceDir))) return 0;
  const entries = await fs.readdir(sourceDir, { withFileTypes: true });
  if (ctx.dryRun) {
    note(ctx, `[dry-run] would copy ${entries.length} item${entries.length === 1 ? "" : "s"} from ${sourceDir} to ${targetDir}.`);
    return entries.length;
  }
  await fs.mkdir(targetDir, { recursive: true });
  for (const entry of entries) {
    const sourcePath = path.join(sourceDir, entry.name);
    const targetPath = path.join(targetDir, entry.name);
    await fs.cp(sourcePath, targetPath, {
      force: true,
      preserveTimestamps: true,
      recursive: true,
    });
  }
  return entries.length;
}

export async function copyFileIfMissing(
  ctx: WizardContext,
  sourcePath: string,
  targetPath: string,
): Promise<boolean> {
  if (await pathExists(targetPath)) return false;
  if (ctx.dryRun) {
    note(ctx, `[dry-run] would copy ${sourcePath} to ${targetPath}.`);
    return true;
  }
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.copyFile(sourcePath, targetPath);
  return true;
}

export async function readTextIfExists(filePath: string): Promise<string | undefined> {
  if (!(await pathExists(filePath))) return undefined;
  return fs.readFile(filePath, "utf8");
}

export async function writeTextIfChanged(
  ctx: WizardContext,
  filePath: string,
  content: string,
  label: string,
): Promise<boolean> {
  const existing = await readTextIfExists(filePath);
  if (existing === content) return false;
  if (ctx.dryRun) {
    note(ctx, `[dry-run] would update ${label} at ${filePath}.`);
    return true;
  }
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, "utf8");
  return true;
}

export async function readJsonIfExists<T>(filePath: string, fallback: T): Promise<T> {
  const text = await readTextIfExists(filePath);
  if (text === undefined) return fallback;
  return JSON.parse(text) as T;
}

