import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { type AgentTestService, needsAcknowledgement } from "../agent-service.js";
import { withLocalClient } from "../mcp/client.js";
import { downloadArtifacts } from "../mcp/download-artifacts.js";
import { clean, runRegistered } from "../mcp/run-registered.js";
import { testDefinitionSchema } from "../mcp/schemas.js";
import { verifyBundle } from "../mcp/verify-bundle.js";
import { checkTest } from "./doctor.js";

interface VerifyOptions {
  tests: string[];
  acks: string[];
  timeoutMs: number;
  out: string;
}

export async function verify(service: AgentTestService, revision: string, args: VerifyOptions, stop: AbortSignal) {
  return withLocalClient(service, stop, async call => {
    const { tests } = z.object({ tests: z.array(testDefinitionSchema) }).parse(await call("catalog", {}, stop));
    const selected = args.tests.map(testId => {
      const test = tests.find(entry => entry.testId === testId);
      if (!test) throw new Error(`Unknown testId: ${testId}`);
      checkTest(service, testId);
      if (needsAcknowledgement(test.effect) && !args.acks.includes(test.effect)) {
        throw new Error(`${testId} requires explicit --ack ${test.effect}`);
      }
      return test;
    });
    await mkdir(args.out, { recursive: true, mode: 0o700 });
    const snapshots = new Set<string>();
    let exit = 0;
    for (const test of selected) {
      const signal = AbortSignal.any([stop, AbortSignal.timeout(args.timeoutMs)]);
      const run = await runRegistered(call, revision, snapshots, test.testId,
        needsAcknowledgement(test.effect) ? test.effect : undefined, signal);
      const directory = run.runId.slice("run:".length);
      const root = path.join(args.out, directory);
      await mkdir(root, { mode: 0o700 });
      let verified = false;
      try {
        const files = await downloadArtifacts(call, run, root, signal);
        await verifyBundle(root, files, run, test.caseSpecs[0]!.id);
        signal.throwIfAborted();
        verified = true;
      } finally {
        const summary = { directory, verified, run };
        await writeFile(path.join(root, "summary.json"), JSON.stringify(summary, null, 2) + "\n",
          { mode: 0o600, flag: "wx" });
        process.stdout.write(JSON.stringify(summary) + "\n");
      }
      if (!clean(run) || run.status !== "completed" || run.outcome === null || run.error) return 2;
      if (run.outcome !== "passed") exit = 1;
    }
    return exit;
  });
}
