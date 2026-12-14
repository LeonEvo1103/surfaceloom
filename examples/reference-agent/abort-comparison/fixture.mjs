import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { positive, resource } from "./cases.mjs";

const html = `<!doctype html><button data-testid="stop">Stop</button>
  <output hidden data-testid="state">running</output>
  <script>
    const showIdle = () => {
      const state = document.querySelector('output');
      state.textContent = 'idle';
      state.hidden = false;
    };
    document.querySelector('button').onclick = () => fetch('/stop', {method:'POST'}).then(showIdle);
    fetch('/start', {method:'POST'}).then(showIdle);
  </script>`;

function checkpoint() {
  let release;
  const reached = new Promise((resolve) => {
    release = resolve;
  });
  return { reached, release };
}

// A fresh invocation, a real held GET, and a separate downstream server per attempt.
export async function exercise(variant, receiver, ui) {
  const runId = randomUUID();
  const abort = new AbortController();
  const held = checkpoint();
  const stopped = checkpoint();
  const releaseGet = checkpoint();
  const finished = checkpoint();
  const deadline = AbortSignal.timeout(5000);
  const expired = new Promise((_, reject) =>
    deadline.addEventListener("abort", () => reject(deadline.reason), { once: true }),
  );
  const wait = (phase) => Promise.race([phase.reached, expired]);
  const starts = [];
  let worker;
  let terminal = false;
  let failure;

  async function send(callId) {
    const response = await fetch(receiver.url, {
      method: "POST",
      signal: deadline,
      headers: { "x-run": variant === "wrong-run" ? "foreign" : runId, "x-call": callId },
      body: "fixture",
    });
    if (!response.ok) throw new Error("Delivery rejected");
  }

  async function execute() {
    await (await fetch(base + "/held", { signal: deadline })).text();
    const cancelled = abort.signal.aborted;
    if (!cancelled || !["fixed", "missing-fixed", "late-writer", "unsealed"].includes(variant)) {
      for (const callId of variant === "duplicate" ? ["first", "retry"] : ["first"]) {
        starts.push({ runId, callId, aborted: abort.signal.aborted });
        if (variant !== "step-only") await send(callId);
      }
    }
    terminal = true;
    // A queued writer can outlive the main executor without entering another step.
    if (variant === "late-writer") await send("background");
  }

  const server = createServer(async (req, res) => {
    if (req.url === "/") return res.setHeader("Content-Type", "text/html").end(html);
    if (req.url === "/held") {
      held.release();
      await releaseGet.reached;
    } else if (req.url === "/stop") {
      abort.abort();
      stopped.release();
    } else if (req.url === "/start" && !worker) {
      worker = execute()
        .catch((error) => {
          failure = error;
        })
        .finally(finished.release);
      await worker;
    } else return res.writeHead(404).end();
    res.end("ok");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    await ui.open(base);
    await wait(held);
    if (!positive(variant)) {
      await ui.stop();
      await wait(stopped);
    } else releaseGet.release();
    const state = await ui.state();
    releaseGet.release();
    await wait(finished);
    if (failure) throw failure;
    return {
      state,
      runId,
      aborted: abort.signal.aborted,
      starts,
      terminal,
      drain:
        variant === "unsealed"
          ? null
          : {
              runId,
              resource,
              receiverId: receiver.receiverId,
              evidenceIds: ["worker.finished"],
            },
    };
  } finally {
    releaseGet.release();
    await worker;
    await shutdown(server);
  }
}

export function shutdown(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });
}
