import path from "node:path";
import type { RunCaseV3Identity, RunCaseV3Options } from "@surfaceloom/test";
import { createPlaywrightBrowserCaseOptions, type PlaywrightBrowserCaseOptionsInput } from "./v3-case-options.js";

export interface PlaywrightBrowserRunOptionsInput extends PlaywrightBrowserCaseOptionsInput {
  readonly run: Omit<RunCaseV3Identity, "hosts">;
  readonly outputDirectory: string;
  readonly stagingDirectory?: string;
  readonly signal?: AbortSignal;
}

export function createPlaywrightBrowserRunOptions(input: PlaywrightBrowserRunOptionsInput): RunCaseV3Options {
  const options = createPlaywrightBrowserCaseOptions(input);
  if (typeof input.outputDirectory !== "string" || input.outputDirectory.length === 0) {
    throw new TypeError("Playwright browser run outputDirectory must be a non-empty path.");
  }
  const outputDirectory = path.resolve(input.outputDirectory);
  return Object.freeze({
    ...options,
    run: Object.freeze({ ...options.run, id: input.run.id }),
    execution: Object.freeze({ ...options.execution,
      ...(input.signal === undefined ? {} : { signal: input.signal }) }),
    stagingDirectory: input.stagingDirectory === undefined
      ? defaultStagingDirectory(outputDirectory)
      : path.resolve(input.stagingDirectory),
    outputDirectory,
  });
}

function defaultStagingDirectory(outputDirectory: string): string {
  return path.join(path.dirname(outputDirectory), `${path.basename(outputDirectory)}.staging`);
}
