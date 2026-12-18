# @surfaceloom/test

Deterministic Case execution, AI agent assertions, evidence collection, and a sequential test CLI.

```bash
npm install @surfaceloom/test
```

[Documentation](https://leonevo1103.github.io/surfaceloom/)

可嵌入的 Case 执行内核与最小顺序 CLI，对应框架任务 `SL-P1-010` 至 `SL-P1-070`。
内核与 CLI 当前为 **contract-tested**；reference-agent 另有真实浏览器 fixture E2E，仍不代表
native backend 的真实交互式 conformance。

## 作者入口

```ts
import assert from "node:assert/strict";
import { defineFixture } from "@surfaceloom/core";
import { CaseRegistry, defineCase, executeCase } from "@surfaceloom/test";

const value = defineFixture({
  id: "example.value",
  setup: () => ({ value: 42, teardown: () => undefined }),
});

const example = defineCase({
  spec: {
    id: "example.value-case",
    locale: "zh-CN",
    platforms: ["web"],
    suite: { id: "example.contract", name: "示例契约" },
    name: "读取 fixture 并验证结果",
    intent: "演示验收条件与执行结果的关联。",
    preconditions: [],
    acceptanceCriteria: [{ id: "correct-value", text: "读取到预期值。" }],
    sideEffect: "readOnly",
  },
  fixtures: [value],
  run: async (context) => {
    await context.step({ id: "read", title: "读取测试值" }, async () => {
      await context.criterion("correct-value", () => {
        assert.equal(context.fixture(value), 42);
      });
    });
  },
});

const registry = new CaseRegistry([example]);
const reportCase = await executeCase(registry.require("example.value-case"), {
  platform: "web",
});
// reportCase 可直接放入 Reporter 的 ReportBundleInput.tests。
```

- `defineCase` 复用 Core 的 `defineCaseSpec` 验证并冻结定义；fixture 列表与执行函数不进入 CaseSpec。
  fixture 及其依赖通过 Core `defineFixture` 保存冻结快照；注册后修改原对象的 setup、id、scope
  或依赖数组不改变已注册定义。依赖循环在定义阶段拒绝。setup 的 `context.get()` 和正文的
  `context.fixture()` 保留对原 fixture 对象的身份引用，仍由 Core 拒绝未声明的依赖读取。
- `CaseRegistry` 以稳定 Case ID 显式注册，拒绝重复 ID，`list()` 保留注册顺序；没有全局注册状态。
- `executeCase(definition, { platform })` 返回 `NormalizedCaseReportInput`，可直接赋给
  Reporter 的 `CaseReportInput`。非法定义或不匹配的平台在 setup 前拒绝；执行失败返回失败结果。
  platform 在入口读取一次，执行中修改 options 不会改变最终报告验证的平台。
- `context.fixture(definition)` 读取 Case 显式列出的 fixture；依赖仍由 Core 负责解析。
- `context.step({ id, title, criterionIds? }, body)` 执行一次，记录耗时、结果与验收关联，返回回调值。
  `context.criterion(id, check)` 用验收条款原文生成步骤。两者都应 `await`。

### 判定规则（SL-P3-101，自 0.2.0-alpha.3 起）

`criterion` 与 `criterionIds` 非空的 `step` 现在会在回调抛错、返回 `false` 或 Promise 解析为
`false` 时失败。若预期值本身为 `false`，可写 `() => assert.equal(actual, false)`。普通未关联步骤
仍可返回布尔数据。

在同一验收回调中，必须等待所有受管检查结束。`waitForObservation` 及其有界版本的非通过结果
即使被忽略或随后有其他检查通过，也会导致失败。捕获受管断言异常后，只有在失败之后重新开始的
同一检查（同一读取函数，`expectAgent` 为同一 provider，且期望值相同）通过，且没有其他失败或
未完成检查，该步骤才通过并在 `diagnostic` 留下警告。否则原异常仍导致失败。
探索性读取放在验收回调外。

## 生命周期和结果

每次执行独占一个 Core worker scope 及其 test scope；按声明顺序 setup，依赖由 Core 排序，
按逆序清理 test scope 后再清理 worker scope。worker fixture 仅在本次执行中复用，不跨 Case
共享。setup 失败不执行正文，并保留 Core 的依赖回滚；一个 teardown 失败仍会继续其余清理。
setup 自己在返回资源前获得的未注册资源，仍由 fixture provider 负责回滚。

所有被调用的 step/criterion 都等待完成后才清理 fixture，包括正文提前失败时尚未完成的步骤。
通过 `context.dispatch()` 启动的授权动作也进入同一 drain；即使作者漏写 `await`，迟到失败仍会
被记录。`context.registerResource()` 明确登记 owned/borrowed 资源，owned 资源按逆序清理，
并要求显式 `released` 或 `unconfirmed` 回执。失败步骤即使被正文捕获也会阻止通过。
必须覆盖所有验收条件，并完成清理，才能得到 `passed`；空正文或只记录动作会因缺少验收而失败。

整个 setup、正文、pending step/action 和 cleanup 默认共享 30 秒生命周期 deadline，可用
`timeoutMs`、`cancellationGraceMs` 和外部 `signal` 配置。Case 可通过 `context.signal`、
`throwIfCancelled()` 与 `acknowledgeCancellation()` 合作停止。deadline 到达会返回 `timedOut`；
只有回调真实 settle 后才会记录 `cooperativeStopped`，单纯结束等待不会冒充任务已停止。
cleanup 中已确认的 outcome 和尚未处理的 `remaining` 资源都会进入 `kernel.cleanup` diagnostic；
迟到注册即使被 provider 捕获，也会留下 sticky taint 并阻止绿色结果。

Reporter v2 不增加字段：最早观察到的错误保存在 `result.error`，每个失败阶段/步骤的
`diagnostic` 包含 JSON `{ category, errors }`，保留后续错误。Core 的 setup/rollback
`AggregateError` 按其原始顺序展开，首个 setup 错误不会被 rollback/teardown 覆盖。
错误属性无法安全读取时使用明确 fallback，不让 message/name/errors getter 的异常中断清理。
循环错误、安全读取失败、超过 32 层或 1000 个错误节点的诊断会明确标记，避免无界展开。
作者步骤不能使用保留前缀 `kernel.` 和 `surfaceloom.judge.pending.`。最终结果由 Reporter 自身验证；
内部验证 envelope 不作为实际 run 发布。上层报告 run 的时间区间应包含整个 executeCase 调用。

## 自动 observation 与 assertion

`assertObservation` 每次重试都会重新调用 reader，不接受已经求值的 snapshot 或 Promise。
`unknown`、`read-failed` 与 `absent` 是不同状态；否定断言还必须由 provider 给出完整观察边界，
不能把短暂空结果当成“从未发生”。

```ts
import { assertObservation } from "@surfaceloom/test";

await context.criterion("run-completed", () =>
  assertObservation(
    async () => ({ state: "available" as const, value: await agent.readRun() }),
    {
      criterionId: "run-completed",
      expectation: { kind: "value", expected: "completed", matches: (run) => run.state === "completed" },
      timeoutMs: 5_000,
    },
  ),
);
```

超时使用单调时钟，迟到的 read 不能反过来通过 deadline。失败诊断会保留 expected、actual、
最后一次有效 observation、最后一次读取错误、deadline、criterion 与 evidence，并通过标准
`context.criterion` 写入 Reporter 的结构化 diagnostic。

### 核对本轮回复（SL-P3-102）

在 v3 Case 中，`await expectReply(ctx, criterionId, read, expected, options)` 会关联验收条件。
产品 adapter 提供 `BoundedObservationReader<ReplySnapshot>`，每次读取都要核对工作区、会话和本轮身份。
`ReplySnapshot` 的五个字段都是非空字符串，分别为运行 ID `runId`、用户消息 ID `userMessageId`、
回复 ID `answerId`、界面文本 `visibleText` 和持久化文本 `persistedText`。

两份文本都必须匹配同一预期。字符串默认用 `contains` 匹配子串，传入 `{ mode: "equals" }`
可要求全文相等。直接传入 `RegExp` 时省略 `mode`。`timeoutMs` 默认 `30_000`，上限为
`ctx.remainingMs()`。回复文本无法证明工具是否被调用或外部副作用发生了几次，需另行验证。

### Agent 审批和外部计数

沿用 `SL-P3-085` 和 `SL-P3-090` 的作用域与完整性契约。无审批或审批尚未出现时可省略
`approvalCallId`。待批事件到达后，先核对所属运行，再传入发起审批的调用 ID。

```ts
const run = bindAgentRun({ provider, runId, tools: [], assertion: { timeoutMs: 5000 } });
await expectAgent(run).toHaveRequestedApproval({ approvalCallId: pending.callId });
const barrier = { kind: "barrier", id: runId + ".drained" } as const;
await expectAgent(run.resource("delivery.inbox")).toHaveExternalEffectCount(1, { barrier });
```

单次传入的 ID 优先于绑定时的默认值，且不会修改默认值。两处都缺失时，审批断言在读取前抛错。
精确计数接受非负安全整数，`toHaveNoExternalEffect({ barrier })` 等价于断言 0。
只有同一 run、同一资源、`boundary: "external"` 且匹配的 barrier 已完成时才判定计数，
不符立即返回 `settledViolation`。详见[适配器模板](../../skills/surfaceloom-adapter/SKILL.md)。

### 无界面引擎与 API Case（SL-P3-103，仓库构建）

纯后端 Case 可用 `createServiceSurface("engine")`。CaseSpec 的 `platforms` 包含 `"web"`，
沿用现有跨平台执行分区。下例的 `definition` 由 `defineCaseV3` 创建，`host` 是实际运行器
的 `{ id, os }`，`app` 是被测引擎的 `{ id, name }`。每次执行提供新的暂存和报告目录。

```ts
import { createServiceSurface, runCaseV3 } from "@surfaceloom/test";

const result = await runCaseV3(definition, {
  platform: "web", runnerHostId: host.id,
  run: { id: runId, title: "引擎验证", app, hosts: [host] },
  surfaces: [createServiceSurface("engine")],
  execution: {}, stagingDirectory, outputDirectory,
});
```

- 默认 ID 为 `service`。runner 每次获取独立的本地取消作用域，将其登记为 owned 资源并封存
  获取事实。Case 内用 `const engine = ctx.surface("engine")`，检查 `engine.kind === "service"`
  后可把 `engine.signal` 传给适配器。Case 取消或作用域清理时该信号中止。
- 报告只记录 `kind: "service"` 和空能力列表。没有浏览器启动、截图或 GUI 租约。
  清理回执只确认本地作用域释放。进程、连接和写入者仍需各自的清理或结束证明。
- `execution: {}` 不授予任何操作。使用 HTTP 账本或执行引擎动作时，单独传入 plan、
  environment 和 policy，并经 `ctx.dispatch` 调用。若显式声明 surface，plan 与 environment
  对应条目均用 `engine: { kind: "service", capabilities: [] }`。空的运行器 `surfaces` 仍会被拒绝。

### HTTP 收件端与独立观测（仓库构建）

`SL-P3-098/099` 在包根导出以下 helper。一个 v3 attempt 使用一个独立 URL。
在 plan 声明并在 policy 授权该资源的本地 `execute`（`recovery: "resettable"`、
`securitySensitive: false`）。客户端动作仍需各自的授权。

```ts
import { bindAgentRun, createAgentProvider, createHttpLedger, expectAgent } from "@surfaceloom/test";

const resource = "delivery.inbox";
const receiver = await createHttpLedger(ctx, { resource });
const runId = await app.startAndStop(receiver.url);
const inbox = receiver.bind(runId);
const provider = createAgentProvider({
  readToolCall: app.readToolCall.bind(app),
  readExternalEffects: inbox.readExternalEffects,
});
const run = bindAgentRun({ provider, runId, tools: [], assertion: { timeoutMs: 2000 } });
const proof = await app.awaitProducerDrain({ runId, resource, receiverId: receiver.receiverId });
await inbox.seal(proof);
await ctx.criterion("no-external-delivery", () =>
  expectAgent(run.resource(resource)).toHaveNoExternalEffect({ barrier: inbox.barrier }));
```

- 默认只接受独占路径的 POST，返回 204。可设 `method`、`reply: { status, json }`。
  仅在独占端点足以证明归属时省略 `extractRunId({ headers, method, path })`。
  提供提取器后缺失或冲突的身份、路径或方法不符、超过 256 条记录均使账本不可用于结算。
- `deliveries()` 返回按到达顺序排列的快照。时间为本进程单调毫秒和 Unix 毫秒。
  默认只记录正文长度。可为无敏感内容的夹具设置 `snippetBytes`（上限 4096）。
  片段仅在本地可见，发生截断返回 `unknown`。请求头、片段不会进入自动提交的 v3 证据。
- adapter 负责确认全部写入者与重试结束，提交关联证据并在 proof 中返回上述三项身份和非空
  `evidenceIds`。框架检查身份和 ID 格式，无法独立证明生产者已退出。存在在途请求时拒绝封存。
  断言只读，`readExternalEffect` 是绑定对象上复数方法的别名。未配置的 reader 每次返回新的
  `unknown`。证据不足时超时详情的 `failure.pendingReason` 区分范围、完整性和读取问题。
- 断言后由 runner 逆序清理。显式 `close()` 也可用，关闭不产生完成证明。
  封存后出现投递会使后续读取无效，已经完成的断言由清理失败兜底。
  [浏览器对照](../../examples/reference-agent/abort-comparison/) 独立验证取消后没有启动新步骤和没有实际投递。

#### 阻塞、取消和重定向（SL-P3-103）

用 `respond` 自定义响应，和静态 `reply` 二选一。回调可以同步返回或等待 Promise。
例如，向另一个独立收件端转发客户端的 POST，可让客户端跟随 307。

```ts
const source = await createHttpLedger(ctx, {
  resource: "delivery.source",
  respond: () => ({ status: 307, headers: { Location: receiver.url } }),
});
```

回调接收只读的 `{ sequence, method, path, headers, signal }`，返回
`{ status?, headers?, body? }`。自定义响应默认 200，响应头为字符串映射，正文为字符串或
`Uint8Array`。匹配的请求先记账，再调用回调。断连、Case 取消和收件端关闭都会中止在途
回调的 `signal`，已收件记录保留。回调未结束时不能封存。抛错或无效响应使读取变为
`read-failed`，连接可用时返回 500。封存后到达的请求使读取失效，清理报 `settledViolation`。
[阻塞直到 Stop 及重定向的示例](../../docs/RUNTIME_HELPERS.md)说明如何分开验证两端的投递。

### 有界 observation 与诊断采集

`waitForObservationBounded` 在现有 observation 语义外增加一个覆盖全部轮询和单次 reader 的总
deadline。reader 额外收到同一个 `AbortSignal`，并在每次调用时收到当前 `remainingMs`；取消或
超时后不会再次调用真实 reader。`assertObservationBounded` 返回相同回执，只有非 `passed` 时抛出
带 `.result` 的 `BoundedObservationAssertionError`。原有 `waitForObservation` 与
`assertObservation` 保持不变，适用于调用方已经能保证 reader 自身有界的场景。

```ts
import {
  assertObservationBounded,
  captureBoundedDiagnostic,
} from "@surfaceloom/test";

await assertObservationBounded(
  ({ signal, remainingMs }) => ledger.read({ signal, timeoutMs: remainingMs }),
  {
    expectation: {
      kind: "negative-value",
      expected: 0,
      matches: (count) => count === 0,
      completeness: { kind: "barrier", id: "run.done" },
    },
    timeoutMs: 5_000,
  },
);

const diagnostic = await captureBoundedDiagnostic(
  ({ signal, remainingMs }) => screenshotBytes({ signal, timeoutMs: remainingMs() }),
  { timeoutMs: 1_000 },
);
if (diagnostic.status === "captured") {
  // 调用方再把 diagnostic.payload 交给 Reporter 或自己的 artifact store。
}
```

有界 observation 继续复用原 matcher：`unknown`、`read-failed` 和不完整的负观察不能通过，reader
只允许读取，不应派发 action。回执区分 `timedOut`、`cancelled`、`clockFailed` 与普通失败，并用
`stopStatus` 说明 callback 是否实际 settle。`unconfirmed` 表示仍可能有同进程工作；JavaScript
deadline 无法强停一个忽略 signal 的 Promise、同步死循环或 callback 启动的 detached 工作。

`captureBoundedDiagnostic` 只做 best-effort callback 管理：成功分支才包含 `payload`，普通异常以
`failed + cause` 返回，方便调用者继续保留原始 Case 错误。它不发布或删除 artifact，不会把仍在写入
的文件当成已清理，也不参与 Case verdict。优先让 callback 在内存中采集有界 bytes，再由 Reporter
或调用方在 `captured` 后归档；timeout/cancel 后不要使用迟到 payload。

## ExecutionPlan 与 effect policy

`defineExecutionPlan` 声明 Case 所需 host、surface、capability 和精确 effect；
`preflightExecution` 在副作用前做能力与授权检查，`ExecutionPolicyGate.dispatch` 保证被拒绝的
回调零次执行、获准回调只调度一次。外部影响、安全敏感操作、未知恢复方式都需要独立显式授权，
旧 `sideEffect` 只作为粗粒度上限，不能伪装成精确资源声明。

`browserEffects(["navigate", "click", "readText"])` 按动作类型去重，仅生成
`readonly EffectDescriptor[]` 声明。即使动作列表为空，也会自动包含 `browser.session`。
它不会生成 `grants`，运行方须单独提供授权策略。

```ts
import {
  defineEffect,
  defineExecutionPlan,
  preflightExecution,
} from "@surfaceloom/test";

const readEffect = defineEffect({
  resource: "fixture.output",
  operation: "read",
  boundary: "local",
  securitySensitive: false,
  recovery: "notNeeded",
});
const plan = defineExecutionPlan({
  spec: example.spec,
  requirements: {
    host: { os: ["macos", "windows", "linux"] },
    surfaces: { page: { kind: "browser", capabilities: ["browser.dom.inspect"] } },
  },
  effects: [readEffect],
});

const environment = {
  platform: "web" as const,
  host: { os: "macos" as const },
  surfaces: { page: { kind: "browser" as const, capabilities: ["browser.dom.inspect" as const] } },
};
const policy = {
  maximumSideEffect: "readOnly" as const,
  grants: [{ resource: "fixture.output", operations: ["read" as const] }],
};

// 独立调用时可显式 preflight；executeCase 内部也会在创建 fixture runtime 前执行同一门禁。
const gate = preflightExecution(plan, environment, policy);
await gate.dispatch(readEffect, async () => 42);

await executeCase(example, {
  platform: "web",
  plan,
  environment,
  policy,
  timeoutMs: 5_000,
});
```

`executeCase` 要求 plan 的完整 CaseSpec 与执行定义一致，并要求 environment platform 与报告平台一致；
不匹配、缺 capability 或 effect 未授权都会在创建 fixture runtime 和调用 setup 前失败。Case 内的动作
应走 `context.dispatch(effect, action)`，以复用已经预检的 gate 并进入生命周期 drain。

## 顺序 Suite 与 CLI

`executeCaseSuite` 是 CLI 和嵌入调用共享的顺序执行入口。它发现并筛选 Case 后，逐个调用同一个
`executeCase` kernel；某个 Case 失败不会阻止后续 Case。`runCaseSuite` 再把逐 Case 结果交给
Reporter v2 生成 `report.json`、HTML 与 AI review。能力缺失记录为 `unsupported`，执行策略未授权
记录为 `skipped`，两者都不会产生绿色退出码。

编译后的 JavaScript Case 模块需导出 named `cases` 或等价的 default 数组/`CaseRegistry`：

```bash
sl-test \
  --platform web \
  --output artifacts/case-run \
  --case-id example.value-case \
  ./cases
```

CLI 退出码为：全部 Case 通过时 `0`，任一 `failed`、`timedOut`、`skipped` 或 `unsupported` 时
`1`，参数、发现或报告写入错误时 `2`。当前只发现 `*.case.js`、`*.case.mjs` 与 `*.case.cjs`；
TypeScript Case 应先由调用方编译。未提供 ID/filter 时，Suite 按 `--platform` 分区；显式 ID 或
filter 一旦命中不支持该平台的 Case，整次运行会在任何 Case 执行前拒绝，避免静默漏测后假绿。

## 当前边界

本包尚无并行 worker pool、sharding、watch，也不直接打包具体平台驱动实现（Playwright 与 native host 由下游包按端口契约注入）；已内置 `runCaseV3` surface 编排端口、跨进程交互会话租约与 Windows GUI 执行门禁（`acquireInteractiveSessionLease` / `acquireWindowsExecutionGuiGate`）、`EvidenceSubmissionCollector`、LLM Judge criterion 绑定及失败退出前的有界 browser viewport 截图钩子。
前置条件不会自动执行。kernel 直接产生 `passed`、`failed` 和 `timedOut`；Suite 层只把明确的
capability 缺失映射为 `unsupported`、明确的 policy 拒绝映射为 `skipped`，其他入口异常保持失败。

生命周期 deadline 能有界结束对异步 setup、正文、step/action 和 cleanup 的等待，但 timeout
不等于底层工作已经停止。合作取消需要 signal acknowledgment 与真实 settlement；非合作的
in-process 异步任务会明确返回 `unconfirmed + tainted`。同步死循环会阻塞 JavaScript event loop，
无法由本进程内 deadline 抢占；脱离 context API 的 detached 工作也不受追踪。真实强制终止只适用于
调用方 owned 的 Node Worker，并要求 `terminate()` 与实际 exit 事件双回执，仍不能证明外部副作用已回滚。

返回的上下文方法会拒绝迟到调用，但不能撤销 fixture 已交给正文的对象。partial cleanup 会保留
已完成 outcome 和 remaining 资源，不能当成 released。fixture 快照固定定义和函数引用，
不冻结回调闭包中的外部状态或返回的资源对象；不返回的恶意 getter 与其他不合作 JavaScript 一样，
不能由此内核强制终止。policy gate 是调用前授权边界，不是 JavaScript sandbox；回调启动后的
外部副作用仍需由 ownership、取消、独立 ledger 与清理协议约束。

## 本地验证与打包

本包已通过 `scripts/release/pack-npm-candidates.mjs` 发布实验性 npm 包 `@surfaceloom/test@0.2.0-alpha.3`（外部项目可直接 `npm install @surfaceloom/test`）；源码树内的 `package.json` 仍保留 `"private": true` 与 `file:../core`、`file:../llm-judge`、`file:../reporter` 以保证仓库 CI 封闭验证本地源码。先由仓库集成流程顺序构建上游依赖，再运行下列 scoped 命令。本包的 `build`/`test` 不会重新构建依赖，避免并行写入共享 dist。

```bash
npm --prefix packages/test ci
npm --prefix packages/test run typecheck
npm --prefix packages/test test
```

build 复用仓库清理与许可证脚本，只写本包 `dist`，并将根 MIT LICENSE 复制到 `dist/LICENSE`。
发布候选由 `scripts/release/pack-npm-candidates.mjs` 在仓外生成无 `file:` 的公开包并执行 `scanArtifact` 递归扫描。
