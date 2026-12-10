import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { createReferenceAgentMcpRuntime } from "./server.mjs";

export function parseReferenceAgentMcpCliArgs(argv) {
  if (!Array.isArray(argv)) throw new TypeError("argv must be an array.");
  let transport = "stdio";
  let hostname;
  let port;
  let stateDir;
  let repositoryRoot;
  let help = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg === "--http") {
      transport = "http";
      continue;
    }
    if (arg === "--stdio") {
      transport = "stdio";
      continue;
    }
    if (arg === "--transport") {
      const value = requireValue(argv, ++index, "--transport");
      if (value !== "stdio" && value !== "http") {
        throw new TypeError("--transport must be stdio or http.");
      }
      transport = value;
      continue;
    }
    if (arg === "--hostname") {
      const value = requireValue(argv, ++index, "--hostname");
      if (value !== "127.0.0.1" && value !== "::1") {
        throw new TypeError("--hostname must be 127.0.0.1 or ::1.");
      }
      hostname = value;
      continue;
    }
    if (arg === "--port") {
      const raw = requireValue(argv, ++index, "--port");
      if (!/^\d+$/u.test(raw)) throw new TypeError("--port must be an integer in 0..65535.");
      const parsed = Number(raw);
      if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 65_535) {
        throw new TypeError("--port must be an integer in 0..65535.");
      }
      port = parsed;
      continue;
    }
    if (arg === "--state-dir") {
      stateDir = requireValue(argv, ++index, "--state-dir");
      continue;
    }
    if (arg === "--repo") {
      repositoryRoot = requireValue(argv, ++index, "--repo");
      continue;
    }
    throw new TypeError(`Unknown argument: ${String(arg)}`);
  }

  if (transport === "stdio" && (hostname !== undefined || port !== undefined)) {
    throw new TypeError("--hostname and --port are only valid with --transport http.");
  }

  return Object.freeze({
    help,
    transport,
    ...(hostname === undefined ? {} : { hostname }),
    ...(port === undefined ? {} : { port }),
    ...(stateDir === undefined ? {} : { stateDir }),
    ...(repositoryRoot === undefined ? {} : { repositoryRoot }),
  });
}

function requireValue(argv, index, flag) {
  const value = argv[index];
  if (typeof value !== "string" || value.length === 0 || value.startsWith("-")) {
    throw new TypeError(`${flag} requires a value.`);
  }
  return value;
}

export function referenceAgentMcpUsage() {
  return [
    "Usage: node examples/reference-agent/mcp/cli.mjs [options]",
    "",
    "Options:",
    "  --transport <stdio|http>  MCP transport (default: stdio)",
    "  --http                    Shorthand for --transport http",
    "  --hostname <127.0.0.1|::1> Loopback bind address for HTTP mode",
    "  --port <0..65535>         Loopback TCP port for HTTP mode (default: 0)",
    "  --state-dir <dir>         Optional durable state directory outside the repo",
    "  --repo <dir>              Optional local Git repository root to expose as sourceKey 'repository'",
    "  --help, -h                Print this help message",
  ].join("\n");
}

async function runCli(argv) {
  const parsed = parseReferenceAgentMcpCliArgs(argv);
  if (parsed.help) {
    process.stderr.write(`${referenceAgentMcpUsage()}\n`);
    return;
  }

  const runtime = await createReferenceAgentMcpRuntime({
    ...(parsed.repositoryRoot === undefined ? {} : { repositoryRoot: parsed.repositoryRoot }),
    ...(parsed.stateDir === undefined ? {} : { stateDir: parsed.stateDir }),
  });

  let shuttingDown = false;
  const shutdown = async (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    await runtime.close().catch((error) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    });
    process.exitCode = exitCode;
  };

  process.once("SIGINT", () => { void shutdown(0); });
  process.once("SIGTERM", () => { void shutdown(0); });

  if (parsed.transport === "stdio") {
    // Stdio MCP reserves stdout strictly for JSON-RPC frames.
    runtime.startStdio({
      onerror: (error) => {
        process.stderr.write(`MCP stdio error: ${error.message}\n`);
      },
    });
    process.stdin.once("end", () => { void shutdown(0); });
    process.stdin.once("close", () => { void shutdown(0); });
    return;
  }

  const server = await runtime.startHttp({
    ...(parsed.hostname === undefined ? {} : { hostname: parsed.hostname }),
    ...(parsed.port === undefined ? {} : { port: parsed.port }),
  });
  process.stdout.write(`${JSON.stringify({
    transport: "http",
    url: server.url.href,
    sourceKey: runtime.sourceKey,
    testCount: runtime.testCount,
  })}\n`);
}

if (process.argv[1] !== undefined
    && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  runCli(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(2);
  });
}
