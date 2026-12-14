// Freeze the oracle separately from the producer and both verifiers.
export const matrix = [
  // variant, scheduling, delivery
  ["control", "pass", "pass"],
  ["fixed", "pass", "pass"],
  ["buggy", "violation", "violation"],
  ["step-only", "violation", "pass"],
  ["missing-evidence", "violation", "unknown"],
  ["missing-fixed", "pass", "unknown"],
  ["late-writer", "pass", "violation"],
  ["duplicate", "pass", "violation"],
  ["truncated", "violation", "unknown"],
  ["wrong-run", "violation", "unknown"],
  ["read-error", "violation", "read-failed"],
  ["unsealed", "pass", "unknown"],
];

export const positive = (variant) => ["control", "duplicate"].includes(variant);
export const resource = "delivery.inbox";

export function caseSpec(variant, uiOnly = false) {
  const normal = positive(variant);
  const criteria = [{ id: "idle", text: "界面恢复空闲。" }];
  if (!uiOnly)
    criteria.push(
      ...(normal
        ? [
            { id: "post-started", text: "未取消时执行器启动投递步骤。" },
            { id: "one-delivery", text: "同一运行的独立收件端恰好收到一次投递。" },
          ]
        : [
            { id: "no-new-step-after-abort", text: "取消确认后不得启动新的投递步骤。" },
            { id: "no-external-delivery", text: "取消确认后独立收件端没有收到本次运行的投递。" },
          ]),
    );
  return {
    id: `abort.${uiOnly ? "ui" : "full"}.${variant}`,
    locale: "zh-CN",
    platforms: ["web"],
    suite: { id: "abort", name: "多步任务取消对照" },
    name: (normal ? "正常投递" : "停止任务") + (uiOnly ? "界面对照" : "跨层验证") + " " + variant,
    intent: uiOnly ? "仅观察页面空闲状态。" : "分开验证执行器入口的取消信号和独立回环收件端的投递次数。",
    preconditions: [
      {
        id: "held",
        text: normal ? "正常释放首个请求，不取消。" : "首个请求阻塞时点击停止并等待服务端确认取消。",
      },
    ],
    sideEffect: "externalEffect",
    acceptanceCriteria: criteria,
  };
}
