# SurfaceLoom 能力事实矩阵

> 审计任务：`SL-P0-010`
>
> 基线审计 revision：`aebb24c32f3dec0e7b51c369656cd2d27430dabb`
>
> P1 增量验收 revision：`2f89ea71e981a67c9ac8e0afff529cd77fd89da5`
>
> P2/P3 契约验收 revision：`2ebc6ccae2ce97e373f09d8abb2c97e9c5755a1a`
>
> P2 native client / Windows source revision：`b0aa7fe`
>
> P3 fixture / evidence revision：`2dad348`
>
> Windows host/UIA live revision：`7d79157c9bc2e582d79950ab68b97542243868f4`
>
> Node transport / DesktopSession / release-contract revision：`9a0171386834c5b906d3d6a424641e35697ed85c`
>
> macOS native/1.0 stdio host revision：`96098ced6131d632ffdb473a38caca533411e0d6`
>
> M1 Agent showcase revision：`38eee9ade11205694ae3db1d9a5e0b70ca8feb05`
>
> Agent service / Judge foundation revision：`29eb24f8c7da704ed48eedad2bc786e671b48f09`
>
> Workspace / command / Judge integration revision：`14689246462809d5588b31e07e66e0e2972f4f05`
>
> Durable service / MCP revision：`364e7d8aa442e246b14c615dfd23ee1ab26b3b46`
>
> v3 service executor / failure-origin revision：`777fbb0a9bef55fc607c87ac9fabddbd324eb764`
>
> Packed service consumer / crash recovery revision：`f80632baef0955ba220c573fe6093c98e898524a`
>
> Runtime helpers 增量验收 revision：`f7997036f1c16b911bfb21af4e8cae6a60825529`
>
> 失败证据与输入护栏增量验收 revision：`8cba0ea6e9200beb06115efdc6310c459a51f277`
>
> Reference-agent MCP stdio/HTTP live 增量验收 revision：`1063809f9b2c1924b0c2a8094e0be9bb0a379b7c`
>
> macOS TS binding / AppKit AX live 增量验收 revision：`ee999a96904484520ecf44af8ab9cc94258b7271`
>
> 审计日期：2026-09-21；runtime helpers 增量验收：2026-09-23；失败证据与输入护栏增量验收：2026-11-27；reference-agent MCP stdio/HTTP live 与 macOS TS→AX live 增量验收：2026-12-10

本文记录基线审计及后续明确列出的验收 revision 中可由源码和测试证明的能力。SurfaceLoom 当前的
框架职责是 Agent 行为验证与测试编排；Playwright、AX/UIA native host 和 trace adapter 是它调用的
backend/基础设施，不是 SurfaceLoom 要重新实现的平台引擎。macOS 已在用户显式授予 TCC 辅助功能权限的交互式桌面上打通 `TypeScript (@surfaceloom/native/macos, /macos/v3) → NodeProcessTransport → surfaceloom-macos-host (native/1.0) → 中性 AppKit fixture` 的 6/6 live AX 证据（5 项标准 fixture 行为 + 1 项 `runCaseV3` Reporter v3 报告链，0 skip）。Windows 已有 C# fixture client→stdio host→真实 UIA 的 5/5 live 证据及 `contract-tested` 的 TypeScript 绑定，但 Windows `TS → UIA` 真机路径（`SL-P3-060`）尚未执行。双平台 TS live 对齐与高层 fluent desktop author facade 仍不计为已完成。

## 1. 验证级别

| 级别 | 本文采用的判定 |
| --- | --- |
| `declared` | 只有类型、manifest、README 或实现源码；没有足以验证该行为合同的自动化测试。 |
| `contract-tested` | 自动化测试验证类型、fake/in-memory 合同、协议路由或错误语义，但没有与中性真实 UI fixture 的交互证据。 |
| `live-fixture-tested` | 测试真实启动 backend 并操作受仓库控制的中性 UI fixture；必须有该次执行证据，默认 skip 不计。 |
| `target-app-tested` | 经产品 adapter 对真实目标应用运行，并记录目标版本、执行/跳过数量和证据。 |

级别描述的是当前仓库证据，不是源码是否“看起来可用”。下表的 `—` 表示未找到实现或证据；
`partial` 表示只覆盖列出的子集。公开仓库的 [`projects/README.md`](../../projects/README.md)
明确不含产品 adapter，因此本次审计没有任何 `target-app-tested` 项。

## 2. 框架层能力

| 能力 | 实现/声明源码 | 测试证据 | 级别 | 当前限制 |
| --- | --- | --- | --- | --- |
| CaseSpec 语义合同 | [`case-spec.ts`](../../packages/core/src/case-spec.ts) | [`case-spec.test.ts`](../../packages/core/tests/case-spec.test.ts) | `contract-tested` | Core `CaseSpec` 本身保持 execution-independent；attempt、runner 与证据属于 test/reporter 层。 |
| native driver/session SPI | [`driver.ts`](../../packages/core/src/driver.ts) | [`core.test.ts`](../../packages/core/tests/core.test.ts) | `contract-tested` | 是 TypeScript 接口，不是 macOS/Windows 的统一原生实现；没有一个 backend 实现该接口。 |
| semantic locator/match policy | [`locator.ts`](../../packages/core/src/locator.ts) | [`core.test.ts`](../../packages/core/tests/core.test.ts) | `contract-tested` | Core locator 与 AX locator、UIA wire locator 是三套形状，尚无跨语言映射。 |
| guarded element action | [`guarded-actions.ts`](../../packages/core/src/guarded-actions.ts) | [`actionability.test.ts`](../../packages/core/tests/actionability.test.ts)、[`action-deadline.test.ts`](../../packages/core/tests/action-deadline.test.ts) | `contract-tested` | fake backend 验证 precheck 与单次 dispatch；没有原生 bridge，也没有 `executed/unknown/notExecuted` outcome。超时不取消底层 resolver。 |
| fixture lifecycle/registry | [`fixture-runtime.ts`](../../packages/core/src/fixture-runtime.ts)、[`fixture-registry.ts`](../../packages/core/src/fixture-registry.ts) | [`fixture.test.ts`](../../packages/core/tests/fixture.test.ts) | `contract-tested` | Core fixture runtime 支持 test/worker scope、按需 setup、逆序 teardown；deadline、resource receipt 与取消由 execution kernel 叠加，仍无任意 JS 强停。 |
| doctor schema/summary | [`doctor.ts`](../../packages/core/src/doctor.ts) | [`runtime.test.ts`](../../packages/core/tests/runtime.test.ts) | `contract-tested` | 只解析/汇总报告；平台 doctor 仍各自实现。 |
| Core trace recorder | [`trace.ts`](../../packages/core/src/trace.ts) | [`runtime.test.ts`](../../packages/core/tests/runtime.test.ts) | `contract-tested` | 内存事件与脱敏；不是持久化 trace、Case verdict 或跨 surface 因果模型。 |
| component/fixture catalog | [`catalog.ts`](../../packages/component-catalog/src/catalog.ts)、[`fixtures.ts`](../../packages/component-catalog/src/fixtures.ts) | [`catalog.test.ts`](../../packages/component-catalog/tests/catalog.test.ts) | `contract-tested`（仅目录数据） | 测试证明 37 个 manifest 和 7 个 fixture metadata 自洽，不证明对应行为或 fixture setup 可执行。 |
| Agent 观测归因与 HTTP 收件端 | [ledger](../../packages/test/src/http-ledger.ts)、[provider](../../packages/test/src/agent-provider.ts) | [归因反例](../../packages/test/tests/observation-attribution.test.ts)、[接收测试](../../packages/test/tests/http-ledger.test.ts)、[取消对照](../../examples/reference-agent/abort-comparison/) | `live-fixture-tested`（中性浏览器、回环投递与 v3）；关闭失败注入等边界为 `contract-tested` | 身份和写入者结束证明由 adapter 提供。未验证生产服务或真实产品。 |
| 有界 observation / diagnostic 辅助 API | [`runtime-helpers.ts`](../../packages/test/src/runtime-helpers.ts) | [`observation helpers`](../../packages/test/tests/runtime-observation-helpers.test.ts)、[`diagnostic helper`](../../packages/test/tests/runtime-diagnostic-helper.test.ts)、[`file/HTTP recipe`](../../examples/reference-agent/test/runtime-helpers.test.mjs) | `contract-tested` | 组合原有 deadline/observation；挂起读取有界返回、取消撤销轮询 timer、迟到结果不改绿，否定断言仍需 completeness。停止未确认保持 `unconfirmed`，不强停任意 JS，不自动发布诊断制品。 |
| v3 service surface | [本地取消作用域](../../packages/test/src/surfaces/service.ts)、[runner](../../packages/test/src/runner-v3-kernel.ts) | [获取、清理、报告与失败合同](../../packages/test/tests/service-surface.test.ts) | `contract-tested` | 沿用 web 执行分区，登记 runner 持有的本地作用域，不声明浏览器、远端服务或进程生命周期。 |
| HTTP 账本与自定义响应 | [receiver](../../packages/test/src/http-receiver.ts)、[ledger](../../packages/test/src/http-ledger.ts) | [账本合同](../../packages/test/tests/http-ledger.test.ts)、[回环响应测试](../../packages/test/tests/http-respond.test.ts) | `contract-tested` | 独占回环 URL，先记录后应答，覆盖阻塞、断连、重定向和封存后迟到。生产者结束仍需 adapter 提供证明。 |
| Playwright v3 接入预设与 screenshot 预算 | [`v3-run-options.ts`](../../packages/browser-playwright/src/v3-run-options.ts)、[`session-artifacts.ts`](../../packages/browser-playwright/src/session-artifacts.ts) | [`preset contracts`](../../packages/browser-playwright/tests/v3-run-options.test.ts)、[`session contracts`](../../packages/browser-playwright/tests/session.test.ts)、[`real v3 Chrome`](../../packages/browser-playwright/tests/v3-live.test.ts) | `live-fixture-tested`（预设的真实 Chrome 正常执行路径）；截图预算 `contract-tested` | 预设装配现有 runner 配置，effects 与 policy 分别显式提供；清理失败仍由 kernel 决定。旧 session screenshot 可下传正数预算；预设本身不增加 v3 截图动作，v3 失败自动截图由 runner 完成，见下一行；无 target-app 证据。 |
| v3 失败自动截图（browser surface） | [`runner-v3-capture.ts`](../../packages/test/src/runner-v3-capture.ts)、[`final-capture.ts`](../../packages/test/src/surfaces/final-capture.ts)、[`v3-port.ts`](../../packages/browser-playwright/src/v3-port.ts) | [`runner contracts`](../../packages/test/tests/runner-v3-final-screenshot.test.ts)、[`edge contracts`](../../packages/test/tests/runner-v3-final-screenshot-edges.test.ts)、[`Playwright contracts + real Chrome`](../../packages/browser-playwright/tests/v3-final-screenshot.test.ts) | `live-fixture-tested`（失败时截图的真实 headless Chrome 路径，1 项）；超时、关闭失败、unsupported、预算与 policy 分支 `contract-tested` | Case 失败或 policy 为 `always` 时，runner 在关闭每个 browser surface 前截一张 viewport PNG；单次不超过 2 秒且不超过 cleanup 窗口一半，不改 status、error、failureOrigin 或 exit code，截图标 sensitive。真实用例在 `8cba0ea` 的 Ubuntu CI 与一次 macOS 本地回归中运行，夹具是 data URL 页面；native surface 无此能力，无 target-app 证据。 |
| 失败报告的期望/实际值 | [`errors.ts`](../../packages/test/src/errors.ts)、[`error-presentation.ts`](../../packages/reporter/src/error-presentation.ts) | [`report-failure-readability.test.ts`](../../packages/test/tests/report-failure-readability.test.ts)、[`v2 rendering`](../../packages/reporter/tests/error-readability.test.ts)、[`v3 rendering`](../../packages/reporter/tests/v3/error-readability.test.ts) | `contract-tested` | observation 断言与有界 observation 辅助失败时，把有界 expected/actual 写入既有可选 `error.expected/actual`，v2/v3 HTML 与 AI Markdown 显示期望、实际和失败验收项；缺失一侧不推断，展示超过 480 字符截断。verdict、exit code 与 report/v3 schema 不变；真实浏览器 E2E 未断言这些文本。 |
| browser backend | [`backend.ts`](../../packages/browser-playwright/src/backend.ts)、[`session.ts`](../../packages/browser-playwright/src/session.ts) | contract：[`backend.test.ts`](../../packages/browser-playwright/tests/backend.test.ts)、[`session.test.ts`](../../packages/browser-playwright/tests/session.test.ts)；live：[`approval.e2e.test.mjs`](../../examples/reference-agent/tests/e2e/approval.e2e.test.mjs)、[`showcase.e2e.test.mjs`](../../examples/reference-agent/tests/e2e/showcase.e2e.test.mjs) | `live-fixture-tested`（Agent 审批切片） | M1 无 skip 启动真实 owned Chrome/Chromium；截图、trace、storage 等更宽能力仍以 contract 或显式 local smoke 为主。 |
| macOS Swift library | [`SurfaceLoomMacOS`](../../Sources/SurfaceLoomMacOS) | [`SurfaceLoomMacOSTests`](../../Tests/SurfaceLoomMacOSTests) | `contract-tested` | 直接提供 AX/AppKit/CGEvent API；与新 stdio host 是并存实现，不是 TypeScript `DesktopSession` binding。 |
| macOS native/1.0 stdio host | [`SurfaceLoomMacOSHost`](../../Sources/SurfaceLoomMacOSHost)、[`executable`](../../Sources/SurfaceLoomMacOSHostExecutable) | contract：[`SurfaceLoomMacOSHostTests`](../../Tests/SurfaceLoomMacOSHostTests)、[`SurfaceLoomNativeProtocolTests`](../../Tests/SurfaceLoomNativeProtocolTests)；live：[`live-conformance.sh`](../../native/macos-fixture/scripts/live-conformance.sh) | `live-fixture-tested`（6 项 TS→host→AppKit AX 行为，TCC 授权桌面 0 skip） | 133 项 Swift 测试覆盖真实 subprocess handshake、framing、lifecycle、AX 根就绪等待与超时清理；TCC 授权 macOS 26.4.1 交互式桌面经 TS `@surfaceloom/native/macos` 与 `/macos/v3` 实跑 6/6、0 skip。GitHub hosted `macos-15` CI 无 TCC 授权，仅跑 Swift/TS 合同门禁；无 `session.close`（使用 UI 关闭控件或 `session.terminate`）及 target-app 证据。 |
| macOS 动作证据记录与绑定窗口截图 | [`MacOSActionEvidence.swift`](../../Sources/SurfaceLoomMacOS/Core/MacOSActionEvidence.swift)、[`MacOSWindowCapturer.swift`](../../Sources/SurfaceLoomMacOS/Core/MacOSWindowCapturer.swift)、[`ScreenCaptureKit backend`](../../Sources/SurfaceLoomMacOS/Core/MacOSWindowCapture+ScreenCaptureKit.swift) | [`MacOSActionEvidenceTests.swift`](../../Tests/SurfaceLoomMacOSTests/MacOSActionEvidenceTests.swift)、[`MacOSWindowCapturerTests.swift`](../../Tests/SurfaceLoomMacOSTests/MacOSWindowCapturerTests.swift)、[`MacOSScreenCaptureKitWindowCapturerTests.swift`](../../Tests/SurfaceLoomMacOSTests/MacOSScreenCaptureKitWindowCapturerTests.swift)、[`live smoke`](../../Tests/SurfaceLoomMacOSTests/MacOSWindowCaptureLiveSmokeTests.swift) | `contract-tested`（注入的权限、窗口列表与截图 fake） | Swift library 能力，不经 stdio host 或 Reporter v3。记录器须显式安装，只包住 press/click/shortcut，截图失败不替换动作错误，只在 failed/timeout 保留截图；`captureBoundWindow` 只截绑定应用的一个窗口，Screen Recording 只读预检、从不请求，有界且不覆盖已有文件。真实 ScreenCaptureKit 截图从未执行：两项 live smoke 默认跳过，`8cba0ea` 的 macOS CI 中也跳过。 |
| macOS 会话输入护栏 | [`MacOSSessionInputState.swift`](../../Sources/SurfaceLoomMacOS/Core/MacOSSessionInputState.swift)、[`MacOSSyntheticInputGate.swift`](../../Sources/SurfaceLoomMacOS/Core/MacOSSyntheticInputGate.swift)、[`doctor check`](../../Sources/SurfaceLoomMacOS/Diagnostics/MacOSAutomationDoctor+SessionInput.swift) | [`MacOSSessionInputStateTests.swift`](../../Tests/SurfaceLoomMacOSTests/MacOSSessionInputStateTests.swift)、[`MacOSSyntheticInputGateTests.swift`](../../Tests/SurfaceLoomMacOSTests/MacOSSyntheticInputGateTests.swift)、[`MacOSSessionGateEvidenceTests.swift`](../../Tests/SurfaceLoomMacOSTests/MacOSSessionGateEvidenceTests.swift) | `contract-tested`（注入 probe 与会话字典分类） | `clickCenter`、`pressShortcut`、`attachToRunningApplication` 在会话锁屏、不在 console、登录未完成或不可读时抛 `sessionInputUnavailable`，不激活、不投递 CGEvent，激活后复查；纯 AX 动作不受影响。doctor `macos.sessionInput` 对锁屏/非 console 报 fail、不可证明报 warn。真实锁屏、快速用户切换未实测；锁屏判定依赖私有会话键，“登录完成”键在不同系统版本上的行为未验证。 |
| Windows backend | [`SurfaceLoom.WindowsHost`](../../native/windows-host/src/SurfaceLoom.WindowsHost) | [`SurfaceLoom.WindowsHost.ContractTests`](../../native/windows-host/tests/SurfaceLoom.WindowsHost.ContractTests)、[`LiveTests`](../../native/windows-fixture/tests/SurfaceLoom.WindowsFixture.LiveTests) | `live-fixture-tested`（列出的 5 项行为） | Windows 11 实跑 59 个 host contracts 与 5 个 WPF/UIA/lifecycle cases、0 skip；`windows-2022` CI 在 `8cba0ea` 上另实跑当前登记的 73/73 host contracts、0 skip（未运行 5 项 WPF/UIA live）。live client 是 C# `NativeProcessClient`，不证明 TS platform binding/DesktopSession live。 |
| Windows 完整性级别探测与 attach 护栏 | [`WindowsIntegrityLevelReader.cs`](../../native/windows-host/src/SurfaceLoom.WindowsHost/Automation/WindowsIntegrityLevelReader.cs)、[`IntegrityBoundaryDoctorCheck.cs`](../../native/windows-host/src/SurfaceLoom.WindowsHost/Automation/IntegrityBoundaryDoctorCheck.cs)、[`IntegrityBoundaryGuard.cs`](../../native/windows-host/src/SurfaceLoom.WindowsHost/Automation/IntegrityBoundaryGuard.cs) | [`IntegrityLevelContractTests.cs`](../../native/windows-host/tests/SurfaceLoom.WindowsHost.ContractTests/IntegrityLevelContractTests.cs)、[`DoctorContractTests.cs`](../../native/windows-host/tests/SurfaceLoom.WindowsHost.ContractTests/DoctorContractTests.cs) | `contract-tested` | doctor `windows.integrityBoundary`（非 required）读取 host 令牌 RID 并分级；`session.attach` 只在两侧都读到且目标更高时拒绝，任一侧不可读保持原行为；不提权、不依赖 UIAccess。5 项合同在 `windows-2022` CI 实跑，其中 1 项真实读取当前进程级别；真实更高完整性目标的 attach 未端到端运行。native/1.0 只返回固定文案的 `capability_unsupported`。 |
| Windows 绑定窗口截图 | [`WindowsWindowCapturer.cs`](../../native/windows-host/src/SurfaceLoom.WindowsHost/Automation/WindowsWindowCapturer.cs)、[`UiaSession.Capture.cs`](../../native/windows-host/src/SurfaceLoom.WindowsHost/Automation/UiaSession.Capture.cs) | [`WindowCaptureContractTests.cs`](../../native/windows-host/tests/SurfaceLoom.WindowsHost.ContractTests/WindowCaptureContractTests.cs)、[`selection`](../../native/windows-host/tests/SurfaceLoom.WindowsHost.ContractTests/WindowCaptureContractTests.Selection.cs)、[`live window`](../../native/windows-host/tests/SurfaceLoom.WindowsHost.ContractTests/WindowCaptureContractTests.Live.cs) | `contract-tested`；另有 1 项测试自建窗口的真实截图 | C# 库级 API，不进入 NDJSON/native 1.0 协议、`CapabilityCatalog` 或 TS binding。只截绑定进程的一个顶层窗口，`PrintWindow(PW_RENDERFULLCONTENT)` 画入内存 DIB，锁屏或 Secure Desktop 返回 `EnvironmentUnavailable`，有界、不覆盖已有文件并标出单色画面。真实那一项由 `SURFACELOOM_WINDOWS_CAPTURE_LIVE=1` 开启并在 CI 实跑，截的是测试进程自建的纯色 WPF 窗口，不是中性 fixture，故不升为 `live-fixture-tested`；DPI-unaware 窗口在非 100% 缩放下未验证。 |
| shared native wire protocol | [`packages/native/src`](../../packages/native/src)、[`Swift codec`](../../Sources/SurfaceLoomNativeProtocol)、[`vectors/v1`](../../packages/native/vectors/v1) | [`packages/native/tests`](../../packages/native/tests)、[`SurfaceLoomNativeProtocolTests`](../../Tests/SurfaceLoomNativeProtocolTests)、[`live-conformance.sh`](../../native/macos-fixture/scripts/live-conformance.sh) | `live-fixture-tested`（macOS TS→host→AppKit AX 切片）；Windows 跨语言协议 `contract-tested` | `surfaceloom.native/1.0` 已冻结 framing、deadline、ownership、scope、method descriptor 与 operation outcome；macOS 已完成 TS client→stdio host→AppKit AX 真机验收（6/6、0 skip），Windows TS→UIA 真机验收仍归 `SL-P3-060`。Windows 0.2 不是兼容别名。 |
| report/v2 | [`model.ts`](../../packages/reporter/src/model.ts)、[`write-report.ts`](../../packages/reporter/src/write-report.ts) | [`report-validation.contract.test.ts`](../../packages/reporter/tests/report-validation.contract.test.ts)、[`reporter.test.ts`](../../packages/reporter/tests/reporter.test.ts) | `contract-tested` | 校验/归档/派生 HTML 和 Markdown；不执行 Case、不采集 UI、不决定 runner cleanup。单 run 只有一个 `platform`，没有 surface/attempt。 |
| report/v3 | [`packages/reporter/src/v3`](../../packages/reporter/src/v3) | [`packages/reporter/tests/v3`](../../packages/reporter/tests/v3)、[`showcase.e2e.test.mjs`](../../examples/reference-agent/tests/e2e/showcase.e2e.test.mjs) | `live-fixture-tested`（M1 报告链） | 保留 host、surface、attempt 与实际 executionPlatforms；M1 聚合真实 Playwright Case 与附件。Reporter 仍只校验/呈现 runner 输入，不自行观察 AUT。 |
| Agent-loop trace | [`adapter.ts`](../../packages/agent-loop/src/adapter.ts)、[`merge.ts`](../../packages/agent-loop/src/merge.ts) | [`adapters.test.ts`](../../packages/agent-loop/tests/adapters.test.ts)、[`merge-render.test.ts`](../../packages/agent-loop/tests/merge-render.test.ts) | `contract-tested` | 导入、脱敏、合并和静态展示；不运行 Agent、不证明 ledger completeness、不产生 authoritative verdict。 |
| explicit evidence correlation | [`evidence-context.ts`](../../packages/core/src/evidence-context.ts)、[`correlation`](../../packages/agent-loop/src/correlation)、[`runner v3 evidence`](../../packages/test/src/evidence) | contract tests 与 M1 Reporter v3 evidence artifacts | `live-fixture-tested`（仅 M1 runner evidence 路径） | M1 实跑证明 runner 提交的 run/call/probe 关联进入报告；Agent-loop correlation helper 本身仍只有 contract 证据。两者都只接受显式、有来源的关系与 event binding；时间/相邻事件不产生因果，trace viewer 也不产生 authoritative verdict。 |
| execution kernel | [`execute.ts`](../../packages/test/src/execute.ts)、[`runner-v3.ts`](../../packages/test/src/runner-v3.ts) | [`execution-lifecycle.test.ts`](../../packages/test/tests/execution-lifecycle.test.ts)、reference-agent live E2E | `live-fixture-tested`（Agent 浏览器切片） | effect policy、deadline、resource receipt、fixture teardown 与 v3 evidence 已进入 live slice；仍不能强停任意 in-process JavaScript，native TS backend 尚未接入。 |
| Agent observation assertions | [`agent-observation.ts`](../../packages/test/src/agent-observation.ts)、[`agent-author.ts`](../../packages/test/src/agent-author.ts) | [作用域](../../packages/test/tests/agent-observation.test.ts)、[审批绑定](../../packages/test/tests/agent-author.test.ts)、[精确计数](../../packages/test/tests/agent-effect-count.test.ts) | `contract-tested` | run、call、resource 显式绑定；审批 call ID 可在单次断言时提供。工具恰好一次、外部资源精确计数（含零）均要求匹配的完整 barrier。账本真实性仍由 adapter 保证。 |
| `sl-test` CLI/report 接线 | [`cli`](../../packages/test/src/cli)、[`report`](../../packages/test/src/report) | [`cli`](../../packages/test/tests/cli)、[`report`](../../packages/test/tests/report) | `contract-tested` | v2 支持发现/过滤/顺序执行；v3 config 必须精确选择单 Case。M1 用公开 `runCaseV3` 四次串行编排并生成单一 v3 bundle；无通用 multi-Case v3 CLI、worker pool、sharding 或 watch。 |
| v3 注册与本地 MCP 验证（`SL-P5-120`） | [service CLI](../../packages/service/src/cli)、[Playwright Case 配置](../../packages/browser-playwright/src/v3-case-options.ts) | [CLI](../../packages/service/tests/mcp/verify-cli.test.ts)、[恢复](../../packages/service/tests/mcp/verify-recovery.test.ts)、[完整性](../../packages/service/tests/mcp/verify-integrity.test.ts)、[仓外双 Case](../../scripts/service-packed-consumer/consumer/verify.test.mjs)、[Chrome 示例](../../examples/reference-agent/mcp/quickstart.mjs) | `contract-tested`；本机 Chrome 审批切片 `live-fixture-tested` | doctor 静态预检，verify 通过七工具接口逐项创建独立快照，核对清理凭据、报告与附件。本机实跑 deny、approve 和 deny-but-execute；快照只关联套件版本，无目标应用验证。 |
| Agent-callable service foundation | [`packages/service/src`](../../packages/service/src)、[`examples/reference-agent/mcp`](../../examples/reference-agent/mcp) | 包内：[`packages/service/tests`](../../packages/service/tests)（含 [`stdio.test.ts`](../../packages/service/tests/mcp/stdio.test.ts)）；仓外：[`scripts/service-packed-consumer`](../../scripts/service-packed-consumer)；live：[`mcp.e2e.test.mjs`](../../examples/reference-agent/tests/e2e/mcp.e2e.test.mjs) | `live-fixture-tested`（reference-agent 真实浏览器 HTTP/stdio MCP 审批切片，3 个实跑 Case）；其余登记目录、命令执行器、崩溃恢复与存储边界 `contract-tested` | 105 项包内测试覆盖稳定 catalog、本地不可变 Git snapshot、registered-argv command executor、单进程 durable store、SurfaceLoom v3 executor，以及正式 MCP SDK v2 的七个工具（Streamable HTTP 与 stdio transport）。reference-agent 提供可直接启动的 stdio/loopback-HTTP MCP server CLI（`SL-P5-080`，目录登记 11 个自清理浏览器 Case），并在真实 Chrome E2E 中经两种传输 0 skip 实跑其中 3 个审批用例（HTTP 跑 `deny` 与 `deny-but-execute` 含断连重连、`complete.json` 摘要校验与失败自动 PNG 截图，`stdio` 子进程跑 `approve`）。`SurfaceLoomV3Executor` 运行宿主进程内注册的 Case 代码（`prepare` 的只读 Git 快照对 v3 仅绑定快照/版本关联身份，在快照工作目录内执行子进程仅适用于 `CommandExecutor`）。仓库外 consumer 另只从 5 个候选 `.tgz` 安装公开 exports，实跑 CLI/v3、prepare→run→reconnect→artifact→cancel、dispatch 后响应丢失、service crash+存活 child、cleanup unconfirmed、exactly-once replay 与 tainted workspace 拒绝复用。HTTP 入口仅监听 loopback 并校验本地 `Host`/`Origin`；`stdio` 入口无网络端口与 HTTP 头检查，调用信任边界为持有 `stdin`/`stdout` 的本地父进程（帧缓冲 `1..16 MiB`）。一个 v3 service test 只映射一个 Case；prepare operation 不跨 service 重启持久化；没有远程 auth、多 writer store、数据库/分布式 scheduler 或内建生产级平台 process-tree controller。九个 TypeScript 包已通过 `scripts/release/pack-npm-candidates.mjs` 扫描并发布 `0.2.0-alpha.3` 实验性 npm 包（源码树仍保留 `"private": true` 与 `file:../` 供仓库 CI 本地封闭验证）。 |
| LLM Judge + Reporter v3 integration | [`packages/llm-judge/src`](../../packages/llm-judge/src)、[`packages/test/src/judge`](../../packages/test/src/judge)、[`packages/reporter/src/v3/judge`](../../packages/reporter/src/v3/judge) | [`packages/llm-judge/tests`](../../packages/llm-judge/tests)、[`packages/test/tests/judge`](../../packages/test/tests/judge)、[`packages/reporter/tests/v3/judge`](../../packages/reporter/tests/v3/judge) | `contract-tested` | Case 可显式声明 Judge criterion；当前 attempt 的有界文本/PNG/JPEG/WebP evidence、Case deadline/cancel、三态结果和 correlation 进入 Reporter v3 required artifacts，retention off 也不能删除所需证据。提供 OpenAI Responses-compatible 与 Anthropic 官方 SDK adapter；multi-profile router 支持多 Key/模型及可信代码注册的外部 `JudgeProvider`，只对 retryable 429/5xx 做显式有界切换。可选 Codex CLI binding 仅为示例，以本地假 CLI 验证结构化输出、截图、deadline、direct child exit 与临时目录清理；未证明后代 process-tree containment，也未冒充真实 Codex live。OpenAI-compatible 已做一次显式真实 API smoke但不进入默认 CI，Anthropic 尚无真实 API 证据。确定性失败、证据不完整和 provider failure 均不能被改绿。 |
| reference-agent M1 fixture/ledger/showcase | [`examples/reference-agent`](../../examples/reference-agent) | [`approval.test.mjs`](../../examples/reference-agent/test/approval.test.mjs)、[`showcase unit`](../../examples/reference-agent/test/showcase-aggregate.test.mjs)、[`mcp unit`](../../examples/reference-agent/test/mcp-server.test.mjs)、[`showcase live`](../../examples/reference-agent/tests/e2e/showcase.e2e.test.mjs)、[`mcp live`](../../examples/reference-agent/tests/e2e/mcp.e2e.test.mjs) | `live-fixture-tested` | 一条命令串行执行 deny=green、approve=green、deny-but-execute=red、incomplete-ledger=red，真实 Chrome 0 skip，单一 v3 bundle 为 2 pass/2 fail/exit 1；infra/cleanup/publication failure 为 exit 2 且无 final complete。另提供可直接启动的 `mcp/cli.mjs`（默认 stdio，支持 `--http`）登记 11 个自清理浏览器 Case（4 个 showcase + 7 个 fault-matrix，排除 `cleanup-unconfirmed`），CI 经两种传输实跑其中 3 个审批用例（HTTP 跑 `deny` 与 `deny-but-execute`，`stdio` 跑 `approve`）。无真实模型、native surface 或外部 effect。 |
| neutral login fixture | [`examples/login-testing/src`](../../examples/login-testing/src) | [`examples/login-testing/test`](../../examples/login-testing/test) | `contract-tested` | 本地 HTTP fixture 覆盖两个入口、全新/旧账号、attempt 隔离、本地邮箱/验证码/session 与故障/页面竞态；尚无 Playwright、Judge、MCP、Reporter 或真实邮箱集成。 |
| native TS client / shared wire conformance | [`client`](../../packages/native/src/client)、[`macos`](../../packages/native/src/macos)、[`windows`](../../packages/native/src/windows) | [`client tests`](../../packages/native/tests/client)、[`macos tests`](../../packages/native/tests/macos)、[`windows tests`](../../packages/native/tests/windows)、[`live-conformance.sh`](../../native/macos-fixture/scripts/live-conformance.sh) | `live-fixture-tested`（macOS TS→AppKit AX 切片，6 项）；Windows TS binding `contract-tested` | 157 个 native package tests 与仓外 `.tgz` packed consumer 覆盖 client、协议、process transport、DesktopSession 及 Windows/macOS 两个平台绑定；macOS 已完成 `TS → platform binding → AX` 真机验收，Windows `TS → UIA` live 仍待 `SL-P3-060`。 |
| Node host-process transport | [`node-transport`](../../packages/native/src/node-transport) | [`node-transport tests`](../../packages/native/tests/node-transport)、[`live-conformance.sh`](../../native/macos-fixture/scripts/live-conformance.sh) | `live-fixture-tested`（macOS host 子进程链路）；对抗边界 `contract-tested` | 28 项专项覆盖真实 child spawn、fatal UTF-8、framing、write admission、bounded stderr、close/exit 分证据与对抗生命周期，并在 macOS live conformance 中承载真实 `surfaceloom-macos-host` 子进程；transport 退出回执本身仍只证明 host 子进程状态，目标应用清理由 session `targetExit` 单独证明。 |
| typed DesktopSession / kernel binding | [`desktop-session`](../../packages/native/src/desktop-session)、[`macos`](../../packages/native/src/macos)、[`windows`](../../packages/native/src/windows)、[`native-binding`](../../packages/test/src/native-binding) | [`desktop-session tests`](../../packages/native/tests/desktop-session)、[`macos v3 tests`](../../packages/native/tests/macos/macos-v3-runner.test.ts)、[`windows v3 tests`](../../packages/native/tests/windows/windows-v3-runner.test.ts)、[`native-binding tests`](../../packages/test/tests/native-binding)、[`live-conformance.sh`](../../native/macos-fixture/scripts/live-conformance.sh) | `live-fixture-tested`（macOS `MacOSDesktopSession` 与 `runCaseV3` 切片）；Windows 切片 `contract-tested` | AX/UIA 类型隔离、Windows/macOS v1 method/action mapping、per-call deadline/signal、late acquisition 与 identity-bound cleanup receipt 均已覆盖；macOS 已在 TCC 授权桌面上完成真实 AppKit UI 与 Reporter v3 验收，Windows 真实 UI 尚未经 TS 绑定运行。 |
| release plan / final manifest contract | [`release docs`](../release/README.md)、[`validators`](../../scripts/release) | [`release contract tests`](../../scripts/tests/release-contract) | `contract-tested` | 37 项测试保留原七包 v1 schema、历史迭代顺序与证据，并以独立 v2 固定当前九包和 `test → llm-judge` 拓扑；同时覆盖最终 bytes/digest/inventory、SBOM/license/provenance/signature evidence 与递归 archive budget。不执行 build、签名、notarization、上传或 registry 发布。 |
| Windows neutral UIA fixture | [`windows-fixture`](../../native/windows-fixture) | [`portable tests`](../../native/windows-fixture/tests)、[`live conformance`](../../native/windows-fixture/scripts/live-conformance.ps1) | `live-fixture-tested`（5 项） | 真实覆盖 invoke、setValue/mirror、strict ambiguity、transient recovery、owned close；没有 Dialog 行为，也没有 TS client/Node transport live。最终报告当前仍需加强来源与 cleanup 收口。 |
| macOS neutral AX fixture | [`macos-fixture`](../../native/macos-fixture) | [`fixture tests`](../../native/macos-fixture/Tests)、[`live conformance`](../../native/macos-fixture/scripts/live-conformance.sh) | `live-fixture-tested`（6 项：5 项标准 fixture 行为 + 1 项 `runCaseV3` 报告链） | 8 Swift model + 14 Node parity/static/artifact tests；TCC 授权 macOS 26.4.1 桌面经 TS `@surfaceloom/native/macos` 与 `/macos/v3` 0 skip 实跑 invoke、setValue/mirror、strict ambiguity、transient tree、owned window close 及 `runCaseV3` Reporter v3 报告链。生成 `.app` 仍不含 Developer ID 签名或公证。 |

## 3. Core capability registry 与 backend 事实

Core 在 [`capabilities.ts`](../../packages/core/src/capabilities.ts) 声明 30 个字符串。声明进入 registry
只代表可用于协商；它不保证任何 backend 已实现。下表标记通用 capability contract：`CT` 表示该
通用合同达到 `contract-tested`，`D` 表示只到 `declared`。它不会因某个较窄的 fixture 行为已有 live
证据就把整个通用 capability 升为 live；已验证的 browser/Windows live 子集以第 2 节和第 4 节为准。
每一行的声明源码均为上述 registry；registry/协商 helper 的测试入口是
[`core.test.ts`](../../packages/core/tests/core.test.ts)，平台行为的源码和测试入口列在表后。

| Core capability | Browser Playwright | macOS Swift | Windows NDJSON host |
| --- | --- | --- | --- |
| `app.launch` | — | CT：owned launch/清理合同 | CT：`session.launch` |
| `app.attach` | — | CT：唯一进程与 attached ownership；会话不可接收输入时拒绝 attach | CT：按 PID `session.attach`；目标完整性级别已证实高于 host 时拒绝 |
| `app.quit` | — | D：Quit menu/shortcut 组件路径 | CT(partial)：owned `WM_CLOSE`，不保证完整退出 |
| `app.terminate` | — | CT：仅 owned process | CT：仅 owned process tree |
| `ui.inspect` | — | CT：AX identifier/label/role 与 strict match | CT：UIA find/findAll/get/batch |
| `ui.invoke` | — | D：AXPress 实现 | CT：UIA Invoke/Select/Toggle/Expand/Collapse/Focus |
| `ui.set-value` | — | D：AXValue 实现 | CT：UIA ValuePattern |
| `ui.wait` | — | D：轮询 exists/disappear | CT：find/findAll wait；batch 本身不 wait |
| `window.inspect` | — | D：按 PID 观察 on-screen window 数 | CT(partial)：创建 session 时定位 root window |
| `window.manage` | — | D(partial)：关闭快捷键、reopen、可见性等待 | —：没有通用 focus/close/minimize/restore API |
| `menu.invoke` | — | D：`MenuComponent` + AXPress | CT(partial)：可对可访问 menu item 做通用 UIA action |
| `keyboard.inject` | — | D：CGEvent shortcut；会话护栏 CT：锁屏、非 console 或不可读时拒绝投递 | 明确 unsupported |
| `pointer.inject` | — | D：显式 `clickCenter` CGEvent API；不是 AXPress 的静默 fallback；会话护栏 CT：锁屏、非 console 或不可读时拒绝投递 | 明确 unsupported |
| `clipboard.read` / `clipboard.write` | — | — | — |
| `drag-drop.perform` | — | — | — |
| `screenshot.capture` | CT；backend 对外 advertise | CT(partial)：库级绑定窗口截图，fake 合同；真实截图未执行，未对外声明该 capability | —：host 协议未暴露；C# 库级绑定窗口截图见第 2 节，`CapabilityCatalog` 未声明 |
| `browser.navigate` | CT；对外 advertise | — | — |
| `browser.dom.inspect` | CT；对外 advertise | — | — |
| `browser.dom.invoke` | CT；对外 advertise | — | — |
| `browser.trace` | CT；对外 advertise | — | — |
| `browser.network.observe` | CT：`observe()` 采集 request/response 事件；`browserCapabilities` 已对外 advertise（v3 surface port 暂未暴露观察动作） | — | — |
| `browser.console.observe` | CT：`observe()` 采集 console/page-error 事件；`browserCapabilities` 已对外 advertise（v3 surface port 暂未暴露观察动作） | — | — |
| `browser.network.proxy` | CT；对外 advertise | — | — |
| `browser.storage.export` | CT：`saveStorageState()` 已实现；`browserCapabilities` 已对外 advertise（v3 surface port 暂未暴露导出动作） | — | — |
| `system.open-save-panel` | — | CT(partial)：只测输入拒绝；真实 panel roundtrip 未测 | D(partial)：desktop root 可遍历；无专用组件 |
| `system.permission.inspect` | — | CT(partial)：doctor 观察 runner AX trust，不是产品 permission-consent 组件；Screen Recording 只在截图前只读预检，未进入 doctor | — |
| `system.notification.inspect` | — | — | — |
| `system.status-area.inspect` | — | — | — |
| `system.elevation.observe` | — | — | 明确不支持 UAC Secure Desktop；没有通用 elevation observation API；doctor 只读报告 host 完整性级别（CT），未对外声明该 capability |

Browser 行为测试主要使用 [`fakes.ts`](../../packages/browser-playwright/tests/fakes.ts)；network/console
观察见 [`observation.test.ts`](../../packages/browser-playwright/tests/observation.test.ts)，storage export 见
[`storage-state.test.ts`](../../packages/browser-playwright/tests/storage-state.test.ts)。macOS 对应源码集中在
[`MacOSApplicationDriver.swift`](../../Sources/SurfaceLoomMacOS/Core/MacOSApplicationDriver.swift)、
[`MacOSApplicationDriver+Accessibility.swift`](../../Sources/SurfaceLoomMacOS/Core/MacOSApplicationDriver+Accessibility.swift)
和 [`MacOSApplicationDriver+AccessibilityActions.swift`](../../Sources/SurfaceLoomMacOS/Core/MacOSApplicationDriver+AccessibilityActions.swift)。
Windows 能力声明与边界见 [`CapabilityCatalog.cs`](../../native/windows-host/src/SurfaceLoom.WindowsHost/Automation/CapabilityCatalog.cs)，
协议合同入口见 [`Program.cs`](../../native/windows-host/tests/SurfaceLoom.WindowsHost.ContractTests/Program.cs)。

## 4. Browser live smoke 的门禁

真实浏览器用例存在于 [`local-smoke.test.ts`](../../packages/browser-playwright/tests/local-smoke.test.ts)
和 [`local-features.test.ts`](../../packages/browser-playwright/tests/local-features.test.ts)，会启动系统 Chrome，
操作 data URL/本地 HTTP fixture，并验证 DOM、严格匹配、trace、截图、observation 和 storage replay。
但两组测试都只有在 `SURFACELOOM_BROWSER_SMOKE=1` 时运行；默认 `npm test` 会报告 skip。
[`run-local-smoke.mjs`](../../packages/browser-playwright/scripts/run-local-smoke.mjs) 在显式
`npm run test:local` 入口设置该变量；自 `34c1c6f` 起，[`ci.yml`](../../.github/workflows/ci.yml) 也为 Ubuntu
的 TypeScript 任务设置 `SURFACELOOM_BROWSER_SMOKE=1`，`8cba0ea` 那次运行中 browser-playwright 为 76/76、0 skip。
本次增量没有据此给 trace、截图、observation、storage 等更宽能力重新定级，只新增了第 2 节“v3 失败自动截图”
一行的定级；这些能力的级别仍以第 2、3 节为准。与其不同，M1 showcase 是 0 skip 的真实 owned Chrome/Chromium
门禁，已经把 Agent 审批切片升级为 `live-fixture-tested`。两类中性 fixture 都不是产品 adapter，
因此都不能升级为 `target-app-tested`。

## 5. 37 个 component manifest 与行为实现

[`catalog.test.ts`](../../packages/component-catalog/tests/catalog.test.ts) 证明当前数量为 37：15 common、
8 system、14 agent。[`helpers.ts`](../../packages/component-catalog/src/helpers.ts) 默认给每个条目同时声明
`macos` 和 `windows`；这只是目录声明。下面的“实现”只列可找到的行为代码，不把通用 AX/UIA 原语
自动算作组件完成。每一行的 manifest 源码分别位于 [`common.ts`](../../packages/component-catalog/src/common.ts)、
[`system.ts`](../../packages/component-catalog/src/system.ts) 或 [`agent.ts`](../../packages/component-catalog/src/agent.ts)，
声明测试均为上述 `catalog.test.ts`；行为专属测试仅在该行明确链接。目录 metadata 的测试不会把行为
级别从 `declared` 升级。

| Manifest | 行为实现源码 | 行为验证级别 | 限制 |
| --- | --- | --- | --- |
| `desktop.common.app-lifecycle` | macOS [`ApplicationLifecycleComponent.swift`](../../Sources/SurfaceLoomMacOS/Components/ApplicationLifecycleComponent.swift)；Windows session lifecycle | `contract-tested`（backend 子合同） | ownership/失败清理测试见 [`MacOSApplicationOwnershipTests.swift`](../../Tests/SurfaceLoomMacOSTests/MacOSApplicationOwnershipTests.swift)、[`MacOSLaunchCompletionTests.swift`](../../Tests/SurfaceLoomMacOSTests/MacOSLaunchCompletionTests.swift) 和 [Windows contract runner](../../native/windows-host/tests/SurfaceLoom.WindowsHost.ContractTests/Program.cs)；没有统一组件 API 或 live fixture。 |
| `desktop.common.window` | macOS [`WindowComponent.swift`](../../Sources/SurfaceLoomMacOS/Components/WindowComponent.swift) | `declared` | 只含可见/隐藏观察；Windows 无 manifest action 对应实现。 |
| `desktop.common.menu` | macOS [`MenuComponent.swift`](../../Sources/SurfaceLoomMacOS/Components/MenuComponent.swift) | `declared` | 无组件测试/live conformance。 |
| `desktop.common.toolbar` | — | `declared` | 只有 [`common.ts`](../../packages/component-catalog/src/common.ts) manifest。 |
| `desktop.common.navigation` | — | `declared` | 同上。 |
| `desktop.common.tabs` | — | `declared` | 同上。 |
| `desktop.common.dialog` | macOS [`DialogComponent.swift`](../../Sources/SurfaceLoomMacOS/Components/DialogComponent.swift) | `declared` | 无组件测试/live conformance。 |
| `desktop.common.alert` | — | `declared` | 只有 manifest。 |
| `desktop.common.form` | partial：macOS TextInput；Windows UIA setValue/invoke | `declared` | 没有 Form 组件或 submit/validation 合同。 |
| `desktop.common.text-editor` | partial：macOS [`TextInputComponent.swift`](../../Sources/SurfaceLoomMacOS/Components/TextInputComponent.swift)；Windows UIA setValue | `declared` | 没有 selection/rich text/typeText conformance。 |
| `desktop.common.search` | — | `declared` | 只有 manifest；底层 setValue 不等于搜索行为。 |
| `desktop.common.collection` | macOS [`CollectionComponent.swift`](../../Sources/SurfaceLoomMacOS/Components/CollectionComponent.swift)；Windows generic UIA Select | `declared` | macOS 只含 count/select；无组件测试。 |
| `desktop.common.context-menu` | — | `declared` | Windows 明确无 pointer injection。 |
| `desktop.common.command-palette` | — | `declared` | 只有 manifest。 |
| `desktop.common.web-view` | —；browser backend 是独立包 | `declared` | 没有 native web-view 到 browser session 的 handoff/binding。 |
| `desktop.system.open-save-panel` | macOS [`NativeFileDialogComponent.swift`](../../Sources/SurfaceLoomMacOS/SystemSurfaces/NativeFileDialogComponent.swift)；Windows generic desktop traversal | `contract-tested`（partial） | [`NativeFileDialogComponentTests.swift`](../../Tests/SurfaceLoomMacOSTests/NativeFileDialogComponentTests.swift) 只测非目录输入拒绝；无真实 dialog roundtrip，Windows 无专用组件。 |
| `desktop.system.clipboard` | — | `declared` | 只有 [`system.ts`](../../packages/component-catalog/src/system.ts) manifest。 |
| `desktop.system.keyboard-shortcut` | partial：macOS `pressShortcut` primitive | `declared` | 没有独立组件或真实输入测试；Windows unsupported。 |
| `desktop.system.drag-drop` | — | `declared` | 两个 native backend 都无该合同。 |
| `desktop.system.status-area` | — | `declared` | Windows desktop root 不等于 tray 组件。 |
| `desktop.system.dock-taskbar` | — | `declared` | 只有 manifest。 |
| `desktop.system.permission-consent` | partial：平台 doctor 安全边界 | `declared` | doctor 不执行 manifest 的 request/cancel 行为。 |
| `desktop.system.elevation-authorization` | partial：Windows 显式拒绝 Secure Desktop | `declared` | unsupported 声明不是 observe/cancel 组件实现。 |
| `desktop.agent.conversation` | — | `declared` | 只有 [`agent.ts`](../../packages/component-catalog/src/agent.ts) manifest。 |
| `desktop.agent.composer` | — | `declared` | 只有 manifest。 |
| `desktop.agent.streaming-response` | — | `declared` | fixture id 只是 metadata。 |
| `desktop.agent.model-picker` | — | `declared` | 只有 manifest。 |
| `desktop.agent.attachment` | — | `declared` | filesystem fixture 未注册可执行 setup。 |
| `desktop.agent.tool-call` | partial：[`reference-agent ledger`](../../examples/reference-agent/src/ledger.mjs) | `live-fixture-tested`（参考行为） | 证明受控 fixture 的 requested/started/completed 与完成 barrier；尚未成为 catalog component 的通用 executable definition。 |
| `desktop.agent.approval` | partial：[`reference-agent cases`](../../examples/reference-agent/cases/approval-cases.mjs) | `live-fixture-tested`（参考行为） | 真浏览器覆盖 deny 0、approve 1、错误执行与不完整 ledger；尚无 native/mixed surface 和通用 component facade。 |
| `desktop.agent.permission-mode` | — | `declared` | 只有 manifest。 |
| `desktop.agent.task-run` | partial：[`reference-agent engine`](../../examples/reference-agent/src/engine.mjs) | `live-fixture-tested`（参考行为） | 有确定性 run completion/ledger barrier；当前 tool executor 同步，尚不能证明执行中 emergency stop。 |
| `desktop.agent.computer-control` | — | `declared` | input-event probe 未实现。 |
| `desktop.agent.emergency-stop` | — | `declared` | 没有停止后完整观察区间证明。 |
| `desktop.agent.session-recovery` | — | `declared` | recovery-state fixture 未实现。 |
| `desktop.agent.artifact` | — | `declared` | 只有 manifest。 |
| `desktop.agent.terminal` | — | `declared` | command fixture/probe 未实现。 |

macOS `MacOSAppSession` 当前确实暴露 7 个行为组件：lifecycle、window、menu、dialog、text input、
collection、native file dialog，入口见 [`MacOSComponent.swift`](../../Sources/SurfaceLoomMacOS/Components/MacOSComponent.swift)。
这 7 个 Swift 类型不是 37 个 manifest 的一一实现，也不实现 TypeScript `DesktopDriver`。
Windows 当前没有对应的 component 类；它提供更低层的 UIA host 与 .NET safe-client 构件。

7 个 fixture catalog 条目同样全部只到 `declared`：源码是
[`fixtures.ts`](../../packages/component-catalog/src/fixtures.ts)，测试只验证 ID 唯一和 manifest 引用可解析。
Core [`FixtureRegistry`](../../packages/core/src/fixture-registry.ts) 能在消费者注册定义，但公开仓库没有为
`desktop.filesystem-sandbox`、`agent.scripted-run`、`agent.tool-fixture`、`agent.side-effect-probe`、
`agent.input-event-probe`、`agent.recovery-state`、`agent.command-fixture` 提供可执行 definition。

## 6. Native bridge 与协议现状

### macOS

- 根 [`Package.swift`](../../Package.swift) 同时发布 `SurfaceLoomMacOS` Swift library 和
  `surfaceloom-macos-host` executable。host 通过 [`SurfaceLoomNativeProtocol`](../../Sources/SurfaceLoomNativeProtocol)
  实现 `surfaceloom.native/1.0` NDJSON framing、host descriptor、deadline/cancel、ownership、action result
  与共享 golden vectors。
- [`SurfaceLoomMacOSHostTests`](../../Tests/SurfaceLoomMacOSHostTests) 覆盖真实 subprocess handshake、
  stdout/wire 隔离、backpressure、迟到 launch/ownership、AX 根就绪等待与超时清理、cleanup single-flight、
  断管与 fake-platform backend 行为（133 项 Swift 测试）。
- `@surfaceloom/native/macos` 与 `@surfaceloom/native/macos/v3` 将 TypeScript 控制器、`MacOSDesktopSession`
  和 `runCaseV3` native surface 接到 `surfaceloom-macos-host`；在用户显式授予 TCC 辅助功能权限的 macOS 26.4.1
  交互式桌面上，[`live-conformance.sh`](../../native/macos-fixture/scripts/live-conformance.sh) 以 0 skip
  实跑中性 `SurfaceLoomMacOSFixture.app` 的 5 项标准行为与 1 项 `runCaseV3` Reporter v3 报告链（GitHub hosted
  `macos-15` CI 无 TCC 授权，默认运行合同测试；fixture `.app` 仍无 Developer ID 签名/公证，无目标产品 App 证据）。
- `SurfaceLoomMacOS` Swift library（不经 stdio host）另有可选动作证据记录器、ScreenCaptureKit 绑定窗口
  截图、合成输入的会话护栏与 doctor `macos.sessionInput`，均只有注入 fake/probe 的合同证据。真实截图在
  任何机器上都未执行（两项 live smoke 在 `8cba0ea` 的 macOS CI 中跳过）；真实锁屏与快速用户切换未实测。

### Windows

- [`HostProtocol.cs`](../../native/windows-host/src/SurfaceLoom.WindowsHost/Protocol/HostProtocol.cs) 保留显式
  legacy NDJSON `0.2`；[`NativeV1Dispatcher.cs`](../../native/windows-host/src/SurfaceLoom.WindowsHost/Host/NativeV1Dispatcher.cs)
  实现严格隔离的 `surfaceloom.native/1.0` 路由、scope/ownership、deadline/cancel 与 operation receipt。
- [`AutomationContracts.cs`](../../native/windows-host/src/SurfaceLoom.WindowsHost/Protocol/AutomationContracts.cs)
  定义 UIA locator、session ownership、element snapshot 和 action；
  [`RequestDispatcher.cs`](../../native/windows-host/src/SurfaceLoom.WindowsHost/Host/RequestDispatcher.cs)
  在单进程内路由请求。
- 合同可执行程序当时登记的 59 个协议/安全检查已在 Windows 11/.NET 8 实跑；当前登记 73 个，`windows-2022`
  CI 在 `8cba0ea` 上实跑 73/73、0 skip。中性 WPF fixture 也通过
  C# process client 完成 5 个不可跳过的 launch → find → action → postcondition/lifecycle live Case。
  该证据不经过 TypeScript client，且 fixture 当前没有 Dialog 行为；5 项 live 未在 `8cba0ea` 上重跑。
- `host.doctor` 的 `windows.integrityBoundary` 只读报告 host 令牌完整性级别，`session.attach` 拒绝已证实
  更高完整性的目标，二者都有合同证据；真实更高完整性目标的 attach 未端到端运行。绑定窗口截图是 C#
  库级 API，未进入 NDJSON/native 1.0 协议；它的真实截图用例截的是测试进程自建窗口，不是中性 fixture。
- 1.0 `element.action` 用 `notExecuted/executed/unknown` receipt 保守表达提交边界，超限响应与 deadline
  fallback 保留 outcome；legacy 0.2 不获得这些语义，也不被重标为 1.0。
- host feature 名称（例如 `uia.semanticActions`）不是 Core capability registry 的直接实现声明；已有
  transport-neutral TypeScript client、真实 Node process transport、typed desktop/kernel contract 与
  `@surfaceloom/native/windows`（及 `/windows/v3`）绑定，Windows TS→UIA 真机运行仍待 `SL-P3-060`。

结论：shared protocol、TS client、Node process transport、Windows/macOS 双端 TS platform binding、macOS 1.0
stdio host、macOS `TypeScript → platform binding → typed DesktopSession / runCaseV3 → shared protocol → AppKit/AX`
真机 6/6（TCC 授权交互式桌面）、Windows 1.0 host 和 Windows C#→UIA live 5/5 已分别落地；Windows 侧
`TypeScript → Windows host → UIA` live（`SL-P3-060`）尚未在交互式 Windows 桌面执行，不能用 macOS TS live
或 Windows C# live 互相替代。

## 7. Reporter 与 Agent loop 的权威边界

Reporter 接受调用方提供的 `CaseSpec + result`，校验状态/验收项关联，按 policy 复制证据，并从
`report.json` 确定性生成 HTML/AI Markdown。其测试证明 schema、脱敏、路径与制品处理；没有代码负责
执行动作、等待 assertion、创建 fixture、完成 cleanup 或核验 tool ledger。输入若错误地声称 passed，
Reporter 只能按现有结构规则检查，不能重新观察产品来推翻它。

Agent loop 接受 Codex rollout、SurfaceLoom trace 或第三方 adapter 输出，归一为
`surfaceloom.agent-loop/v1`，执行输入限制和脱敏，再合并/展示时间线。它按时间和显式 correlation id
组织事件；它没有 run completion/ledger completeness 合同，也不会把时间相邻当作因果，更不应修改
Reporter 或现有 execution kernel 的 verdict。

因此当前两者都是已测试的“结果消费者/视图”能力，不是 runner、Agent fixture、side-effect probe
或最终判定引擎。

### Swift AX 观察与激活的契约补充（SL-P3-015 / SL-P3-065）

原生文件夹选择器在路径跳转后会暂时失效旧 AX 节点。`requireStableAbsence` 仅重新读取
`invalidUIElement (-25202)`，该读取不计入连续缺席次数；其他错误立即失败，超时仍失败。
不重放点击或键盘动作，不扩大权限或改变接口。确定性故障注入验证“缺席、失效、缺席、缺席”
须完成四次读取；持续失效和权限错误不通过。此补充达到 contract-tested，不能据此关闭 TS live
conformance 任务或把所有原生系统面板标为已验证。

绑定进程激活失败时，仅对该进程的主窗口执行一次 AXRaise，然后重新确认前台；不重放原点击/键盘输入。
确定性测试覆盖已激活、一次恢复、缺窗口、前台未确认与进程退出；不据此声称真实 UI 焦点恢复全覆盖。
