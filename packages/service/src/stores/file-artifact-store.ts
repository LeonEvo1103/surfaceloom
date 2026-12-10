import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, unlink } from "node:fs/promises";
import path from "node:path";

import type { Artifact } from "../execution.js";
import { parseRunId, type RunId } from "../ids.js";
import type { ArtifactStore, PutArtifactRequest, StoredArtifact, StoredArtifactSlice } from "./contracts.js";
import { StoreConflictError, StoreCorruptionError } from "./contracts.js";
import { writeAtomicFile } from "./atomic-file.js";
import { parseArtifact } from "./validation.js";

const defaultMaxArtifactBytes = 64 * 1024 * 1024;
const maxVerifiedCacheEntries = 64;
const noFollowFlag = typeof constants.O_NOFOLLOW === "number" ? constants.O_NOFOLLOW : 0;

export interface FileArtifactStoreOptions { readonly maxArtifactBytes?: number }

export class FileArtifactStore implements ArtifactStore {
  readonly #blobs: string;
  readonly #manifests: string;
  readonly #maxArtifactBytes: number;
  readonly #verifiedBlobs = new Map<string, string>();
  #writeTail: Promise<void> = Promise.resolve();

  private constructor(root: string, options: FileArtifactStoreOptions) {
    this.#blobs = path.join(path.resolve(root), "blobs");
    this.#manifests = path.join(path.resolve(root), "manifests");
    this.#maxArtifactBytes = options.maxArtifactBytes ?? defaultMaxArtifactBytes;
    if (!Number.isSafeInteger(this.#maxArtifactBytes) || this.#maxArtifactBytes <= 0) {
      throw new TypeError("maxArtifactBytes must be a positive integer.");
    }
  }

  static async open(root: string, options: FileArtifactStoreOptions = {}): Promise<FileArtifactStore> {
    const store = new FileArtifactStore(root, options);
    await Promise.all([
      mkdir(store.#blobs, { recursive: true, mode: 0o700 }),
      mkdir(store.#manifests, { recursive: true, mode: 0o700 }),
    ]);
    return store;
  }

  async put(request: PutArtifactRequest): Promise<Artifact> {
    const runId = parseRunId(request.runId);
    const name = text(request.name, "Artifact name", 255);
    const mediaType = text(request.mediaType, "Artifact mediaType", 255);
    if (!(request.data instanceof Uint8Array)) throw new TypeError("Artifact data must be Uint8Array.");
    if (request.data.byteLength > this.#maxArtifactBytes) throw new StoreConflictError("Artifact exceeds the configured byte limit.");
    const data = Uint8Array.from(request.data);
    const digest = hash(data);
    const artifactId = createArtifactId(runId, name, mediaType, digest);
    const artifact = Object.freeze({ artifactId, runId, name, mediaType,
      sizeBytes: data.byteLength, sha256: digest });
    const pending = this.#writeTail.then(() => this.#put(artifact, data));
    this.#writeTail = pending.then(() => undefined, () => undefined);
    return pending;
  }

  async #put(artifact: Artifact, data: Uint8Array): Promise<Artifact> {
    const manifestPath = this.#manifestPath(artifact.artifactId);
    let existing: Artifact | undefined;
    try {
      existing = await this.#readManifest(manifestPath, artifact.artifactId);
    } catch (error) {
      if (!(error instanceof StoreCorruptionError)) throw error;
      await unlink(manifestPath).catch(() => undefined);
    }
    if (existing !== undefined) {
      if (JSON.stringify(existing) !== JSON.stringify(artifact)) throw new StoreConflictError("Artifact identity collision.");
      await this.#ensureBlob(artifact.sha256, data);
      return existing;
    }
    await this.#ensureBlob(artifact.sha256, data);
    await writeAtomicFile(manifestPath, Buffer.from(`${JSON.stringify(artifact)}\n`, "utf8"));
    return artifact;
  }

  async get(artifactId: string): Promise<StoredArtifact | undefined> {
    const requestedId = text(artifactId, "artifactId", 128);
    const artifact = await this.#readManifest(this.#manifestPath(requestedId), requestedId);
    if (artifact === undefined) return undefined;
    const data = await this.#readVerifiedBlob(artifact, 0, artifact.sizeBytes);
    return Object.freeze({ artifact, data });
  }

  async getSlice(artifactId: string, offset: number, limit: number): Promise<StoredArtifactSlice | undefined> {
    const requestedId = text(artifactId, "artifactId", 128);
    const artifact = await this.#readManifest(this.#manifestPath(requestedId), requestedId);
    if (artifact === undefined) return undefined;
    if (offset > artifact.sizeBytes) throw new TypeError("offset exceeds artifact size.");
    const length = Math.min(limit, artifact.sizeBytes - offset);
    const data = await this.#readVerifiedBlob(artifact, offset, length);
    return Object.freeze({ artifact, data, totalBytes: artifact.sizeBytes });
  }

  async list(runId: RunId): Promise<readonly Artifact[]> {
    const parsed = parseRunId(runId);
    const entries = await readdir(this.#manifests);
    const values: Artifact[] = [];
    for (const entry of entries.sort()) {
      if (!/^[0-9a-f]{64}\.json$/u.test(entry)) continue;
      const artifact = await this.#readManifest(path.join(this.#manifests, entry));
      if (artifact?.runId === parsed) values.push(artifact);
    }
    return Object.freeze(values);
  }

  async #readManifest(target: string, expectedId?: string): Promise<Artifact | undefined> {
    let input: string;
    try {
      const before = await lstat(target);
      if (before.isSymbolicLink() || !before.isFile()) {
        throw new StoreCorruptionError("Artifact manifest must be a regular file.");
      }
      if (before.size > 4096) throw new StoreCorruptionError("Artifact manifest is too large.");
      const handle = await open(target, constants.O_RDONLY | noFollowFlag);
      try {
        const opened = await handle.stat();
        if (!opened.isFile() || opened.size > 4096) {
          throw new StoreCorruptionError("Artifact manifest is invalid.");
        }
        input = await handle.readFile("utf8");
      } finally {
        await handle.close();
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    if (Buffer.byteLength(input, "utf8") > 4096) throw new StoreCorruptionError("Artifact manifest is too large.");
    try {
      const artifact = parseArtifact(JSON.parse(input));
      const derivedId = createArtifactId(artifact.runId, artifact.name, artifact.mediaType, artifact.sha256);
      if (artifact.artifactId !== derivedId || (expectedId !== undefined && artifact.artifactId !== expectedId)
        || path.resolve(target) !== path.resolve(this.#manifestPath(artifact.artifactId))) {
        throw new StoreCorruptionError("Artifact manifest identity does not match its location.");
      }
      return artifact;
    } catch (cause) {
      if (cause instanceof StoreCorruptionError) throw cause;
      throw new StoreCorruptionError("Artifact manifest is invalid.", { cause });
    }
  }

  async #readVerifiedBlob(artifact: Artifact, offset: number, length: number): Promise<Uint8Array> {
    const blobPath = this.#blobPath(artifact.sha256);
    const before = await lstat(blobPath, { bigint: true }).catch(error => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    });
    if (before === undefined || before.isSymbolicLink() || !before.isFile()
      || Number(before.size) !== artifact.sizeBytes || Number(before.size) > this.#maxArtifactBytes) {
      throw new StoreCorruptionError("Artifact blob metadata does not match.");
    }
    const handle = await open(blobPath, constants.O_RDONLY | noFollowFlag).catch(() => {
      throw new StoreCorruptionError("Artifact blob cannot be opened safely.");
    });
    try {
      const opened = await handle.stat({ bigint: true });
      if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino
        || Number(opened.size) !== artifact.sizeBytes) {
        throw new StoreCorruptionError("Artifact blob identity changed while opening.");
      }
      const identityKey = `${opened.dev}:${opened.ino}:${opened.mtimeNs}:${opened.size}`;
      if (this.#verifiedBlobs.get(artifact.sha256) !== identityKey) {
        if (offset === 0 && length === artifact.sizeBytes) {
          const all = await handle.readFile();
          if (hash(all) !== artifact.sha256) throw new StoreCorruptionError("Artifact blob digest does not match.");
          this.#rememberVerified(artifact.sha256, identityKey);
          return Uint8Array.from(all);
        }
        await verifyHandleDigest(handle, artifact.sizeBytes, artifact.sha256);
        this.#rememberVerified(artifact.sha256, identityKey);
      }
      if (length === 0) return new Uint8Array(0);
      const slice = Buffer.allocUnsafe(length);
      let readTotal = 0;
      while (readTotal < length) {
        const { bytesRead } = await handle.read(slice, readTotal, length - readTotal, offset + readTotal);
        if (bytesRead === 0) throw new StoreCorruptionError("Artifact blob ended prematurely.");
        readTotal += bytesRead;
      }
      return new Uint8Array(slice.buffer, slice.byteOffset, slice.byteLength);
    } finally {
      await handle.close();
    }
  }

  #rememberVerified(sha256: string, identityKey: string): void {
    if (this.#verifiedBlobs.size >= maxVerifiedCacheEntries && !this.#verifiedBlobs.has(sha256)) {
      const oldest = this.#verifiedBlobs.keys().next().value;
      if (oldest !== undefined) this.#verifiedBlobs.delete(oldest);
    }
    this.#verifiedBlobs.set(sha256, identityKey);
  }

  async #ensureBlob(digest: string, data: Uint8Array): Promise<void> {
    const target = this.#blobPath(digest);
    const descriptor = await lstat(target).catch(error => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    });
    if (descriptor !== undefined && !descriptor.isSymbolicLink() && descriptor.isFile()
      && descriptor.size === data.byteLength) {
      const handle = await open(target, constants.O_RDONLY | noFollowFlag).catch(() => undefined);
      if (handle !== undefined) {
        try {
          const existing = await handle.readFile();
          if (hash(existing) === digest) return;
        } finally {
          await handle.close();
        }
      }
    }
    if (descriptor !== undefined) await unlink(target);
    await writeAtomicFile(target, data);
  }

  #manifestPath(artifactId: string): string { return path.join(this.#manifests, `${hash(artifactId)}.json`); }
  #blobPath(digest: string): string { return path.join(this.#blobs, digest); }
}

async function verifyHandleDigest(handle: Awaited<ReturnType<typeof open>>, totalBytes: number, expected: string): Promise<void> {
  const hasher = createHash("sha256");
  const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, Math.max(1, totalBytes)));
  let position = 0;
  while (position < totalBytes) {
    const toRead = Math.min(buffer.byteLength, totalBytes - position);
    const { bytesRead } = await handle.read(buffer, 0, toRead, position);
    if (bytesRead === 0) throw new StoreCorruptionError("Artifact blob ended prematurely.");
    hasher.update(buffer.subarray(0, bytesRead));
    position += bytesRead;
  }
  if (hasher.digest("hex") !== expected) throw new StoreCorruptionError("Artifact blob digest does not match.");
}
function hash(value: string | Uint8Array): string { return createHash("sha256").update(value).digest("hex"); }
function createArtifactId(runId: RunId, name: string, mediaType: string, digest: string): string {
  return `artifact:${hash(`${runId}\0${name}\0${mediaType}\0${digest}`)}`;
}
function text(value: unknown, label: string, maxBytes: number): string {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0") ||
    Buffer.byteLength(value, "utf8") > maxBytes) throw new TypeError(`${label} is invalid.`);
  return value;
}
