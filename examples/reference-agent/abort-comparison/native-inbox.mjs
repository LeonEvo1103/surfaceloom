import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { shutdown } from "./fixture.mjs";

export async function startInbox(snippetBytes) {
  const receiverId = randomUUID();
  const receipts = [];
  let pending = 0;
  let error = false;
  let sequence = 0;
  const server = createServer(async (req, res) => {
    pending++;
    const event = {
      sequence: ++sequence,
      wallMs: Date.now(),
      monotonicMs: performance.now(),
      method: req.method,
      path: req.url,
      runId: req.headers["x-run"],
      bytes: 0,
    };
    try {
      for await (const chunk of req) event.bytes += chunk.length;
      if (!req.complete || event.method !== "POST" || event.path !== "/" + receiverId) {
        error = true;
        return res.writeHead(400).end();
      }
      event.truncated = snippetBytes > 0 && event.bytes > snippetBytes;
      receipts.push(event);
      res.writeHead(204).end();
    } catch {
      error = true;
      res.destroy();
    } finally {
      pending--;
    }
  });
  server.on("clientError", (_, socket) => {
    error = true;
    socket.destroy();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    receiverId,
    url: `http://127.0.0.1:${server.address().port}/${receiverId}`,
    async finish() {
      await shutdown(server);
      return { receiverId, receipts, pending, error, sequence };
    },
  };
}
