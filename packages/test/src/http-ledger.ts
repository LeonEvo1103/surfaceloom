import { randomUUID } from "node:crypto";
import type { AgentAuthorCompletionOptions } from "./agent-author.js";
import type { AgentObservationProvider, AgentResourceScope } from "./agent-observation.js";
import { assertIdentifier } from "./definition.js";
import { startReceiver, type HttpDelivery, type HttpLedgerOptions } from "./http-receiver.js";
import { evidenceIds } from "./observation-values.js";
import type { CaseContextV3 } from "./runner-v3-contracts.js";

type LedgerContext = Pick<CaseContextV3, "dispatch" | "registerResource" | "signal" | "remainingMs" | "evidence">;
type Reader = AgentObservationProvider["readExternalEffects"];

export interface ProducerDrain extends AgentResourceScope {
  readonly receiverId: string;
  readonly evidenceIds: readonly [string, ...string[]];
}

export interface HttpLedgerBinding {
  readonly barrier: AgentAuthorCompletionOptions["barrier"];
  readonly readExternalEffects: Reader;
  readonly readExternalEffect: Reader;
  /** Adapter attests that all producers and retries have ended. Never called by polling. */
  seal(proof: ProducerDrain): Promise<void>;
}

export interface HttpLedger {
  readonly url: string;
  readonly receiverId: string;
  bind(runId: string): HttpLedgerBinding;
  /** Fresh diagnostic copy. Body samples stay local and never enter runner evidence. */
  deliveries(): readonly HttpDelivery[];
  close(): Promise<void>;
}

/** One owned loopback receiver per attempt. Cleanup does not imply producer drain. */
export async function createHttpLedger(ctx: LedgerContext, options: HttpLedgerOptions): Promise<HttpLedger> {
  const config = { ...options };
  const { resource, extractRunId } = config;
  assertIdentifier(resource);
  const receiverId = `http.${randomUUID()}`;
  const barrier = Object.freeze({ kind: "barrier" as const, id: `${receiverId}.sealed` });
  const evidenceId = `${receiverId}.receipts`;
  function active() {
    ctx.signal.throwIfAborted();
    if (ctx.remainingMs() <= 0) throw new Error("HTTP ledger deadline expired.");
  }
  return ctx.dispatch({ resource, operation: "execute", boundary: "local",
    securitySensitive: false, recovery: "resettable" }, async () => {
    active();
    const receiver = await startReceiver(`/${receiverId}`, config, ctx.signal);
    const { state, url } = receiver;
    let bound: string | undefined;
    let seal: { sequence: number; ids: readonly string[]; complete: boolean } | undefined;
    const changed = () => seal !== undefined && (state.received !== seal.sequence
      || state.failed || state.unexpected > 0 || state.pending > 0);
    async function close() {
      await receiver.close();
      if (seal?.complete && changed()) {
        throw Object.assign(new Error("HTTP ledger invalidated after sealing."), { code: "settledViolation" });
      }
    }
    try {
      active();
      ctx.registerResource({ id: receiverId, ownership: "owned", cleanup: async () => {
        await close();
        return { status: "released" };
      } });
    } catch (error) {
      await close();
      throw error;
    }

    function deliveries() {
      return receiver.records().map(item => extractRunId ? item
        : Object.freeze({ ...item, runId: bound ?? null }));
    }

    function bind(runId: string): HttpLedgerBinding {
      assertIdentifier(runId);
      if (bound !== undefined || state.closing) throw new Error("HTTP ledger cannot be rebound.");
      bound = runId;
      const readExternalEffects: Reader = scope => {
        const ids = seal?.ids ?? [];
        if (scope.runId !== runId || scope.resource !== resource) {
          return { state: "unknown", reason: "HTTP ledger scope mismatch." };
        }
        if (state.failed) return { state: "read-failed", error: new Error("HTTP receipt failed."), evidenceIds: ids };
        if (state.closing || changed() || seal?.complete === false || state.unexpected || state.dropped) {
          return { state: "unknown", reason: "Closed, changed or incomplete HTTP ledger.", evidenceIds: ids };
        }
        const items = deliveries();
        if (items.some(item => item.runId !== runId || item.truncated)) {
          return { state: "unknown", reason: "Unattributed or truncated HTTP receipt.", evidenceIds: ids };
        }
        return { state: "available", value: { runId, resource, boundary: "external", count: items.length },
          completeness: { ...barrier, complete: seal?.complete === true }, evidenceIds: ids };
      };

      async function sealLedger(proof: ProducerDrain) {
        active();
        if (state.closing || seal || state.pending) throw new Error("Closed, sealed or pending HTTP ledger.");
        const proofIds = evidenceIds(proof.evidenceIds);
        if (proof.receiverId !== receiverId || proof.runId !== runId || proof.resource !== resource
            || !proofIds.length || proofIds.includes(evidenceId)) throw new Error("Invalid producer drain proof.");
        const records = deliveries().map(({ snippet: _sample, ...item }) => ({
          ...item, runId: item.runId === runId ? runId : null, matched: item.runId === runId,
        }));
        const complete = !state.failed && !state.unexpected && !state.dropped && records.length === state.received
          && records.every((item, index) => item.sequence === index + 1 && item.matched && !item.truncated);
        ctx.evidence.submit({ id: evidenceId, artifactId: evidenceId, correlationId: runId,
          content: { kind: "probe", probeId: receiverId, resource,
            outcome: !complete ? "unknown" : records.length ? "observed" : "notObserved",
            value: { runId, receiverId, barrier, proofIds, records, ...state } },
          completeness: complete ? { state: "complete" }
            : { state: "incomplete", reasons: [state.dropped || records.some(item => item.truncated)
              ? "contentTruncated" : "producerDeclaredIncomplete"] } });
        seal = { sequence: state.received, ids: Object.freeze([...proofIds, evidenceId]), complete };
      }
      return Object.freeze({ barrier, readExternalEffects, readExternalEffect: readExternalEffects, seal: sealLedger });
    }
    return Object.freeze({ receiverId, url, bind, deliveries, close });
  });
}
