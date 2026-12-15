import {
  browserEffects, defineCaseV3, expectReply,
  type BoundedObservationReader, type BrowserSurfaceAuthor, type ExecutionEffectPolicy, type ReplySnapshot,
} from "@surfaceloom/test";

// Only for declared effects limited to isolated chat. Keep approval and write proofs in the full flow.
type Identity = Pick<ReplySnapshot, "runId" | "userMessageId" | "answerId"> & {
  readonly workspace: string;
  readonly session: string;
};
type Source = Identity & { readonly text: string };
type Reader = BoundedObservationReader<ReplySnapshot>;

// Capture the expected IDs from the submitted turn, independently of the two fresh reads.
export function bindReply(turn: Identity, readBoth: (ctx: Parameters<Reader>[0]) =>
  Promise<readonly [Source | undefined, Source | undefined]>): Reader {
  const ids = { ...turn };
  const keys = ["workspace", "session", "runId", "userMessageId", "answerId"] as const;
  return async (ctx) => {
    const [visible, persisted] = await readBoth(ctx);
    if (!visible?.text || !persisted?.text ||
        keys.some((k) => !ids[k]?.trim() || visible[k] !== ids[k] || persisted[k] !== ids[k])) {
      return { state: "unknown", reason: "Turn not established" };
    }
    return { state: "available", value: {
      runId: ids.runId, userMessageId: ids.userMessageId, answerId: ids.answerId,
      visibleText: visible.text, persistedText: persisted.text,
    } };
  };
}

// The adapter uses fill/click/readText on the runner's surface and returns a bound reader per send.
type Chat = { send(prompt: string): Promise<Reader> };

export function simpleChat(connect: (page: BrowserSurfaceAuthor) => Chat, reviewedPolicy: ExecutionEffectPolicy) {
  const definition = defineCaseV3({
    spec: {
      id: "chat.recall", locale: "zh-CN", platforms: ["web"],
      suite: { id: "chat", name: "普通对话" }, name: "本轮回复复述上一轮编号",
      intent: "核对同一会话中可见回复和持久化回复。",
      preconditions: [{ id: "ready", text: "独立会话使用确定性对话夹具，已禁用工具。" }],
      acceptanceCriteria: [
        { id: "saved", text: "首轮回复确认已记住编号。" },
        { id: "recall", text: "下一轮回复包含原编号。" },
      ],
      sideEffect: "externalEffect", // Browser navigation crosses the external boundary.
    },
    async run(ctx) {
      const page = ctx.surface("page");
      if (page.kind !== "browser") throw new Error("Browser required.");
      await page.perform({ kind: "navigate", url: "http://127.0.0.1:3000/chat" });
      const chat = connect(page);
      await expectReply(ctx, "saved", await chat.send("记住编号 BLUE-732"), "已记住",
        { mode: "equals", timeoutMs: 30_000 });
      await expectReply(ctx, "recall", await chat.send("刚才的编号是什么？"), "BLUE-732",
        { mode: "contains", timeoutMs: 30_000 });
    },
  });
  const effects = browserEffects(["navigate", "fill", "click", "readText"]);
  return { definition, effects, policy: reviewedPolicy };
}
