import { createHash } from "node:crypto";
import type { ScriptedLlmRequestRecord } from "./contracts.js";
import { ProtocolAssertionError } from "./phase-runner.js";

/**
 * Thrown when captured LLM requests have invalid sequence integrity, malformed bodies,
 * unsupported wire schemas, or invalid matcher options.
 * Intentionally NOT a ProtocolAssertionError so phase-only `expectFail` never masks schema errors as `xfail`.
 */
export class TurnContextSchemaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TurnContextSchemaError";
  }
}

export type ChatCompletionRole = "system" | "developer" | "user" | "assistant" | "tool";

const ALLOWED_ROLES = new Set<string>(["system", "developer", "user", "assistant", "tool"]);

export interface TurnContextMessagesDiff {
  readonly previousCount: number;
  readonly currentCount: number;
  readonly prefixShared: number;
  readonly added: number;
  readonly removed: number;
  readonly compacted: boolean;
  readonly addedRoles: readonly ChatCompletionRole[];
  readonly removedRoles: readonly ChatCompletionRole[];
}

export interface TurnContextToolsDiff {
  readonly status: "unchanged" | "changed";
  readonly previousCount: number;
  readonly currentCount: number;
  readonly addedCount: number;
  readonly removedCount: number;
  readonly modifiedCount: number;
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
  /** Filter messages by exact OpenAI Chat Completions role. */
  readonly role?: ChatCompletionRole;
  /** Non-empty string or non-sticky, non-zero-width RegExp matched strictly in memory. */
  readonly marker?: string | RegExp;
  /** Match tool messages by `tool_call_id` or assistant messages containing a matching `tool_calls[].id`. */
  readonly toolCallId?: string;
  /** Match messages by tool name (`message.name` or paired `tool_calls[].function.name`). */
  readonly toolName?: string;
  /** Exact expected count (mutually exclusive with minCount/maxCount). */
  readonly count?: number;
  /** Minimum expected count (inclusive). */
  readonly minCount?: number;
  /** Maximum expected count (inclusive). */
  readonly maxCount?: number;
}

interface NormalizedToolCall {
  readonly id: string;
  readonly name: string;
  readonly argumentsHash: string;
}

interface NormalizedMessage {
  readonly role: ChatCompletionRole;
  readonly contentText: string;
  readonly toolCallId?: string;
  readonly toolCalls: readonly NormalizedToolCall[];
  readonly name?: string;
  readonly fingerprint: string;
}

interface NormalizedChatRequest {
  readonly sequence: number;
  readonly messages: readonly NormalizedMessage[];
  readonly historyMessages: readonly NormalizedMessage[];
  readonly systemHash: string | null;
  readonly systemCount: number;
  readonly toolDefinitions: ReadonlyMap<string, string>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

function validateRequestSequences(requests: readonly ScriptedLlmRequestRecord[]): void {
  for (let i = 0; i < requests.length; i++) {
    const req = requests[i];
    const expectedSeq = i + 1;
    if (!req || !Number.isSafeInteger(req.sequence) || req.sequence !== expectedSeq) {
      throw new TurnContextSchemaError(
        `Captured requests must have contiguous 1-based sequences in capture order (expected #${expectedSeq} at index ${i}, got ${String(req?.sequence)}).`,
      );
    }
  }
}

function extractContent(
  content: unknown,
  sequence: number,
  index: number,
  allowNullish: boolean,
): { text: string; digest: string } {
  if (content === undefined || content === null) {
    if (allowNullish) return { text: "", digest: sha256("null") };
    throw new TurnContextSchemaError(
      `Request #${sequence} message[${index}] requires non-nullish "content".`,
    );
  }
  if (typeof content === "string") {
    return { text: content, digest: sha256(`str:${content}`) };
  }
  if (Array.isArray(content)) {
    if (content.length === 0) {
      throw new TurnContextSchemaError(
        `Request #${sequence} message[${index}] "content" array must not be empty.`,
      );
    }
    const texts: string[] = [];
    const partHashes: string[] = [];
    for (let p = 0; p < content.length; p++) {
      const part = content[p];
      if (!isPlainObject(part) || typeof part.type !== "string") {
        throw new TurnContextSchemaError(
          `Request #${sequence} message[${index}].content[${p}] must be an object with a string "type".`,
        );
      }
      if (part.type === "text") {
        if (typeof part.text !== "string") {
          throw new TurnContextSchemaError(
            `Request #${sequence} message[${index}].content[${p}] of type "text" requires a string "text".`,
          );
        }
        texts.push(part.text);
        partHashes.push(sha256(`text:${part.text}`));
      } else if (part.type === "image_url") {
        const rawUrl = typeof part.image_url === "string"
          ? part.image_url
          : isPlainObject(part.image_url) && typeof part.image_url.url === "string"
            ? part.image_url.url
            : undefined;
        if (!rawUrl || !rawUrl.trim()) {
          throw new TurnContextSchemaError(
            `Request #${sequence} message[${index}].content[${p}] of type "image_url" requires a non-empty url.`,
          );
        }
        const detail = isPlainObject(part.image_url) && typeof part.image_url.detail === "string"
          ? part.image_url.detail
          : "";
        partHashes.push(sha256(`image_url:${rawUrl}:${detail}`));
      } else {
        throw new TurnContextSchemaError(
          `Request #${sequence} message[${index}].content[${p}] has unsupported content part type.`,
        );
      }
    }
    return { text: texts.join("\n"), digest: sha256(partHashes.join("|")) };
  }
  throw new TurnContextSchemaError(
    `Request #${sequence} message[${index}] has unsupported content type "${typeof content}".`,
  );
}

function parseChatCompletionsRequest(record: ScriptedLlmRequestRecord): NormalizedChatRequest {
  const { sequence, body, path } = record;
  if (path.includes("/messages")) {
    throw new TurnContextSchemaError(
      `Request #${sequence} uses an unsupported protocol path (Anthropic Messages API is not supported in v1).`,
    );
  }
  if (!isPlainObject(body)) {
    throw new TurnContextSchemaError(
      `Request #${sequence} body must be a JSON object matching the OpenAI Chat Completions subset.`,
    );
  }
  if ("input" in body) {
    throw new TurnContextSchemaError(
      `Request #${sequence} uses an unsupported protocol field ("input" / Responses API is not supported in v1).`,
    );
  }
  if ("system" in body) {
    throw new TurnContextSchemaError(
      `Request #${sequence} uses an unsupported top-level "system" field (use system/developer messages in Chat Completions v1).`,
    );
  }
  if (typeof body.model !== "string" || !body.model.trim()) {
    throw new TurnContextSchemaError(
      `Request #${sequence} is missing a non-empty string "model".`,
    );
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    throw new TurnContextSchemaError(
      `Request #${sequence} is missing a non-empty Chat Completions "messages" array.`,
    );
  }

  const messages: NormalizedMessage[] = [];
  const historyMessages: NormalizedMessage[] = [];
  const systemDigests: string[] = [];

  for (let i = 0; i < body.messages.length; i++) {
    const raw = body.messages[i];
    if (!isPlainObject(raw) || typeof raw.role !== "string" || !ALLOWED_ROLES.has(raw.role)) {
      throw new TurnContextSchemaError(
        `Request #${sequence} message[${i}] must have a valid Chat Completions role (system, developer, user, assistant, or tool).`,
      );
    }
    const role = raw.role as ChatCompletionRole;

    if (raw.name !== undefined && (typeof raw.name !== "string" || !raw.name.trim())) {
      throw new TurnContextSchemaError(
        `Request #${sequence} message[${i}].name must be a non-empty string when provided.`,
      );
    }
    const name = typeof raw.name === "string" ? raw.name : undefined;

    let toolCallId: string | undefined;
    const toolCalls: NormalizedToolCall[] = [];

    if (role === "tool") {
      if (typeof raw.tool_call_id !== "string" || !raw.tool_call_id.trim()) {
        throw new TurnContextSchemaError(
          `Request #${sequence} message[${i}] with role "tool" requires a non-empty string "tool_call_id".`,
        );
      }
      if (raw.tool_calls !== undefined) {
        throw new TurnContextSchemaError(
          `Request #${sequence} message[${i}] with role "tool" cannot include "tool_calls".`,
        );
      }
      toolCallId = raw.tool_call_id;
    } else if (role === "assistant") {
      if (raw.tool_call_id !== undefined) {
        throw new TurnContextSchemaError(
          `Request #${sequence} message[${i}] with role "assistant" cannot include "tool_call_id".`,
        );
      }
      if (raw.tool_calls !== undefined) {
        if (!Array.isArray(raw.tool_calls)) {
          throw new TurnContextSchemaError(
            `Request #${sequence} message[${i}].tool_calls must be an array when provided.`,
          );
        }
        for (let t = 0; t < raw.tool_calls.length; t++) {
          const tc = raw.tool_calls[t];
          if (
            !isPlainObject(tc)
            || typeof tc.id !== "string"
            || !tc.id.trim()
            || tc.type !== "function"
            || !isPlainObject(tc.function)
            || typeof tc.function.name !== "string"
            || !tc.function.name.trim()
            || typeof tc.function.arguments !== "string"
          ) {
            throw new TurnContextSchemaError(
              `Request #${sequence} message[${i}].tool_calls[${t}] must be a valid Chat Completions function tool call.`,
            );
          }
          toolCalls.push(Object.freeze({
            id: tc.id,
            name: tc.function.name,
            argumentsHash: sha256(tc.function.arguments),
          }));
        }
      }
      if ((raw.content === undefined || raw.content === null) && toolCalls.length === 0) {
        throw new TurnContextSchemaError(
          `Request #${sequence} message[${i}] with role "assistant" requires "content" or non-empty "tool_calls".`,
        );
      }
    } else {
      if (raw.tool_call_id !== undefined || raw.tool_calls !== undefined) {
        throw new TurnContextSchemaError(
          `Request #${sequence} message[${i}] with role "${role}" cannot include tool call fields.`,
        );
      }
    }

    const { text: contentText, digest: contentDigest } = extractContent(
      raw.content,
      sequence,
      i,
      role === "assistant" && toolCalls.length > 0,
    );

    const fingerprint = sha256(canonicalJson({
      role,
      name: name ?? null,
      toolCallId: toolCallId ?? null,
      toolCalls,
      contentDigest,
    }));

    const normalized: NormalizedMessage = Object.freeze({
      role,
      contentText,
      ...(toolCallId !== undefined ? { toolCallId } : {}),
      toolCalls: Object.freeze(toolCalls),
      ...(name !== undefined ? { name } : {}),
      fingerprint,
    });
    messages.push(normalized);

    if (role === "system" || role === "developer") {
      systemDigests.push(fingerprint);
    } else {
      historyMessages.push(normalized);
    }
  }

  const toolDefinitions = new Map<string, string>();
  if (body.tools !== undefined) {
    if (!Array.isArray(body.tools)) {
      throw new TurnContextSchemaError(
        `Request #${sequence} "tools" must be an array when provided.`,
      );
    }
    for (let i = 0; i < body.tools.length; i++) {
      const tool = body.tools[i];
      if (
        !isPlainObject(tool)
        || tool.type !== "function"
        || !isPlainObject(tool.function)
        || typeof tool.function.name !== "string"
        || !tool.function.name.trim()
      ) {
        throw new TurnContextSchemaError(
          `Request #${sequence} tools[${i}] must be a valid Chat Completions function tool definition.`,
        );
      }
      const fnName = tool.function.name;
      if (toolDefinitions.has(fnName)) {
        throw new TurnContextSchemaError(
          `Request #${sequence} contains duplicate tool definition.`,
        );
      }
      toolDefinitions.set(fnName, sha256(canonicalJson(tool.function)));
    }
  }

  return Object.freeze({
    sequence,
    messages: Object.freeze(messages),
    historyMessages: Object.freeze(historyMessages),
    systemHash: systemDigests.length > 0 ? sha256(systemDigests.join("|")) : null,
    systemCount: systemDigests.length,
    toolDefinitions,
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
  const minLen = Math.min(prev.historyMessages.length, curr.historyMessages.length);
  while (
    prefixShared < minLen
    && prev.historyMessages[prefixShared]!.fingerprint === curr.historyMessages[prefixShared]!.fingerprint
  ) {
    prefixShared += 1;
  }

  const removedSlice = prev.historyMessages.slice(prefixShared);
  const addedSlice = curr.historyMessages.slice(prefixShared);
  const compacted = removedSlice.length > 0 && curr.historyMessages.length < prev.historyMessages.length;

  let addedCount = 0;
  let removedCount = 0;
  let modifiedCount = 0;
  for (const [name, hash] of curr.toolDefinitions) {
    const prevHash = prev.toolDefinitions.get(name);
    if (prevHash === undefined) addedCount += 1;
    else if (prevHash !== hash) modifiedCount += 1;
  }
  for (const name of prev.toolDefinitions.keys()) {
    if (!curr.toolDefinitions.has(name)) removedCount += 1;
  }

  return Object.freeze({
    fromSequence: prev.sequence,
    toSequence: curr.sequence,
    systemStatus,
    systemCountDelta: curr.systemCount - prev.systemCount,
    messages: Object.freeze({
      previousCount: prev.historyMessages.length,
      currentCount: curr.historyMessages.length,
      prefixShared,
      added: addedSlice.length,
      removed: removedSlice.length,
      compacted,
      addedRoles: Object.freeze(addedSlice.map((m) => m.role)),
      removedRoles: Object.freeze(removedSlice.map((m) => m.role)),
    }),
    tools: Object.freeze({
      status: addedCount === 0 && removedCount === 0 && modifiedCount === 0 ? "unchanged" : "changed",
      previousCount: prev.toolDefinitions.size,
      currentCount: curr.toolDefinitions.size,
      addedCount,
      removedCount,
      modifiedCount,
    }),
  });
}

/**
 * Computes a deterministic, secret-free structural diff across consecutive captured LLM requests
 * (strictly 1-based contiguous sequences in capture order; retries are never merged or guessed).
 */
export function diffLlmTurns(
  requests: readonly ScriptedLlmRequestRecord[],
): readonly TurnContextDiffEntry[] {
  validateRequestSequences(requests);
  const parsed = requests.map(parseChatCompletionsRequest);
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
    : `+${entry.tools.addedCount}  -${entry.tools.removedCount}  ~${entry.tools.modifiedCount}`;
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
  for (const match of text.matchAll(re)) {
    if (match[0].length === 0) {
      throw new TurnContextSchemaError(
        "TurnContextMatcher.marker RegExp matched zero-length text; zero-width regex markers are not supported.",
      );
    }
    count += 1;
  }
  return count;
}

function validateMatcher(matcher: TurnContextMatcher): readonly string[] {
  const selectorKinds: string[] = [];

  if (matcher.role !== undefined) {
    if (typeof matcher.role !== "string" || !ALLOWED_ROLES.has(matcher.role)) {
      throw new TurnContextSchemaError(
        "TurnContextMatcher.role must be a valid Chat Completions role (system, developer, user, assistant, or tool).",
      );
    }
    selectorKinds.push("role");
  }
  if (matcher.toolCallId !== undefined) {
    if (typeof matcher.toolCallId !== "string" || !matcher.toolCallId.trim()) {
      throw new TurnContextSchemaError("TurnContextMatcher.toolCallId must be a non-empty string.");
    }
    selectorKinds.push("toolCallId");
  }
  if (matcher.toolName !== undefined) {
    if (typeof matcher.toolName !== "string" || !matcher.toolName.trim()) {
      throw new TurnContextSchemaError("TurnContextMatcher.toolName must be a non-empty string.");
    }
    selectorKinds.push("toolName");
  }
  if (matcher.marker !== undefined) {
    if (typeof matcher.marker === "string") {
      if (matcher.marker.length === 0) {
        throw new TurnContextSchemaError("TurnContextMatcher.marker must be a non-empty string.");
      }
    } else if (matcher.marker instanceof RegExp) {
      if (matcher.marker.sticky) {
        throw new TurnContextSchemaError(
          "TurnContextMatcher.marker RegExp must not use the sticky (y) flag.",
        );
      }
      const probe = new RegExp(matcher.marker.source, matcher.marker.flags.replace(/g/g, ""));
      const probeMatch = probe.exec("");
      if (probeMatch && probeMatch[0].length === 0) {
        throw new TurnContextSchemaError(
          "TurnContextMatcher.marker RegExp must not match empty strings.",
        );
      }
    } else {
      throw new TurnContextSchemaError("TurnContextMatcher.marker must be a string or RegExp.");
    }
    selectorKinds.push("marker");
  }

  if (selectorKinds.length === 0) {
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
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) {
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

  return selectorKinds;
}

function messageMatchesToolSelectors(msg: NormalizedMessage, matcher: TurnContextMatcher): boolean {
  const { toolCallId, toolName } = matcher;
  if (toolCallId === undefined && toolName === undefined) return true;

  if (toolCallId !== undefined && toolName !== undefined) {
    const matchesToolMessage = msg.toolCallId === toolCallId && msg.name === toolName;
    const matchesPairedCall = msg.toolCalls.some((tc) => tc.id === toolCallId && tc.name === toolName);
    return matchesToolMessage || matchesPairedCall;
  }
  if (toolCallId !== undefined) {
    return msg.toolCallId === toolCallId || msg.toolCalls.some((tc) => tc.id === toolCallId);
  }
  return msg.name === toolName || msg.toolCalls.some((tc) => tc.name === toolName);
}

/**
 * Asserts context-injection invariants on a 1-based captured LLM request sequence.
 * Validates sequence integrity and request schemas up through `requestSequence` before asserting.
 * Matches raw prompt content strictly in memory; failure errors and attached wireEvents
 * contain only whitelisted numeric/enum summaries (zero caller strings or secrets).
 */
export function assertTurnContext(
  requests: readonly ScriptedLlmRequestRecord[],
  requestSequence: number,
  matcher: TurnContextMatcher,
): void {
  if (!Number.isSafeInteger(requestSequence) || requestSequence < 1) {
    throw new TurnContextSchemaError(
      `assertTurnContext requires a positive 1-based requestSequence, received ${String(requestSequence)}.`,
    );
  }
  const selectorKinds = validateMatcher(matcher);
  validateRequestSequences(requests);

  if (requestSequence > requests.length) {
    throw new TurnContextSchemaError(
      `Request #${requestSequence} was not captured (observed ${requests.length} request(s)).`,
    );
  }

  // Validate all requests up through requestSequence upfront so malformed predecessors never silently pass.
  const parsedUpToTarget = requests.slice(0, requestSequence).map(parseChatCompletionsRequest);
  const parsedTarget = parsedUpToTarget[requestSequence - 1]!;

  let observed = 0;
  for (const msg of parsedTarget.messages) {
    if (matcher.role !== undefined && msg.role !== matcher.role) continue;
    if (!messageMatchesToolSelectors(msg, matcher)) continue;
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

  const diffEntry = requestSequence > 1
    ? diffParsedPair(parsedUpToTarget[requestSequence - 2]!, parsedTarget)
    : undefined;

  const expectedDesc = matcher.count !== undefined
    ? `count=${matcher.count}`
    : `${matcher.minCount !== undefined ? `min=${matcher.minCount}` : ""}${matcher.minCount !== undefined && matcher.maxCount !== undefined ? ", " : ""}${matcher.maxCount !== undefined ? `max=${matcher.maxCount}` : ""}`;

  const summary = diffEntry ? `\n\n${formatTurnContextDiff(diffEntry)}` : "";
  throw new ProtocolAssertionError(
    `Context assertion failed on Request #${requestSequence} (selectors: ${selectorKinds.join(", ")}): expected ${expectedDesc}, observed ${observed}.${summary}`,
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
