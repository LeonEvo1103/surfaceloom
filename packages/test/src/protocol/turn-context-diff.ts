import { createHash } from "node:crypto";
import type { ScriptedLlmRequestRecord } from "./contracts.js";
import { ProtocolAssertionError } from "./phase-runner.js";

/**
 * Thrown when a captured LLM request is missing, malformed, or uses an unsupported wire schema.
 * Intentionally NOT a ProtocolAssertionError so phase-only `expectFail` never masks schema/parse errors as `xfail`.
 */
export class TurnContextSchemaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TurnContextSchemaError";
  }
}

export interface TurnContextMessagesDiff {
  readonly previousCount: number;
  readonly currentCount: number;
  readonly prefixShared: number;
  readonly added: number;
  readonly removed: number;
  readonly compacted: boolean;
  readonly addedRoles: readonly string[];
  readonly removedRoles: readonly string[];
}

export interface TurnContextToolsDiff {
  readonly status: "unchanged" | "changed";
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

/** Whitelisted, secret-free structural diff between two consecutive captured LLM requests. */
export interface TurnContextDiffEntry {
  readonly fromSequence: number;
  readonly toSequence: number;
  readonly systemStatus: "unchanged" | "changed" | "added" | "removed";
  readonly systemCountDelta: number;
  readonly messages: TurnContextMessagesDiff;
  readonly tools: TurnContextToolsDiff;
}

export interface TurnContextMatcher {
  /** Filter messages by exact role (e.g. "system", "developer", "user", "assistant", "tool"). */
  readonly role?: string;
  /** Substring or RegExp matched strictly in memory against message content (never echoed into errors or reports). */
  readonly marker?: string | RegExp;
  /** Match tool messages by `tool_call_id` or assistant messages containing a matching `tool_calls[].id`. */
  readonly toolCallId?: string;
  /** Match messages by tool name (`message.name` or `tool_calls[].function.name`). */
  readonly toolName?: string;
  /** Exact expected count (mutually exclusive with minCount/maxCount). */
  readonly count?: number;
  /** Minimum expected count (inclusive). */
  readonly minCount?: number;
  /** Maximum expected count (inclusive). */
  readonly maxCount?: number;
  /** Safe diagnostic label for error messages (never include secrets). */
  readonly label?: string;
}

interface NormalizedMessage {
  readonly role: string;
  readonly contentText: string;
  readonly toolCallId?: string;
  readonly toolCallIds: readonly string[];
  readonly toolCallNames: readonly string[];
  readonly name?: string;
  readonly fingerprint: string;
}

interface NormalizedChatRequest {
  readonly sequence: number;
  readonly messages: readonly NormalizedMessage[];
  readonly systemHash: string | null;
  readonly systemCount: number;
  readonly toolNames: readonly string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function extractContentText(content: unknown, sequence: number, index: number): string {
  if (content === undefined || content === null) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const part of content) {
      if (typeof part === "string") {
        parts.push(part);
      } else if (isPlainObject(part)) {
        if (typeof part.text === "string") {
          parts.push(part.text);
        } else if (typeof part.type === "string") {
          // Non-text multimodal parts are represented structurally without guessing semantics.
          parts.push(`[part:${part.type}]`);
        } else {
          throw new TurnContextSchemaError(
            `Request #${sequence} message[${index}] contains an unsupported content part shape.`,
          );
        }
      } else {
        throw new TurnContextSchemaError(
          `Request #${sequence} message[${index}] contains an invalid content part.`,
        );
      }
    }
    return parts.join("\n");
  }
  throw new TurnContextSchemaError(
    `Request #${sequence} message[${index}] has unsupported content type "${typeof content}".`,
  );
}

function parseChatCompletionsRequest(record: ScriptedLlmRequestRecord): NormalizedChatRequest {
  const { sequence, body } = record;
  if (!isPlainObject(body)) {
    throw new TurnContextSchemaError(
      `Request #${sequence} body must be a JSON object matching the OpenAI Chat Completions subset.`,
    );
  }
  if ("input" in body && !("messages" in body)) {
    throw new TurnContextSchemaError(
      `Request #${sequence} uses an unsupported protocol shape (Responses API "input" is not supported in v1).`,
    );
  }
  if ("system" in body && record.path.includes("/messages")) {
    throw new TurnContextSchemaError(
      `Request #${sequence} uses an unsupported protocol shape (Anthropic Messages API is not supported in v1).`,
    );
  }
  if (!Array.isArray(body.messages)) {
    throw new TurnContextSchemaError(
      `Request #${sequence} is missing a valid Chat Completions "messages" array.`,
    );
  }

  const messages: NormalizedMessage[] = [];
  const systemTexts: string[] = [];

  for (let i = 0; i < body.messages.length; i++) {
    const raw = body.messages[i];
    if (!isPlainObject(raw) || typeof raw.role !== "string" || !raw.role.trim()) {
      throw new TurnContextSchemaError(
        `Request #${sequence} message[${i}] must be an object with a non-empty string "role".`,
      );
    }
    const role = raw.role;
    const contentText = extractContentText(raw.content, sequence, i);
    const toolCallId = typeof raw.tool_call_id === "string" ? raw.tool_call_id : undefined;
    const name = typeof raw.name === "string" ? raw.name : undefined;

    const toolCallIds: string[] = [];
    const toolCallNames: string[] = [];
    if (raw.tool_calls !== undefined) {
      if (!Array.isArray(raw.tool_calls)) {
        throw new TurnContextSchemaError(
          `Request #${sequence} message[${i}].tool_calls must be an array when provided.`,
        );
      }
      for (const tc of raw.tool_calls) {
        if (!isPlainObject(tc)) {
          throw new TurnContextSchemaError(
            `Request #${sequence} message[${i}].tool_calls contains a non-object entry.`,
          );
        }
        if (typeof tc.id === "string" && tc.id) toolCallIds.push(tc.id);
        if (isPlainObject(tc.function) && typeof tc.function.name === "string" && tc.function.name) {
          toolCallNames.push(tc.function.name);
        }
      }
    }

    if (role === "system" || role === "developer") {
      systemTexts.push(`${role}:${contentText}`);
    }

    const fingerprint = sha256(JSON.stringify({
      role,
      name: name ?? null,
      toolCallId: toolCallId ?? null,
      toolCallIds,
      toolCallNames,
      contentHash: sha256(contentText),
    }));

    messages.push(Object.freeze({
      role,
      contentText,
      ...(toolCallId !== undefined ? { toolCallId } : {}),
      toolCallIds: Object.freeze(toolCallIds),
      toolCallNames: Object.freeze(toolCallNames),
      ...(name !== undefined ? { name } : {}),
      fingerprint,
    }));
  }

  const toolNames: string[] = [];
  if (body.tools !== undefined) {
    if (!Array.isArray(body.tools)) {
      throw new TurnContextSchemaError(
        `Request #${sequence} "tools" must be an array when provided.`,
      );
    }
    for (let i = 0; i < body.tools.length; i++) {
      const tool = body.tools[i];
      if (!isPlainObject(tool)) {
        throw new TurnContextSchemaError(`Request #${sequence} tools[${i}] must be an object.`);
      }
      const fnName = isPlainObject(tool.function) && typeof tool.function.name === "string"
        ? tool.function.name
        : typeof tool.name === "string"
          ? tool.name
          : undefined;
      if (!fnName) {
        throw new TurnContextSchemaError(
          `Request #${sequence} tools[${i}] is missing a valid function name.`,
        );
      }
      toolNames.push(fnName);
    }
  }

  return Object.freeze({
    sequence,
    messages: Object.freeze(messages),
    systemHash: systemTexts.length > 0 ? sha256(JSON.stringify(systemTexts)) : null,
    systemCount: systemTexts.length,
    toolNames: Object.freeze([...new Set(toolNames)].sort()),
  });
}

function diffParsedPair(prev: NormalizedChatRequest, curr: NormalizedChatRequest): TurnContextDiffEntry {
  const systemStatus: TurnContextDiffEntry["systemStatus"] =
    prev.systemHash === curr.systemHash
      ? "unchanged"
      : prev.systemHash === null
        ? "added"
        : curr.systemHash === null
          ? "removed"
          : "changed";

  let prefixShared = 0;
  const minLen = Math.min(prev.messages.length, curr.messages.length);
  while (prefixShared < minLen && prev.messages[prefixShared]!.fingerprint === curr.messages[prefixShared]!.fingerprint) {
    prefixShared += 1;
  }

  const removedSlice = prev.messages.slice(prefixShared);
  const addedSlice = curr.messages.slice(prefixShared);
  const compacted = removedSlice.length > 0 && (curr.messages.length < prev.messages.length || prefixShared === 0);

  const prevToolSet = new Set(prev.toolNames);
  const currToolSet = new Set(curr.toolNames);
  const toolsAdded = curr.toolNames.filter((t) => !prevToolSet.has(t));
  const toolsRemoved = prev.toolNames.filter((t) => !currToolSet.has(t));

  return Object.freeze({
    fromSequence: prev.sequence,
    toSequence: curr.sequence,
    systemStatus,
    systemCountDelta: curr.systemCount - prev.systemCount,
    messages: Object.freeze({
      previousCount: prev.messages.length,
      currentCount: curr.messages.length,
      prefixShared,
      added: addedSlice.length,
      removed: removedSlice.length,
      compacted,
      addedRoles: Object.freeze(addedSlice.map((m) => m.role)),
      removedRoles: Object.freeze(removedSlice.map((m) => m.role)),
    }),
    tools: Object.freeze({
      status: toolsAdded.length === 0 && toolsRemoved.length === 0 ? "unchanged" : "changed",
      added: Object.freeze(toolsAdded),
      removed: Object.freeze(toolsRemoved),
    }),
  });
}

/**
 * Computes a deterministic, secret-free structural diff across consecutive captured LLM requests
 * (ordered strictly by 1-based request sequence; retries are never merged or guessed).
 */
export function diffLlmTurns(
  requests: readonly ScriptedLlmRequestRecord[],
): readonly TurnContextDiffEntry[] {
  const ordered = [...requests].sort((a, b) => a.sequence - b.sequence);
  const parsed = ordered.map(parseChatCompletionsRequest);
  const entries: TurnContextDiffEntry[] = [];
  for (let i = 1; i < parsed.length; i++) {
    entries.push(diffParsedPair(parsed[i - 1]!, parsed[i]!));
  }
  return Object.freeze(entries);
}

/** Renders a whitelisted, secret-free diagnostic summary for a single request-to-request diff. */
export function formatTurnContextDiff(entry: TurnContextDiffEntry): string {
  const roleParts: string[] = [
    ...entry.messages.addedRoles.map((r) => `+${r}`),
    ...entry.messages.removedRoles.map((r) => `-${r}`),
  ];
  const toolsText = entry.tools.status === "unchanged"
    ? "unchanged"
    : [
      ...entry.tools.added.map((t) => `+${t}`),
      ...entry.tools.removed.map((t) => `-${t}`),
    ].join("  ");
  const lines = [
    `Request #${entry.fromSequence} -> #${entry.toSequence}`,
    `  system     ${entry.systemStatus}${entry.systemCountDelta !== 0 ? ` (${entry.systemCountDelta > 0 ? "+" : ""}${entry.systemCountDelta})` : ""}`,
    `  messages   +${entry.messages.added}  -${entry.messages.removed}  (prefix ${entry.messages.prefixShared}${entry.messages.compacted ? ", compacted" : ""})`,
    ...(roleParts.length > 0 ? [`  roles      ${roleParts.join("  ")}`] : []),
    `  tools      ${toolsText}`,
  ];
  return lines.join("\n");
}

function countMarkerOccurrences(text: string, marker: string | RegExp): number {
  if (typeof marker === "string") {
    if (!marker) {
      throw new TurnContextSchemaError("TurnContextMatcher.marker must be a non-empty string.");
    }
    let count = 0;
    let offset = 0;
    while (offset <= text.length - marker.length) {
      const idx = text.indexOf(marker, offset);
      if (idx === -1) break;
      count += 1;
      offset = idx + marker.length;
    }
    return count;
  }
  const flags = marker.flags.includes("g") ? marker.flags : `${marker.flags}g`;
  const re = new RegExp(marker.source, flags);
  let count = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    count += 1;
    if (match[0].length === 0) re.lastIndex += 1;
  }
  return count;
}

function validateMatcher(matcher: TurnContextMatcher): void {
  const hasSelector =
    matcher.role !== undefined
    || matcher.marker !== undefined
    || matcher.toolCallId !== undefined
    || matcher.toolName !== undefined;
  if (!hasSelector) {
    throw new TurnContextSchemaError(
      "assertTurnContext requires at least one selector (role, marker, toolCallId, or toolName).",
    );
  }
  const hasCount = matcher.count !== undefined;
  const hasRange = matcher.minCount !== undefined || matcher.maxCount !== undefined;
  if (!hasCount && !hasRange) {
    throw new TurnContextSchemaError(
      "assertTurnContext requires an explicit count, minCount, or maxCount bound.",
    );
  }
  if (hasCount && hasRange) {
    throw new TurnContextSchemaError(
      "assertTurnContext cannot combine exact count with minCount/maxCount.",
    );
  }
  for (const [key, value] of [
    ["count", matcher.count],
    ["minCount", matcher.minCount],
    ["maxCount", matcher.maxCount],
  ] as const) {
    if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
      throw new TurnContextSchemaError(
        `assertTurnContext requires ${key} to be a non-negative integer.`,
      );
    }
  }
  if (
    matcher.minCount !== undefined
    && matcher.maxCount !== undefined
    && matcher.minCount > matcher.maxCount
  ) {
    throw new TurnContextSchemaError("assertTurnContext requires minCount <= maxCount.");
  }
}

/**
 * Asserts context-injection invariants on a 1-based captured LLM request sequence.
 * Matches raw prompt content strictly in memory; failure errors and attached wireEvents
 * contain only whitelisted structural summaries (never raw prompts or secrets).
 */
export function assertTurnContext(
  requests: readonly ScriptedLlmRequestRecord[],
  requestSequence: number,
  matcher: TurnContextMatcher,
): void {
  if (!Number.isInteger(requestSequence) || requestSequence < 1) {
    throw new TurnContextSchemaError(
      `assertTurnContext requires a positive 1-based requestSequence, received ${String(requestSequence)}.`,
    );
  }
  validateMatcher(matcher);

  const ordered = [...requests].sort((a, b) => a.sequence - b.sequence);
  const targetIndex = ordered.findIndex((r) => r.sequence === requestSequence);
  if (targetIndex === -1) {
    throw new TurnContextSchemaError(
      `Request #${requestSequence} was not captured (observed ${ordered.length} request(s)).`,
    );
  }

  const parsedTarget = parseChatCompletionsRequest(ordered[targetIndex]!);
  let observed = 0;

  for (const msg of parsedTarget.messages) {
    if (matcher.role !== undefined && msg.role !== matcher.role) continue;
    if (
      matcher.toolCallId !== undefined
      && msg.toolCallId !== matcher.toolCallId
      && !msg.toolCallIds.includes(matcher.toolCallId)
    ) {
      continue;
    }
    if (
      matcher.toolName !== undefined
      && msg.name !== matcher.toolName
      && !msg.toolCallNames.includes(matcher.toolName)
    ) {
      continue;
    }
    if (matcher.marker !== undefined) {
      observed += countMarkerOccurrences(msg.contentText, matcher.marker);
    } else {
      observed += 1;
    }
  }

  const violated =
    (matcher.count !== undefined && observed !== matcher.count)
    || (matcher.minCount !== undefined && observed < matcher.minCount)
    || (matcher.maxCount !== undefined && observed > matcher.maxCount);

  if (!violated) return;

  let diffEntry: TurnContextDiffEntry | undefined;
  if (targetIndex > 0) {
    try {
      const parsedPrev = parseChatCompletionsRequest(ordered[targetIndex - 1]!);
      diffEntry = diffParsedPair(parsedPrev, parsedTarget);
    } catch {
      // Previous request may be an unrelated/malformed request; omit diff rather than masking the assertion failure.
    }
  }

  const selectorParts: string[] = [];
  if (matcher.role !== undefined) selectorParts.push(`role=${matcher.role}`);
  if (matcher.toolCallId !== undefined) selectorParts.push(`toolCallId=${matcher.toolCallId}`);
  if (matcher.toolName !== undefined) selectorParts.push(`toolName=${matcher.toolName}`);
  if (matcher.marker !== undefined) selectorParts.push(matcher.label ? `label=${matcher.label}` : "marker=<redacted>");

  const expectedDesc = matcher.count !== undefined
    ? `count=${matcher.count}`
    : `${matcher.minCount !== undefined ? `min=${matcher.minCount}` : ""}${matcher.minCount !== undefined && matcher.maxCount !== undefined ? ", " : ""}${matcher.maxCount !== undefined ? `max=${matcher.maxCount}` : ""}`;

  const summary = diffEntry ? `\n\n${formatTurnContextDiff(diffEntry)}` : "";
  throw new ProtocolAssertionError(
    `Context assertion failed on Request #${requestSequence} (${selectorParts.join(", ")}): expected ${expectedDesc}, observed ${observed}.${summary}`,
    {
      expected: matcher.count !== undefined
        ? { count: matcher.count }
        : {
          ...(matcher.minCount !== undefined ? { minCount: matcher.minCount } : {}),
          ...(matcher.maxCount !== undefined ? { maxCount: matcher.maxCount } : {}),
        },
      actual: { requestSequence, observed },
      ...(diffEntry ? { wireEvents: [diffEntry] } : {}),
    },
  );
}
