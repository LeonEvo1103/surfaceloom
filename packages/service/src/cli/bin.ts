#!/usr/bin/env node
import { runSurfaceLoomMcpCli } from "./main.js";

process.exitCode = await runSurfaceLoomMcpCli(process.argv.slice(2));
