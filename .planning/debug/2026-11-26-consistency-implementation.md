# 工作流状态与材料能力实施记录

本轮功能已实现并重新编译运行，保留工作流、专家模式和现有 harness。最终真实模型链路已完成公开来源读取、Word 图文传输、回答后写文件及阶段确认；旧会话显式升级与重启后保留状态也已验证。

最终 `bun run verify`：12 个执行 lane 通过、0 失败、0 跳过，但命令整体 exit=1，因影响报告触发 CLI core 的 maintainer 审批要求。没有加豁免标签，不能称统一门禁全绿或 PR-ready。正式变更行覆盖率 308/322=95.65%（门槛90%），覆盖套件5/5通过。交付无提交、推送或发布。

正式报告：`artifacts/quality-runs/2026-11-26T10-39-45-750Z/report.md`、`report.json`、`junit.xml`；覆盖报告：`artifacts/coverage/2026-11-26T11-17-24-561Z/coverage-report.md`、`coverage-report.json`。本轮实际文件清单与源码 SHA256：`artifacts/harness-investigation-20261126/changed-files.json`、`implementation-source-manifest.json`（57 个已跟踪修改、28 个新文件；排除记录/记忆后的实现相关文件80个）。

后续复核（2026-11-26 20:18，按用户“已测不重复”要求）：80个实现文件哈希全部一致，变更文件集合没有新增/移除；原生应用进程仍运行。通过正在运行的API读取，最终材料会话仍停在阶段确认，stateVersion=12未变化；3份实际工作区文件与验收副本哈希一致。升级夹具仍为v36/paused/stateVersion3、历史v35一条。未发现新增回归证据，没有重复编译/整套测试，没有再修改生产代码。证据 `artifacts/harness-investigation-20261126/followup-current-state-check.json`。

用户已批准聊天中的完整实施计划。按用户仓库规则直接执行该计划，不自动进入 sp-* 工作流。使用测试驱动与有明确边界的原生子代理分工。

初始工作区已有本次诊断记录及项目学习，不覆盖或撤销。原生 app 为之前测试启动，构建和重启遵守 startup guide 和精确 PID 规则。

## 执行包与所有权

| Lane | Owner | Write set | Shared boundary and forbidden drift | Acceptance |
| --- | --- | --- | --- | --- |
| state | leader | workflowCompletionGate.ts, workflowTypes.ts, ws/handler.ts, AskUserQuestionTool, 同区域测试与迁移夹具 | 不改浏览器/Word/升级服务文件；保留暂停、停止和阶段确认守卫 | 重复问答 RED→GREEN，真实 handler+持久化+Write，重问/恢复/失败/旧数据 |
| browser | browser worker | 公共网页能力模块及测试，workflowToolPolicy.ts, tools.ts, expertRuntimeBindingService.ts, conversationService.ts, Playwright/WebFetch, canonical workflow及专家包内容和打包校验 | 不改问答 ledger、handler、workflowTypes、FileRead或升级UI/API；不动专项工作流 | 无Key公共读取、后台接力、可见链接、工具/提示词/包一致，回归测试 |
| document | document worker | FileReadTool及新docx工具辅助模块、同区域测试、读取prompt/UI和必要传输适配 | 不改package/lock（leader负责）、不改浏览器或状态API | .docx正文表格图顺序、分页/限额/模型视觉限制、错误与缓存、旧Read行为 |
| upgrade | upgrade worker | 新升级service及测试，server/api/sessions.ts，同区域desktop API/UI及测试 | 不改handler、workflowTypes或其他worker模块；升级类型放专用模块 | 暂停无待办时显式预览/确认升级，未知/改写模板拒绝，成果与历史保留、幂等 |

每个执行包的来源：用户批准计划；.planning/debug/2026-11-26-harness-experience-review.md；.specify/memory/project-rules.md 和 learnings/INDEX.md；只读项目认知运行器此前已验证本地路径失效，使用限定 live reads。工人必须先读其负责代码和同区域测试，记录RED/GREEN和已知缺口。不能撤销他人的修改。

## 集成与验证

leader统一添加 @xmldom/xmldom 0.9.12 直接依赖并维护两种lock。优先窄测试，集成后依次check:server/check:desktop/check:native、quarantine、coverage、docs与verify（docs不与其他依赖root node_modules的检查并行）。不得降覆盖门槛。新编译后执行游戏参考→联网→Word截图→确认→写文件→阶段确认的真实链路，补充live baseline；保留失败和阻塞，未跑过不得记为通过。

## 当前进度

- 四个实现面均已集成，保留原 harness、专家报告/来源审计和阶段设计。默认开发模板升级为 v36，只给新会话启用；专项 feature/debug 模板包没有改变。
- 状态链路：保存答案按新请求 ID 回放；未答复用原卡片；重问建立新轮次；保存和交付成功后才 ACK；失败可重试；真正暂停/停止/阶段确认不被问答解除。旧字段迁移是增量且幂等，证据不足不自动解锁。
- 公共能力：阶段 1/2、runtime 环境、工具权限、说明和包校验共用规则；该链路禁用 WebSearch，不要求搜索 Key；Playwright 发现与动态页面，WebFetch 读取已知链接。
- Word：Read 共用 DOCX 解析，正文/表格/图片位置、分页与未读提示、内容变化缓存失效；直接向模型提交图片内容块。未知视觉能力仅说明已提交，已知非视觉明确不读取图片。直接依赖与 Bun/npm 锁文件已同步。
- 升级：显式预览+确认，只支持可验证未改写官方 v35→36，暂停且无待办/子任务才能升级，历史快照与成果保留，升级仍暂停。
- 最终执行检查与覆盖率已结束；统一命令仍受 CLI core 审批策略阻断，状态见本文开头及最终验收表。

## 实际运行与证据

证据根目录：`artifacts/harness-investigation-20261126/`（忽略目录，不提交）。所有测试新建会话/夹具，没有对真实历史会话自动升级。

### 最终编译应用完整链路

- 最终侧车重编译：`rebuild-sidecars-final-validated.log`；前端生产构建：`build-desktop-release-candidate.log`；Tauri 开发应用：`final-app.log`。
- 最终应用 API：`http://127.0.0.1:56513`。真实模型 `openai-gpt-6-luna:main:openai-gpt-6-luna-main`。
- 会话 `b627a649-f44f-4d32-aefb-1db9a90a1fb3`，证据 `implementation-workflow-1795683871865/`，运行日志 `materials-final-live.log`。
- 完成游戏参考公开搜索发现→打开 Castle Wars 2 页面→读取已知页面；读取体验报告 7 块、5 张内嵌截图（offset=0），设计说明 171 块分两次读完；正式问询→回答→写入并回读 3 份 `.workflow` 文件→提交阶段成果→停留 `pending-confirmation`。未自动进入下一阶段。资料收集工具有并行，不宣称严格联网先于 Word 的时间顺序。
- 保存了 `session.json`、`state.json`、`timeline.json`、`messages.json`、脱敏事件/工具结果及工作区副本；`phase-confirmation.png` 和 `timeline-ui.png` 为相同桌面前端连接真实 native API 的界面证据。
- `Read` 实际向模型交付图片块，模型回答包含截图文字。路径或工具成功自身不被当作已经理解的证明。
- 界面资料工具分组曾显示 error：原始事件中唯一 `isError=true` 是先读取尚未创建的阶段 `app-framing.md`（文件不存在），随后已创建并回读成功。WebFetch 对已知链接返回正文摘要且 `isError=false`；不把分组角标误报成联网失败。

### 验证接力

- 真实 Google `/sorry` 验证页触发专用接力弹窗；原生 app 中点击“改查其他入口”后释放原页面等待，结果仍明确访问受限、未取得正文、不得当作来源。证据 `browser-handoff-1795682380423/verification-modal.png` 及同目录状态/事件/工具结果。
- 未实测人工成功解开 CAPTCHA；同页完成后的恢复由夹具测试覆盖，不能记为真实完成分支通过。
- 接力强制守卫覆盖 Playwright；没有验证所有并发代理的 WebFetch 都会全局冻结。用户在原页面完成验证后可由健康页检测恢复，不一定点击应用“完成”按钮。
- 补充自然输入（不指定工具/联网）会话 `39eec677-f382-40f2-b1d6-9e9f3ba546b4`，证据 `implementation-workflow-1795685893545/`、`natural-reference-live.log`：模型主动联网，Google 验证明确 skip 后仍再次询问是否完成/skip，之后写文件并到阶段确认。这条运行证明主动联网，但“skip 不再问”子验收失败，不能整条记绿。
- 根因：Playwright 映射把运行时 `EXPERT_HUMAN_VERIFICATION_RECORDED_AS_GAP` 归为 unknown，用户已跳过的说明藏在长URL/账本后；已最小修正为结果开头 `skipped; requiresUserAction=false` 并明确同一 gate 不再重问，仍保留 accessLimited/非证据，新 gate 仍 pending。Playwright+coordinator 46 pass / 0 fail，核心类型复查通过（`check-core-types-after-skip.log`）；等待重新编译应用复测。最终 verify 的 server 此文件与 coverage 在修复后执行。
- 补充修复后重新编译并启动 native 应用（API `http://127.0.0.1:56720`，`rebuild-sidecars-after-skip.log`、`final-app-after-skip.log`）。同一自然输入新会话 `a9e5e974-bcec-4d28-8d77-18f8aad378cc`，证据 `implementation-workflow-1795687283285/`、`natural-reference-after-skip.log`：主动 Playwright，专用 skip 后模型结果明确 skipped，没有再问完成/skip/暂停同一验证。保留材料用途及基础框架两张业务卡片，写文件后到阶段确认，仍未进入开发。本轮搜索受限/无正文，模型如实保留参考未核实，不能算原作身份核实成功；原作核实成功由之前百度/Kongregate链路证明。比较证据 `natural-reference-comparison.json`。

### 旧会话升级

- 隔离夹具会话 `b1153eb3-b7fb-426d-8c1a-6ee358c1b606`，官方 v35 快照；证据 `upgrade-live-1795682247709/`。
- 实际 UI 预览并确认升级：stateVersion 2→3，模板 35→36，runStatus 保持 paused，历史快照条目 1，之前的成果索引/阶段状态/转换历史相同，工作区 snapshot 投影也为 36、历史快照为 35。详见 `before.json`、`after.json`、`projection-proof.json`、`upgrade-preview.png`、`upgrade-confirmed-paused.png`。
- 原生窗口坐标自动化不稳定；升级点击测试使用 Python Playwright 无头浏览器控制同一 React 前端、连接正在运行的 native 服务。不能宣称 native webview 点击本身已经通过。验证页弹窗的原生点击已实际完成。

## 验证台账

| 项目 | 已观测结果 | 证据 |
| --- | --- | --- |
| 问答完成守卫单元 | 21 pass / 0 fail | `completion-gate-final.log` |
| handler 新回归（去重/重问/混合批次/旧wait/失败/暂停/Write） | 4 pass / 0 fail，38 assertions | `question-regressions-final.log` |
| Word 最终传输窄测试 | 37 pass / 0 fail，134 assertions | Word lane 日志/最终 server 统一复跑 |
| Word offset0 与 Read 窄回归 | 28 pass / 0 fail，101 assertions | Word lane 日志 |
| 包确定性及 shipped E2E | 9 pass / 0 fail，721 assertions | shipped pack 最终日志 |
| 桌面完整检查 | 最终 verify 已通过 134 files / 1260 tests，type/build 通过 | 最终 run 的 `logs/desktop-checks.log`；早期独立检查为 1259 tests |
| native 独立检查 | 通过，2 条既有 dead-code 警告 | `check-native-implementation.log` |
| quarantine | 通过，entries=0 / expired=0 | 对应检查日志 |
| live Coding Agent + provider | 7 pass / 1 fail / 0 skip（失败为桌面浏览器启动超时） | `artifacts/quality-runs/2026-11-26T08-25-18-951Z/report.md` |
| desktop live smoke 单独重试 | 1 pass / 0 fail / 0 skip，指定已有 bundled Chromium | `artifacts/quality-runs/2026-11-26T08-45-36-118Z/report.md` |
| 第一轮全覆盖 | 失败：仅 completion gate 旧断言 matcher 改写 actual 对象；已修正重跑通过 | `artifacts/coverage/2026-11-26T08-12-30-374Z/coverage-report.md` |
| 最终 `bun run verify` | 12 pass / 0 fail / 0 skip；整体exit1，CLI core审批阻断 | `artifacts/quality-runs/2026-11-26T10-39-45-750Z/`、`verify-final-retry.log` |

门禁追加：`09-07-34-506Z` 完整结束为 11 pass / 1 fail / 0 skip；唯一失败 lane 是 coverage，根因是 handler 测试全局 spy 被其它会话异步回调影响（不是当前测试会话真的发起恢复）。将“不发起恢复”断言限定当前 sessionId 后，整个 handler 文件在覆盖率模式重跑 223 pass / 0 fail，814 assertions。当前完整重跑为 `artifacts/quality-runs/2026-11-26T10-39-45-750Z/`，日志 `verify-final-retry.log`，未放宽门槛。

门禁影响报告以当前 release 分支的比较范围计算出 2302 文件，包含分支既有历史，不能视为本轮实际 diff。它还记录 CLI core 变更需要 maintainer 的 PR 标签/审批；没有添加豁免标签，也不据本地测试通过宣称已经满足合并/发布审批。独立本轮文件集以 `git status --short` 为准。用户本轮仅要求实现和验证，没有请求提交、PR、推送或发布。

旧格式保守恢复复核追加：新增失败回归证明，仅当前 `runStatus=waiting_for_user` 不能排除旧版本覆盖过真实暂停。现在回答/回放恢复共同检查最近控制转换和 active WorkflowRun 的暂停/停止/取消证据；明确 resume 或当前阶段 retry 后可以恢复，不回放旧暂停阻止新决定。`historical-control-red.log`→`historical-control-green.log`，完成守卫与 handler 合计 245 pass / 0 fail，895 assertions，`check-core-types-historical-control.log` 通过。该修复发生在最终重跑的 server lane 之后、完整 coverage 对该文件执行之前；因此额外重跑上述同区域整文件及核心类型，完整 coverage 后续使用最终代码。前端未变。已再编译侧车（`rebuild-sidecars-historical-control.log`），原生运行记录 `final-app-historical-control.log`，将补充最后的真实执行证据。

最终代码真实整链：native API `http://127.0.0.1:59672`，会话 `bdb05fd4-00c8-4f3b-a9b5-771d9982a36b`，证据 `implementation-workflow-1795693042017/`、`materials-final-historical-control.log`。公开搜索发现→WebFetch 取得实际来源正文→Read offset0 返回 5 个真实图片内容块/7块体验报告及171块设计说明→2批问答→3次 Write 并回读→提交并停在阶段确认，`acceptance-proof.json` 自动断言上述关键结果。模型具体引用截图中的 `WORKFLOW_EXECUTION_SUSPENDED` 及材料缺失提示；它的总结把5张误写成4张，数量以原始工具结果为准，不能将模型计数误述当成解析器少传图片。没有声称五张都被完整理解。旧升级夹具经重启读取仍36/paused/历史35/stateVersion3，见 `upgrade-live-1795682247709/after-native-restarts.json`。

覆盖率诊断合并（不作为通过门禁）：旧失败轮的各独立 LCOV 合并显示已跟踪变更行 292/314=92.99%，90% 门槛；正式结果仍以最终 verify 新跑的完整覆盖报告为准。新模块另有同区域窄覆盖记录，不因未跟踪文件未进入 git diff 就豁免。

将新建未跟踪生产文件以及 `src/components/messages`、公共接力模块也纳入诊断后，共 755/788=95.81%；结果在 `coverage-diagnostic.json`。该诊断来自失败轮的逐文件 LCOV，仅用于提前寻找遗漏，不替代正式覆盖门禁。

## 已知失败与重试保留

最终验收追加（以下早期记录均保留作为过程证据）：

- 正式覆盖率5个套件全部通过，`failures=[]`，变更行95.65%，完成守卫本轮变更107/107、handler73/81。工具与utils全局低于60%的 `targetGaps` 是既有债务信号，没有调低baseline/threshold。
- 使用该正式通过轮的LCOV扩展统计未跟踪新文件及额外公共runtime/CLI区域：771/795=96.98%，`coverage-final-expanded.json`。这是补充覆盖证据，官方门禁仍以其自身报告为准。
- 最终server354文件、desktop134文件/1260测试、adapter29文件/352测试、docs、native、quarantine和persistence-upgrade均通过。native保留2条既有dead-code警告。完成守卫最新22条及handler223条整文件共245条已额外通过，且正式coverage已执行最终源码。
- 最终整链同一会话的界面与时间线截图已保存于 `implementation-workflow-1795693042017/phase-confirmation.png`、`timeline-ui.png`，通过相同React前端连接最终native API拍摄；原生验证接力截图另存于前述handoff目录。临时取证浏览器及1430端口已关闭，原生应用仍运行。
- 统一verify最终仍exit1的唯一额外阻断是impact中的CLI core审批策略。12个执行lane全部通过，0失败0跳过；最终比较范围2303文件包含分支历史，非本轮85个文件。没有写豁免标签、没有改变策略来使结果变绿。
- 人工成功解开CAPTCHA、进程崩溃/磁盘故障跨文件原子性未实测。自然输入材料缺口问询与网站验证重复问询已区分，不把保留的业务确认卡片误称重复验证。

- 首轮独立 server 检查在实现中间态启动，发现 v36 包声明镜像、旧版本断言和 matcher 测试对象变异；已分别修正窄回归，全量由最终门禁重新验证。
- 第一轮 verify `08-38-46-872Z` 在桌面测试发现 union 类型断言错误，修正后停止已识别的门禁进程树并全量重启；该轮是 superseded，不能算通过。
- 最初侧车重建与桌面 smoke 同时使用 staging Chromium，Windows EACCES；浏览器退出后重建成功。最终验证避免并发占用。
- 第一条材料驱动脚本导出 timeline limit=300 超过接口 max200，实际任务已经成功；修正导出参数后最终新会话完整跑过。该400不是 app 执行故障。
- 未降低 coverage baseline/threshold，未更改共享 settings 的全局格式，未提交/推送/发布。

这些真实新会话与确定性回归可证明当前修复行为；不能把本轮新复现直接认定为带教历史报告每个现象的确定归因。
