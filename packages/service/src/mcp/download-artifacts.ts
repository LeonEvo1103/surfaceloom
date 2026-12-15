import { createHash } from "node:crypto";
import { mkdir, open } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { ToolCall } from "./client.js";
import type { RunSummary } from "./run-registered.js";
import { artifactSchema } from "./schemas.js";

const limit = 256 * 1024;
const chunkSchema = z.object({
  found: z.literal(true), artifact: artifactSchema, offset: z.number().int(),
  dataBase64: z.string(), nextOffset: z.number().int().nullable(),
});

// Do not expose a completion marker until all views and evidence pass verification.
export function downloadPath(root: string, name: string) {
  return path.join(root, name === "complete.json" ? "complete.json.partial" : name);
}

export async function downloadArtifacts(call: ToolCall, run: RunSummary, root: string, signal: AbortSignal) {
  const files = new Map<string, z.infer<typeof artifactSchema>>();
  for (const artifact of run.artifacts) {
    const { name, artifactId, sizeBytes } = artifact;
    if (artifact.runId !== run.runId || files.has(name)
      || name.split("/").some(part => !/^[a-zA-Z0-9._-]+$/u.test(part) || part === "." || part === "..")) {
      throw new Error("Unsafe, duplicate or mismatched artifact.");
    }
    const filename = downloadPath(root, name);
    await mkdir(path.dirname(filename), { recursive: true, mode: 0o700 });
    const file = await open(filename, "wx", 0o600);
    try {
      const hash = createHash("sha256");
      let offset = 0;
      do {
        const chunk = chunkSchema.parse(await call("get_artifact", { artifactId, offset, limit }, signal));
        if (chunk.offset !== offset || !isDeepStrictEqual(chunk.artifact, artifact)) {
          throw new Error(`Artifact metadata or offset mismatch: ${name}`);
        }
        const bytes = Buffer.from(chunk.dataBase64, "base64");
        if (bytes.length > limit || bytes.toString("base64") !== chunk.dataBase64
          || (!bytes.length && sizeBytes > 0)) throw new Error(`Invalid chunk: ${name}`);
        offset += bytes.length;
        if (offset > sizeBytes || chunk.nextOffset !== (offset < sizeBytes ? offset : null)) {
          throw new Error(`Artifact size or nextOffset mismatch: ${name}`);
        }
        hash.update(bytes);
        await file.writeFile(bytes);
      } while (offset < sizeBytes);
      if ((await file.stat()).size !== sizeBytes || hash.digest("hex") !== artifact.sha256) {
        throw new Error(`Artifact size or SHA-256 mismatch: ${name}`);
      }
      files.set(name, artifact);
    } finally { await file.close(); }
  }
  return files;
}
