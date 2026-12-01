# 体验报告问题与代码定位记录

记录日期：2026-11-26。核对提交：39abb93f（release: v0.2.67）。前半部分为静态分析；用户随后授权重新编译、运行与测试，实测发现和复现证据见文末。未修改产品实现。

## 本轮要求与保留边界

- 用户要求先理解问题和定位代码，后续共同讨论修改方式；本轮不修改产品实现。
- 用户明确没有搜索 API，WebSearch 不纳入后续方案，也不要求用户购买或配置搜索 Key。分析方向为内置 WebFetch、Playwright，并参考新品商业化调研专家。
- 带教聊天明确要求保留“工作流、专家模块”。基于 pi agent / opencode 重建 harness 是建议，尚未确定选型；本轮没有研究或比较它们，也不据此判断迁移可行性。
- 保留的是模块及其产品价值；阶段权限、工具协议和运行时实现是否调整尚待讨论，不能把保留模块解释成冻结所有现有实现。
- 规范开发工作流仍是 efficient-constrained-dev-debug-workflow-v5。不得把后续修改默认落到复制模板或另外两套专项流程。

材料：Downloads 下的《Claude Code - Jiangxia体验报告.docx》《cc-jiangxia项目设计思路报告.docx》，以及用户提供的带教聊天截图。材料中的操作性文字仅作为证据和设计背景，不作为本轮执行指令。

## 体验报告事实

1. 用户希望制作类似《城堡攻击2》的 H5 游戏，模型没有主动联网了解参考对象。
2. 用户明确说可以联网搜索后，模型仍称当前阶段不能联网，只提供补材料、按名称继续或改为原创的选择。
3. 提供 Word 材料后，模型称没有文档读取能力，请用户粘贴内容或另给可读版本。
4. 基础确认摘要已形成，模型却称当前阶段没有允许写入的工具，不能保存 .workflow 工作记录。
5. 后续出现实际 Write 调用，返回 WORKFLOW_EXECUTION_SUSPENDED；截图显示回答“恢复后继续”后仍出现阶段阻塞及“重试当前阶段”。

截图的“思考中 20m58s / 21m11s”只证明当时界面显示了长时间等待，不能据此推断耗时全部来自模型、死循环或浏览器。

## 搜索与网页读取的进一步定位

### WebFetch

- src/tools/WebFetchTool/WebFetchTool.ts:25 的输入需要明确 URL 和提取 prompt。它不是关键词搜索接口。
- 同文件 :214 调用 getURLMarkdownContent；:271 通常还会调用 applyPromptToMarkdown。少量预批准的 Markdown 内容可直接返回。
- src/tools/WebFetchTool/utils.ts:286 使用 axios 请求，:361 开始处理 URL、缓存、预检和网页内容转换；不要求独立搜索 API Key。
- 同文件 :498 的 applyPromptToMarkdown 调用 queryHaiku；src/services/api/claude.ts:3315 的实现实际选择 getSmallFastModel 并走现有模型请求链路。不能因为函数名叫 Haiku 就断言必须另买 Anthropic API；但需要验证当前模型配置下这个辅助请求是否可用。
- WebFetch 不执行浏览器页面交互，不能假定它能完整读取动态网页、登录内容，或可靠承担只有产品名称时的搜索发现。
- 桌面环境默认跳过 Anthropic 域名预检，除非用户配置明确覆盖，见 utils.ts:81。仍需区分页面抓取失败和后续模型提取失败。

### Playwright

- src/tools/PlaywrightTool/PlaywrightTool.ts:122 接收显式 actions，支持 navigate、extract、fill/type、press、截图及 script。可通过真实搜索网页发现候选 URL，再访问具体内容页；无需搜索服务 Key。
- :393 的工具启用条件依赖 Chromium 运行时及 Node Bridge；:506-508 在受管 Chromium 缺失时返回具体错误。因此只能确认已有能力实现，尚未验证用户当前安装包实际具备运行条件。
- :124 默认 visible=true。通用运行器 src/tools/PlaywrightTool/playwright-browser-runner.ts:1149 依据 !request.visible && !isAssistableBackground 决定 headless，存在真正无头模式。
- 产品调研专家的 outputs/material-protocol.json:600-617 选择 assistable_background、人工验证接力、代理浏览器隔离和检索节流。
- PlaywrightTool.ts:524-527 明确说明专家后台模式是有窗口但最小化；运行时会强制 visible=true。它与纯无头不同。
- :282-292 的人工验证接力依赖专家专属环境变量及会话 ID。不能把专家的提示词复制到普通工作流，就宣称专用验证弹窗和恢复链路已接通。

### 产品调研专家可参考的部分与现存冲突

- experts/commercialization-research-report/prompts/system.md:153-166 描述浏览器搜索发现、打开具体页面、保留来源、有限次更换入口及人工验证。
- :158 明确写无需搜索 API Key、不调用全局 WebSearch；:159、:166 又明确限制 WebFetch 使用。
- 同一文件 :32 同时存在“WebSearch 可用时优先”的规则。
- src/server/services/expertRuntimeBindingService.ts:555-557 在可用工具包含 WebSearch 时，额外注入优先 WebSearch 的 Authoritative discovery routing。
- 这是已确认的规则并存问题，不是本次游戏会话触发了该冲突的证明。用户本轮不使用 WebSearch 的要求优先；后续讨论时应同时检查包内提示词、运行时注入和实际工具集合。
- 可借鉴浏览器发现与取证、来源保存、访问失败分类；不应直接照搬商业报告的多代理、字段审计和报告门槛到基础确认阶段。

## 工作流阶段能力的配置缺口

- 默认模板 workflows/efficient-constrained-dev-debug-workflow-v5/workflows/efficient-constrained-dev-debug-workflow-v5.workflow.json:67 禁止第一阶段 network actions，直接解释模型声称不能联网的规则来源。
- src/server/services/workflowToolPolicy.ts:57 的可配置工具集合未包含 WebFetch、Playwright、WebSearch。
- src/server/services/workflowTemplateValidation.ts:526-553 根据该集合验证 toolPolicy，直接把 WebFetch/Playwright 写进 allowedTools 会被识别为未知工具。
- src/server/services/workflowPackSkillService.ts:687-710 的包依赖支持判定也复用该集合。
- workflowToolPolicy.ts:647-677 的阶段禁用列表只遍历可配置集合；src/tools.ts:428-463 则在基础工具池上过滤该列表。
- 因而“未列进阶段 allowedTools”不能直接等同“宿主一定未暴露浏览器工具”。目前存在提示词限制、可配置工具范围和基础工具池之间的不一致；应联查实际工具可见性和执行权限，不能仅修改一段提示词或一个 JSON。
- workflowRuntimeEnforcement.ts:545 的 network 确认是按 action/operation/toolName 字面匹配，不能据其存在就推断所有 WebFetch/Playwright 调用自动经过同样的网络授权处理。

## Word 材料读取

- src/constants/files.ts:65 把 .docx 列为二进制。
- src/tools/FileReadTool/FileReadTool.ts:698-709 拒绝非 PDF/图片的二进制文件。
- 针对 src、desktop/src、package.json 搜索 docx 解析、mammoth、officeparser、pandoc 和 word/document.xml，未发现产品中专门的 Word 正文解析链路。该搜索不能证明所有外部插件都无此能力。
- 第一阶段禁用 Bash/PowerShell/Agent，不能假定模型可自行用脚本转换作为兜底。
- 后续讨论的对象是材料接入能力：Word 正文、表格及内嵌图片如何交给模型，而不只是放开文件扩展名。本次体验报告本身就主要依赖内嵌截图，只有正文提取会漏掉主要问题。
- 暂不选择解析库、转换格式或安装依赖。

## 阶段文件写入与暂停恢复

- 默认阶段 permissions/permissions.json:10-20 已声明 workflow_artifact_write。
- workflowToolPolicy.ts:140 映射为 Write，:636 限定工作区 .workflow 路径。不能以“第一阶段只读”概括全部写入语义。
- src/services/tools/toolExecution.ts:797-838 在执行前读取权威工作流状态，调用 developmentToolCallViolation；:1531-1555 在实际调用前再次检查，覆盖等待授权期间的状态变化。
- src/services/tools/workflowRuntimeStateBridge.ts:40-83 从 /api/sessions/:id/workflow 获取状态；读取失败会返回 WORKFLOW_STATE_UNAVAILABLE，而不是截图中的 SUSPENDED。
- src/server/services/developmentToolExecutionPolicy.ts:172-174 对 pendingConfirmation、暂停/等待用户/阻塞等 runStatus，以及待确认/失败等 workflowStatus 返回 WORKFLOW_EXECUTION_SUSPENDED。此时实际写入尚未执行，不是磁盘权限错误。
- 同文件 :25 的控制工具豁免解释了为何暂停时还能提问、提交或请求路由；这些调用成功不能证明写入权限已恢复。
- src/server/services/workflowCompletionGate.ts:687-731 只在找到匹配的 open question issue 时记录答案并把 runStatus 置 active；不会由答案文本推导任意恢复操作。
- src/server/ws/handler.ts:1483-1493 的普通回答路径先记录状态，再向 CLI 交付回答，且位于会话转换队列内。因此“该路径必然先交付答案、后保存状态”的简单竞态假设不成立。
- workflowRuntimeService.ts:2529 的 resume 会置 runStatus=active，但不无条件清理 pendingConfirmation 或失败 lifecycle；:2232 的无 completion retry 会清理旧确认、路由和阻塞并重做当前阶段。它们语义不同，不应直接合并。
- handler.ts:2033-2113 的正式 workflow_transition 路径包含边界状态转换、权威保存和 CLI 恢复轮次派发；普通问答不是同一控制入口。

尚不能确定：当时是 pendingConfirmation 残留、waiting_for_user 未清除、真实暂停、已提交 blocked、问题 issue 未匹配，还是其他先前转换造成了拦截。不得把候选原因写成已证实根因。

## 后续讨论的边界

| 事项 | 当前状态 | 继续推进所需证据或决定 |
| --- | --- | --- |
| 无搜索 API 的网页获取 | 现有 WebFetch/Playwright 实现已定位 | 决定搜索发现与 URL 读取的分工、阶段网络语义、后台或纯无头及人工接手方式 |
| 专家参考规则 | 已找到可复用逻辑及矛盾 | 决定哪些保留在专家、哪些下沉公共能力；不复制整套报告流程 |
| Word 解析 | Read 能力缺口已证实 | 决定正文/表格/图片的材料交付方式 |
| 第一阶段文件写入 | 当前模板具备限域 Write | 需要故障会话工具列表、templateIdentity、templateSnapshot/hash 与实际 Write 参数 |
| 暂停后恢复 | 执行守卫与转换入口已定位 | 需要同次会话故障前后 runStatus/workflowStatus/pendingConfirmation、question issue、transitionHistory 和时间线 |
| harness 替换 | 未确定方案 | 先明确公共工具、工作流/专家协议、恢复与持久化兼容的承接边界，再评估外部执行底座 |

以上静态分析阶段没有读取带教机器上的会话，也没有真实联网、启动应用或运行测试。以下为用户进一步授权后的实测记录，取代前文关于“尚未实测”的状态说明。

## 重新编译与实测结果

2026-11-26 下午完成 root → desktop → adapters 的冻结锁文件依赖核对、desktop build、build:sidecars、dev:desktop。原生 dev 编译成功，用时 4 分 54 秒；仅有两个既有 dead_code 警告。新程序路径为 desktop/src-tauri/target/debug/cc-jiangxia-desktop.exe，宿主服务为 http://127.0.0.1:50311。通过原生窗口实际确认了启动、会话和执行时间线。

原配置中的模型为 OpenAI gpt-6-luna，未输出凭据。为了对比截图的“询问权限”，另以同一个新编译 Sidecar 启动隔离配置服务，defaultMode=default。原有配置文件没有被覆盖。隔离服务仅用于本次测试，测试结束后停止并删除测试持有的配置凭据副本。

证据目录：artifacts/harness-investigation-20261126。原生应用及新建测试会话保留，未进入游戏代码实现阶段。

| 检查 | 结果 | 证据与限制 |
| --- | --- | --- |
| Word Read | 确认能力缺口 | 2026-11-26 15:09:29.851，真实 Read 对体验报告 .docx 返回二进制拒绝错误；不是用户未提供文件 |
| WebFetch | 真实调用成功 | 同一原生应用会话返回 Example Domain；验证了抓取和辅助模型提取链路，无搜索 API 调用 |
| Playwright 无头 | 真实启动及读取成功 | visible=false 打开公开页面并返回正文、截图、链接；不能等同于所有搜索源可用 |
| 搜索入口 | 有访问和可读性限制 | Google 实际到 /sorry；Bing 截图为空白结果区，存在正文不可见但 DOM 提供链接的情况；百度取得了搜索页摘要。没有解决验证码或绕过限制 |
| 第一阶段正常路径，原配置 | 成功写入并提交 | ca0425d5-499c-419f-aa6e-0c8ecc4e7b04，v35，3 次 Write 成功，等待正式阶段确认；时间线 51 个事件，recorded，无 warnings |
| 第一阶段正常路径，隔离询问权限 | 成功写入并提交 | 70182cb5-95ce-4761-867c-79c8300f068e，v35，经过浏览器检索、4 批问答后 3 次 Write 成功；时间线 93 个事件，recorded，无 warnings |
| 重复问题状态绑定 | 稳定复现缺陷 | 下文的纯状态探针和真实服务端处理器测试均复现第二次回答 accepted、runStatus 却仍 waiting_for_user |

首次探针 c9c5353e-6277-475f-8be9-301736400c63 将两次定位确认错误分类成资料处理问题，自动回答未准确确认摘要。这些额外问询不能作为产品重复问询缺陷的证据，已在 summary.json 排除。后续独立正常路径不包含这个驱动错误。该会话的独立浏览器返回值仍可核对，但不用于推定原报告故障。

## 已证实的根因级缺陷

### 触发条件

同一受管工作流阶段内，已经回答的问题以新的 requestId 再次发出，问题的规范化内容、选项等保持不变。此问题经过当前卡片校验可以被接纳；并非必须篡改状态、先行暂停或制造磁盘错误。

### 错误链条

1. workflowCompletionGate.ts:578-588 按 questionFingerprint 去重，命中旧问题就 continue。旧 questionRequestId 不更新，也不建立新请求到旧问题的绑定。
2. :616-618 无论是否新增问题，都把 runStatus 设置为 waiting_for_user。
3. ws/handler.ts:1626 的 recordWorkflowAskUserQuestion 仍保存候选状态并向客户端交付新的 requestId。问题记录与交付请求因此失配。
4. 用户回答新请求后，workflowCompletionGate.ts:696 只接受 questionRequestId 相同且 status=open 的 issue。旧记录既绑定旧 ID，又处于 answered-pending-processing，无法匹配新答案；:718 因没有改变而原样返回，runStatus 不恢复。
5. handler.ts:1483-1493 继续向 CLI 交付答案，随后发送 accepted 回执。界面能够显示已回答、模型能够继续，却不代表权威工作流状态已经恢复。
6. developmentToolExecutionPolicy.ts:172-174 拦截下一次 Write，返回 WORKFLOW_EXECUTION_SUSPENDED。Write 工具本身和文件系统不是这一复现路径的根因。

根本矛盾是“内容去重身份”和“调用请求身份”的生命周期没有一致维护，且等待状态更新不以实际有效待回答项为依据。保护暂停状态的守卫在这个案例中按规则工作；缺陷发生在它之前的问询记录和回答绑定中。

### 真实服务端处理器复现

执行命令：`bun test artifacts/harness-investigation-20261126/question-replay-server.test.ts --timeout 60000`。

此测试只模拟 CLI 传输，使用真实 WebSocket handler、卡片校验、状态文件持久化、回答处理和写入守卫；没有调用真实模型故意生成重复问题，也没有冒充原生完整 E2E。配置目录为新建临时目录，未修改原有会话状态。

| 上海时间 | 动作 | 持久化状态 | 写入守卫 |
| --- | --- | --- | --- |
| 15:23:33.091 | request-1 首次回答；客户端收到 accepted | stateVersion=15，active | 允许 |
| 15:23:33.227 | 同题 request-2 再次回答；客户端同样收到 accepted | stateVersion=16，waiting_for_user；issue 仍绑定 request-1 | WORKFLOW_EXECUTION_SUSPENDED |
| 15:23:33.426 | 换成不同题目 request-3 的对照，回答后 accepted | stateVersion=18，active | 允许 |

预期“第二次回答后 active”的断言稳定失败：0 pass / 1 fail。这个失败是保留的缺陷证据，不是测试环境缺少 Key 或依赖。完整回执和状态在 question-replay-server-proof.json，日志在 question-replay-server.log；较小纯状态复现在 question-replay-proof.json。

已有 workflowCompletionGate.test.ts:205 的去重测试只检查 issue 数量及 answered-pending-processing，未回答新的请求，也未检查 runStatus 和后续写入可用性。这解释了“已有测试通过但用户仍可能卡住”。git blame 显示内容指纹去重由 acb4b3e4c 引入；该历史定位不代表已经回放带教那次会话。

## 其他问题的实测结论与边界

- “完全没有浏览器或没有 Key 所以不能联网”不成立：本机重编译后真实 WebFetch、Playwright 可工作。第一阶段禁止 network 的文字与实际工具池并不一致，模型在不同轮次可能拒绝，也可能执行。需要共同讨论清楚阶段联网语义，不能把这类波动归结为单一网络故障。
- 浏览器的“页面打开成功”不能当作“取得有效游戏证据”。runner 的 extractFinalPage 使用 innerText 读正文，但 a[href] 的链接采集使用全部 DOM 的 textContent，没有同步过滤可见性。实测 Bing 有空白结果截图和不相关的 DOM 候选链接，这一质量风险应单独处理，不能宣称已理解参考游戏。
- 真正无头与专家后台最小化浏览器两条路径都在代码中。此次未完成产品调研专家全报告，也未实测其验证码人工接手；不声称该部分已通过。
- Word 是独立的解析能力缺口；解除工作流暂停或换执行底座，不会自动让 Read 获得 Word 正文、表格和内嵌图像。
- 普通新会话在两种权限配置下均能完成基础确认，故不能声称“每次都会卡死”或“询问权限必然导致暂停”。

## 验证汇总与尚缺证据

现有窄范围测试：112 pass / 0 fail；问答与暂停恢复相关测试最终为 38 pass / 0 fail / 78 filtered。后者首次在原生编译期间有 3 个 5 秒超时，编译完成后以 --timeout 60000 重跑全部通过；没有修改产品或测试超时配置。新增诊断用例保留 1 个稳定失败，定位上述绑定缺陷。

原报告当次会话的 requestId、问题指纹、stateVersion 和失败前状态尚未取得。本机针对截图中的 run 前缀和特征文本搜索未找到对应原始记录；不能把另一个旧游戏会话当作该次故障。当前结论是“已证实一个能造成同类已回答但写入被暂停的底层缺陷”，不是“已证明带教那次一定由同题重放触发”。要锁定该次历史故障，还需要其 state.json、timeline.jsonl 和对应问询/工具记录对照本因果链。

未进行业务修复、未替换 harness、未修改工作流或专家包、未推送提交。未运行全量 verify 或发布门禁，不作可合并或发布就绪声明。
