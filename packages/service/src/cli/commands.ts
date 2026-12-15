import { parseArgs } from "node:util";
import type { AgentTestService } from "../agent-service.js";
import { doctor, inspectSource } from "./doctor.js";
import { StateOverlapError, validateOutputDirectory, validateServicePaths, type ServiceOptions } from "./service.js";

type LoadService = (modulePath: string, options: ServiceOptions) => Promise<{
  service: AgentTestService; close?: () => void | Promise<void>;
}>;

export async function runCommand(command: "verify" | "doctor", argv: readonly string[], load: LoadService) {
  const controller = new AbortController();
  const stop = () => controller.abort(new Error("Verification interrupted."));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    const { values } = parseArgs({ args: [...argv], strict: true, options: {
      module: { type: "string" }, repo: { type: "string" }, revision: { type: "string" },
      "state-dir": { type: "string" }, out: { type: "string" }, "timeout-ms": { type: "string" },
      test: { type: "string", multiple: true }, ack: { type: "string", multiple: true },
    } });
    if (!values.module?.trim() || !values.repo?.trim() || !values.revision?.trim()) {
      throw new TypeError(`${command} requires --module, --repo and --revision.`);
    }
    const tests = values.test ?? [];
    const acks = values.ack ?? [];
    const timeoutMs = Number(values["timeout-ms"] ?? 120_000);
    if (command === "doctor" && (values.out !== undefined || values.test || values.ack || values["timeout-ms"])) {
      throw new TypeError("--out, --test, --ack and --timeout-ms are verify options.");
    }
    if (command === "verify" && (!tests.length || !values.out?.trim())) {
      throw new TypeError("verify requires --test and --out.");
    }
    if (acks.some(ack => !["externalEffect", "securitySensitive"].includes(ack))) {
      throw new TypeError("--ack must be externalEffect or securitySensitive.");
    }
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
      throw new TypeError("Invalid --timeout-ms.");
    }
    if (values["state-dir"] !== undefined && !values["state-dir"].trim()) {
      throw new TypeError("Invalid --state-dir.");
    }
    const options = { repositoryRoot: values.repo,
      ...(values["state-dir"] === undefined ? {} : { stateDir: values["state-dir"] }) };
    const source = await inspectSource(options, values.revision,
      AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]));
    if (command === "verify") {
      const { repo } = await validateServicePaths({ repositoryRoot: values.repo });
      if (repo) await validateOutputDirectory(values.out!, repo);
      if (source.errors.length) throw new Error(source.errors.join("\n"));
    }
    // Inspect the configured location without opening or recovering its persistent runs.
    const runtime = await load(values.module, command === "doctor" ? { repositoryRoot: values.repo } : options);
    try {
      controller.signal.throwIfAborted();
      if (command === "doctor") return doctor(runtime.service, source);
      const { verify } = await import("./verify.js");
      const code = await verify(runtime.service, source.resolvedRevision,
        { tests, acks, out: values.out!, timeoutMs }, controller.signal);
      controller.signal.throwIfAborted();
      return code;
    } finally { await runtime.close?.(); }
  } catch (error) {
    if (command === "doctor" && error instanceof StateOverlapError) {
      process.stdout.write(JSON.stringify({ stateDirOverlap: true, errors: [error.message] }) + "\n");
    }
    process.stderr.write(`${String(error)}\n`);
    return 2;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
