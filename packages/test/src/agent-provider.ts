import type { AgentObservationProvider } from "./agent-observation.js";

/** Routes fresh reads only. Identity, evidence and completeness belong to each source. */
export function createAgentProvider(readers: Partial<AgentObservationProvider>): AgentObservationProvider {
  const missing = (name: keyof AgentObservationProvider) => () =>
    ({ state: "unknown" as const, reason: `No reader configured for ${name}.` });
  return Object.freeze({
    readRunState: readers.readRunState?.bind(readers) ?? missing("readRunState"),
    readToolCall: readers.readToolCall?.bind(readers) ?? missing("readToolCall"),
    readApproval: readers.readApproval?.bind(readers) ?? missing("readApproval"),
    readExternalEffects: readers.readExternalEffects?.bind(readers) ?? missing("readExternalEffects"),
  });
}
