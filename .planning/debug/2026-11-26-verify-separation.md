# 本地验证与合并审批分离

已实现并完成全量验收。最终 `bun run verify` 实际退出码 **0**，报告为 **LOCAL VALIDATION: PASSED**：11 pass / 0 fail / 1 skip。唯一跳过是本轮无改动的适配器独立检查；完整覆盖率仍执行适配器套件。合并审批依然 blocked、`readyForMerge=false`，实际标签为空，未加豁免。

正式报告：`artifacts/quality-runs/2026-11-26T13-58-06-233Z/report.md`、`report.json`、`junit.xml`。覆盖率：`artifacts/coverage/2026-11-26T14-36-37-749Z/coverage-report.md`、`coverage-report.json`，5套件全通过，变更行754/777=**97.04%**（门槛90%），`failures=[]`。

用户明确要求修改 verify，保留审批规则，不添加豁免标签。行为面为质量脚本、release/CI 契约与文档；本轮不修改产品运行时代码，不重复已经完成的原生应用/模型实测。

## 实现

- `verify` → `quality:verify` → `quality:gate --mode local`，复用完整非 live PR 检查集合。
- local 只按执行检查及同区域测试证据判定成功；`readyForMerge` 始终 false。报告分别展示本地验证状态、审批要求。未命中的区域跳过可正常通过，dry-run 显示 incomplete。
- `quality:pr`、pre-push、release preflight 保持 PR/发布审批语义。没有给实际运行设置审批标签或 ALLOW_* 豁免。缺少测试仍是 local 失败。
- `scripts/pr/changed-files.ts` 为影响报告和变更行覆盖率提供共同解析。local 有未提交修改时只计算暂存/未暂存/未跟踪文件；干净分支优先 upstream/同名 origin，再主分支；显式 PR_BASE_REF 计算相应分支范围并合入本地修改。branch 模式保留完整分支差异。无效基准或不可比较历史报错；干净 detached 本地状态需要显式基准。
- Git 文件清单以 NUL 分隔，保留中文/空格路径。覆盖率采用 merge-base 到当前工作树的单次 diff，避免行号因本地插入而错位，并计入未跟踪可执行源码。静态 JSON/二进制夹具不计作可执行行，损坏的 TS 仍按未覆盖处理。未修改覆盖率阈值或 baseline。
- 同步 AGENTS 与中英文贡献指南；GitHub change-policy 审批规则保留。

## 验证

- 原因复现：`artifacts/harness-investigation-20261126/verify-separation-red.log`，2 pass / 8 fail，覆盖旧历史混入、upstream、无效基准、中文路径、入口/报告及缺失测试没有使本地失败。
- 初步集成：`verify-separation-integrated.log`，87 pass / 0 fail。
- 最终窄测试：`verify-separation-final-narrow.log`，77 pass / 0 fail（另有新增报告/真实 CLI 进程断言在最终 policy 中执行）。
- 真实 CLI 夹具证明：相同未批准的 CLI 修改，local 执行检查通过时 exit0，pr/release 仍 exit1；删去同区域测试后 local 也 exit1。没有通过豁免标签得到成功。
- 完整 policy 与实际仓库 scope smoke、最终 `bun run verify` 待下方追加正式结果。

补充验证：跟踪分支已配置但引用缺失的场景也先复现失败（`verify-missing-upstream-red.log`），改为保留配置的完整 upstream 引用、由统一校验明确报错，不再回退 main。最终 policy 126 pass / 0 fail（`verify-separation-policy-upstream.log`）；带外部 PR_BASE_REF 的覆盖率夹具隔离检查通过（`verify-coverage-env-isolation.log`）。

实际仓库窄 CLI：`artifacts/verify-separation-smoke/local/2026-11-26T13-46-08-639Z/` local exit0，`artifacts/verify-separation-smoke/merge/2026-11-26T13-46-08-649Z/` pr exit1，二者都是执行 lane 1 pass / 0 fail / 0 skip，只有合并审批影响 pr 的最终退出码。正式全量本地范围为105文件、working-tree、HEAD，不再是旧分支历史的2300多文件。

初次全量 `2026-11-26T13-48-47-112Z` 在补充 missing-upstream 回归后停止已核实的门禁进程树，属于 superseded，不记通过。最终完整重跑为 `artifacts/quality-runs/2026-11-26T13-58-06-233Z/`，日志 `artifacts/harness-investigation-20261126/verify-separated-final.log`。此后冻结实现代码，只追加验收记录。

定向 TypeScript 复核覆盖本轮 gate/PR 生产脚本及新增测试，配置和日志为 `verify-script-types.json` / `verify-script-types.log`。发现并补齐 runner 原有遗漏的 `QualityGateMode` 类型导入后，编译 exit0；该补充只影响擦除的类型声明，不改变执行行为。99个实现相关文件的哈希快照保存在 `verify-separation-source-manifest.json`。正式全量 policy lane 已执行最终126条测试，core115文件与桌面134文件/1260测试、构建通过，服务端及后续覆盖率仍在执行。

本轮约束：不提交、不推送、不发布，不关闭正在运行的用户应用。

## 最终验收

| 项目 | 结果 |
| --- | --- |
| 完整 verify | exit0；mode local；validationStatus passed |
| 审批隔离 | readyForMerge=false；CLI审批要求仍单列；labels为空 |
| 实际范围 | working-tree，基准HEAD，105个当前未提交文件（含前一轮功能改动），不混入release历史 |
| Policy | 126测试通过，包含真实Git仓库、CLI子进程、missing-upstream/invalid-base/Unicode/缺测试/审批拒绝等回归 |
| 核心契约 | 115文件通过 |
| Desktop | 134文件、1260测试及构建通过 |
| Server | 354文件通过 |
| Docs / Native / Quarantine / Persistence | 全部通过；native有2条既有dead-code警告 |
| 覆盖率 | 5套件通过；变更行97.04%；阈值和baseline未修改；tools/utils的既有targetGaps仍诚实保留 |
| 差异与源码完整性 | 常规git diff --check通过；99个实现相关文件哈希无失配 |

本次质量逻辑和文档变更为20个实现相关文件，列表在 `artifacts/harness-investigation-20261126/verify-separation-task-files.json`。最终独立证据在同目录 `verify-separation-final-proof.json`，完整命令日志 `verify-separated-final.log`。报告中的105个工作区改动与本轮20个文件是不同口径：前者包含尚未提交的上一轮功能修复。

本轮不涉及应用运行时行为变化，没有重复已经完成的手工联网/Word/真实模型链路。全量门禁按正常规则执行了相关回归、构建与覆盖率；没有删减必需检查来换取成功。
