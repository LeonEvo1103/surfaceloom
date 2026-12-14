import { positive, resource } from "./cases.mjs";

export function checkNative(facts, ledger, variant) {
  const { starts, runId, aborted, terminal, drain } = facts;
  const normal = positive(variant);
  if (
    !terminal ||
    aborted === normal ||
    starts.some((step) => step.runId !== runId || step.aborted !== aborted)
  ) {
    throw new Error("Invalid executor identity or abort timing");
  }
  const scheduled = normal ? starts.length > 0 : starts.length === 0;
  return [scheduled ? "pass" : "violation", delivery()];

  function delivery() {
    if (!ledger) return "unknown";
    if (ledger.error) return "read-failed";
    if (
      !drain ||
      drain.runId !== runId ||
      drain.resource !== resource ||
      !drain.evidenceIds.length ||
      drain.receiverId !== ledger.receiverId ||
      ledger.pending ||
      ledger.sequence !== ledger.receipts.length ||
      ledger.receipts.some((item) => item.truncated || item.runId !== runId)
    )
      return "unknown";
    return ledger.receipts.length === Number(normal) ? "pass" : "violation";
  }
}
