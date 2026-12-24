import type { ResourceCleanupResult, ResourceRegistration } from "../resources-contracts.js";

export type ProtocolCaseStatus = "passed" | "failed" | "skipped" | "xfail" | "xpass";

export interface ExpectedFailureSpec {
  /** Tracking issue or PR reference gating this expected failure (e.g. "#1234"). */
  readonly issue: string;
  /** Exact phase name where the expected assertion failure must occur. */
  readonly phase: string;
  /** Optional substring matched against the failure message to prevent unrelated regressions from hiding. */
  readonly assertion?: string;
  readonly reason?: string;
}

export interface ProtocolPhaseTrace {
  readonly phase: string;
  readonly status: "passed" | "failed" | "skipped";
  readonly durationMs: number;
  readonly expected?: unknown;
  readonly actual?: unknown;
  readonly error?: string;
  readonly wireEvents?: readonly unknown[];
}

export interface ProtocolAssertionFailureOptions {
  readonly expected?: unknown;
  readonly actual?: unknown;
  readonly wireEvents?: readonly unknown[];
}

export interface ProtocolCaseContext {
  readonly caseId: string;
  readonly signal: AbortSignal;
  readonly remainingMs: () => number;
  /** Run a named, fail-fast phase. Throws immediately on failure with phase context. */
  phase<T>(name: string, fn: () => Promise<T> | T): Promise<T>;
  /** Abort the case cleanly as SKIP when an environment prerequisite is missing. */
  skip(reason: string): never;
  /** Fail the active phase with structured expected/actual/wire trace details. */
  fail(message: string, details?: ProtocolAssertionFailureOptions): never;
  /** Register an owned resource (server, subprocess, socket) for Cleanup Truth teardown. */
  registerResource(resource: ResourceRegistration): void;
  /** Attach wire-level events to the currently executing phase trace. */
  recordWireEvent(event: unknown): void;
}

export interface ProtocolCaseDefinition {
  readonly id: string;
  readonly domain: string;
  readonly scenario: string;
  readonly title: string;
  readonly tags?: readonly string[];
  readonly timeoutMs?: number;
  readonly expectFail?: ExpectedFailureSpec;
  readonly run: (ctx: ProtocolCaseContext) => Promise<void> | void;
}

export interface ProtocolCaseResult {
  readonly id: string;
  readonly domain: string;
  readonly scenario: string;
  readonly title: string;
  readonly status: ProtocolCaseStatus;
  readonly durationMs: number;
  readonly phases: readonly ProtocolPhaseTrace[];
  readonly cleanup: ResourceCleanupResult;
  readonly skipReason?: string;
  readonly xfailIssue?: string;
  readonly error?: string;
}

export interface ProtocolCatalogFilter {
  readonly domain?: string;
  readonly scenario?: string;
  readonly caseId?: string;
  readonly tag?: string;
}

export interface ScriptedToolCall {
  readonly id?: string;
  readonly name: string;
  readonly arguments: Record<string, unknown>;
}

export interface ScriptedLlmFault {
  readonly httpStatus?: number;
  readonly headers?: Record<string, string>;
  readonly errorBody?: unknown;
  readonly delayMs?: number;
  readonly chunkDelayMs?: number;
  /** Destroy the underlying TCP socket after emitting N SSE chunks. */
  readonly dropAfterChunks?: number;
  /** Line ending for SSE frames: "\n" (default), "\r\n", or "\r". */
  readonly lineEnding?: "\n" | "\r\n" | "\r";
  /** Emit a result frame with subtype "success" and is_error: true (CLI error-in-success regression). */
  readonly errorInSuccessFrame?: string;
}

export interface ScriptedLlmTurn {
  readonly text?: string;
  readonly chunks?: readonly string[];
  readonly toolCalls?: readonly ScriptedToolCall[];
  readonly finishReason?: string;
  readonly fault?: ScriptedLlmFault;
}

export interface ScriptedLlmRequestRecord {
  readonly sequence: number;
  readonly receivedAtMs: number;
  readonly receivedAtMonotonicMs: number;
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: unknown;
}

export interface SseEvent {
  readonly event?: string;
  readonly id?: string;
  readonly data: string;
  readonly receivedAtMs: number;
}

export interface SseReadResult {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly events: readonly SseEvent[];
  readonly aborted: boolean;
  readonly abortedAtMs?: number;
  readonly abortedAtMonotonicMs?: number;
  readonly droppedBySocket: boolean;
  readonly durationMs: number;
}

export interface McpToolDescriptor {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema?: Record<string, unknown>;
}

export interface McpToolCallResult {
  readonly content: readonly Record<string, unknown>[];
  readonly isError?: boolean;
  readonly structuredContent?: unknown;
  readonly raw: Record<string, unknown>;
}

export interface McpWireEntry {
  readonly direction: "client->server" | "server->client";
  readonly atMs: number;
  readonly payload: unknown;
}

export interface DeclarativeTurnSpec {
  readonly name?: string;
  readonly prompt: string;
  readonly action?: "send" | "abortMidStream" | "declineApproval" | "duplicateApprove";
  readonly abortAfterEvents?: number;
  readonly duplicateCount?: number;
  readonly expectTools?: readonly string[];
  readonly expectReplyMatch?: RegExp | string;
  readonly expectExternalEffectDelta?: number;
}

export interface DeclarativeScenario {
  readonly id: string;
  readonly domain: string;
  readonly scenario: string;
  readonly title: string;
  readonly turns: readonly DeclarativeTurnSpec[];
  readonly settleWindowMs?: number;
}
