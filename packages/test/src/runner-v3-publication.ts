import { lstat } from "node:fs/promises";
import path from "node:path";
import {
  defaultEvidencePolicy, validateEvidencePolicyV3, writeReportV3Bundle,
  type EvidencePolicy, type NormalizedCaseReportInput, type ReportBundleV3Input,
} from "@surfaceloom/reporter";
import type { RunCaseV3FailureOrigin } from "./failure-origin.js";
import type { RequiredReportArtifactReferenceV3 } from "./report/v3/required-artifacts.js";
import type { ResourceCleanupResult } from "./resources-contracts.js";
import type { RunCaseV3Options } from "./runner-v3-contracts.js";
import type { RunnerV3GateBarrier } from "./runner-v3-gate.js";
import { claimRunPaths, releaseRunPaths, type RunPathClaim } from "./runner-v3-paths.js";

export interface PreparedCaseV3 {
  readonly input: ReportBundleV3Input;
  readonly requiredArtifacts: readonly RequiredReportArtifactReferenceV3[];
  readonly kernelReport: NormalizedCaseReportInput;
  readonly cleanup: ResourceCleanupResult;
  readonly failureOrigin: RunCaseV3FailureOrigin;
}

interface PreparedState { readonly claim: RunPathClaim; readonly gate: RunnerV3GateBarrier }
const preparedClaims = new WeakMap<PreparedCaseV3, PreparedState>();

export function retainPreparedClaim(prepared: PreparedCaseV3, claim: RunPathClaim, gate: RunnerV3GateBarrier) {
  preparedClaims.set(prepared, Object.freeze({ claim, gate }));
}

export async function publishPreparedCaseV3(prepared: PreparedCaseV3, outputDirectory: string,
  evidencePolicy?: Partial<EvidencePolicy>) {
  const state = preparedClaims.get(prepared);
  if (state === undefined) throw new Error("Prepared v3 Case has no active runner path claim.");
  const { claim, gate } = state;
  if (snapshotRunPath(outputDirectory) !== claim.outputDirectory) {
    preparedClaims.delete(prepared);
    releaseRunPaths(claim);
    await gate.finalize();
    throw new Error("Prepared v3 Case output does not match its runner path claim.");
  }
  try {
    return await writeReportV3Bundle(prepared.input, claim.outputDirectory, {
      requiredArtifacts: prepared.requiredArtifacts,
      ...(evidencePolicy === undefined ? {} : { evidencePolicy }),
    });
  } finally {
    preparedClaims.delete(prepared);
    releaseRunPaths(claim);
    await gate.finalize();
  }
}

async function preflightRunPaths(options: RunCaseV3Options): Promise<void> {
  for (const [label, candidate] of [["staging", options.stagingDirectory],
    ["output", options.outputDirectory]] as const) {
    try {
      await lstat(candidate);
      throw new Error(`Runner v3 ${label} directory already exists; runs are non-idempotent.`);
    } catch (error) {
      if (!isMissingPath(error)) throw error;
    }
  }
}

export async function claimAndPreflight(options: RunCaseV3Options): Promise<RunPathClaim> {
  const claim = claimRunPaths(options.stagingDirectory, options.outputDirectory);
  try { await preflightRunPaths(options); return claim; }
  catch (error) { releaseRunPaths(claim); throw error; }
}

function snapshotRunPath(input: unknown): string {
  if (typeof input !== "string" || input.length === 0) throw new Error("Runner v3 output path is invalid.");
  return path.resolve(input);
}

function isMissingPath(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const descriptor = Object.getOwnPropertyDescriptor(error, "code");
  return descriptor !== undefined && "value" in descriptor && descriptor.value === "ENOENT";
}

export function mergeRequiredArtifacts(...groups: readonly (readonly RequiredReportArtifactReferenceV3[])[]):
  readonly RequiredReportArtifactReferenceV3[] {
  const result = new Map<string, RequiredReportArtifactReferenceV3>();
  for (const group of groups) {
    for (const item of group) {
      const key = JSON.stringify([item.caseId, item.attemptId, item.artifactId]);
      const prior = result.get(key);
      if (prior !== undefined && (prior.expectedSizeBytes !== item.expectedSizeBytes
          || prior.expectedSha256 !== item.expectedSha256)) {
        throw new Error(`Conflicting required artifact integrity: ${item.artifactId}.`);
      }
      result.set(key, item);
    }
  }
  return Object.freeze([...result.values()]);
}

export function policy(input: Partial<EvidencePolicy> | undefined): EvidencePolicy {
  const result = Object.freeze({ ...defaultEvidencePolicy, ...input });
  validateEvidencePolicyV3(result);
  return result;
}
