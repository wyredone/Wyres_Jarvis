import path from "node:path";
import type { PreparedPackagedContent } from "./packaged-content.js";
import { PACKAGED_CONTENT_DIRECTORY } from "./resources.js";

interface PreparePackagedSetupContentOptions {
  bundledRoot: string;
  hermesRoot: string;
  prepare: (bundledRoot: string, hermesRoot: string) => Promise<PreparedPackagedContent>;
  showErrorBox: (title: string, content: string) => void;
}

export interface PackagedSetupContentResult {
  setupMode: boolean;
  repoRoot: string;
}

export async function preparePackagedSetupContent(
  options: PreparePackagedSetupContentOptions,
): Promise<PackagedSetupContentResult> {
  try {
    const prepared = await options.prepare(options.bundledRoot, options.hermesRoot);
    return { setupMode: true, repoRoot: prepared.repoRoot };
  } catch (error) {
    const destination = path.join(options.hermesRoot, PACKAGED_CONTENT_DIRECTORY);
    const message = error instanceof Error ? error.message : String(error);
    options.showErrorBox(
      "JARVIS setup could not start",
      `JARVIS could not prepare setup content at:\n${destination}\n\n${message}\n\nThe dashboard will open instead.`,
    );
    return { setupMode: false, repoRoot: options.bundledRoot };
  }
}
