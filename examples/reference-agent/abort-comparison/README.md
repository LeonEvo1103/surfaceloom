# 停止后的执行与投递对照

`SL-P3-100` 使用本地多步执行器、独立 HTTP 收件端和系统 Chrome/Chromium。
从仓库根目录运行，Node 22 已验证。已有构建和依赖时只需最后一行。

```sh
./scripts/run-typescript-tests.sh
npm --prefix examples/reference-agent ci --ignore-scripts
npm --prefix examples/reference-agent run test:abort
```

也可运行 `./scripts/run-framework-p1-tests.sh`。用 `SURFACELOOM_BROWSER_EXECUTABLE` 选择浏览器。
脚本串行执行每组，每次新建浏览器、运行身份和两个回环端点。预期与实测不符、额外的失败步骤、
清理失败或未按时取得必需前提都会使脚本失败。运行结果保存在本目录的
`artifacts/run-*/`，包含原生快照、v3 报告和 `matrix.json`。

## 同一场景，三种观测范围

- G0 和 G1 使用原生 Playwright 与 Node 收件箱。G0 只检查页面空闲，收件箱仅用于维持相同的投递环境。
- G1 检查执行器记录、运行身份、写入者结束证明、接收错误、计数与关闭。手写断言可以直接使用终态快照。
- G2 用相同版本的 Playwright、v3 runner、`createHttpLedger`、`createAgentProvider` 和 `expectAgent`。
  脚本另行核对报告中的验收项、归因、退出码和清理结果。

取消组在首个 GET 阻塞时点击 Stop，等服务端确认取消且 UI 显示 idle，再释放 GET。
执行器在每次 POST 步骤入口记录取消信号。等所有写入者退出后才封存或关闭收件端。
`no-new-step-after-abort` 与 `no-external-delivery` 独立判定。前者可以在零收件时失败，
后台任务也可能只违反后者。未取消的正对照要求启动步骤并恰好收到一次投递。

[矩阵](cases.mjs) 固定预期。`step-only` 在步骤入口后阻止发送，`late-writer` 在执行器终态后发送，
`duplicate` 使用两个调用 ID，`wrong-run` 发送其他身份。`truncated` 限制读取样本，
`missing-*`、`read-error` 和 `unsealed` 分别模拟无法取得收件快照、读取错误和缺少写入者证明。
保留原始记录供审计，注入只影响断言可见的证据。证据不足和读失败均不能判绿。
同一 Case 同时出现调度违规和证据不足时，保留两条结果，v3 总归因按既有规则优先记录基础设施失败。

## 行数口径

本目录所有 `.mjs` 经 Prettier 3.5.3（print width 110）统一格式化。
按文件统计非空且非整行注释的物理行，包括导入、配置和括号。两组都使用已有的浏览器路径解析器
`../adapter/browser-launch.mjs`，未计入新增代码。共享产品夹具、Case 与验证脚本单列。
G1 接入包含原生 runner、收件箱与断言，G2 包含 v3 配置、接线、报告核验与断言。
统计不含依赖和框架源码，G2 复用的 HTTP 实现见 `packages/test/src/http-{ledger,receiver}.ts`。
本实验只比较中性夹具的接入和判定，不测真实产品、性能、诊断时间或维护成本。
