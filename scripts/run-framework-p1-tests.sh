#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

"$ROOT/scripts/run-typescript-tests.sh"
node "$ROOT/scripts/service-packed-consumer/run.mjs"
npm --prefix "$ROOT/examples/reference-agent" ci --ignore-scripts
npm --prefix "$ROOT/examples/reference-agent" test
npm --prefix "$ROOT/examples/reference-agent" run test:e2e
npm --prefix "$ROOT/examples/reference-agent" run test:abort
npm --prefix "$ROOT/examples/login-testing" ci --ignore-scripts
npm --prefix "$ROOT/examples/login-testing" test
