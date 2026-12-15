import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { AgentTestService } from "../agent-service.js";
import { createSurfaceLoomMcpHandler, listenSurfaceLoomMcp, serveSurfaceLoomMcpStdio } from "../mcp/index.js";
import { createDefaultService, type ServiceOptions } from "./service.js";

const usage = `Usage: surfaceloom-mcp [options]
       surfaceloom-mcp doctor --module <path> --repo <dir> --revision <rev>
       surfaceloom-mcp verify --module <path> --repo <dir> --revision <rev>
          --test <id> [--test <id>...] [--ack <effect>...] --out <dir> [--timeout-ms <per-test-ms>]
  --help, -h                Show help
  --version, -v             Show package version
  --transport <stdio|http>  Transport (default: stdio)
  --stdio, --http           Transport shorthand
  --hostname <127.0.0.1|::1> HTTP loopback address
  --port <0..65535>         HTTP port (default: 0)
  --module <path>           Local module exporting createService(options) or default
  --state-dir <dir>         State directory outside the repository
  --repo <dir>              Local Git source, exposed as 'repository'`;

function parse(argv: readonly string[]) {
  let transport: "stdio" | "http" = "stdio";
  let hostname: "127.0.0.1" | "::1" | undefined;
  let port: number | undefined;
  let modulePath: string | undefined;
  const options: { stateDir?: string; repositoryRoot?: string } = {};
  let help = false, version = false;
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--help" || flag === "-h") { help = true; continue; }
    if (flag === "--version" || flag === "-v") { version = true; continue; }
    if (flag === "--stdio" || flag === "--http") { transport = flag.slice(2) as typeof transport; continue; }
    if (!["--transport", "--hostname", "--port", "--module", "--state-dir", "--repo"].includes(flag!)) {
      throw new TypeError(`Unknown argument: ${flag}`);
    }
    const value = argv[++i];
    if (!value || value.startsWith("-") || !value.trim()) throw new TypeError(`${flag} requires a value.`);
    switch (flag) {
      case "--transport":
        if (value !== "stdio" && value !== "http") throw new TypeError("--transport must be stdio or http.");
        transport = value; break;
      case "--hostname":
        if (value !== "127.0.0.1" && value !== "::1") throw new TypeError("--hostname must be 127.0.0.1 or ::1.");
        hostname = value; break;
      case "--port":
        if (!/^\d+$/u.test(value) || Number(value) > 65535) throw new TypeError("--port must be 0..65535.");
        port = Number(value); break;
      case "--module": modulePath = value; break;
      case "--state-dir": options.stateDir = value; break;
      case "--repo": options.repositoryRoot = value; break;
    }
  }
  if (transport === "stdio" && (hostname !== undefined || port !== undefined)) {
    throw new TypeError("--hostname and --port require http transport.");
  }
  return { transport, modulePath, options, help, version,
    http: { ...(hostname === undefined ? {} : { hostname }), ...(port === undefined ? {} : { port }) } };
}

async function loadService(modulePath: string | undefined, options: ServiceOptions) {
  if (modulePath === undefined) return createDefaultService(options);
  const module = await import(pathToFileURL(path.resolve(modulePath)).href);
  const factory = module.createService ?? module.default;
  if (typeof factory !== "function") throw new TypeError("Module must export createService(options) or a default factory.");
  const result = await factory(options);
  const runtime = result instanceof AgentTestService ? { service: result } : result;
  if (!(runtime?.service instanceof AgentTestService)
      || (runtime.close !== undefined && typeof runtime.close !== "function")) {
    throw new TypeError("Service factory must return AgentTestService or { service, close? }.");
  }
  return runtime as { service: AgentTestService; close?: () => void | Promise<void> };
}

export async function runSurfaceLoomMcpCli(argv: readonly string[]): Promise<number> {
  if (argv[0] === "verify" || argv[0] === "doctor") {
    if (argv.includes("--help") || argv.includes("-h")) { process.stderr.write(usage + "\n"); return 0; }
    const { runCommand } = await import("./commands.js");
    return runCommand(argv[0], argv.slice(1), loadService);
  }
  let args;
  try { args = parse(argv); } catch (error) { process.stderr.write(`${String(error)}\n`); return 2; }
  if (args.help) { process.stderr.write(`${usage}\n`); return 0; }
  if (args.version) {
    const pkg = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8"));
    process.stdout.write(`${pkg.version}\n`); return 0;
  }
  let runtime: Awaited<ReturnType<typeof loadService>> | undefined;
  let server: { close(): Promise<void> } | undefined;
  let releaseListeners: (() => void) | undefined;
  const waitForStop = new Promise<void>(resolve => {
    const stop = () => { releaseListeners?.(); resolve(); };
    releaseListeners = () => {
      process.off("SIGINT", stop); process.off("SIGTERM", stop);
      process.stdin.off("end", stop); process.stdin.off("close", stop);
      process.stdin.pause();
    };
    process.once("SIGINT", stop); process.once("SIGTERM", stop);
    process.stdin.once("end", stop); process.stdin.once("close", stop);
  });
  try {
    runtime = await loadService(args.modulePath, args.options);
    if (args.transport === "stdio") {
      server = serveSurfaceLoomMcpStdio(runtime.service, {
        onerror: error => { process.stderr.write(`${error.message}\n`); },
      });
    } else {
      const http = await listenSurfaceLoomMcp(createSurfaceLoomMcpHandler(runtime.service), args.http);
      server = http;
      if (!process.stdin.readableEnded && !process.stdin.destroyed) process.stdin.resume();
      process.stdout.write(`${JSON.stringify({ transport: "http", url: http.url.href })}\n`);
    }
    if (process.stdin.readableEnded || process.stdin.destroyed) releaseListeners?.();
    else await waitForStop;
    return 0;
  } catch (error) { process.stderr.write(`${String(error)}\n`); return 1; }
  finally {
    releaseListeners?.();
    try { await server?.close(); } finally { await runtime?.close?.(); }
  }
}
