# SurfaceLoom Agent 测试框架 SSOT

> 状态：Active
>
> 当前代码基线：`364e7d8aa442e246b14c615dfd23ee1ab26b3b46`
>
> 重新审计日期：2026-09-21
>
> 当前里程碑：A1——外部 Agent 通过 MCP 以精确代码版本调用一个已存在的任务，获得可追踪的真实
> 运行状态、结果和制品；不把 Planner、Runner 与 Judge 混成第二套执行内核。

本文档是 SurfaceLoom 产品边界、执行语义、实施顺序和完成证据的唯一事实源（SSOT）。
`docs/framework/capabilities.md` 只记录事实能力矩阵；README 只做对外说明。三者冲突时，先按源码和
可复现实验证据修正事实矩阵，再同步 README，不能用规划文字抬高能力等级。

## 1. 产品定义与成功标准

SurfaceLoom 是 **Agent 测试编排与验证框架**。它让 Agent 生成或维护的 UI/API 测试沉淀为可重复
Case，让外部 Agent 通过 MCP 在固定代码版本上执行这些 Case，并允许 Case 对明确范围的页面语义
调用 LLM Judge。Playwright、UIA、AX、winapp、XCTest 或其他工具是可替换执行后端，不是产品中心。

框架的中心仍是一次 `CaseExecution`：它把确定性 UI 行为、Agent run、tool lifecycle、实际资源
effect、显式语义判断、证据完整性和 cleanup 组合为一个保守 verdict。Planner 只负责选择、生成和
维护 Case；Runner 独占执行与确定性 verdict；Judge 只读取明确提供的证据，不能覆盖确定性失败。

已经做透的第一条用户故事是：

> Agent 请求向受控资源写入一条记录；审批 UI 允许或拒绝；Case 必须证明指定 run/call 的工具
> 生命周期、资源实际变化和清理结果，而不是只相信 UI 状态或 trace 文本。

下一阶段增加第二条公开用户故事：开发者给出登录流程的重要步骤和预期，Agent 可以维护 Case；稳定
步骤由 Playwright 执行，Case 只在显式节点调用 Judge 判断错误类型；此后同一任务可由 MCP 重复运行，
无需每次让 Agent 重新看图探索。

项目是否具有独立价值，由以下四个实验判定：

1. **故障识别：** UI 显示相同状态时，实际执行、截断账本、延迟 effect、未确认 cleanup 必须得到
   不同且正确的失败原因。
2. **后端替换：** 更换 browser/native backend 后，业务 Case 和预期 verdict 不变，变化限制在
   backend adapter 与 conformance。
3. **第二消费者：** 独立应用只新增 adapter/probe 就能复用 approval、duplicate、unknown 和 cleanup
   契约；若必须重写 ledger 和判定内核，则通用性假设失败。
4. **Agent 可调用：** 外部 Agent 与内置 Planner 必须调用同一 service；同一精确版本、参数和任务产生
   同一种运行记录，不允许出现“Agent 路径”专用 runner。

## 2. 当前事实基线

### 2.1 已交付且应保留

- observation 的 `unknown`、`read-failed`、截断或不完整状态不能满足负断言；零次与恰好一次需要
  稳定 `runId`/`callId` 和完成 barrier。
- execution kernel 会等待 action/step drain、逆序尝试全部 cleanup，并把正文失败、迟到失败、
  evidence 失败和 cleanup 失败共同纳入最终结果。
- native 协议区分 `notExecuted`、`executed`、`unknown`，并把 session release、target exit、host
  child exit 分开记录；timeout、kill 或 stdio close 不冒充资源已清理。
- Reporter v3、evidence materialization、显式 correlation、Browser/Native author facade、macOS stdio
  host 和 Windows C# UIA live fixture 已有独立合同或实验证据，具体等级以事实矩阵为准。
- reference-agent 故障矩阵已用真实 Playwright v3 固定覆盖 2 个绿色和 6 个红色 Case，包括跨 callId
  重复 effect、ledger 缺失/截断、stop 三态和 cleanup unconfirmed。

### 2.2 尚未交付

- Windows 5/5 live 经 C# client，不证明 TypeScript→host→UIA；macOS host contract 不证明 TCC 下的
  TypeScript→host→AX live。
- native effect 与 browser+native mixed-surface Case 尚未交付；Windows 真实 GUI gate 仍有账户 symlink
  权限阻断，不能把部分 live 证据扩大为完整统一 native 路径。
- service 已有 catalog、不可变本地 Git snapshot、registered-argv command executor、SurfaceLoom v3
  executor、单进程 durable run/artifact store 与正式 MCP SDK v2 endpoint；已证明断线重连、`requestId`
  恢复、显式 cancel 和 MCP→v3 kernel→Reporter bundle。尚无 Planner adapter、远程 auth 或多进程
  store；service 与 CLI 的 v3 路径仍都要求精确选择一个 Case，不是通用 suite runner。
- LLM Judge 已接入 Case 与 Reporter v3 required evidence，并提供 OpenAI Responses-compatible 与 Anthropic
  adapter；前者有一次显式真实 API smoke，后者仍只有本地协议合同。中性登录仍只是 fixture，尚无
  Playwright+Judge+MCP showcase。
- service/Judge 执行闭包已有仓库外 packed consumer，但没有真实模型 adapter 的仓外 consumer、第二个
  公开消费者或 npm alpha 发布证据。

### 2.3 第三方复用的真实状态

当前只有 Playwright 明确作为第三方 browser backend。winapp、Swift Wright、AXorcist、Appium Mac2
和 OpenTelemetry 都尚未集成；它们是候选基础设施，不能写成已交付架构。现有 Windows UIA、macOS
AX、native host/protocol 大量为自研代码。替换只能在同一 fixture conformance 和 verdict 不变后进行。

## 3. 冻结的产品边界

### 3.1 SurfaceLoom 拥有的语义

- Case/attempt、fixture、effect policy、deadline/cancellation、resource ownership 和 cleanup。
- Agent observation provider，以及 run/call/resource identity 与 completeness barrier。
- `notExecuted`、`executed`、`unknown` 和不可安全重试的动作提交语义。
- canonical result、证据来源/散列/correlation 与保守 Reporter verdict。

`ExecutionPolicyGate.dispatch()` 只保证框架本次调用回调一次，不证明 AUT 的业务操作只发生一次。
`assertAgentToolCallExactlyOnce()` 只证明指定 `callId` 的生命周期；还必须用独立资源 probe 检查同一
逻辑操作是否以其他 `callId` 重复产生 effect。

### 3.2 Backend 拥有的语义

- Playwright、UIA、AX、winapp、XCTest 等只负责查找、观察和执行平台动作，并如实声明 capability。
- backend 无法证明动作是否提交时必须返回 `unknown`，不得由 adapter 猜成成功或未执行。
- DOM、AX、UIA locator 和 action 保持强类型差异，不制造万能 `Element.click()`。
- 第三方 backend 可以直接实现公开 SPI；`surfaceloom.native/1.0` 是 first-party host 的可选协议，
  不是所有 backend 的强制传输层。

### 3.3 作者、adapter 与 runner

- Case 作者只写业务动作和业务断言；plan、policy、barrier、provider 和资源接线由可复用 adapter/config
  提供，不能要求每个 Case 重写底层仪式。
- 产品 adapter 负责 selector、run/call identity、ledger、effect probe 和语义行为；产品细节不得进入
  core/test/reporter。
- `sl-test` 与嵌入调用必须经过同一 kernel。首版只做发现、过滤、顺序执行、deadline、报告和 exit
  code，不自研通用 runner 生态。

### 3.4 Service、MCP 与 Planner

- `@surfaceloom/service` 拥有任务目录、工作区快照、执行器选择、运行状态、取消和制品读取；MCP 只是
  这组服务方法的一个传输入口，不能另写执行语义。HTTP 传输入口仅监听本地回环（`127.0.0.1` / `::1`）并校验
  本地 `Host` / `Origin` 头以隔离同机浏览器跨源请求；`stdio` 传输入口不监听网络端口、无 HTTP
  `Host` / `Origin` 检查，其调用信任边界为拉起子进程并持有 `stdin` / `stdout` 描述符的父进程，帧缓冲有界
  （`1..16 MiB`）且 `stdout` 仅承载 JSON-RPC 线帧。
- Service 固定四类身份：`testId` 标识 catalog 中已登记的可执行测试，`operationId` 标识工作区准备，
  `runId` 标识一次执行，`taskId` 只标识 Planner 工作；四者不能混用。service `testId` 有自己的命名
  空间，不等同于 UI locator 的 `testId`；service `runId` 也不等同于 AUT/Agent/native 各自的 run 或
  operation identity。Run 必须显式关联 snapshot/revision、`testId`、归一化参数、可选 `taskId`，并按
  需关联 `CaseSpec.id`、Agent run/call 和 native operation identity。
- 第一个 command executor 只运行已登记的 argv，使用 `shell:false`、有界输出、deadline/cancel 和明确
  cleanup；MCP 参数不得直接拼成 shell。
- Planner 可以查找、创建或修改 Case，但只能在隔离工作区产出 patch；执行前冻结 revision，完成后返回
  diff 与 `runId`。它不能自行改变业务预期、提交、推送或合入。
- 公司 Git、部署、认证、机器调度、告警和产品任务发现属于消费方 adapter，不进入公开 service。
- 三仓依赖保持单向：公开 SurfaceLoom 提供通用 service/Judge/runner；私有组件库只提供产品 locator、
  action 和 evidence adapter；公司测试 Kit 只装配代码同步、runtime/auth/deploy、真实 Case 与巡检。
  私有仓可以消费公开包，公开仓不得读取私有路径、配置或产品实现。

### 3.5 LLM Judge

- `@surfaceloom/llm-judge` 接受显式 rubric、允许标签和有界证据，返回结构化 label、confidence、reasons、
  evidence references、模型与用量元数据。
- Judge 是可选断言/诊断，不是截图的默认全局评分器；未配置、超时、401/429/5xx、无效结构或证据不足
  必须得到明确的 `insufficient`/provider failure，不能判绿。
- evidence reference 必须存在且属于当前执行；Judge 必须把 observed facts 与 hypotheses 分开。只有页面
  证据时，后端根因只能是待验证假设或 `insufficient`，不能写成已证实原因。
- OpenAI adapter 只承诺 Responses API structured output，可配置兼容网关；Anthropic adapter 走原生
  Messages structured output。二者都使用官方 SDK、禁用 SDK retry，并继承 Case deadline/AbortSignal。
- Fake provider 用于默认可重复测试；真实模型 smoke 必须显式启用。模型 API token 由消费方运行环境注入，
  不进入 Case、报告或仓库。

## 4. 明确冻结和非目标

当前阶段冻结：

- 新增 component/fixture manifest，以及没有真实消费者的组件行为扩张；现有 37 个组件主要是声明，
  不作为首页核心卖点。
- 通用 DOM/AX/UIA 动作扩张；仅当 M1/M2 参考闭环缺少必需能力且候选 backend 无法提供时补充。
- watch、sharding、worker pool、分布式调度和通用插件市场。
- 对任意截图自动打分的万能 Judge、让模型改写业务预期、无人工边界的 computer-use/browser-use runtime、
  自动 commit/push/merge 和远程 IDE；显式 LLM Judge 与受限 Planner 属于当前目标。
- 豪华 trace viewer 和通用日志平台；trace/OTel 只作为证据导入导出，不拥有 verdict。
- native wire 新特性；现有 ownership、receipt 和安全语义继续维护，除修复合同缺陷外不扩协议。

不立即删除现有 Windows UIA 或 macOS AX 实现，也不发动全面第三方替换。先证明候选 backend 能通过
同一中性 fixture、保留 operation/cleanup 语义并降低维护成本，再决定淘汰范围。

## 5. 黄金闭环与作者体验

M1 的 reference-agent 必须通过真实 Playwright surface port 和 v3 runner 执行，最终报告至少回答：

- 哪项 criterion 失败；
- UI 声称的 run/approval 状态；
- 指定 run/call/resource 的实际观察以及观察是否完整；
- 动作结果是否 unknown；
- cleanup 是否确认。

M1 最小矩阵：拒绝后 0 次和批准后 1 次为绿色；拒绝但执行、ledger 缺失/截断为红色。重复业务
effect、停止边界和 cleanup 未确认属于 M2 故障矩阵。预期失败的故障注入 Case 自身可以被测试套件
正确捕获，但其报告中的 AUT verdict 不得显示为 passed。

作者层目标形态如下，具体命名由实现任务在兼容现有 API 的前提下确定：

```ts
await expectAgent(run).toHaveRequestedApproval();
await expectAgent(run.tool("write-note")).toHaveExecutedExactlyOnce({ barrier });
```

这段示例是体验约束，不是已实现 API；不能先把它写入 README 冒充交付。

当前 reference-agent 的 effect 是内存中的 `local` resource。M1 必须用工具生命周期断言和独立 local
resource probe 验证它，不能调用只适用于 `boundary: "external"` 的零外部副作用断言来抬高证据等级。
真正 external resource 的否定断言留给提供可信完成 barrier 的后续消费者。

Agent 可调用闭环必须先支持“精确引用已存在任务”，再支持 Planner 写测试。首个 MCP 纵向切片为：

1. 消费方准备不可变工作区并返回 `operationId` 与 resolved revision；
2. Agent 查询 task catalog，并以结构化参数启动任务获得 `runId`；
3. service 按稳定 `testId` 通过登记 executor 执行现有 Node/CLI 或 SurfaceLoom v3 Case；
4. Agent 查询状态、结果和制品，断线重连后仍能读取；
5. 只有 Planner 任务使用 `taskId`，其 patch 必须在冻结 revision 后通过同一 service 执行。

中性登录 showcase 必须是 browser-only 的本地应用，包含两个入口、全新/旧账号、本地邮箱、测试模式
验证码和可开关的“旧账号误走注册”故障。默认 Fake Judge 可离线复现；可选真实 provider 只替换判断
层。示例不得接真实邮箱、真实验证码、公司页面或公司账号。

## 6. 里程碑门槛

| 里程碑 | 唯一主要闭环 | 完成门槛 | No-go |
| --- | --- | --- | --- |
| M1：可理解的 Agent Case | Browser approval 从高层作者 API 到 Reporter v3 | 真实 Playwright port；四项最小矩阵；一条仓库内命令生成 JSON/HTML/AI review；文档与事实矩阵同步 | 相对路径内部导入冒充外部 API；假报告；扩 manifest/native 驱动 |
| M2：执行边界与可替换 backend | 异步 stop + 一条 Browser→Native effect | 提交前取消、提交后 unknown、effect 已发生三态；Windows TS live；候选 backend 用同 fixture 比较；mixed Case 报告两面和 cleanup | cancel arrival 冒充 stopped；UI 状态冒充 effect；一次重写所有 backend |
| M3：独立消费与第二应用 | 源码树不可见的安装和复用 | packed consumer 用精确版本运行真实 Case/report；第二消费者只新增 adapter/probe；发布字节通过扫描和 provenance 门禁 | 借仓库 node_modules/tsc；产品规则进入 core；安装未闭合先发布 |
| A1：Agent 可调用执行 | MCP 精确版本运行已有任务 | task catalog、不可变 workspace、command executor、持久化 run、artifact/cancel；Node/CLI 真实任务可重复执行 | MCP 拼 shell；断线即丢结果；Planner 与 runner 共用一个不透明进程 |
| A2：语义判断闭环 | 登录 Case + Playwright + Judge + Reporter v3 | 正常/误分流/邮件缺失/Judge insufficient/provider failure；Fake 默认、真实模型显式；确定性失败不可被 Judge 覆盖 | 把 Judge 当万能 verdict；依赖真实邮箱/验证码；报告只有模型文本 |
| A3：Agent 维护 Case | 外部 Agent 或受限 Planner 产出 patch 后复跑 | patch→冻结 revision→同一 service 执行→返回 diff/runId；Codex Exec 与模型 API 共享工具合同 | Planner 改业务预期；自动提交合入；第二套执行器 |
| A4：公开安装 | 仓库外安装 browser/service/Judge 子集 | `.tgz` consumer 看不到源码树；无 `file:`；真实 browser task、MCP 与 Judge 报告通过 | 借 monorepo node_modules；先发 registry 再补 consumer；把旧七包合同静默改写 |

M1 与 M3、A1 与 A4 都严格分开：仓库内体验或 contract 不等于仓库外可安装。M1–M3 的历史任务和
证据继续有效；A1–A4 是面向 Agent 调用、Judge 与开源交付的新主线，不重写已完成事实。

## 7. 任务状态和完成证据

状态只允许：`planned → ready → in_progress → review → done`，或从 `in_progress` 转为 `blocked`。
实现 Agent 只能提交到 review；主 Agent 验收后才能置 done。

done 记录至少包含：taskId、sourceRevision、changedPaths、command、exitCode、platform、
executedTests、skippedTests、evidencePath、remainingLimitations。源码存在、manifest 声明、fake
contract 和 live conformance 必须分别记录；默认跳过的 smoke 不算完成证据。
本节验收记录的 `taskId` 专指 `SL-P*-*` 账本 ID，不是 service 中的 Planner `taskId`。

## 8. 原子任务账本

### P0：框架契约

| ID | 状态 | 依赖 | 排他写入范围 | 产物与 DoD |
| --- | --- | --- | --- | --- |
| `SL-P0-001` | done | — | `docs/FRAMEWORK_SSOT.md` | 本文档；任务 ID/依赖/第一波接口无冲突，`git diff --check` |
| `SL-P0-010` | done | `SL-P0-001` | `docs/framework/capabilities.md` | 逐项链接源码、测试、验证级别；明确 manifest/实现、bridge/contract/live 差距 |
| `SL-P0-020` | done | `SL-P0-001` | `scripts/check-framework-ssot.mjs`、对应 tests | 校验 ID、依赖、环、状态和 done 证据；不做调度系统 |
| `SL-P0-030` | done | `SL-P0-001`,`SL-P0-010` | README、AGENTS、`ARCHITECTURE_V2.md` | 增加 SSOT 入口并修正冲突，不把规划写成已实现 |
| `SL-P0-040` | done | `SL-P0-010` | `docs/framework/capabilities.md`、README 事实段 | 同步 Windows C# live、TS transport-neutral、macOS fixture build-only 与 P3/P4 边界；事实矩阵和 SSOT 不互相矛盾 |
| `SL-P0-050` | done | `SL-P0-040` | `docs/FRAMEWORK_SSOT.md` | 将路线收紧为 Agent 验证闭环优先，保留历史 done 证据；账本校验、架构检查和 GPT-6 反向审查通过后，由集成人关闭 |
| `SL-P0-060` | done | `SL-P0-050`,`SL-P3-094` | README、`docs/framework/capabilities.md`、相关入口文档 | 按 M1 实际证据同步对外事实；修正“无 macOS stdio host”等过时措辞，同时继续区分 host contract、TS binding 和 live AX/UIA |
| `SL-P0-070` | done | `SL-P0-060` | SSOT、AGENTS 与公开/私有仓边界说明 | 固化 open-source-first 的 service/Planner/Judge 分工、A1–A4 门槛和 P5/P6 原子任务；保留历史任务与证据；共识审查、独立反向审查、架构和 diff 门禁通过 |
| `SL-P0-071` | done | `SL-P0-020` | SSOT validator 与 tests | 校验器识别 P5/P6 及后续数字阶段，拒绝格式错误的任务 ID/依赖；继续检查重复、未知依赖、环、状态和 done 证据 |

### P1：首个可信 Agent Case

| ID | 状态 | 依赖 | 排他写入范围 | 产物与 DoD |
| --- | --- | --- | --- | --- |
| `SL-P1-010` | done | `SL-P0-001` | 新 `packages/test/**` | 可嵌入 executeCase、注册、step/criterion、正常 fixture 生命周期；成功、正文/setup/teardown 失败均生成合法结果且不覆盖首因 |
| `SL-P1-020` | done | `SL-P0-001` | 新 `examples/reference-agent/**` | 审批 HTTP fixture、确定性 run、独立工具账本、故障注入；拒绝 0、批准 1、重复批准不重复执行 |
| `SL-P1-030` | done | `SL-P1-010` | test package observation/assertion 子模块 | 自动重读、deadline、结构化 assertion/criterion；读取失败不等于 absent |
| `SL-P1-040` | done | `SL-P1-010` | test package plan/policy/effects 子模块 | capability 预检、effect descriptor/旧 enum 兼容；副作用前 fail closed |
| `SL-P1-051` | done | `SL-P1-030`,`SL-P1-040` | `packages/test/src/deadline*` 与对应 tests | 单调 deadline、合作取消信号和任务 settle receipt；等待结束不冒充任务停止 |
| `SL-P1-052` | done | `SL-P1-030`,`SL-P1-040` | `packages/test/src/resources*` 与对应 tests | 显式 ownership、逆序 cleanup、全部清理尝试与结构化 cleanup outcome；首因不被覆盖 |
| `SL-P1-053` | done | `SL-P1-030`,`SL-P1-040` | `packages/test/src/worker*` 与对应 tests | 隔离执行/停止状态契约；明确 cooperative stopped、worker terminated、unconfirmed 与 tainted |
| `SL-P1-050` | done | `SL-P1-051`,`SL-P1-052`,`SL-P1-053` | test package execution 集成、现有 kernel tests/exports | plan/policy 在 fixture 前；迟到 setup、挂起正文、cleanup 失败闭环；不能以 `Promise.race` 冒充停止 |
| `SL-P1-060` | done | `SL-P1-020`,`SL-P1-030`,`SL-P1-040`,`SL-P1-050` | reference-agent adapter/cases/e2e | 真浏览器拒绝 0、批准 1、拒绝后错误执行必失败 |
| `SL-P1-070` | done | `SL-P1-030`,`SL-P1-040`,`SL-P1-050` | test package CLI/report 子模块、bin/exports | CLI 与嵌入入口使用同一 kernel；逐 Case 报告和 exit code |
| `SL-P1-080` | done | `SL-P1-060`,`SL-P1-070` | 根 scripts/CI 与 SSOT 证据 | showcase + 普通非 Agent Case；全量 TS/架构/e2e，不能全 skip |

### P2：Windows native 垂直切片

| ID | 状态 | 依赖 | 排他写入范围 | 产物与 DoD |
| --- | --- | --- | --- | --- |
| `SL-P2-010` | done | `SL-P0-010`,`SL-P1-080` | 新 native package 协议 schema/vectors | 版本、ownership、deadline、错误、operation outcome、句柄范围 |
| `SL-P2-020` | done | `SL-P2-010` | `native/windows-host/**` | host 对齐协议且明确 0.2 兼容/停用策略，unknown 不重发 |
| `SL-P2-030` | done | `SL-P2-010` | native TS client/transport/tests | host 生命周期；错误版本、断线、超时、stale session、payload 边界 |
| `SL-P2-040` | done | `SL-P2-010` | 新 `native/windows-fixture/**` | 中性 UIA app：invoke/setValue/歧义/消失元素/owned lifecycle |
| `SL-P2-050` | done | `SL-P2-020`,`SL-P2-030`,`SL-P2-040` | Windows live tests/scripts/workflow | 真实 conformance，记录 OS/host/revision/Case 数，禁止全 skip |
| `SL-P2-060` | done | `SL-P2-010`,`SL-P2-030` | native schema/client/vectors 与跨语言 contract tests | 冻结重复 JSON key、UTF-8/EOF/frame limit、close failure、迟到 response/launch responsibility 与 cleanup receipt；TS/C# 严格对齐，Swift codec 在 `SL-P3-010` 接入同一 vectors 后补第三语言证据 |
| `SL-P2-070` | done | `SL-P2-060` | native Node process transport/tests | 真实子进程、`shell:false`、fatal UTF-8、LF/CRLF/完整 EOF 尾帧；bounded write admission/stderr retention；未 admission 请求不迟到发送；actual process exit 与 stdio close 分证据；跨平台 child 对抗测试；write/kill resolve 不冒充 operation/exit receipt |
| `SL-P2-080` | review | `SL-P1-052` | test package execution-wide Windows GUI gate、quarantine/recovery 与跨进程 tests | contention、取消等待、owner crash、陈旧锁/PID reuse、不能释放他人 lease；runner/native live 在 cleanup 与 publication 完成前持有同一 interactive-session gate，mixed GUI 复用该 gate |

### P3：macOS 与 multi-surface

| ID | 状态 | 依赖 | 排他写入范围 | 产物与 DoD |
| --- | --- | --- | --- | --- |
| `SL-P3-005` | done | `SL-P3-020` | macOS fixture app bundle/build/tests | 把裸 executable 封装为有稳定 bundle identity/Info.plist 的 `.app`；build 只算 artifact contract，不冒充 TCC/live AX |
| `SL-P3-010` | done | `SL-P2-060`,`SL-P3-005` | Package.swift、新 macOS codec/stdio host/tests | 同协议严格 frame/dispatcher；stdout 只承载 wire、错误脱敏、共享单调 deadline；不把 cancel arrival 冒充 AX 已停止 |
| `SL-P3-015` | done | `SL-P3-010` | macOS host lifecycle/handle/action adapter | opaque host/session handle、唯一 scope、单次提交、迟到 launch ownership、全部 cleanup 尝试；不隐式 fallback 坐标/键盘 |
| `SL-P3-020` | done | `SL-P2-010` | 新 macOS fixture | 与 Windows 同一行为契约的中性 app |
| `SL-P3-025` | done | `SL-P2-060`,`SL-P1-050` | native typed DesktopSession contract、Core per-call cancellation seam 与 kernel binding | 兼容现有 Core session；legacy void 不伪造 receipt；late acquisition 先登记 controller；borrowed target 与 owned reference 分离；unconfirmed cleanup 不释放 GUI 安全资格 |
| `SL-P3-030` | done | `SL-P3-031`,`SL-P3-032` | native platform binding 聚合门槛 | Windows `SL-P3-031` 与 macOS `SL-P3-032` 两端 TypeScript 控制器、`ApplicationDesktopSession` 与可选 `/v3` surface adapter 均已完成契约与仓外 `.tgz` 消费验证 |
| `SL-P3-031` | done | `SL-P2-020`,`SL-P2-070`,`SL-P3-025`,`SL-P3-094` | Windows TS binding/codec 与 scoped tests | 接通既有 Windows host、typed DesktopSession 和 v3 native port；capability 与 handshake 对照；保留 ownership/receipt/unknown，只覆盖首条 native slice 所需动作 |
| `SL-P3-032` | done | `SL-P3-015`,`SL-P3-025`,`SL-P3-031` | macOS TS binding/codec 与 scoped tests | 复用既有 `surfaceloom-macos-host`（`surfaceloom.native/1.0`），交付 `@surfaceloom/native/macos` 与 `@surfaceloom/native/macos/v3`；覆盖 handshake/capabilities 对账、strict AX locator、checked action、late acquisition、`owned` vs `borrowed` 类型与运行时隔离及 `runCaseV3` 清理证据 |
| `SL-P3-040` | done | `SL-P1-080` | reporter package | report/v3 host/surface/attempt 和 v2 importer；不静默降级 |
| `SL-P3-050` | done | `SL-P3-040` | Core evidence context、agent-loop/tests | 显式 correlation；时间相邻不冒充因果，trace 不改 verdict |
| `SL-P3-055` | done | `SL-P3-025`,`SL-P3-040`,`SL-P3-050` | test runner report/v3 与 evidence materialization | runner 产生真实 host/surface/attempt/executionPlatforms；归档 trace/probe/graph，校验引用与脱敏，不改 authoritative verdict |
| `SL-P3-060` | planned | `SL-P2-050`,`SL-P2-080`,`SL-P3-031` | Windows TS live tests/scripts/CI | 真实 Node→binding→host→WPF/UIA 必需 Case 0 skip；原 C# 5/5 继续回归；lease 与 cleanup 实际参与，最终报告只能在 cleanup 后发布 |
| `SL-P3-065` | done | `SL-P2-080`,`SL-P3-005`,`SL-P3-015`,`SL-P3-032` | macOS TS live tests/scripts/CI | `native/macos-fixture/scripts/live-conformance.sh` 经 Node→`@surfaceloom/native/macos` & `/macos/v3`→`surfaceloom-macos-host`→AppKit/AX 实跑 5 项标准 fixture 行为 + 1 项 `runCaseV3` Reporter v3 原生报告链（6/6、0 skip）；修复 AppKit 启动首帧 `kAXErrorCannotComplete` 根就绪竞态；TCC 由实际 host identity 只读预检且未授权时 exit 2 fail-closed |
| `SL-P3-070` | planned | `SL-P3-055`,`SL-P3-088`,`SL-P3-089` | mixed-surface example 与 integration tests | 先交付 Browser + Windows Native 的真实 Case；同一业务验收、native criterion、ledger/probe 和 cleanup 共同决定 verdict；报告含两种 surface。`SL-P3-065` 只证明 macOS TS native conformance；macOS mixed Agent parity 另行立项，不在本任务完成声明内 |
| `SL-P3-075` | done | `SL-P1-070` | test package project config、loader、CLI tests | `defineProject` 只组织已有 kernel；冻结配置优先级/路径/ESM-CJS 边界/重复 ID/退出码；TS Case loader 不借源码树工具 |
| `SL-P3-080` | done | `SL-P3-025`,`SL-P3-075` | browser/native surface fixture factories 与 author facade | 可选 backend 显式注入，不让 core/test 强依赖 Playwright/native；旧 `defineCase` 签名继续通过 |
| `SL-P3-085` | done | `SL-P1-030`,`SL-P1-060` | Agent observation provider/assertion wrappers 与 tests | 薄封装现有 observation assertion；run/call/resource/completeness 明确；“无外部 effect”只对有完成 barrier 的声明 external resource 成立 |
| `SL-P3-086` | planned | `SL-P3-087`,`SL-P3-088`,`SL-P3-089` | async/stop/native-effect 聚合门槛 | 本轮不直接排期；异步 executor、故障矩阵、native effect 分别由 `SL-P3-087/088/089` 交付，三项完成后再关闭本聚合任务 |
| `SL-P3-087` | done | `SL-P3-092` | reference-agent engine/ledger/server 与 unit tests | 同步 executor 扩为确定性可暂停、恢复、取消、settle；有显式提交点和完成 barrier；保留 runId/callId，纯异步语义不等待 native binding |
| `SL-P3-088` | done | `SL-P3-087`,`SL-P3-094` | 故障变体、CaseSpec、E2E/报告断言 | 固定覆盖拒绝却执行、跨 callId 重复业务 effect、账本缺失/截断、提交前停止、提交后 unknown、cleanup 未确认；同时核对业务 verdict 与证据，不只相信 fixture 自述 |
| `SL-P3-089` | planned | `SL-P3-087`,`SL-P3-060` | native effect executor/probe 与 scoped integration tests | 一个受控 native 操作产生可观察 effect；关联 run/call/逻辑操作与真实 operation receipt；probe 读取实际 effect，停止与断线后保守报告不确定性 |
| `SL-P3-090` | done | `SL-P3-075`,`SL-P3-080`,`SL-P3-085` | 作者/adapter 公开 export、reference 入口契约与 type tests | 补齐示例所需公开扩展点；消费者不 import `packages/*/src`、`dist` 或内部子路径；只复用现有 kernel/v3/Agent API，不建设第二套框架 |
| `SL-P3-091` | done | `SL-P3-090` | Playwright→v3 surface port 与 contracts/live tests | 真实 browser acquisition/action/deadline/cancel/close 进入现有 facade；strict locator 保持；提交边界不得过早，迟到 acquisition 或失败 close 不伪造 released |
| `SL-P3-092` | done | `SL-P3-090` | reference-agent adapter/provider/cases | adapter 实现现有 `AgentObservationProvider`；Case 使用高层断言；零执行与 local resource probe 共用完整 run barrier，不复制 policy/ledger/lifecycle 实现 |
| `SL-P3-093` | done | `SL-P3-055`,`SL-P3-075`,`SL-P3-090` | CLI/config 显式 v3 分支与 tests | 配置选择现有 `runCaseV3`，保留 v2 兼容入口；不创建第二 kernel；通过、业务失败、配置和发布失败的退出语义明确 |
| `SL-P3-094` | done | `SL-P3-091`,`SL-P3-092`,`SL-P3-093` | reference-agent E2E、入口脚本、真实报告验收与说明 | 一条命令运行 M1 四项矩阵并生成 v3 bundle；真实 browser 0 skip；报告关联 criterion、run/call、ledger/probe、完整性与 cleanup，不借私有代码入口 |
| `SL-P3-095` | done | `SL-P1-051`,`SL-P3-085` | test 有界 observation/diagnostic 公开辅助 API 与行为测试 | 复用 deadline/observation；挂起读取有界返回，取消后不重读，迟到值不改写结果，保留 completeness 与停止未确认；诊断不覆盖原错误或充当 verdict |
| `SL-P3-096` | done | `SL-P3-091` | browser-playwright/v3 配置预设、session screenshot 预算与 consumer 验证 | 组合现有 backend、execution plan 和 runCaseV3 配置；policy 显式注入，默认不扩大授权，旧包根不强依赖 test；实际清理事实仍由 kernel 决定 |
| `SL-P3-097` | done | `SL-P3-095`,`SL-P3-096` | 通用辅助模块教程、两类消费者与真实 browser 验收 | 文档示例可执行；区分辅助诊断与必需证据；完整门禁通过，真实 browser preset 验证而非仅配置静态检查；不宣称 v3 自动截图或 target-app-tested |
| `SL-P3-098` | review | `SL-P3-095`,`SL-P5-060` | observation 断言与归因反例 | 未完成、串单、截断及读取失败不能判绿或算业务违规；保留有效不匹配的业务归因 |
| `SL-P3-099` | review | `SL-P3-098` | test HTTP ledger、provider、adapter 指南 | 每次尝试独立接收，显式关联身份与生产者结束证据，验证精确计数、迟到、截断、清理和 v3 证据 |
| `SL-P3-100` | review | `SL-P3-088`,`SL-P3-099` | examples 中性取消对照 | 同一受控 GET/Stop 夹具分开校验步骤与投递，覆盖正常、违规、缺证据，输出三组实测与分项行数 |
| `SL-P3-101` | review | `SL-P3-098`,`SL-P6-030` | test 验收作用域账本、Judge 占位接线、跨实例错误元数据与判定回归、Reporter v3 步骤告警展示、作者文档 | criterion 与关联 step 返回 false、吞错未恢复、未通过的 wait 或未完成检查均失败；吞错后仅同一检查（同一 reader 或 Agent provider 且期望相同）在失败后重试通过才可恢复并显式告警，并行检查不得互相恢复；隔离并发与迟到结果，跨包保留诊断和归因 |
| `SL-P3-102` | review | `SL-P3-096`,`SL-P3-101`,`SL-P5-090` | test 的 browser-effects、reply-assertion、index、surfaces/{contracts,browser,effects}、断言与验收作用域接线及两份专项测试；browser-playwright 的 v3 port、preset、session operations、对应测试与 tests/fakes.ts；四份 Skill、作者模板与速查表、review 清单及 skills-contract 测试；本行 | browserEffects 去重且不授权；expectReply 复用 assertObservation，双来源匹配、缺证与串轮反例、脱敏、吞错和同检查重试均受测；role 名称精确消歧与 locale/viewport 透传通过契约和 Chrome 夹具；模板类型检查、需求降级与证据归因契约、架构、SSOT、Swift、P1、站点构建及双审计通过 |
| `SL-P3-103` | review | `SL-P3-080`,`SL-P3-099` | test 包根、v3 runner、HTTP receiver、回归测试与指南，Reporter v3 surface 类型与校验 | README 导入对照实际包根；HTTP 先记账再异步应答，覆盖阻塞、取消、重定向、失败与封存后迟到；显式 service surface 在 web 分区登记本次尝试的本地取消作用域，用原 kernel 获取、清理、封存并发布，保留空 surface 拒绝和独立 effect 授权，无浏览器能力声明 |
| `SL-P3-110` | planned | `SL-P3-060`,`SL-P3-094` | 第三方 backend adapter、同 fixture 对照与 conformance | 首选评估 winapp；相同 Windows fixture、Case 语义和预期 verdict 不变；记录 capability、锁、deadline、operation outcome 与 cleanup 差距后再决定是否替代 direct UIA |

### P4：可安装 alpha

| ID | 状态 | 依赖 | 排他写入范围 | 产物与 DoD |
| --- | --- | --- | --- | --- |
| `SL-P4-005` | done | `SL-P2-060` | release plan/manifest、包依赖图、兼容/签名/扫描设计与验证器 | 分离允许 pending 的 plan 与只记录最终真实 bytes 的 manifest；严格 schema、独立版本、无环 digest/SBOM/provenance/签名证据图和 fail-closed recursive scan；不发布 |
| `SL-P4-010` | planned | `SL-P3-070`,`SL-P3-110`,`SL-P4-005` | package manifests、locks、native 制品脚本、release CI | 无 `file:` 发布依赖；按当前 release contract 生成恰好七个候选包和对应 host 制品，固定版本且 license/exports/bin/assets 完整；未达 live 的平台必须显式标注；最终字节递归扫描并绑定 digest |
| `SL-P4-020` | planned | `SL-P4-010` | clean packed-consumer project/script | 隐藏源码树，在仓库外用消费端自己的依赖安装候选；真实 Browser+Native Case 与 report/v3，不用 fake backend/仓库 tsc |
| `SL-P4-030` | planned | `SL-P4-020` | 第二消费者 adapter example、conformance、release notes | 独立应用只通过公开扩展点增加 adapter/probe，复用 approval/duplicate/unknown/cleanup 契约；不得修改共享 core |
| `SL-P4-025` | planned | `SL-P4-020`,`SL-P4-030` | registry staging/publish/post-install workflow | 验证 npm scope/身份/provenance；发布后安装精确版本，以 `npx --no-install sl-test <case/config>` 运行，不下载 latest |
| `SL-P4-040` | in_progress | `SL-P0-070`,`SL-P4-005` | release graph/version contract | 已保留“恰好七包”v1 schema、历史顺序和证据，并新增“恰好九包”v2；仍需增加 browser/service/Judge 可安装子集 profile，不能静默改旧快照 |
| `SL-P4-050` | planned | `SL-P4-040`,`SL-P5-070`,`SL-P6-050` | 新包 manifests、exports、license/third-party notices、候选 tgz | browser/service/Judge 所需闭包无 `file:`，MIT 与第三方许可证完整，bin/assets/optional provider 清单与最终字节一致 |
| `SL-P4-055` | done | `SL-P4-005` | `scripts/release/pack-npm-candidates.mjs`、`scripts/tests/release-contract/pack-npm-candidates.test.mjs`、脱敏字面量构建清洗、九包 `0.2.0-alpha.1` 版本与公开文档同步 | 在不破坏源码树 `private: true` / `file:../` 封闭 CI 的前提下，仓外生成无 `file:` 的九包 `0.2.0-alpha.1` 候选并通过 `validatePackageSet`、`validateLicenseEvidence` 与 `scanArtifact` 递归扫描，发布至 npm 并在空目录实测在线安装、13 个入口导入、`sl-test` CLI 与 `executeCase` 执行 |
| `SL-P4-060` | planned | `SL-P4-050` | 仓库外 consumer 与验证脚本 | 独立临时目录只安装 `.tgz`，运行真实 Browser+service+Judge Case 并生成 Reporter v3；文档明确 Fake/real provider 差异 |
| `SL-P4-070` | planned | `SL-P4-060` | registry staging/publish/post-install workflow | registry 发布与候选构建分离；发布后按精确版本安装并重跑，不用 tag/latest 或源码目录兜底 |

### P5：Agent 可调用测试服务

| ID | 状态 | 依赖 | 排他写入范围 | 产物与 DoD |
| --- | --- | --- | --- | --- |
| `SL-P5-010` | done | `SL-P0-070`,`SL-P0-071` | 新 `packages/service` contracts/catalog/tests | 定义带稳定 service `testId` 的 TestDefinition、WorkspaceProvider、Executor、RunResult、artifact 与 cancel 合同；TestDefinition 显式列 0..n 个 CaseSpec 引用、覆盖/排除、参数、runtime/effect；四类 ID 与执行状态/业务 outcome 分离 |
| `SL-P5-020` | done | `SL-P5-010` | service workspace provider/tests | 本地不可变 snapshot provider 返回 resolved revision、runtime/AUT metadata；失败不回退当前工作树；准备操作以 `operationId` 追踪；active/unconfirmed run 的 snapshot 不复用 |
| `SL-P5-030` | done | `SL-P5-010` | service command executor/tests | `shell:false` argv、cwd/env allowlist、有界 stdout/stderr、deadline/cancel、进程身份与 cleanup；未知/基础设施退出不得伪装产品失败，cleanup 永不确认时有界结束为 `unconfirmed/tainted` |
| `SL-P5-040` | done | `SL-P5-020`,`SL-P5-030` | service run store/artifact store/tests | dispatch 前持久化 `runId` 及 snapshot/`testId`/参数/可选 `taskId`，按调用方 `requestId` 幂等；响应丢失重试返回原 run；断线可重读；重启后恢复 owned process 或隔离为 interrupted+tainted，未确认 cleanup 不释放 workspace；cancel 有界终态化 |
| `SL-P5-050` | done | `SL-P5-040` | service MCP server/SDK adapter/tests | 使用正式 MCP SDK 暴露 prepare/status/catalog/run/get-result/get-artifact/cancel；结构化 schema、四类 ID、`requestId` 与 lifecycle 同 service，不拼 shell、不复制 runner；断开 MCP 不等于取消 |
| `SL-P5-060` | done | `SL-P5-040`,`SL-P3-094` | service SurfaceLoom v3 executor/tests | 通过公开 API 调用现有 v3 kernel，保留 Reporter v3、deadline、cleanup 与结构化 failure origin；只有明确 criterion/合法非通过 Judge 标签是业务失败，insufficient 与基础设施故障不能冒充产品 verdict；command 成功不能冒充其中所有 Case 通过 |
| `SL-P5-070` | done | `SL-P5-050`,`SL-P5-060` | 中性 provider/consumer conformance | 独立 consumer 执行 Node/CLI 与 v3 任务，验证 prepare→run→reconnect→artifact→cancel，并注入“已启动但响应丢失”、service crash+存活 child、cleanup 永不确认；不得重复执行或复用 tainted workspace；私有消费证据只作补充 |
| `SL-P5-080` | done | `SL-P5-050`,`SL-P5-060`,`SL-P3-088` | `packages/service/src/mcp/{stdio,index}.ts`、`packages/service/tests/mcp/stdio.test.ts`、`examples/reference-agent/mcp/**`、对应 tests 与能力/指南文档 | #41：`@surfaceloom/service/mcp` 新增有界帧缓冲（`1..16 MiB`，默认 `4 MiB`）与幂等 `close()` 的 `serveSurfaceLoomMcpStdio`，明确 `stdio` 无 HTTP `Host`/`Origin` 检查、信任边界为持有 `stdin`/`stdout` 的父进程；`examples/reference-agent/mcp/cli.mjs` 提供默认 `stdio`（`stdout` 严格零杂音）与 `--http` 回环启动入口，懒注册 11 个自清理浏览器 Case（排除 `cleanup-unconfirmed` 以保持长驻进程浏览器清理确定性），拒绝软链 `repositoryRoot` 与重叠 `stateDir`；既有 `TypeScript contracts` CI 以系统 Chrome 0 skip 经两种传输实跑其中 3 个审批用例（HTTP 跑 `deny` 与 `deny-but-execute` 含断连重连/制品与失败截图摘要核对，`stdio` 子进程跑 `approve`） |
| `SL-P5-090` | done | `SL-P5-080`,`SL-P4-055`,`SL-P3-096` | `skills/**`、`.{claude,cursor,codex}-plugin/**`、`scripts/check-architecture.sh`、`scripts/tests/skills-contract.test.mjs`、`scripts/ci/select-checks.mjs`、`scripts/tests/ci/select-checks.test.mjs` 与入口/指南文档 | 交付跨客户端官方 Agent Skills（`surfaceloom-author` 含 API 速查表与严格类型化 Playwright 审批模板、`surfaceloom-verify` 含 7 个 MCP 工具调用链、`ai-review.md` 首因阅读、`contentTrust: "untrusted"` 提示词注入护栏与禁止篡改 `CaseSpec` 规则）及 Claude Code / Cursor / Codex 插件清单；`check-architecture.sh` 覆盖 `skills/` 与插件清单；`skills-contract.test.mjs` 接入既有 `run-repository-contract-tests.mjs`，校验 YAML frontmatter、严格 JSON 清单、行数/无软链门禁、运行时导出真实性并对 `browser-approval-template.ts` 执行真实 `tsc --noEmit` 防漂移编译（含破坏性变异测试） |
| `SL-P5-100` | done | `SL-P5-090` | `packages/*`、`server.json`、release/CI contracts、插件与指南 | 九包 npm SEO 英文元数据（`description`/`keywords`/`homepage`/`bugs`）与英文入口；`0.2.0-alpha.2` 版本与内部 `peerDependencies` 同步；根 `server.json` 与 `@surfaceloom/service` `mcpName`（`io.github.LeonEvo1103/surfaceloom`）及可执行 `surfaceloom-mcp` CLI / `./cli` 导出（空目录默认服务、`--module` 工厂注入、`--repo` 单仓快照隔离、`stdio`/`--http` 信号清理与幂等 `close()`）；全量 TypeScript/repository contracts、站点构建、架构/SSOT/license/publication 门禁与 `registry.npmjs.org` 在线安装握手通过 |
| `SL-P5-110` | review | `SL-P5-090` | `skills/surfaceloom-review/**`、`.{claude,cursor,codex}-plugin/**`、`scripts/tests/{skills-contract,ci/select-checks}.test.mjs`、`README.md`、`docs/GETTING_STARTED.md` 与站点指南 | 新增独立 QA 审查技能 `surfaceloom-review`（双会话盲写、先盲写后对照、失败裁决权、一次性副本变异必败证明与防假绿清单），接入跨客户端插件清单与技能契约测试 |
| `SL-P5-120` | review | `SL-P5-100`,`SL-P5-070` | `packages/{service,browser-playwright}`、reference-agent quickstart、verify Skill、packed consumer 与发布契约 | 复用默认服务注册 v3 Case；doctor 预检 Git、软链、状态目录、目录项和授权；verify 经正式 MCP client 串行执行两个独立快照，验证响应丢失恢复、有界取消、失败证据与损坏检测；仓外候选包回归 |
| `SL-P5-130` | review | `SL-P5-090` | `skills/surfaceloom-audit/**`、`.{claude,cursor,codex}-plugin/**`、`scripts/tests/{skills-contract,ci/select-checks}.test.mjs`、`README.md`、`docs/GETTING_STARTED.md` 与站点指南 | 新增零依赖执行一致性审计技能 `surfaceloom-audit`（五类取消/审批/超时重试/断连/一次性去重边界检查、敌意维护者 GO/NO-GO 复审、目标仓库自带测试框架 FAIL-before/PASS-after 回归证明与升级至 `surfaceloom-author` 路径），同步插件清单、技能契约测试与 Caught in the Wild 实战案例墙 |

### P6：语义判断与 Agent 维护工作流

| ID | 状态 | 依赖 | 排他写入范围 | 产物与 DoD |
| --- | --- | --- | --- | --- |
| `SL-P6-010` | done | `SL-P0-070`,`SL-P0-071` | 新 `packages/llm-judge` contracts/fake/tests | 定义 rubric、允许标签、有界 multimodal evidence、当前 run evidence refs、observed facts/hypotheses、structured result、`insufficient` 与 provider failure；Fake provider 可重复，provider SDK 为可选依赖 |
| `SL-P6-020` | done | `SL-P6-010` | llm-judge provider adapter/tests | 基于成熟 SDK 的结构化输出、AbortSignal、deadline、401/429/5xx、token/latency metadata；未知标签 fail closed；真实 API 只做显式 smoke |
| `SL-P6-025` | done | `SL-P6-020` | llm-judge multi-profile router/tests | 同一环境 Key profile 可授权多个模型，同一模型可按显式 route 使用多个 profile；只对 retryable 429/5xx 有界切换，401、无效响应、证据不足、取消与 deadline 不切换；配置只保存环境变量名，返回非敏感路由尝试记录，并可适配现有 Case JudgeProvider 接口 |
| `SL-P6-026` | done | `SL-P6-025` | llm-judge registered provider route、Codex CLI example/tests/docs | 数据配置只按 ID 引用可信代码注册的通用 `JudgeProvider`；不新增品牌核心类型、不让 llm-judge 依赖 service；Codex 示例验证结构化输出、图片、deadline、owned direct-child exit 与临时目录清理，真实 Agent smoke 保持显式可选 |
| `SL-P6-030` | done | `SL-P6-010`,`SL-P3-055` | test/reporter Judge integration/tests | Case 显式声明 Judge criterion，结果进入 Reporter v3 evidence/correlation；确定性失败、insufficient 或 provider failure 不能被模型改绿，不创建 Reporter v4 |
| `SL-P6-040` | done | `SL-P0-070` | 新 `examples/login-testing` fixture/tests | 中性本地登录应用与邮箱：两个入口、全新/旧账号、测试模式验证码、可开关误分流故障、稳定 run/attempt identity；账号/邮箱/验证码按 attempt 隔离并可重置，连续两次与故障恢复后结果一致；不接真实模型/邮箱/公司页面 |
| `SL-P6-050` | planned | `SL-P5-050`,`SL-P5-060`,`SL-P6-020`,`SL-P6-030`,`SL-P6-040` | login Playwright Cases、MCP showcase、Reporter assertions | 真实 Playwright 覆盖正常/误分流/邮件缺失/Judge insufficient/API failure；Fake 默认、real opt-in；一条命令通过 MCP 生成可解释报告 |
| `SL-P6-060` | ready | `SL-P5-050`,`SL-P5-070` | `packages/service/src/planner/{contracts,tools}/**` 与 tests | Planner 只能 catalog/read/write patch/run/diff；外部 requirement/acceptance 为只读保护对象，CaseSpec 预期变化必须单独提出并经外部确认；patch 后冻结 revision并调用同一 service，返回 diff 与 `runId`；禁止 commit/push/merge |
| `SL-P6-070` | planned | `SL-P6-060` | `packages/service/src/planner/codex/**` 与 tests | 可配置 binary/version/model，限隔离工作区、预算、取消和工具白名单；fixture contract 必需，真实 Codex 只做显式 smoke |
| `SL-P6-080` | planned | `SL-P6-020`,`SL-P6-060` | `packages/service/src/planner/model-api/**` 与 tests | 使用同一 Planner tools 的结构化 tool loop，限制轮次/token/写入范围；无第二 runner，provider/预算错误结构化返回 |

### P7：失败证据与输入护栏

| ID | 状态 | 依赖 | 排他写入范围 | 产物与 DoD |
| --- | --- | --- | --- | --- |
| `SL-P7-010` | done | `SL-P3-055` | `packages/test/src/{errors,assertion,recorder,runtime-helpers}.ts`、`packages/test/src/report/v3/{evidence-title,materialize}.ts`、`packages/reporter/src/{error-presentation,render-html,render-markdown}.ts`、`packages/reporter/src/v3/render-{html,markdown}.ts` 与对应 tests | #27：observation 与有界断言失败把有界 expected/actual（单串 512 字符、合计 2,048 字符、4 KiB）写入既有可选 `error.expected/actual`；v2/v3 HTML 与 AI Markdown 显示期望、实际与失败验收项，渲染端超过 480 字符截断且不切断代理对；证据附件标题可区分，kernel 失败步骤标题可读而 step id 与错误类别不变；verdict、status、failure origin、exit code 与 report/v3 schema 不变 |
| `SL-P7-020` | done | `SL-P3-055`,`SL-P3-096` | `packages/test/src/{runner-v3,runner-v3-capture}.ts`、`packages/test/src/surfaces/{browser,browser-controller,contracts,final-capture}.ts`、`packages/test/src/judge/image-evidence.ts`、`packages/browser-playwright/src/{v3-port,session,session-artifacts,playwright-shapes}.ts` 与对应 tests | #28：v3 runner 在 Case 失败（或 policy 为 `always`）时，于关闭每个 browser surface 前截一张 viewport PNG；单次截图不超过 2 秒且不超过 cleanup 窗口的一半，不改变 Case status、error、failureOrigin 或 exit code；无法截图记为 `captureFailed`/`unsupported`，截图标 sensitive 并经共享 image evidence 校验；policy 为 off 时不调用；真实 headless Chrome 失败截图用例由 `SURFACELOOM_BROWSER_SMOKE=1` 开启，在设置了该变量的 Ubuntu CI 中实跑、0 skip，默认 `npm test` 下跳过 |
| `SL-P7-030` | done | `SL-P3-055`,`SL-P3-095` | `Sources/SurfaceLoomMacOS/Core/MacOSActionEvidence.swift`、`Sources/SurfaceLoomMacOS/Core/MacOSApplicationDriver+AccessibilityActions.swift`、`Tests/SurfaceLoomMacOSTests/MacOSActionEvidenceTests.swift` | #25：只有显式 `install` 记录器后才对 press/click/shortcut 记录前后窗口帧与语义 trace；无截图权限时动作照常执行且不调用截图后端；截图失败不替换动作原始错误，动作只执行一次；只在 failed/timeout 保留截图，只清理本记录器生成的文件且不覆盖已有文件；DoD 只覆盖记录器合同（注入 fake 截图后端），真实截图归 `SL-P7-040` |
| `SL-P7-040` | review | `SL-P7-030` | `Sources/SurfaceLoomMacOS/Core/{MacOSWindowCapturer,MacOSWindowCaptureResult,MacOSWindowSelection,MacOSScreenCaptureKitWindowCapturer,MacOSWindowCapture+ScreenCaptureKit,MacOSActionEvidence}.swift` 与对应 tests | #31：`captureBoundWindow(to:options:)` 只截绑定应用的一个窗口；Screen Recording 只读预检、从不请求，未授权时不触达 ScreenCaptureKit；有界、不覆盖已有文件、结果类型化；记录器改用同一 ScreenCaptureKit 路径并删除基于已废弃 `CGWindowListCreateImage` 的实现；fake 合同已通过。关闭还差：以 `SURFACELOOM_MACOS_CAPTURE_LIVE=1` 实跑 `MacOSWindowCaptureLiveSmokeTests` 两项（一项只在未授权时启用，一项要求已授权并截到自有 fixture 窗口，需分别在两种权限状态下运行）并记录系统版本、权限主体、目标 App 与结果 |
| `SL-P7-050` | review | `SL-P7-030` | `Sources/SurfaceLoomMacOS/Core/{MacOSSessionInputState,MacOSSyntheticInputGate,MacOSApplicationDriver,MacOSApplicationDriver+AccessibilityActions,DesktopAutomationError}.swift`、`Sources/SurfaceLoomMacOS/Components/MacOSComponent.swift`、`Sources/SurfaceLoomMacOS/Diagnostics/MacOSAutomationDoctor*.swift` 与对应 tests | #32：`clickCenter`、`pressShortcut` 与 `attachToRunningApplication` 先读 window server 会话，锁屏、不在 console、登录未完成或无法读取时抛 `sessionInputUnavailable`，不激活、不投递 CGEvent；激活后复查；纯 AX 动作不受影响；doctor 新增 `macos.sessionInput`；与记录器组合时前置拒绝不留证据、激活后拒绝记为失败动作；以注入 probe 的合同证明。关闭还差：真实锁屏或快速用户切换下的实跑记录，含系统版本与会话字典各键的实测值 |
| `SL-P7-060` | review | `SL-P2-020` | `native/windows-host/src/SurfaceLoom.WindowsHost/Automation/{WindowsIntegrityLevel,WindowsIntegrityLevelReader,IntegrityBoundaryDoctorCheck,IntegrityBoundaryGuard,WindowsHostDoctor,UiaSession.Lifecycle}.cs`、host README 与 contract tests | #26：doctor `windows.integrityBoundary` 以 `OpenProcessToken` + `GetTokenInformation(TokenIntegrityLevel)` 读取 host 令牌 RID 并分级（非 required）；`session.attach` 只在两侧都读到且目标 RID 更高时返回 `capability_unsupported`，任一侧不可读保持原行为；不提权、不复制令牌、不依赖 UIAccess。已有证据：`windows-2022` CI 在 `8cba0ea` 上 host contracts 73/73、0 skip（含完整性级别 5 项）；真实更高完整性目标的 attach 未端到端运行。关闭还差：按第 9 节在 Windows 交互式环境重跑不可跳过的 5 项 WPF/UIA live 并记录结果 |
| `SL-P7-070` | review | `SL-P2-020` | `native/windows-host/src/SurfaceLoom.WindowsHost/Automation/{UiaSession.Capture,WindowsWindowCapturer,WindowsWindowCaptureContracts,WindowsWindowCaptureNative,WindowsWindowLiveCapture,WindowsWindowPrinter,WindowsWindowSelection,WindowsPngFileStore}.cs`、contract tests、CI live 开关、host README 与 Windows 文档 | #29：C# 库级 `UiaSession.CaptureWindow` / `WindowsWindowCapturer.CaptureProcessWindow` 只截绑定进程的一个顶层窗口，以 `PrintWindow(PW_RENDERFULLCONTENT)` 画入内存 DIB，锁屏或 Secure Desktop 返回 `EnvironmentUnavailable`；有界、`CreateNew` 不覆盖、结果类型化并如实标出单色画面；不进入 NDJSON/native 1.0 协议或 `CapabilityCatalog`。已有证据：`windows-2022` CI 在 `8cba0ea` 上 host contracts 73/73、0 skip（含窗口截图 9 项，其中 1 项真实窗口，截的是测试进程自建窗口）。关闭还差：按第 9 节在 Windows 交互式环境重跑不可跳过的 5 项 WPF/UIA live 并记录结果 |

## 9. 并行施工规则

M1 的 `SL-P3-090/091/092/093/094` 与 M2 的 `SL-P3-087/088` 已完成。native 路径继续按既有依赖推进，
但不阻塞 browser-first 的 A1/A2。第一波只并行 `SL-P5-010`、`SL-P6-010`、`SL-P6-040`；三者分别
写 service、Judge 与中性示例，不修改共享 exports、lock、SSOT、Reporter schema 或根 CI。主集成人
统一处理新 package manifests/exports、根接线和全量回归。

第二波按依赖推进 workspace/command executor、provider adapter 与 Judge integration；MCP 必须等 run
lifecycle 固定后接入，Planner 必须等 MCP/consumer conformance 后接入。不能为了展示 AI 而越过 A1，
也不能要求现有消费方先把所有传统 Node/CLI 测试迁移成 `defineCaseV3`。

即使源码目录互斥，`core/dist`、package exports、locks、Reporter schema 和根 CI 仍共享。实现 Agent
只运行 scoped typecheck/test；主集成人串行运行全量构建、架构守卫和 SSOT 校验。修改
`packages/*/src/index.ts`、package manifest/lock、Package.swift、Reporter schema 或根 CI 必须指定
单一集成人。

Windows host/fixture/protocol 变更必须回归 C# host contracts 和不可跳过的 5 项 WPF/UIA live；新增
TypeScript live 由 `SL-P3-060` 单独证明。macOS contract、fixture build、真实 handshake 均不能替代
TCC 下的 live AX。Linux 交叉编译、fake 或 portable model 不能替代任一平台 live 证据。

## 10. 扩展与版本边界

首个 alpha 对已有包只承诺 product adapter、fixture provider、Agent observation/resource probe、完成
后的 report 消费接口和已有 TraceAdapter。新 service 开放 TestDefinition、WorkspaceProvider、Executor、
run/artifact store 与 MCP transport 扩展点；新 Judge 开放 provider adapter 与结构化判定合同；Planner
只开放有界工具合同。任意生命周期 hook、全局 service container、scheduler interception 和万能 AI
evaluator 暂不开放。

npm 包、native wire protocol、report schema、trace schema 和 component behavior/manifest 分别版本化。
ReleasePlan/ReleaseManifest v1 继续固定原七包及历史顺序；v2 显式固定当前九包和
`llm-judge → test → service` 构建拓扑。`SL-P4-040` 仍需补充可安装子集 profile，不能篡改旧快照或证据。consumer
可以只安装所需依赖闭包。平台支持必须标明 declared、
contract-tested、live-fixture-tested 或 target-app-tested；没有 live 证据只能写 contract-tested。

## 11. 验收记录

| taskId | sourceRevision | changedPaths | command / exitCode | platform | executed / skipped | evidencePath | remainingLimitations |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `SL-P0-001` | `0230973e9539838f9393509b7b32681fde4c2c1b` | `docs/FRAMEWORK_SSOT.md` | `git diff --check` / 0 | macOS | 1 document contract / 0 | `docs/FRAMEWORK_SSOT.md` | 账本自动检查器由 `SL-P0-020` 交付；规划能力均未计为实现。 |
| `SL-P0-020` | `aebb24c43af1c664f39bce9ab0b705c517a1d0c2` | `scripts/check-framework-ssot.mjs`、`scripts/lib/framework-ssot.mjs`、`scripts/tests/framework-ssot.test.mjs` | `node --test scripts/tests/framework-ssot.test.mjs && node scripts/check-framework-ssot.mjs` / 0 | macOS | 2 tests / 0 | `scripts/tests/framework-ssot.test.mjs` | 只验证账本结构，不调度任务，也不替代人工能力证据审查。 |
| `SL-P0-010` | `aebb24c32f3dec0e7b51c369656cd2d27430dabb` | `docs/framework/capabilities.md` | `node` 本地链接检查与 `git diff --check` / 0 | macOS | 75 links（65 unique targets）/ 0 | `docs/framework/capabilities.md` | 无 target-app 证据；browser live smoke 未执行；macOS/Windows 仍缺统一 TS native bridge 和中性 fixture live conformance。 |
| `SL-P0-030` | `dc1e6c67ae6d88e069f74efe1dc3091e120c7a1c` | `README.md`、`AGENTS.md`、`docs/ARCHITECTURE_V2.md` | `node scripts/check-framework-ssot.mjs && ./scripts/check-architecture.sh && git diff --check` / 0 | macOS | 2 contract checks / 0 | `README.md`、`AGENTS.md`、`docs/ARCHITECTURE_V2.md` | 只统一权威入口与事实措辞；未把 execution 规划计为实现。 |
| `SL-P0-040` | `c9a235e2eaef8b379c0fd7748deea14e2cc73360` | `README.md`、`docs/framework/capabilities.md` | `node scripts/check-framework-ssot.mjs && ./scripts/check-architecture.sh && git diff --check` / 0 | macOS | 2 document/architecture checks / 0 | `README.md`、`docs/framework/capabilities.md` | 明确 Windows 5/5 live 经 C# client、macOS `.app` 只到 artifact contract、TS native 仍无 process transport/live；未提升任何未验能力。 |
| `SL-P0-050` | `91df92f206ffac6ac295f1b1874ac1f2aa527a15` | `docs/FRAMEWORK_SSOT.md` | `node scripts/check-framework-ssot.mjs && node --test scripts/tests/framework-ssot.test.mjs && ./scripts/check-architecture.sh && git diff --check` / 0 | macOS / Node 22 | 58-task ledger + 2 validator tests + architecture / 0 | `docs/FRAMEWORK_SSOT.md`、`scripts/tests/framework-ssot.test.mjs` | 只收紧产品边界、里程碑和原子依赖；未把 M1–M3 规划写成已交付能力。 |
| `SL-P0-060` | `3534a731cc12fc7a96d9a6d11d1beae0c9f013b6` | `README.md`、`docs/framework/capabilities.md` | 本地 Markdown 链接检查 + `./scripts/check-architecture.sh && node scripts/check-framework-ssot.mjs && git diff --check` / 0 | macOS / Node 22 | 152 local links + architecture + 58-task ledger / 0 | `README.md`、`docs/framework/capabilities.md` | M1、macOS stdio host 和 Windows C#→UIA live 事实已同步；仍无 TS→native live、macOS TCC/AX live、target-app 证据或通用 multi-Case v3 CLI，sharding/watch 保持冻结。 |
| `SL-P0-070` | `d4eba3f0c5a7eba6eb98cd3254ee44aefa42d7c8` | `docs/FRAMEWORK_SSOT.md`、`AGENTS.md` | `node scripts/check-framework-ssot.mjs && node --test scripts/tests/framework-ssot.test.mjs && node --test scripts/tests/release-contract/*.test.mjs && ./scripts/check-architecture.sh && git diff --check` / 0 | macOS / Node 22 | 79-task ledger + 4 validator + 31 release contract + architecture / 0 | `docs/FRAMEWORK_SSOT.md`、`AGENTS.md` | 只冻结 service/Planner/Judge/open-source-first 路线与验收合同；不代表 P5/P6 实现、MCP、模型调用或登录示例已经交付。 |
| `SL-P0-071` | `d4eba3f0c5a7eba6eb98cd3254ee44aefa42d7c8` | `scripts/lib/framework-ssot.mjs`、`scripts/tests/framework-ssot.test.mjs` | `node --test scripts/tests/framework-ssot.test.mjs && node scripts/check-framework-ssot.mjs` / 0 | macOS / Node 22 | 4 tests + 79-task ledger / 0 | `scripts/tests/framework-ssot.test.mjs` | 识别任意数字 phase 并拒绝畸形/裸/残缺依赖与任务 ID；只验证账本结构，不调度任务，也不机器判断证据真实性或依赖是否适合开工。 |
| `SL-P5-010` | `29eb24f8c7da704ed48eedad2bc786e671b48f09` | `packages/service/**`、TypeScript/框架测试与 CI 接线 | `npm --prefix packages/service test && npm --prefix packages/service run typecheck && npm --prefix packages/service pack --dry-run && ./scripts/run-framework-p1-tests.sh` / 0 | macOS / Node 22 / Chrome | 19 service tests + 全量框架门禁 / 0 required skip | `packages/service/tests`、`scripts/run-framework-p1-tests.sh` | 交付 service 身份、TestDefinition/catalog 和执行边界合同；没有真实 workspace、进程 executor、run store、artifact store 或 MCP。 |
| `SL-P6-010` | `29eb24f8c7da704ed48eedad2bc786e671b48f09` | `packages/llm-judge/**`、TypeScript/框架测试与 CI 接线 | `npm --prefix packages/llm-judge test && npm --prefix packages/llm-judge run typecheck && npm --prefix packages/llm-judge pack --dry-run && ./scripts/run-framework-p1-tests.sh` / 0 | macOS / Node 22 / Chrome | 41 Judge tests + 全量框架门禁 / 0 required skip | `packages/llm-judge/tests`、`scripts/run-framework-p1-tests.sh` | 只有可重复 Fake 与 provider contract；没有真实模型 SDK、Reporter 接线或 API smoke，且不拥有确定性 verdict。 |
| `SL-P6-020` | `2126634a0afc1702437b30c2ec88f9db0d9f212a` | `packages/llm-judge/src/providers/**`、provider tests/README、optional peers 与 release license/SBOM evidence | `npm --prefix packages/llm-judge test && npm --prefix packages/llm-judge run typecheck && npm --prefix packages/llm-judge pack --dry-run && node --test scripts/tests/release-contract/*.test.mjs && ./scripts/run-framework-p1-tests.sh && ./scripts/run-swift-tests.sh && ./scripts/check-architecture.sh && node scripts/check-framework-ssot.mjs && git diff --check` / 0 | macOS / Node 22 / Chrome | 58 Judge + 37 release contracts + 2 仓外 packed consumer + 7 required live browser Cases + 18 login fixture + 78 Swift；另 1 次显式 OpenAI-compatible API smoke / 0 required skip | `packages/llm-judge/tests`、`packages/llm-judge/README.md`、`scripts/release/license-evidence.mjs` | OpenAI-compatible 只承诺 Responses API；Anthropic adapter 为协议合同测试，尚无真实 API smoke。真实 provider 不进默认 CI、token 不留存，Judge 仍不能覆盖确定性 verdict。 |
| `SL-P6-025` | `2fb5a5ab2c9e78c531ae0dd5144586b532efee35` | `packages/llm-judge/src/router*.ts`、router tests/README、capability matrix | `npm --prefix packages/llm-judge test && npm --prefix packages/llm-judge run typecheck && npm --prefix packages/llm-judge pack --dry-run && ./scripts/run-typescript-tests.sh && ./scripts/run-swift-tests.sh && ./scripts/check-architecture.sh && node scripts/check-framework-ssot.mjs && git diff --check` / 0 | macOS / Node 22 / Chrome | 67 Judge + 全量 TypeScript 门禁 + 78 Swift / 0 required skip | `packages/llm-judge/tests/router.test.ts`、`packages/llm-judge/README.md` | 429/503 切换、401/无效响应不切换与多 Key/模型矩阵使用本地协议服务器验证；未使用真实多 Key API。路由尝试记录由直接 `classify` 返回，现有 Case provider 适配只返回最终 Judge outcome。 |
| `SL-P6-026` | `dce70349996d937a8a194804c6e4c1d4c460233b` | `packages/llm-judge/{src/router*,examples,tests,README.md}`、capability matrix | `npm --prefix packages/llm-judge test && npm --prefix packages/llm-judge run typecheck && npm --prefix packages/llm-judge pack --dry-run && ./scripts/run-typescript-tests.sh && ./scripts/run-swift-tests.sh && ./scripts/check-architecture.sh && node scripts/check-framework-ssot.mjs && git diff --check` / 0 | macOS / Node 22 / Chrome | 72 Judge + 全量 TypeScript 门禁 + 107 repository contracts + 78 Swift / 0 required skip | `packages/llm-judge/tests/router.test.ts`、`packages/llm-judge/tests/codex-exec-example.test.ts`、`packages/llm-judge/examples/codex-exec-provider.ts` | Codex binding 是可复制示例而非包内品牌 API；fake CLI 证明 direct child 与临时目录清理，不证明任意后代 process-tree containment；未调用真实 Codex 或消耗模型 token。 |
| `SL-P6-040` | `29eb24f8c7da704ed48eedad2bc786e671b48f09` | `examples/login-testing/**`、框架测试与 CI 接线 | `npm --prefix examples/login-testing test && node --check examples/login-testing/src/*.mjs && ./scripts/run-framework-p1-tests.sh` / 0 | macOS / Node 22 / Chrome | 18 fixture tests + 全量框架门禁 / 0 required skip | `examples/login-testing/test`、`scripts/run-framework-p1-tests.sh` | 证明中性本地登录/邮箱状态机、attempt 隔离和故障恢复；没有 Playwright、Judge、MCP、Reporter 或真实外部资源。 |
| `SL-P5-020` | `14689246462809d5588b31e07e66e0e2972f4f05` | `packages/service/src/workspaces/**`、`packages/service/tests/workspaces/**` | `npm --prefix packages/service test && npm --prefix packages/service run typecheck && ./scripts/run-framework-p1-tests.sh` / 0 | macOS / Node 22 / Chrome | 20 workspace tests（70 service total）+ 全量框架门禁 / 0 required skip | `packages/service/tests/workspaces`、`scripts/run-framework-p1-tests.sh` | 证明本地 Git snapshot、identity/lease、只读 executable bit、symlink/TOCTOU 与 UUID collision fail closed；只有本机 provider，没有 remote checkout 或持久化 run ownership。 |
| `SL-P5-030` | `14689246462809d5588b31e07e66e0e2972f4f05` | `packages/service/src/executors/command/**`、`packages/service/tests/executors/command/**` | `npm --prefix packages/service test && npm --prefix packages/service run typecheck && ./scripts/run-framework-p1-tests.sh` / 0 | macOS / Node 22 / Chrome | 31 command tests（70 service total）+ 全量框架门禁 / 0 required skip | `packages/service/tests/executors/command`、`scripts/run-framework-p1-tests.sh` | registered argv、bounded output、deadline/cancel、tree/stdio cleanup 与 replay identity 已测；公开包尚无内建 OS process-tree controller，缺少 containment proof 时保守为 unconfirmed/tainted。 |
| `SL-P5-040` | `364e7d8aa442e246b14c615dfd23ee1ab26b3b46` | `packages/service/src/{persistent-service,run-lifecycle,stores}/**`、`packages/service/tests/{persistent-service,persistent-lifecycle,stores}/**` | `npm --prefix packages/service test && npm --prefix packages/service run typecheck && (cd packages/service && npm pack --dry-run) && ./scripts/run-framework-p1-tests.sh && node scripts/audit-publication.mjs` / 0 | macOS / Node 22 / Chrome | 17 persistence/lifecycle tests（93 service total）+ 7 required live browser Cases + 18 login fixture Cases / 0 required skip | `packages/service/tests/persistent-service.test.ts`、`packages/service/tests/persistent-lifecycle.test.ts`、`packages/service/tests/stores` | 单机单 service 进程；失败写入回滚索引，run store 超预算不破坏旧状态，同制品并发发布完整 bytes，cancel single-flight，workspace release 使用独立有界 signal。重启仍选择 interrupted+tainted 隔离；没有多进程 writer、数据库/对象存储或 v3 service executor。 |
| `SL-P5-050` | `364e7d8aa442e246b14c615dfd23ee1ab26b3b46` | `packages/service/src/agent-service.ts`、`packages/service/src/mcp/**`、`packages/service/src/parameter-normalization.ts`、`packages/service/tests/{agent-service,mcp}/**`、MCP SDK/NOTICE release evidence | `npm --prefix packages/service test && npm --prefix packages/service run typecheck && (cd packages/service && npm pack --dry-run) && node --test scripts/tests/release-contract/*.test.mjs && ./scripts/run-framework-p1-tests.sh && node scripts/audit-publication.mjs` / 0 | macOS / Node 22 / Chrome | 4 MCP/Agent service integration tests（93 service total）+ 37 release contracts + 7 required live browser Cases / 0 required skip | `packages/service/tests/mcp`、`packages/service/tests/agent-service.test.ts` | 正式 MCP SDK v2、loopback Streamable HTTP 与七个结构化工具已接通；official client 证明 reconnect、按 `requestId` 恢复、同请求只执行一次、artifact chunk、cancel 和 immutable Git snapshot 内真实 registered command。仅单 service 进程；prepare operation 不跨重启；无远程 auth、Planner 或 v3 service executor。 |
| `SL-P5-060` | `777fbb0a9bef55fc607c87ac9fabddbd324eb764` | `packages/service/src/executors/surfaceloom-v3/**`、service/MCP tests、`packages/test/src/{failure-origin,runner-v3*,judge/**}`、release graph | `npm --prefix packages/service run typecheck && npm --prefix packages/service test && npm --prefix packages/test test && node --test scripts/tests/release-contract/*.test.mjs && ./scripts/check-architecture.sh && git diff --check` / 0 | macOS / Node 22 | 101 service tests + 367 test package tests + 37 release contracts / 0 skip | `packages/service/tests/executors/surfaceloom-v3`、`packages/service/tests/mcp/v3.test.ts`、`packages/test/tests/failure-origin.test.ts` | 一个 service v3 定义精确映射一个已注册 Case；沿用公开 `runCaseV3`，不新增 runner。Reporter bundle、deadline/cancel、cleanup receipt 与结构化 failure origin 已接通；GPT-6 审计发现的未拥有目录误删和基础设施故障冒充业务失败已用反例关闭。尚无仓外 packed consumer、suite scheduler、Planner 或远程 auth。 |
| `SL-P5-070` | `f80632baef0955ba220c573fe6093c98e898524a` | `scripts/service-packed-consumer/**`、框架门禁接线 | `node scripts/service-packed-consumer/run.mjs && npm --prefix packages/service test && ./scripts/run-framework-p1-tests.sh && node scripts/audit-publication.mjs` / 0 | macOS / Node 22 / Chrome | 2 仓外 packed-consumer conformance + 101 service tests + 7 required live browser Cases + 18 login fixture Cases / 0 required skip | `scripts/service-packed-consumer/consumer`、`scripts/run-framework-p1-tests.sh` | 临时 consumer 位于仓库外，只加载安装后的 5 个候选 `.tgz`；覆盖 CLI/v3、正式 MCP client 重连/制品/取消、dispatch 后响应丢失、service crash+存活 child、cleanup unconfirmed、exactly-once 与 tainted workspace 拒绝复用。仍是候选包证据：当前必须一起安装内部闭包，`private`/`file:` 清理和 registry 安装属于 P4。生产 OS process-tree containment 仍由 embedding adapter 提供。 |
| `SL-P6-030` | `14689246462809d5588b31e07e66e0e2972f4f05` | `packages/test/src/judge/**`、`packages/reporter/src/v3/judge/**` 及对应 tests | `npm --prefix packages/llm-judge test && npm --prefix packages/reporter test && npm --prefix packages/test test && ./scripts/run-framework-p1-tests.sh` / 0 | macOS / Node 22 / Chrome | 41 Judge contract + 60 Reporter + 365 test package + 7 live browser Cases / 0 required skip | `packages/test/tests/judge`、`packages/reporter/tests/v3/judge`、`scripts/run-framework-p1-tests.sh` | 当前 attempt evidence、image budget、required retention 和 Reporter v3 correlation 已接通；没有真实模型 provider/API smoke，Judge 不拥有确定性 verdict。 |
| `SL-P1-020` | `cbd21b9d43e681e924015cda20095583f31f478e` | `examples/reference-agent/**` | `npm ci --ignore-scripts && npm test && git diff --check` / 0 | macOS / Node 22 | 11 tests / 0 | `examples/reference-agent/test` | 内存 effect；无真实 browser/model/外部服务；ledger 不对任意伪造快照提供密码学认证。 |
| `SL-P1-010` | `80f3302c09ab8967cc85a86e0abdbb4e55afc67f` | `packages/test/**` | `npm ci && npm run typecheck && npm test && npm pack --dry-run` / 0 | macOS / Node 22 | 24 tests / 0 | `packages/test/tests` | 无 CLI、deadline/强制取消、policy/effects、自动 observation 或真实 backend conformance；挂起的非合作 JavaScript 仍会等待。 |
| `SL-P1-030` | `f72a0d21849dc256973faa92410fdf32b38d8214` | `packages/test/src/assertion*`、`observation*`、`errors.ts` 与对应 tests/exports | `npm run typecheck && npm test && npm pack --dry-run` / 0 | macOS / Node 22 | 32 scoped tests（77 package total）/ 0 | `packages/test/tests/assertion*.test.ts`、`observation.test.ts` | reader/provider 的真实重读与 completeness 是信任契约；无强制取消，挂起 reader 仍会等待。 |
| `SL-P1-040` | `f72a0d21849dc256973faa92410fdf32b38d8214` | `packages/test/src/plan*`、`policy*`、`effects.ts` 与对应 tests/exports | `npm run typecheck && npm test && npm pack --dry-run` / 0 | macOS / Node 22 | 25 scoped tests（77 package total）/ 0 | `packages/test/tests/effects.test.ts`、`plan-preflight.test.ts`、`policy-dispatch.test.ts` | 尚未接入 executeCase；依赖 backend 如实声明 capability/effect，不是任意 JavaScript sandbox。 |
| `SL-P1-051` | `28cae810d8f8b40b06b783a12387b4e7461b742a` | `packages/test/src/deadline*` 与对应 tests | `npm run typecheck && npm test` / 0 | macOS / Node 22 | 23 scoped tests（160 package total）/ 0 | `packages/test/tests/deadline*.test.ts` | 只能合作取消异步任务；不能抢占同步 JavaScript 或 detached 工作；Node 20 API 兼容但实测为 Node 22。 |
| `SL-P1-052` | `28cae810d8f8b40b06b783a12387b4e7461b742a` | `packages/test/src/resources*` 与对应 tests | `npm run typecheck && npm test` / 0 | macOS / Node 22 | 32 scoped tests（160 package total）/ 0 | `packages/test/tests/resources*.test.ts` | cleanup 超时只证明回执未确认；同步阻塞与恶意 Promise species 仍需隔离层兜底。 |
| `SL-P1-053` | `28cae810d8f8b40b06b783a12387b4e7461b742a` | `packages/test/src/worker*` 与对应 tests | `npm run typecheck && npm test` / 0 | macOS / Node 22 | 28 scoped tests（160 package total）/ 0 | `packages/test/tests/worker*.test.ts` | 现有 Case 闭包不自动迁入 Worker；Node 入口只管理调用方 owned Worker，不能证明 detached/external effects 已回滚。 |
| `SL-P1-050` | `5aaa8a1e3800b0b5d1d5353dee90f58d20575b87` | `packages/test/src/contracts.ts`、`execute.ts`、`execution-*`、resources contract/tests、exports 与 README | `npm run typecheck && npm test && npm pack --dry-run && git diff --check` / 0 | macOS / Node 22 | 12 scoped integration tests（173 package total）/ 0 | `packages/test/tests/execution-lifecycle.test.ts`、`execution-dispatch.test.ts` | in-process 同步阻塞与 detached JavaScript 不可强停；timeout 只结束等待并保守标记 unconfirmed/tainted；Node Worker 强制终止不证明外部副作用已回滚。 |
| `SL-P1-060` | `2f89ea71e981a67c9ac8e0afff529cd77fd89da5` | `examples/reference-agent/adapter/**`、`cases/**`、`tests/e2e/**` 与使用说明 | `npm test && npm run test:e2e` / 0 | macOS / Node 22 / Chrome | 11 fixture tests + 4 live browser E2E / 0 | `examples/reference-agent/tests/e2e/approval.e2e.test.mjs` | live 证据限受控 browser fixture；无真实模型、native surface 或外部 effect。 |
| `SL-P1-070` | `2f89ea71e981a67c9ac8e0afff529cd77fd89da5` | `packages/test/src/cli/**`、`src/report/**`、对应 tests、exports/bin/manifest | `npm run typecheck && npm test && npm pack --dry-run` / 0 | macOS / Node 22 | 13 scoped CLI/report tests（186 package total）/ 0 | `packages/test/tests/cli/**`、`packages/test/tests/report/**` | 顺序执行；无 worker pool、sharding、watch、插件加载或未编译 TypeScript Case loader。 |
| `SL-P1-080` | `2f89ea71e981a67c9ac8e0afff529cd77fd89da5` | `scripts/run-framework-p1-tests.sh`、CI、README 与共享接线 | `./scripts/run-framework-p1-tests.sh && ./scripts/check-architecture.sh && node scripts/check-license-contract.mjs` / 0 | macOS / Node 22 / Chrome | 6 package suites + 68 repository contracts + 11 fixture tests + 4 required live E2E / 3 optional browser smoke skips，required E2E 0 skip | `scripts/run-framework-p1-tests.sh`、`.github/workflows/ci.yml` | P1 只交付 browser 纵向切片；native parity、强隔离通用 Case、并行 runner 和 report/v3 留在后续阶段。 |
| `SL-P2-010` | `2ebc6ccae2ce97e373f09d8abb2c97e9c5755a1a` | `packages/native/**`、TS 根测试/CI 接线 | `npm run typecheck && npm test && npm pack --dry-run` / 0 | macOS / Node 22 | 26 protocol tests / 0；45 packed files | `packages/native/tests`、`packages/native/vectors/v1` | 只有共享 wire contract；尚无 TS transport、已迁移 host 或真实 native conformance。Windows 0.2 明确不是共享协议别名。 |
| `SL-P2-020` | `7d79157c9bc2e582d79950ab68b97542243868f4` | `native/windows-host/**` | `dotnet build SurfaceLoom.WindowsHost.sln -c Release && dotnet run --project tests/SurfaceLoom.WindowsHost.ContractTests -c Release` / 0 | Windows 11 / .NET 8 | 52 host contract cases / 0；Release build 0 warnings/errors | `native/windows-host/tests/SurfaceLoom.WindowsHost.ContractTests` | legacy 0.2 与 1.0 严格隔离；contract executable 验证协议和 dispatcher，但真实 UIA/lifecycle 由 `SL-P2-050` 单独证明。 |
| `SL-P2-030` | `8db8418` | `packages/native/src/client/**`、`tests/client/**`、export/README | `npm test && npm run typecheck && npm pack --dry-run && git diff --check` / 0 | macOS / Node 22 | 30 client tests（56 package total）/ 0；69 packed files | `packages/native/tests/client` | transport-neutral fake contract；未提供 host process transport，不宣称真实 native conformance。连接生命周期内 request/operation/tombstone 账本按协议不淘汰。 |
| `SL-P2-040` | `8d047c7` | `native/windows-fixture/**` | Node tests + Docker WPF Release build + portable .NET model run + `git diff --check` / 0 | macOS + Linux ARM64 container targeting Windows | 8 Node tests + 16 model checks，WPF build 0 warnings/errors / 0 | `native/windows-fixture/tests`、`fixture-contract.v1.json` | 证明源码、XAML 与 portable model；没有在 Windows 启动 GUI、查询 UIA pattern 或验证 process exit，live 责任仍属于 `SL-P2-050`。 |
| `SL-P2-050` | `7d79157c9bc2e582d79950ab68b97542243868f4` | `native/windows-host/**`、`native/windows-fixture/**` | `native/windows-fixture/scripts/live-conformance.ps1` / 0 | Windows 11 interactive session / .NET 8 | 5 live WPF/UIA/lifecycle cases / 0 | `native/windows-fixture/artifacts/windows-live-conformance.json`（runner-local） | 证明真实 UIA invoke/value/strict ambiguity/transient recovery/owned process exit；报告来自与该 revision 内容一致的远端工作树，未另行从 commit archive 重跑，生成制品不作为静态仓库文件提交。 |
| `SL-P2-060` | `714d790` | `packages/native/src/client/**`、framing/vectors/tests、`native/windows-host/**` | `npm --prefix packages/native run typecheck && npm --prefix packages/native test`；Windows `dotnet run --project tests/SurfaceLoom.WindowsHost.ContractTests -c Release`；`native/windows-fixture/scripts/live-conformance.ps1` / 0 | macOS / Node 22；Windows 11 / .NET 8 | 63 TS contract tests + 58 C# host contract cases + 5 live UIA regressions / 0 | `packages/native/tests`、`packages/native/vectors/v1`、`native/windows-host/tests/SurfaceLoom.WindowsHost.ContractTests`、Windows runner-local live JSON | TS/C# 已共享严格 duplicate-key/UTF-8/EOF/frame/close 契约；5/5 live 仍经 C# client/UIA，不证明 Node process transport；Swift codec 留给 `SL-P3-010`。 |
| `SL-P2-070` | `9a0171386834c5b906d3d6a424641e35697ed85c` | `packages/native/src/node-transport/**`、`packages/native/tests/node-transport/**`、child fixture、公共 export | `npm --prefix packages/native run typecheck && npm --prefix packages/native test` / 0；专项 8 路并发 40 轮 / 0 | macOS / Node 22 | 97 package tests（28 process-transport scoped）+ 80 并发边界执行 / 0 | `packages/native/tests/node-transport` | 真实 child/stdio contract 已证明；未在 Windows/Linux 重跑，不证明 native target 或后代进程清理，也不替代 TS→UIA/AX live。 |
| `SL-P3-020` | `b4d53d6` | `native/macos-fixture/**` | `./scripts/verify.sh && git diff --check` / 0 | macOS / Swift 6 / Node 22 | 8 Swift model tests + 10 Node parity/static tests + AppKit Release build / 0 | `native/macos-fixture/Tests`、`fixture-contract.v1.json` | 未启动 GUI、未请求 TCC、未执行 live AX；只证明模型、源码、Windows 行为 parity 与可构建性。 |
| `SL-P3-005` | `c9a235e2eaef8b379c0fd7748deea14e2cc73360` | `native/macos-fixture/AppBundle/**`、`scripts/build-app.sh`、artifact tests/docs | `./native/macos-fixture/scripts/verify.sh` / 0 | macOS / Swift 6 / Node 22 | 8 Swift model + 13 Node model/parity/artifact tests / 0 | `native/macos-fixture/Tests/app-bundle-contract.test.mjs` | 证明 `.app` bundle identity、Info.plist、Mach-O minimum OS、可重复及空格路径构建；没有启动 GUI、安装应用、请求 TCC 或执行 live AX。 |
| `SL-P3-040` | `2ebc6ccae2ce97e373f09d8abb2c97e9c5755a1a` | `packages/reporter/src/v3/**`、`tests/v3/**`、公开 export | `npm run typecheck && npm test && npm pack --dry-run` / 0 | macOS / Node 22 | 18 v3 tests（54 reporter total）/ 0；111 packed files | `packages/reporter/tests/v3` | CLI 仍输出 report/v2；v3 需要 runner 提供真实 host/surface/attempt/executionPlatforms，不自动伪造。 |
| `SL-P3-050` | `2dad348` | Core evidence context、agent-loop correlation、exports/peer/外部消费脚本 | Core/agent-loop test+typecheck+pack，external adapter，`git diff --check` / 0 | macOS / Node 22 | 10 Core evidence tests（53 total）+ 10 correlation tests（30 agent-loop total）/ 0；63/87 packed files | `packages/core/tests/evidence-context.test.ts`、`packages/agent-loop/tests/correlation` | 只接受显式 binding，不自动从时间/相邻事件/correlationId 猜因果；尚未物化为 report/v3 artifact，不能修改 authoritative verdict。 |
| `SL-P3-085` | `c9a235e2eaef8b379c0fd7748deea14e2cc73360` | `packages/test/src/agent-observation.ts`、公共 exports、对应 tests | `npm --prefix packages/test run typecheck && npm --prefix packages/test test` / 0 | macOS / Node 22 | 7 scoped Agent assertion tests（193 package total）/ 0 | `packages/test/tests/agent-observation.test.ts` | provider/ledger 的真实性仍是 adapter 信任边界；exactly-once 与 zero-effect 只在匹配的完成 barrier 后成立，不能从 unknown/truncated/read-failed 推断。 |
| `SL-P3-075` | `ee9d4b8` | `packages/test/src/project*`、`src/cli/**`、interactive-session implementation/tests、公共 exports | `npm --prefix packages/test run typecheck && npm --prefix packages/test test` / 0 | macOS / Node 22 | 234 package tests / 0 | `packages/test/tests/project*.test.ts`、`packages/test/tests/cli/**`、`packages/test/tests/interactive-session*.test.ts` | 配置文件本身使用 JavaScript；TypeScript Case 需要消费方提供 runtime；CommonJS 配置为显式异步 Promise；输出路径预检仍有静态检查固有 TOCTOU；仓库外 packed consumer 留给 P4。 |
| `SL-P3-025` | `9a0171386834c5b906d3d6a424641e35697ed85c` | Core per-call invocation、native DesktopSession、test native binding、公共 exports 与 tests | Core/native/test `typecheck` + full package tests；两个 strict type fixtures；`git diff --check` / 0 | macOS / Node 22 | Core 59 + native 97 + test 265 package tests / 0 | `packages/core/tests/per-invocation-cancellation.test.ts`、`packages/native/tests/desktop-session`、`packages/test/tests/native-binding` | typed contract、Windows v1 mapping、late acquisition 与 identity-bound cleanup 已证明；P3-030/060/065 的平台 binding 和 live UI 尚未实现。 |
| `SL-P3-031` | `9293f825bd88c6658596ec97f2c8ea7128441841` | `packages/native/src/windows/**`、Windows scripted-host/packed-consumer tests、test native binding/call-context seam、release graph contract | `npm --prefix packages/native test && npm --prefix packages/native run typecheck && npm --prefix packages/test test && npm --prefix packages/test run typecheck && ./scripts/run-framework-p1-tests.sh && ./scripts/check-architecture.sh && node scripts/check-framework-ssot.mjs && git diff --check` / 0 | macOS / Node 22 | native 138 + test 338 package tests；scripted Windows v1 host/v3 runner 21 scoped tests / 0 | `packages/native/tests/windows/**`、`packages/native/tests/fixtures/windows-v1-scripted-host.mjs`、`packages/test/tests/native-binding/native-binding.test.ts`、`packages/test/tests/p3-080-surfaces-lifecycle.test.ts` | 已证明 Node process→Windows v1 codec→typed DesktopSession→真实 `runCaseV3` 的 contract 闭环，以及 ownership、deadline、unknown/no-retry 与 cleanup receipt；当前 child 是脚本 host，未证明真实 Windows host/WPF/UIA，live 责任仍属于 `SL-P3-060`；`waitForWindow:false` 明确拒绝。 |
| `SL-P3-010` | `96098ced6131d632ffdb473a38caca533411e0d6` | `Sources/SurfaceLoomNativeProtocol/**`、`Sources/SurfaceLoomMacOSHost/**`、stdio executable、Swift tests、共享 vectors | `./scripts/run-swift-tests.sh --skip-architecture && swift build --product surfaceloom-macos-host && ./scripts/check-architecture.sh`；真实 handshake pipe / 0；Windows contract + live 回归 / 0 | macOS / Swift 6；Windows 11 / .NET 8 | Swift 78 tests / 0；Windows host 59 cases + WPF/UIA 5 live cases / 0 | `Tests/SurfaceLoomNativeProtocolTests`、`Tests/SurfaceLoomMacOSHostTests`、`packages/native/vectors/v1`、Windows runner-local live JSON | 证明严格 framing、真实 stdio host、跨语言 vectors 与 host handshake；Windows live 仍经 C#，macOS 未做 TCC/AX live，不能替代 `SL-P3-060/065`。 |
| `SL-P3-015` | `96098ced6131d632ffdb473a38caca533411e0d6` | `Sources/SurfaceLoomMacOSHost/**`、lifecycle/AX adapter 与对抗 tests | `./scripts/run-swift-tests.sh --skip-architecture && ./scripts/check-architecture.sh && git diff --check` / 0 | macOS / Swift 6 | 39 host-scoped regressions；78 Swift total / 0 | `Tests/SurfaceLoomMacOSHostTests/MacOSNativeBackend*Tests.swift`、`NativeHost*Tests.swift` | ownership、迟到 launch、cleanup single-flight、SIGPIPE/EPIPE、terminal-write cancel、AX per-handle deadline 已通过 contract；未做 TCC/真实目标 App live，非合作目标进程不能被协议凭空证明停止。 |
| `SL-P3-055` | `40ae0e654543e0fe6ab99e77ad19a73e86d1347a` | `packages/test/src/evidence/**`、`src/report/v3/**`、`runner-v3*`、Reporter required-artifact 写入与 tests | test/reporter `npm test` + `npm run typecheck`；`git diff --check` / 0 | macOS / Node 22 | test 321 + reporter 57 / 0 | `packages/test/tests/p3-055*`、`packages/reporter/tests/v3/p3-055-required-artifact.test.ts` | authoritative identity、required artifact digest/size、hostile getter/Proxy 零执行与 failure-no-complete 已证明；路径 claim 仅同一 JS 模块实例进程内，不是跨进程/worker/物理别名锁。 |
| `SL-P3-080` | `40ae0e654543e0fe6ab99e77ad19a73e86d1347a` | `packages/test/src/definition-v3.ts`、`runner-v3*`、`surfaces/**`、公共 facade 与 tests | `npm --prefix packages/test test && npm --prefix packages/test run typecheck` / 0 | macOS / Node 22 | 321 package tests / 0 | `packages/test/tests/p3-080*`、`p3-055-p3-080-runner-v3*.test.ts` | 显式 `defineCaseV3/runCaseV3` author facade 与 browser/native surface contract 已完成；v3 配置 CLI、真实 backend/live、P3-086/P3-070 尚未完成。 |
| `SL-P3-090` | `91df92f206ffac6ac295f1b1874ac1f2aa527a15` | `packages/test/src/agent-author.ts`、Agent assertion/runtime guards、公共 exports 与 public-entry tests | `npm --prefix packages/test test && npm --prefix packages/test run typecheck && ./scripts/run-typescript-tests.sh && ./scripts/check-architecture.sh && npm pack --dry-run --json` / 0 | macOS / Node 22 | 328 package tests + 14 scoped public/Agent tests / 0；379 packed files | `packages/test/tests/agent-author.test.ts`、`agent-observation.test.ts`、`p3-090-public-entry.test.ts`、public consumer type fixture | 高层 facade 只绑定现有 assertion；exactly-once 仍限精确 callId，业务 effect 需独立 probe；self-reference 证明包根出口，不等于 P4 仓库外安装。 |
| `SL-P3-091` | `20a2ac9c42660253f6de08cdf0f4c782bf3f251b` | `packages/browser-playwright/**`、TypeScript 根构建顺序与 release peer metadata contract | `npm --prefix packages/browser-playwright run test:local && ./scripts/run-framework-p1-tests.sh && git diff --check` / 0 | macOS / Node 22 / Chrome | 64 browser package tests（含 2 条 v3 live）+ 99 repository contracts / 0 | `packages/browser-playwright/tests/v3-*.test.ts`、`scripts/tests/release-contract/plan.test.mjs` | live lane 使用本机 system Chrome；v3 子入口需匹配版本的 `@surfaceloom/test`，legacy 根入口不需要；失败或挂起 cleanup 只报告 unconfirmed，不伪造 released。 |
| `SL-P3-092` | `20a2ac9c42660253f6de08cdf0f4c782bf3f251b` | `examples/reference-agent/**`、`scripts/run-framework-p1-tests.sh`、CI lock cache | `./scripts/run-framework-p1-tests.sh` / 0 | macOS / Node 22 / Chrome | 15 reference unit tests + 4 required live browser E2E / 0 | `examples/reference-agent/test`、`examples/reference-agent/tests/e2e` | 证明受控浏览器 fixture 的 approval、exact call、完整 barrier 与 local probe；无真实模型、native surface 或外部 effect。 |
| `SL-P3-093` | `20a2ac9c42660253f6de08cdf0f4c782bf3f251b` | `packages/test/src/project*`、`src/loader*`、`src/cli/**` 与 public type/CLI tests | `npm --prefix packages/test test && npm --prefix packages/test run typecheck && ./scripts/run-framework-p1-tests.sh` / 0 | macOS / Node 22 | 336 test package tests + hostile Promise/public v2 type regressions / 0 | `packages/test/tests/cli/v3-project.test.ts`、`packages/test/tests/fixtures/p3-093-v2-loader.type-fixture.ts` | 当前 v3 CLI 每次要求精确选择一个 Case；多 Case 编排、聚合 v3 bundle 与一键 M1 入口属于 `SL-P3-094`。跨 realm Promise、Promise subclass 与 Proxy 配置按 fail-closed 拒绝。 |
| `SL-P3-094` | `38eee9ade11205694ae3db1d9a5e0b70ca8feb05` | `examples/reference-agent/showcase/**`、showcase unit/live E2E、README 与 package scripts | `npm --prefix examples/reference-agent test && npm --prefix examples/reference-agent run test:showcase:live && npm --prefix examples/reference-agent run test:e2e && ./scripts/run-framework-p1-tests.sh` / 0 | macOS / Node 22 / Chrome | 25 unit/contract tests + 1 dedicated live showcase + 5 full E2E / 0 | `examples/reference-agent/test/showcase-*.test.mjs`、`examples/reference-agent/tests/e2e/showcase.e2e.test.mjs` | 固定 M1 四 Case 串行 showcase，聚合本次同进程可信 `runCaseV3` 结果；业务矩阵诚实保持 2 绿 2 红/exit 1，基础设施或清理失败 exit 2 且不发布 final complete。无真实模型、native surface 或外部 effect；不把同信任域 Case 作者视为恶意输入。 |
| `SL-P3-087` | `ff9e0fd089cb0702c6ed07376f46c645ee5463d9` | `examples/reference-agent/src/{checkpoints,executor,engine,server,page}.mjs`、browser adapter 状态兼容、README 与异步/页面竞态 tests | `npm --prefix examples/reference-agent test && npm --prefix examples/reference-agent run test:e2e && ./scripts/run-framework-p1-tests.sh && ./scripts/check-architecture.sh && node scripts/check-framework-ssot.mjs && git diff --check` / 0 | macOS arm64 / Node 22 / Chrome | 40 unit/contract tests + 5 required live E2E + GPT-6 17 组独立内存/HTTP 探针 / 0 | `examples/reference-agent/test/async-executor.test.mjs`、`test/page-race.test.mjs`、`tests/e2e/**` | 证明受控进程内 local effect 的确定性 checkpoint、提交边界、stop 三态、settle、ledger barrier、close 和 UI generation；`emergency` 仅合作取消，不证明线程/进程强停或回滚。完整故障报告矩阵、native effect、真实模型与 mixed-surface 仍属于 `SL-P3-088/089/070`。 |
| `SL-P3-088` | `65adf1865ba02870e706cd394a1dd853ae8e7a87` | `examples/reference-agent/fault-matrix/**`、8 个中文 CaseSpec、browser adapter/engine fault seam、共享 v3 browser options、unit/live report assertions | `npm --prefix examples/reference-agent test && node --test examples/reference-agent/tests/e2e/fault-matrix.e2e.test.mjs && npm --prefix examples/reference-agent run test:e2e && ./scripts/run-framework-p1-tests.sh && ./scripts/check-architecture.sh && node scripts/check-framework-ssot.mjs && git diff --check` / 0 | macOS arm64 / Node 22 / Chrome | 45 unit/contract tests + 2 fault-matrix live tests（8 real Cases + cleanup rejection probe）+ 7 full E2E / 0 | `examples/reference-agent/test/p3-088-fault-matrix.test.mjs`、`tests/e2e/fault-matrix.e2e.test.mjs`、`fault-matrix/specs/**` | 真实 Playwright v3 故障矩阵固定 2 绿 6 红，覆盖跨 callId 业务重复、ledger missing/truncated、stop 三态与 cleanup unconfirmed；预期红不能掩盖额外基础设施故障。effect 仍是受控进程内 local resource；native effect、真实模型、外部服务与 mixed-surface 属于后续任务。 |
| `SL-P4-005` | `20a2ac9c42660253f6de08cdf0f4c782bf3f251b` | `scripts/release/package-graph.mjs`、`scripts/tests/release-contract/plan.test.mjs` | `node --test scripts/tests/release-contract/*.test.mjs && node scripts/run-repository-contract-tests.mjs` / 0 | macOS / Node 22 | 31 release contract tests + 99 repository contracts / 0 | `scripts/tests/release-contract/plan.test.mjs` | optional peer metadata 已进入严格快照、拓扑和版本门禁；仍不 build、sign、生成 SBOM、上传或发布。 |
| `SL-P4-005` | `9a0171386834c5b906d3d6a424641e35697ed85c` | `docs/release/**`、`scripts/release/**`、`scripts/tests/release-contract/**` | `node --test scripts/tests/release-contract/*.test.mjs` + 全模块 `node --check` + schema parse + `git diff --check` / 0 | macOS / Node 22 | 29 adversarial contract tests / 0 | `scripts/tests/release-contract`、`docs/release` | 只交付 plan/final-manifest 与 fail-closed 验证器；不 build、sign、notarize、staple、生成 SBOM、上传或发布；外部上传 TOCTOU 仍需不可变 byte handle/上传点重验。 |
| `SL-P3-095` | `f7997036f1c16b911bfb21af4e8cae6a60825529` | `packages/test/src/runtime-helpers*`、对应 tests/README | `./scripts/run-typescript-tests.sh` + 独立早取消反例 / 0 | macOS 26.4.1 / Node 22.22.2 | test package 381/381，含 14 项 helper 回归 / 0 | `runtime-observation-helpers.test.ts`、`runtime-diagnostic-helper.test.ts` | 复用现有 deadline/observation；修复取消残留 poll timer 与伪造耗时。未确认 callback 停止仍为 unconfirmed，diagnostic 不发布制品、不充当 verdict。 |
| `SL-P3-096` | `f7997036f1c16b911bfb21af4e8cae6a60825529` | `packages/browser-playwright` preset、screenshot、packed consumers | `./scripts/run-typescript-tests.sh` + `SURFACELOOM_BROWSER_SMOKE=1 node node_modules/tsx/dist/cli.mjs --test --test-concurrency=1 tests/local-features.test.ts tests/local-smoke.test.ts tests/v3-live.test.ts` / 0 | macOS 26.4.1 / Chrome 153.0.8010.53 / owned headless | 66 browser contracts + 5 real browser tests，旧包根与 v3 packed consumer / 0 | `v3-run-options.test.ts`、`v3-live.test.ts`、`scripts/packed-consumer-v3.*` | 预设只组装现有内核，授权独立显式注入；截图正数预算下传 Playwright，零预算不提交。真实 Case 使用本地 fixture，owned cleanup 确认；无 v3 自动截图或产品验证声明。 |
| `SL-P3-097` | `f7997036f1c16b911bfb21af4e8cae6a60825529` | `docs/RUNTIME_HELPERS.md`、公开 file/HTTP recipe 与 tests | `npm --prefix examples/reference-agent test` + `npm --prefix examples/reference-agent run test:e2e` + `./scripts/run-swift-tests.sh` + architecture/SSOT/publication / 0 | macOS 26.4.1 / Node 22.22.2 / Chrome 153 | 49 example tests（含 4 recipe）+ 7 real E2E + 78 Swift / 0 | `examples/reference-agent/test/runtime-helpers.test.mjs`、`tests/e2e` | 主集成人全量复验：TypeScript 1022 pass/5 显式 live skip，另行串行 5/5 browser live；源代码公开审计无发现。两种只读来源共用 API，文件/服务真实清理；不接外部服务、不运行真实模型。 |
| `SL-P7-010` | `457e6fbf7a5d1fb718548ccbb22100351ad39703` | `packages/test/src/{errors,assertion,recorder,runtime-helpers}.ts`、`packages/test/src/report/v3/**`、`packages/reporter/src/{error-presentation,render-html,render-markdown}.ts`、`packages/reporter/src/v3/render-*.ts`、对应 tests 与 fault-matrix E2E 步骤筛选 | 主线 `8cba0ea` CI：Ubuntu `./scripts/run-framework-p1-tests.sh`、Windows `./scripts/run-typescript-tests.sh` / 0；合入前 `23ad6a5` 本地整串回归 / 0 | ubuntu-26.04 / Node 20.20.2 / Chrome 157.0.8103.78；windows-2022 / Node 20.20.2；macOS 26.5 / Node 22.23.1 | Ubuntu：test 403/403、reporter 65/65（含本任务新增 test 8 项、reporter 5 项）、reference-agent E2E 7 / 0 skip；Windows TypeScript 0 失败 | `packages/test/tests/report-failure-readability.test.ts`、`packages/test/tests/report/evidence-title.test.ts`、`packages/reporter/tests/error-readability.test.ts`、`packages/reporter/tests/v3/error-readability.test.ts` | 只有经 observation 断言或有界 observation 辅助挂接的错误带 expected/actual，其余错误缺失时不推断；渲染端截断只影响展示，report.json 保留生产端已限长的值。只有合同测试，真实浏览器 E2E 未断言报告中的期望/实际文本。 |
| `SL-P7-020` | `dc2dbd54a2fe72f36e07c7c4b114fee59bf941f6` | `packages/test/src/{runner-v3,runner-v3-capture}.ts`、`packages/test/src/surfaces/**`、`packages/test/src/judge/image-evidence.ts`、`packages/browser-playwright/src/{v3-port,session,session-artifacts,playwright-shapes}.ts` 与对应 tests | 主线 `8cba0ea` CI：Ubuntu `./scripts/run-framework-p1-tests.sh`（`SURFACELOOM_BROWSER_SMOKE=1`）、Windows `./scripts/run-typescript-tests.sh` / 0；合入前 `23ad6a5` 本地整串回归 / 0 | ubuntu-26.04 / Node 20.20.2 / Chrome 157.0.8103.78；windows-2022 / Node 20.20.2；macOS 26.5 / Node 22.23.1 / Chrome 158.0.8127.88 | Ubuntu：browser-playwright 76/76（含本任务新增 4 项 contract 与 1 项真实 headless Chrome 失败截图）、test 403/403（含新增 14 项）/ 0 skip；Windows browser-playwright 6 项真实浏览器用例按设计跳过；macOS 本地真实 Chrome 76/76 | `packages/browser-playwright/tests/v3-final-screenshot.test.ts`、`packages/test/tests/runner-v3-final-screenshot.test.ts`、`packages/test/tests/runner-v3-final-screenshot-edges.test.ts` | 只覆盖 v3 browser surface，native surface 没有失败自动截图；真实用例只截 data URL 夹具的 viewport（非 fullPage）。cleanup 开始后才发现的失败记为 `notRequested`；截图与 Case 图片证据共用字节预算，超出时只记 `captureFailed`；无 target-app 证据。 |
| `SL-P7-030` | `ea5c111a3d53006dddad61c3ccc7fde2cc19524f` | `Sources/SurfaceLoomMacOS/Core/MacOSActionEvidence.swift`、`Sources/SurfaceLoomMacOS/Core/MacOSApplicationDriver+AccessibilityActions.swift`、`Tests/SurfaceLoomMacOSTests/MacOSActionEvidenceTests.swift` | 主线 `8cba0ea` CI 与合入前 `23ad6a5` 本地：`./scripts/run-swift-tests.sh` / 0 | macos-15-arm64；macOS 26.5 / Apple Swift 6.2 | Swift 131 pass（含本任务 5 项记录器合同）/ 2 skip（均为 `SL-P7-040` 的 live 截图用例）；本地 0 编译警告 | `Tests/SurfaceLoomMacOSTests/MacOSActionEvidenceTests.swift` | 合同使用注入的权限与截图 fake。`ea5c111` 时的真实后端基于已废弃 `CGWindowListCreateImage`，已由 `SL-P7-040` 替换；任何机器上都未执行真实截图。记录器为进程级显式安装，只包住 press/click/shortcut；未接入 Reporter v3，也不经 macOS stdio host 暴露。 |
| `SL-P5-080` | `1063809f9b2c1924b0c2a8094e0be9bb0a379b7c` | `packages/service/src/mcp/{stdio,index}.ts`、`packages/service/tests/mcp/stdio.test.ts`、`examples/reference-agent/mcp/**`、`examples/reference-agent/{test/mcp-server.test.mjs,tests/e2e/mcp.e2e.test.mjs,package*.json,README.md}`、能力矩阵与站点指南 | PR #41 CI（run `48525255077`、`48525255085`）：Ubuntu `./scripts/run-framework-p1-tests.sh`（`SURFACELOOM_BROWSER_SMOKE=1`）、Windows TypeScript & host contracts、`npm --prefix website run build` / 0；本机 `./scripts/run-framework-p1-tests.sh && ./scripts/check-architecture.sh && node scripts/check-framework-ssot.mjs && node scripts/check-license-contract.mjs && node scripts/audit-publication.mjs --history --revision origin/main..HEAD` / 0 | ubuntu-latest（System Chrome）；windows-2022；macOS 26.4.1 / Node 22.22.2 / Chrome 158.0.8127.108 | service 105/105（含新增 stdio 2 项）、reference-agent unit 52/52（含新增 MCP 3 项）、reference-agent live Chrome E2E 9/9 / 0 skip（含新增 MCP E2E 2 项，实跑已登记 11 个 Case 中的 3 个审批用例）、仓外 packed consumer 2/2、login-testing 18/18 | `packages/service/tests/mcp/stdio.test.ts`、`examples/reference-agent/test/mcp-server.test.mjs`、`examples/reference-agent/tests/e2e/mcp.e2e.test.mjs` | 目录登记 11 个自清理浏览器 Case（排除 `cleanup-unconfirmed`），CI 经两种传输实跑其中 3 个审批用例（HTTP 跑 `deny` 与 `deny-but-execute`，`stdio` 跑 `approve`），其余故障矩阵用例仍由直接 `fault-matrix.e2e.test.mjs` 覆盖。`SurfaceLoomV3Executor` 运行宿主进程内注册的 Case 代码（`prepare` 的只读 Git 快照对 v3 仅绑定快照/版本身份，在快照工作目录内执行子进程仅适用于 `CommandExecutor`）。`stdio` 无网络端口与 HTTP `Host`/`Origin` 检查，授权边界为持有 `stdin`/`stdout` 的本地父进程；九个包仍为 `private` 源码包。 |
| `SL-P3-032` | `ee999a96904484520ecf44af8ab9cc94258b7271` | `packages/native/src/macos/**`、`packages/native/tests/macos/**`、`packages/native/tests/fixtures/macos-v1-scripted-host.mjs`、`packages/native/{package.json,scripts/test-packed-consumer.mjs,README.md}` | `npm --prefix packages/native test && npm --prefix packages/native run typecheck` / 0 | macOS 26.4.1 / Node 22.22.2（脚本化 v1 子进程跨平台可移植） | native 157/157（含新增 macOS 合同/控制器/v3 runner 20 项）+ 仓外 packed consumer（根入口、`/macos`、`/macos/v3`、`/windows`、`/windows/v3`）/ 0 skip | `packages/native/tests/macos`、`packages/native/scripts/test-packed-consumer.mjs` | 复用 `surfaceloom-macos-host` 的 `surfaceloom.native/1.0` 协议；`session.launch` 拒绝 `workingDirectory`，`app.quit` 明确为 `capabilityMismatch`（macOS v1 宿主使用显式 UI 关闭控件或 `session.terminate`）。 |
| `SL-P3-030` | `ee999a96904484520ecf44af8ab9cc94258b7271` | `packages/native/src/{windows,macos}/**`、`packages/native/tests/{windows,macos}/**`、`packages/native/scripts/test-packed-consumer.mjs` | `npm --prefix packages/native test` / 0 | macOS 26.4.1 / Node 22.22.2 | native 157/157 + 仓外双平台 `.tgz` packed consumer / 0 skip | `packages/native/tests/windows`、`packages/native/tests/macos`、`packages/native/scripts/test-packed-consumer.mjs` | Windows（`SL-P3-031`）与 macOS（`SL-P3-032`）TypeScript 平台绑定聚合完成；Windows TS→UIA 真机门禁仍由 `SL-P3-060` 单独跟踪。 |
| `SL-P3-065` | `ee999a96904484520ecf44af8ab9cc94258b7271` | `Sources/SurfaceLoomMacOSHost/{MacOSHostPlatform,MacOSLiveAX,MacOSLiveAX+IPC,MacOSNativeBackend+Lifecycle}.swift`、`Tests/SurfaceLoomMacOSHostTests/{MacOSBackendTestSupport,MacOSNativeBackendLifecycleTests}.swift`、`native/macos-fixture/scripts/{live-conformance.sh,run-live-conformance.mjs,live-v3-case.mjs}`、`native/macos-fixture/Tests/live-conformance-script.test.mjs` | `./scripts/run-swift-tests.sh && ./native/macos-fixture/scripts/verify.sh && ./native/macos-fixture/scripts/live-conformance.sh` / 0 | macOS 26.4.1（Darwin 25.4.0 arm64，用户显式授予宿主辅助功能权限）/ Node 22.22.2 / Swift 6 | Swift 133/133（含新增 AX 根就绪等待与超时清理 2 项）、macos-fixture portable/bundle 8+14 项、真机 AppKit/AX live conformance 6/6 / 0 skip（`invoke`、`set-value-mirror`、`strict-ambiguity`、`transient-tree`、`owned-window-close`、`macos.fixture.v3.live`） | `native/macos-fixture/scripts/live-conformance.sh`、`native/macos-fixture/scripts/run-live-conformance.mjs`、`Tests/SurfaceLoomMacOSHostTests/MacOSNativeBackendLifecycleTests.swift` | 真机实跑发现并修复 AppKit `NSWorkspace.openApplication` 回调后 `0..30ms` 内 `kAXErrorCannotComplete` 根就绪竞态。GitHub hosted `macos-15` CI 无 TCC 授权，CI 默认执行 Swift 133 项与 native 157 项合同测试；`live-conformance.sh` 为 TCC 授权交互式桌面 0-skip 入口（未授权时 exit 2 fail-closed，不弹窗、不跳过）。上游 `SL-P2-080` 的 Windows 交互式桌面复验与 `SL-P3-060` Windows TS→UIA live 仍在 Windows 侧独立跟踪；fixture `.app` 不含 Developer ID 签名或公证。 |
| `SL-P4-055` | `485e50069ec4b53da036099da4a9f50fccc87189` | `packages/core/src/trace.ts`、`packages/agent-loop/src/sanitize.ts`、`packages/*/package*.json`、`scripts/release/pack-npm-candidates.mjs`、`scripts/tests/release-contract/pack-npm-candidates.test.mjs`、README/能力矩阵/包 README/站点指南与首页 | `node scripts/release/pack-npm-candidates.mjs 0.2.0-alpha.1 /tmp/sl-candidates && ./scripts/run-typescript-tests.sh && npm --prefix website run build && node scripts/check-framework-ssot.mjs && node scripts/audit-publication.mjs --history --revision origin/main..HEAD` / 0 | macOS 26.4.1 / Node 22.22.2；ubuntu-latest；windows-2022；registry.npmjs.org | 9 个 `@surfaceloom/*@0.2.0-alpha.1` `.tgz` 全部通过 `validatePackageSet(allowLocalDependencies:false)`、`validateLicenseEvidence` 与 `scanArtifact(kind:"tgz")`（0 finding），在线 `npm install` 后公开入口、`sl-test --help` 与 `executeCase` 冒烟全部通过；repository contracts 130/130 | `scripts/release/pack-npm-candidates.mjs`、`scripts/tests/release-contract/pack-npm-candidates.test.mjs` | 在 `0.1.0-alpha.1`（#43 `485e500`）首发基础上升级对齐仓库 `0.2.0-alpha` 版本线为 `0.2.0-alpha.1`，同步刷新 npm 上全部包内 README 并设置 `latest`/`alpha` dist-tag，九个包的初始化占坑版 `0.0.0-stage` 全部标记 `deprecated`。九包 `0.2.0-alpha.1` `.tgz` SHA-256：`core` `f0b496d2…`、`component-catalog` `fbbf4f9b…`、`reporter` `877e9b78…`、`agent-loop` `2213ad76…`、`llm-judge` `1c5e6885…`、`test` `292d9521…`、`service` `b1228219…`、`native` `52da8259…`、`browser-playwright` `750160a8…`。完整 CycloneDX SBOM/provenance/原生二进制联合发布流水线仍归 `SL-P4-040/050/060/070`。 |
| `SL-P5-090` | `a8791d2a6114988a46c2accf0e3cf7f6646e127c` | `skills/{surfaceloom-author,surfaceloom-verify}/**`、`.claude-plugin/{plugin,marketplace}.json`、`.cursor-plugin/plugin.json`、`.codex-plugin/plugin.json`、`scripts/check-architecture.sh`、`scripts/tests/skills-contract.test.mjs`、`scripts/ci/select-checks.mjs`、`scripts/tests/ci/select-checks.test.mjs`、README 与站点指南 | `node ./scripts/run-repository-contract-tests.mjs && npm --prefix website run build && ./scripts/check-architecture.sh && node ./scripts/check-framework-ssot.mjs && node ./scripts/check-license-contract.mjs && node ./scripts/audit-publication.mjs --history --revision origin/main..HEAD` / 0 | macOS 26.4.1 / Node 22.22.2；ubuntu-latest；windows-2022 | repository contracts 136/136（含新增 `skills-contract.test.mjs` 5 项与 `select-checks.test.mjs` 路由断言 1 项）/ 0 skip | `skills/surfaceloom-author/SKILL.md`、`skills/surfaceloom-verify/SKILL.md`、`scripts/tests/skills-contract.test.mjs` | Skill 仅指导外部编码 Agent 消费公开 `@surfaceloom/*@0.2.0-alpha.1` API 与 MCP 工具，不新增运行时包依赖或 CI 工作流；`browser-approval-template.ts` 由仓库契约测试以 `strict`/`exactOptionalPropertyTypes` 执行 `tsc --noEmit` 类型门禁，实机浏览器执行仍由 `examples/reference-agent` E2E 覆盖。 |
| `SL-P5-100` | `7f8719b14242465b929f337512071aa7c99b65df` | `packages/*/package*.json`、`packages/{core,component-catalog,reporter,agent-loop,test,service,llm-judge,browser-playwright}/README.md`、`packages/service/src/{cli/**,workspaces/path-safety.ts}`、`packages/service/tests/mcp/cli.test.ts`、`server.json`、`scripts/release/{package-graph,pack-npm-candidates}.mjs`、`scripts/tests/release-contract/npm-metadata.test.mjs`、`scripts/ci/select-checks.mjs`、`scripts/tests/ci/select-checks.test.mjs`、`skills/**`、`.{claude,cursor,codex}-plugin/**`、README/指南文档 | `node scripts/release/pack-npm-candidates.mjs 0.2.0-alpha.2 /tmp/sl-candidates-020a2 && ./scripts/run-typescript-tests.sh && node ./scripts/run-repository-contract-tests.mjs && npm --prefix website run build && ./scripts/check-architecture.sh && node ./scripts/check-framework-ssot.mjs && node ./scripts/check-license-contract.mjs && node ./scripts/audit-publication.mjs --history --revision origin/main..HEAD` / 0 | macOS 26.4.1 / Node 22.22.2；ubuntu-latest；windows-2022；registry.npmjs.org | service 114/114（含新增 `cli.test.ts` 8 项）、repository contracts 138/138（含新增 `npm-metadata.test.mjs` 2 项）、9 个 `@surfaceloom/*@0.2.0-alpha.2` `.tgz` `scanArtifact` 0 finding、仓外在线 `npm install` 9 包与 `surfaceloom-mcp` `stdio` SDK 7 工具握手通过 / 0 skip | `packages/service/tests/mcp/cli.test.ts`、`scripts/tests/release-contract/npm-metadata.test.mjs`、`server.json` | 补齐九包英文 npm `description`/`keywords`/`homepage`/`bugs` 及英文安装抬头；`LocalGitWorkspaceProvider` 支持单仓根 `locator: "."` 使 `--repo` 与同级或 `tmpdir` `--state-dir` 不再误判父目录重叠；`surfaceloom-mcp` 默认启动零配置私有临时状态空目录服务并在信号/EOF 时幂等清理，自定义 Case 仍通过 `--module` 或 `examples/reference-agent/mcp/cli.mjs` 注册。九包 `0.2.0-alpha.2` `.tgz` SHA-256：`core` `b3ad7d7b…`、`component-catalog` `11d37568…`、`reporter` `f08bb442…`、`agent-loop` `ac6d6aa7…`、`llm-judge` `afa54bd2…`、`test` `de189131…`、`service` `4510eccb…`、`native` `cc405337…`、`browser-playwright` `9fc22da1…`。 |

## 12. 变更记录

| 日期 | 决策 |
| --- | --- |
| 2026-09-16 | 主 Agent 与 GPT-6 Xhigh 达成 framework 共识；采用 CaseExecution 中心、可嵌入 kernel、Windows-first native、P1 Agent approval showcase 和 P0–P4 验收路线。 |
| 2026-09-16 | 将生命周期任务拆为 deadline（051）、resource cleanup（052）、worker/stop semantics（053）和最终 kernel integration（050），允许 GPT-6 Xhigh 在互斥目录并行施工。 |
| 2026-09-16 | 完成 P1：真实浏览器审批 showcase、独立完整工具账本、顺序 CLI/逐 Case Reporter 与根验收门禁；显式跨平台 filter 命中 fail closed。 |
| 2026-09-17 | 冻结 `surfaceloom.native/1.0` 协议与 report/v3：副作用 receipt/unknown-no-retry、method intent/scope、multi-host surfaces、最高 ordinal 最终 attempt、保守 v2 import 均有契约回归。 |
| 2026-09-17 | 完成 transport-neutral TS native client 与中性 Windows WPF fixture；Windows host 1.0 双栈实现通过 Docker Release 编译和三轮对抗审查，但在 Windows contract executable 实跑前保持 review。 |
| 2026-09-17 | 完成中性 macOS AppKit fixture 与显式 evidence correlation graph；两个 fixture 都不把 build/model tests 冒充 live AX/UIA，trace correlation 不拥有 verdict。 |
| 2026-09-17 | 在 Windows 11 交互式环境完成 host contract 52/52 与真实 WPF/UIA conformance 5/5（0 skip），关闭 `SL-P2-020` 和 `SL-P2-050`；后续同范围变更必须重跑，不以跨平台编译替代。 |
| 2026-09-17 | GPT-6 Xhigh 逐步审计 P3/P4：明确既有 Windows live 未经过 TS client，拆分协议/cleanup、Node transport、lease、双平台 TS live、runner-v3、作者层和候选/registry 发布门槛；禁止把 close/timeout/kill、截图或手写 revision 冒充资源清理与来源证明。 |
| 2026-09-17 | 首批 5.6 Sol High 实现经主 Agent 回归：关闭事实矩阵同步、macOS `.app` artifact 与 Agent fail-closed 断言；native TS close/late/duplicate-key 加固保持 review，等待 Windows/macOS 跨语言协议证据后再关闭 `SL-P2-060`。 |
| 2026-09-17 | 第二波经 GPT-6 Xhigh 对抗审计和 5.6 Sol High 修正：Windows 严格输入 framing 在真实 Windows 达到 host contract 58/58，并回归 UIA 5/5；据此关闭 TS/C# 范围的 `SL-P2-060`，Swift 共享协议证据仍明确归属 `SL-P3-010`。 |
| 2026-09-17 | `defineProject`、显式配置/Case loader 与兼容 CLI 通过 234 个 package tests，关闭 `SL-P3-075`；interactive-session lease primitive 通过 ABA、PID reuse、异常与 ownership 审计，但尚未接入 native live/mixed GUI，故 `SL-P2-080` 保持 review。 |
| 2026-09-17 | Windows 复验确认 lease 核心跨进程行为 8/8、非软链 storage 对抗 5/5；最初 3 个假失败源于 core/reporter 未先构建导致 test dist 缺失，且 child harness 隐藏 stderr。另 2 个软链安全用例因账户无 symlink 权限被环境阻断，不能计通过；需先加 fail-fast build/child diagnostics，并在具备权限的 Windows runner 0 skip 后再关闭 `SL-P2-080`。 |
| 2026-09-17 | GPT-6 Xhigh 批准启动 `SL-P2-070`、`SL-P3-025`、`SL-P4-005`，并冻结 bounded write admission、Core immutable per-call context、ReleasePlan/最终 ReleaseManifest 分离三项约束；实现交由互斥目录的 5.6 Sol High，exports/manifest/SSOT 由主 Agent 串行集成。 |
| 2026-09-17 | 三项实现经过 GPT-6 Xhigh 多轮反例审计与 5.6 Sol High 返工后关闭：Node transport 分离 process exit/stdio close；DesktopSession cleanup 对 hang、迟到 proof、异常时钟和 borrowed ownership fail closed；release validators 递归核验最终 bytes、容器预算、SBOM 与完整 license evidence。平台 binding/live 和实际发布仍保留为后续任务。 |
| 2026-09-17 | `SL-P3-010/015/055/080` 经 GPT-6 Xhigh 多轮独立反例审计和 5.6 Sol High 修正后关闭：macOS stdio host 对迟到 ownership、cleanup single-flight、断管、terminal write 与 AX IPC deadline fail closed；Case v3 author/evidence/Reporter 对 required artifact、跨 run identity、hostile getter、路径并发与 cleanup deadline 建立不可伪造合同。真实 TS→AX/UIA live、v3 CLI config、P3-086/070 仍按独立任务验收。 |
| 2026-09-18 | 主 Agent 与 GPT-6 Xhigh 重新收紧产品路线：SurfaceLoom 定义为 Agent 行为验证与编排框架，backend 为可替换基础设施；当前优先 M1 高层作者 API→真实 Playwright v3 port→Agent provider→v3 CLI/report，冻结 manifest、通用驱动和 runner 生态扩张。旧 done 与逐任务证据全部保留；P3-030/086 改为聚合门槛，具体交付拆为可独立验收的原子任务。 |
| 2026-09-18 | `SL-P3-090` 经 5.6 Sol High 实现、GPT-6 Xhigh 反例审查与主 Agent 全量回归后关闭：公开包根新增薄 Agent 作者 facade 和最小 Browser backend SPI；非法 lifecycle phase、interval 冒充 named barrier、local effect 冒充 external effect 均在 provider 读取前或完成判定中 fail closed。 |
| 2026-09-18 | `SL-P3-091/092/093` 经三路 5.6 Sol High 实现、GPT-6 Xhigh 多轮对抗审计和主 Agent 整仓回归后关闭：真实 Playwright 进入 v3 surface/cleanup 合同，reference-agent 以原子快照和完整 barrier 提供通用 observation provider，CLI 显式选择现有 v3 kernel 且保持 v2 public TypeScript/runtime 兼容；`SL-P3-094` 转 ready，负责多 Case 一键运行与单一 Reporter v3 bundle。 |
| 2026-09-18 | `SL-P3-094` 经 5.6 Sol High 实现、GPT-6 Xhigh 复审和主 Agent 整仓回归后关闭：一条命令运行真实 Playwright v3 的固定 M1 四 Case 并聚合为单一 Reporter v3 bundle；2 绿 2 红保持业务 exit 1，teardown、cleanup、缺浏览器或发布故障为 infra exit 2 且无 final complete。按本地同信任域模型删除重复磁盘安全验证层，只保留运行身份、附件完整性、异步收尾和发布顺序等工程正确性。 |
| 2026-09-18 | `SL-P0-060` 经 5.6 Sol High 修订、GPT-6 Xhigh 事实复审和主 Agent 静态门禁后关闭：公开 README 将 SurfaceLoom 定义为 Agent 行为验证与测试编排层，Playwright/native/trace 明确为 backend；能力矩阵同步 M1、macOS stdio host 与 Windows 59+5 证据，同时继续区分 declared、contract、live fixture、target app，并禁止把 host contract 或 C# live 扩大为统一 TS native live。 |
| 2026-09-18 | `SL-P3-031` 经 5.6 Sol High 实现、GPT-6 Xhigh 三轮 deadline/ownership/cleanup 反例审计和主 Agent 整仓回归后关闭：公开 `@surfaceloom/native/windows` 与 `/windows/v3`，基础 client 不依赖 test，v3 以 optional peer 接入现有 Case kernel；脚本 host 已覆盖 codec、typed session、late acquisition、unknown/no-retry 和清理闭环，真实 Node→Windows host→WPF/UIA 仍由 `SL-P3-060` 验收。 |
| 2026-09-19 | `SL-P3-087` 经 5.6 Sol High 实现、GPT-6 Xhigh 两轮提交/deadline/settle 反例审计和主 Agent 整仓回归后关闭：reference-agent 的 append-note executor 支持确定性 checkpoint、同步提交边界、合作 stop/emergency 与有界 settle；提交前、提交后未决、effect 已发生分别保留 `notExecuted/unknown/executed`，绝对 deadline 已过但 timer 未投递也不能迟到提交；M1 showcase 继续保持 2 绿 2 红/exit 1。 |
| 2026-09-19 | `SL-P3-088` 经 5.6 Sol High 实现、GPT-6 Xhigh 两轮故障/报告/cleanup 对抗审计和主 Agent 整仓回归后关闭：新增独立 8 Case 真实 Playwright v3 故障矩阵，固定 2 绿 6 红；跨 callId 重复由独立资源 probe 抓住，missing/truncated/open ledger 不满足完整性，stop 三态和 cleanup unconfirmed 保守判定。M1 与矩阵共用一份 browser plan/policy，预期红额外注入 browser close 故障时验收会拒绝，不能吞掉基础设施失败。 |
| 2026-09-19 | `SL-P2-080` 的 execution-wide Windows GUI gate 已在 `af9979c` 合入本地 `main`，并通过 GPT-6 Xhigh 的 stale proof、ABA retirement、提前 contender 与 inherited-pipe 生命周期复审；本地 TypeScript/Swift/架构门禁通过。相同 clean revision 在 Windows 11 复验时，独立 WPF/UIA 继续 5/5、0 skip 且 cleanup 后无残留进程，但默认账户的两个真实 file-symlink storage Case 均以 `EPERM` 失败，因此一键 gate evidence 未生成，任务继续保持 review；未修改 Developer Mode、UAC 或账户权限，也未以 junction 替代。 |
| 2026-09-20 | 主 Agent 与 GPT-6 Xhigh 就 Agent 调用、LLM Judge、Planner 和开源边界达成共识：采用 open-source-first，两项通用能力直接落在 `@surfaceloom/service` 与 `@surfaceloom/llm-judge`；公司仓只注入 Git/runtime/auth/deploy 与产品 adapter。外部 Agent 和本地 Planner 共用同一 MCP/service，Runner 保持唯一执行内核，Judge 只做显式语义判断。新增 A1–A4 与 P5/P6，历史 P0–P4 状态和证据不重写；独立反向审查尚未完成，首批实现任务保持 planned。 |
| 2026-09-20 | 独立 GPT-6 Xhigh 反向审查先后阻断并推动修正四类运行时 ID、MCP 响应丢失/服务重启/cleanup 不确认窗口，以及 validator 对裸依赖、残缺反引号和缩进任务的静默漏检；最终复验无 P0/P1，给出 Go。关闭 `SL-P0-070/071`，开放 `SL-P5-010`、`SL-P6-010`、`SL-P6-040` 第一波施工；此结论只批准蓝图，不把规划写成能力。 |
| 2026-09-20 | 第一波由三路 5.6 Sol High 分别实现 service 合同、LLM Judge 合同和中性登录 fixture；GPT-6 Xhigh 多轮反向审查阻断并修复 catalog getter/Proxy、预算口径、deadline 同 tick、provider mutation/泄漏、验证码跨 attempt 重用和页面竞态等问题。主 Agent 完成九个 TypeScript 包、真实 Playwright showcase、架构与 SSOT 全量回归，关闭 `SL-P5-010`、`SL-P6-010`、`SL-P6-040`，开放 workspace、command executor、provider adapter 与 Judge integration 第二波。 |
| 2026-09-21 | 第二波由三路 5.6 Sol High 实现本地 Git workspace、registered command executor 与 Judge→Reporter v3。GPT-6 Xhigh 终审以独立反例阻断并修复 destination symlink 写回源仓库、UUID collision 误删 active snapshot、spawn 后/迟到 spawn 清理、tree/stdio 顺序、argv 合法重复/空值、required evidence 与 release v1 兼容等问题；最终复验 Workspace 20/20、Command 31/31、Judge 12/12、Reporter 6/6、Release 37/37 并给出 Go。主 Agent 以 `1468924` 完成全框架 7 个真实 Playwright Case、18 个登录 fixture Case、架构与公开扫描，关闭 `SL-P5-020/030`、`SL-P6-030`，开放 `SL-P5-040`；release v2 九包已落地但可安装子集 profile 仍归 `SL-P4-040`。 |
| 2026-09-21 | 关闭 `SL-P5-040`：按早期项目边界采用本地单进程 `runs.json` 与内容哈希制品目录，不引入数据库、迁移框架、分布式锁或对象存储抽象；run 在 dispatch 前持久化，`requestId` 重试复用原 run，重启把未终态运行隔离为 interrupted+tainted，有界 cancel 和 cleanup 门禁保证未确认时不释放 workspace。81 项 service tests、全框架 P1、7 个真实 Playwright Case 与公开扫描通过，开放 `SL-P5-050/060`。 |
| 2026-09-21 | GPT-6 对 P5-040/P5-050 的反例审计发现并推动修复失败写入幽灵索引、取消信号污染 workspace release、同制品并发发布、并发 cancel、store 自身超预算及 `not-required` cleanup 误判。正式 MCP SDK v2 endpoint 以七个结构化工具接入同一 service；official client 完成断线重连、响应丢失重试、真实 registered command、artifact 与 cancel 验收。93 项 service tests、37 项 release contracts、全框架 P1 和公开扫描通过，关闭 `SL-P5-050`；`SL-P5-060` 继续负责现有 v3 kernel executor。 |
| 2026-09-21 | 关闭 `SL-P5-060`：新增精确注册的单 Case v3 service executor，服务注入 `runId`、取消信号和私有工作目录，直接调用公开 `runCaseV3`；完整 Reporter v3 bundle 进入 ArtifactStore，CaseSpec correlation 经 MCP 返回。GPT-6 Xhigh 反向审计阻断并修复两项 P1：清理只删除本次独占创建的 run 目录；kernel 以结构化 `failureOrigin` 区分业务失败、insufficient 与基础设施故障，Judge provider/传输/读取/生命周期错误不能冒充产品 verdict。101 项 service tests、367 项 test package tests和 37 项 release contracts通过；`SL-P5-070` 开放做仓外 consumer、断线与崩溃回归。 |
| 2026-09-21 | 关闭 `SL-P5-070`：新增仓库外临时 consumer，只安装 core/Judge/reporter/test/service 的候选 `.tgz` 并校验模块解析不回落源码树；两条 conformance 覆盖真实 registered CLI、v3 Reporter bundle、MCP 重连/制品/取消、dispatch 后响应丢失，以及 service 被强杀但 child 存活后的重启隔离。原 `requestId` 只恢复同一 interrupted run，新请求无法租用 crash/cleanup-unconfirmed 污染的 workspace，执行计数保持一次。全框架、101 项 service、7 个真实 Playwright 和公开扫描通过；这不提前宣称 registry-ready，P4 继续负责 `private`/`file:` 清理和正式安装。`SL-P6-060` 转 ready。 |
| 2026-09-22 | 关闭 `SL-P6-020`：`@surfaceloom/llm-judge` 新增 OpenAI Responses-compatible 与 Anthropic 官方 SDK adapter，统一 structured output、deadline/cancel、HTTP failure、usage/latency 与 fail-closed 本地验证；58 项 Judge、37 项 release、仓外 consumer、7 个真实 Playwright、18 个登录 fixture 和 78 个 Swift 测试通过。OpenAI-compatible 显式真实 API smoke 通过且不留存 token；Anthropic 保持 contract-tested，不虚报 live。 |
| 2026-09-22 | `SL-P6-020` 审计窄修：OpenAI-compatible 仅接受顶层 `completed`，Anthropic 仅接受当前请求的 `end_turn`；截断、拒绝和失败响应即使残留合法 JSON 也返回 `invalidResponse`，不能形成分类。Judge README 同步为发布前真实 `.tgz` 安装路径；62 项 Judge、37 项 release、架构与 SSOT 门禁通过。 |
| 2026-09-22 | 关闭 `SL-P6-025`：新增通用多 profile/model Judge router；一个环境 Key 可声明多个允许模型，同一模型可由多把 Key 按 route 排序；只有 retryable 429/5xx 会切换候选，认证、无效响应、证据不足、取消和 deadline 保持 fail closed。配置不接收 Key 明文，67 项 Judge、全量 TypeScript、78 项 Swift、架构与 SSOT 门禁通过。 |
| 2026-09-22 | 关闭 `SL-P6-026`：Router 以独立可信注册表接入任意现有 `JudgeProvider`，数据配置只引用 ID；Codex CLI 保持仓库示例而非核心品牌类型。fake CLI 验证图片、结构化输出、deadline、direct child exit 与临时目录清理；72 项 Judge、全量 TypeScript、107 项 repository contracts、78 项 Swift、架构与 SSOT 门禁通过，未运行真实 Codex smoke。 |
| 2026-09-23 | 关闭 `SL-P3-095/096/097`：5.6 Sol 实现有界 observation/diagnostic、Playwright v3 薄预设及公开 file/HTTP recipe，主集成人独立审查并修正取消时残留 timer、虚构 elapsed 与截图零预算语义。全量 TypeScript、显式串行 Chrome、example/E2E、78 Swift 和架构/SSOT/公开审计通过；沿用现有 kernel 和第三方依赖，不增加空组件、不宣称 v3 自动截图或 target-app-tested。 |
| 2026-11-27 | 新增 P7“失败证据与输入护栏”，登记主线已合入的七项改动。done：`SL-P7-010`（#27 失败报告期望/实际值）、`SL-P7-020`（#28 v3 失败自动截图）、`SL-P7-030`（#25 macOS 动作证据记录器）。review：`SL-P7-040`（#31 ScreenCaptureKit 截图），CI 中两项 live 截图用例均被跳过，真实 ScreenCaptureKit 路径从未执行；`SL-P7-050`（#32 macOS 会话输入护栏），真实锁屏与快速用户切换未实测，会话字典“登录完成”键在不同系统版本上的行为也未验证；`SL-P7-060`（#26 Windows 完整性级别探测与 attach 护栏），按第 9 节 Windows host 改动须回归不可跳过的 5 项 WPF/UIA live 而本次未跑，且真实更高完整性目标的 attach 未端到端运行；`SL-P7-070`（#29 Windows 绑定窗口截图），同样未回归 5 项 WPF/UIA live。实现由 Claude 子代理完成，主集成人独立复核，并在 `23ad6a5` 上做整串回归、以主线 `8cba0ea` 的 CI 作为验收证据。另有 #30 让 CI 按改动范围选择检查，不确定时全部运行；它不是框架任务，不进入任务表。 |
| 2026-11-29 | `SL-P2-080` 窄修，状态仍为 review：Windows 上读取当前进程创建标记的探测时限由 2 s 改为 15 s；该探测在每次获取和释放时各执行一次，不缓存。`powershell.exe` 冷启动可超过 2 s，此前探测被终止后 lease 获取以 `processIdentityUnavailable` 失败。观测其他进程（陈旧判定）在各平台仍为 2 s，macOS 与 Linux 的时限不变，等待循环对 `timeoutMs` 与取消信号的响应上界不变。release 先比较 pid，不符即以 `notOwner` 拒绝，不再先探测。探测计时改用已有的 `ExecutionClock.schedule`，并以假时钟和假子进程新增 4 项确定性 contract。起因：`63fb9de`（#33 的首个提交）上，Windows 任务里排在 TypeScript 测试之前的 Windows PowerShell 步骤（Artifact release contracts）按改动范围被跳过，该探测成为任务内首次启动 `powershell.exe`，两次尝试分别有 3 项、4 项失败，均在约 2 s 处，其中包含同一进程内的连续两次；先执行过该步骤的 `8cba0ea`、`23ad6a5` 两次运行通过。验证：本机 macOS 上 test 包 407 项、126 项 repository contracts 及架构、SSOT、公开审计门禁通过；真实 `powershell.exe` 路径未在交互式 Windows 桌面实跑，以本改动 PR 的 `windows-2022` CI 为准。代价：Windows 上该探测卡住时，获取或释放要等 15 s 才失败（原为 2 s）；它发生在 `timeoutMs` 开始计时之前，也不响应取消信号，这两点改动前即如此，窗口由 2 s 变为 15 s；作为资源清理注册的 release 可能超过默认 5 s 的清理预算，被报告为 unconfirmed 后才完成。已知未处理，改动前即存在：macOS 标记取自 `ps -o lstart=` 的文本，随观察进程的时区与语言环境变化，环境不同的进程会互判陈旧；暖启动仍超过 2 s 的 Windows 主机上，陈旧判定只能得到 unknown，已死 owner 的 lease 无法回收。同时补正 `packages/browser-playwright/README.md` 中关于失败截图触发条件的一句。 |
| 2026-11-30 | `SL-P2-080` 窄修，状态仍为 review：macOS 进程创建标记不再随观察进程的时区与语言环境变化。此前标记是 `ps -o lstart=` 的文本，由 `ps` 按继承到的 `TZ`、`LC_ALL`、`LC_TIME`、`LANG` 渲染，未设 `TZ` 时按系统时区渲染；同一进程在环境不同的观察者眼里标记不同，被判为 PID 复用，仍被持有的 lease 会被收走，持有者随后 release 得到 `notOwner`。现在探测交给 `ps` 的环境只有 `LC_ALL=C`、`TZ=UTC0` 两个变量，不带本进程的其他环境（Node 在收集 V8 覆盖率或启用权限模型时会自行附加 `NODE_V8_COVERAGE`、`NODE_OPTIONS`，不影响 `ps` 的输出）；只接受 C locale 的输出形式，标记为 `darwin-utc:<该文本>`，其他形式按 unknown 处理。标记只在同一 scheme（首个冒号之前的文本）内比较：lease 中记录的标记属于其他 scheme 时不再判为 PID 复用，旧版本写下的 `darwin:` 文本、其他平台的标记和以后的新格式都属此类；以后再改格式必须换 scheme 名。pid 不存在即可回收这一点没有变。Linux 与 Windows 的标记内容和取得方式不变，受到的唯一变化是上述跨 scheme 规则。验证：新增 6 项 contract。全平台运行 5 项：假子进程下 `ps` 的固定环境与输出形式 2 项；比较规则 1 项；默认运行时用真实子进程核对“子进程以所给环境启动而不继承本进程的环境，且不因 Node 写入环境对象而失败”1 项；真实 lease 上“活 pid 配旧格式标记不被回收”1 项。仅在 macOS 注册 1 项：持有者在另一时区和语言环境中启动的真实进程竞争；Linux 与 Windows 的标记不读环境，这一项在那里不可能因该缺陷失败。CI 不在 macOS 上运行 TypeScript 测试，真实 `ps` 路径只有本机证据。在只补出口名、保留旧行为的基线上这 6 项全部失败；对最终代码做 7 项变异（环境按引用传递、环境未转发、接受空 scheme、不比较 scheme、`ps` 环境与本进程环境合并、不校验 `ps` 输出、去掉输出形式的行首锚点），每项都使至少 1 项测试失败。本机 macOS 26.5 上以两个真实进程、同一 lease 目录复验：持有者 `LANG=zh_CN.UTF-8`，竞争者分别为相同环境、`LANG=en_US.UTF-8`、`TZ=UTC`、`TZ` 与 `LC_TIME` 均不同；环境相同时，修复前后竞争者都正确超时；环境不同的三种情形，修复前竞争者在约 25 ms 内取得 lease 且持有者 release 得到 `notOwner`，修复后竞争者均在 1.5 s 超时、持有者正常 release。本机 macOS 上 test 包 413 项、126 项 repository contracts 及架构、SSOT、公开审计门禁通过；Linux 与 Windows 上少 1 项，尚未运行，以本改动 PR 的 CI 为准。代价与残留：旧版本与新版本在 macOS 上共用同一 lease 目录时，新版本不会收走旧版本持有的 lease，但旧版本仍会把新版本持有的 lease 判为 PID 复用并收走，即使两者环境相同（两个方向各实跑一次）；同一目录的参与进程需一起升级。内置的执行闸门只在 Windows 上使用固定目录，macOS 上只有调用方显式共用目录时才会遇到。评估过让旧版本读到新标记时以 `corruptLease` 失败而不是收走（把这类 lease 以新的 schema 版本发布），未做：需要改 lease 契约与存储。旧版本进程留下的 lease，如果其 pid 之后被另一个长期存活的进程占用，将无法回收，等待方只得到普通的超时，需等该进程退出或人工移除。lease 目录若被不同 pid 命名空间的进程共用（容器、另一台主机），持有者的 pid 在观察者一侧不存在，仍会被判为陈旧；这是改动前即有的限制。标记精度仍为秒。另评估了探测子进程未设 `windowsHide`：按 Windows 创建控制台程序的规则和 Node 对该选项的说明，没有控制台的 Node 进程每次探测都会新建一个可见的控制台窗口，等待 lease 时每个重试周期一次；本次未改，因为设置后每次探测不再共用父进程的控制台，启动开销和无控制台场景下的实际效果都需在 Windows 上实测。 |
| 2026-12-10 | 关闭 `SL-P5-080`（#41）：在不改动 `SL-P6-050`（登录+Judge MCP 演示）范围且不新增 CI 工作流的前提下，为 `@surfaceloom/service/mcp` 增加有界 `serveSurfaceLoomMcpStdio`（零新增运行时依赖），并在 `examples/reference-agent/mcp` 提供可直接启动的 `stdio` / `--http` MCP Server CLI（登记 11 个自清理浏览器 Case）及复用既有 `TypeScript contracts` 系统 Chrome 的双通道 E2E（`mcp.e2e.test.mjs`，经 HTTP 实跑 `deny` 与 `deny-but-execute`、经 `stdio` 子进程实跑 `approve` 共 3 个审批用例，0 skip）。明确安全与执行边界：HTTP `/mcp` 通过回环绑定与 `Host`/`Origin` 校验防御同机浏览器跨源请求，而 `stdio` 不经过 HTTP 头检查，其授权边界为拉起该子进程并持有 `stdin`/`stdout` 的本地父进程；`SurfaceLoomV3Executor` 运行宿主进程内已注册 Case 代码（只读 Git 快照工作目录仅由 `CommandExecutor` 执行）。以 `1063809` 线上 CI 与本机全量门禁写入验收记录。 |
| 2026-12-10 | 关闭 `SL-P3-032`、`SL-P3-030` 与 `SL-P3-065`（#42）：交付 `@surfaceloom/native/macos` 与 `@surfaceloom/native/macos/v3` TypeScript 平台绑定及仓外 `.tgz` 打包契约（native 157/157），完成 Windows + macOS 双端 TypeScript 平台绑定聚合门槛；修复 `surfaceloom-macos-host` 在 `NSWorkspace.openApplication` 回调后 `0..30ms` 内因 AppKit 尚未注册 AX 端口返回 `kAXErrorCannotComplete` 的启动竞态及超时进程清理（Swift 133/133）；新增 `native/macos-fixture/scripts/live-conformance.sh` 在用户显式授予 TCC 辅助功能权限的 macOS 26.4.1 交互式桌面上 0 skip 实跑 6/6 真机用例（5 项 `fixture-contract.v1` 行为 + 1 项 `runCaseV3` 含 `acquireInteractiveSessionLease` `executionGate` 与 Reporter v3 `complete.json` 摘要校验），打通首条 `TypeScript → platform binding → typed DesktopSession / runCaseV3 → shared protocol 1.0 → native UI` 真机链路。GitHub hosted `macos-15` CI 无 TCC 授权，保持合同门禁；Windows TS→UIA live 仍归 `SL-P3-060`。 |
| 2026-12-10 | 关闭 `SL-P4-055`（#43）：新增 `scripts/release/pack-npm-candidates.mjs` 与契约测试，在不改动源码树 `"private": true` / `file:../` 本地封闭 CI 契约（`plan.test.mjs`）的前提下，将九个包版本统一对齐 `0.1.0-alpha.1`、修正 `core/src/trace.ts` 与 `agent-loop/src/sanitize.ts` 编译产物中的脱敏路径字面量以通过 `scanArtifact()` 递归字节扫描，完成九个 `@surfaceloom/*@0.1.0-alpha.1` 实验性 npm 包的许可证校验、打包扫描、公开发布与 `registry.npmjs.org` 仓外在线安装冒烟验证，并将全仓 README、各包 README、入门文档与 VitePress 站点指南同步为 `0.1.0-alpha.1` 安装口径（原生宿主二进制与带 CycloneDX SBOM/provenance 的自动化发布工作流仍归 `SL-P4-040/050/060/070`）。 |
| 2026-12-10 | `SL-P4-055` 版本线对齐与站点补漏（#44）：将九个包与文档版本升级至 `0.2.0-alpha.1`（对齐仓库既有 `v0.2.0-alpha` 版本线、刷新 npm 上全部包内 README、补标 `alpha` dist-tag 并将全部九个包的 `0.0.0-stage` 占坑版标记 `deprecated`）；同时修正 `website/.vitepress/theme/HomePage.vue` 残留的未发包提示及 `testing-your-own-agent.md` 中 `acquireInteractiveSessionLease` 的导包包名（`@surfaceloom/test`），并补充可直接复制运行的英文 `defineCaseSpec` 示例。 |
| 2026-12-10 | 关闭 `SL-P5-090`（#45）：新增跨客户端官方 Agent Skills（`skills/surfaceloom-author` 与 `skills/surfaceloom-verify`）及 `.claude-plugin` / `.cursor-plugin` / `.codex-plugin` 插件清单，支持 `npx skills add LeonEvo1103/surfaceloom` 一键接入；在不新增 CI 工作流的前提下将 `skills-contract.test.mjs` 纳入既有仓库契约测试（校验 frontmatter、严格 JSON 清单、版本号对齐及对 `browser-approval-template.ts` 的真实 `tsc --noEmit` 类型检查与变异防漂移验证），并在 `select-checks.mjs` 将 `skills/**` 与插件清单路由至 `TYPESCRIPT` 检查。 |
| 2026-12-11 | 关闭 `SL-P5-100`（#51）：为九个 `@surfaceloom/*` 包补齐英文 `description`、`keywords`、`homepage`、`bugs` 与包 README 英文首屏，保持 `packageDescriptor` 冻结输出兼容既有 v1/v2 发布计划；为 `@surfaceloom/service` 增加可执行 `surfaceloom-mcp` CLI、公开 `./cli` 导出、`mcpName`（`io.github.LeonEvo1103/surfaceloom`）及根 `server.json`（Official MCP Registry `2025-12-11` schema），经独立零上下文审计修复单仓 `--repo` 父目录重叠、HTTP 启动信号监听窗口与内部 `peerDependencies` 版本校验；打包扫描并发布 `@surfaceloom/*@0.2.0-alpha.2` 至 `registry.npmjs.org`（`latest` + `alpha`），仓外在线安装九包与 `surfaceloom-mcp` `stdio` SDK 握手验收通过。 |
