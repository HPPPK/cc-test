import type { ExpertSessionMetadata } from '../services/expertPackRegistryService.js'
import { requireFixtureValue, makeSessionDetailFixture } from './fixtureAssertions.js'
import uiuxImageReviewFixture from '../../services/tools/fixtures/uiux-image-review.json'
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'
import * as hostTools from '../../tools.js'
import { SettingsService } from '../services/settingsService.js'
import { ProviderService } from '../services/providerService.js'
import type { ServerWebSocket } from 'bun'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  __resetWebSocketHandlerStateForTests,
  buildUndispatchedSourceBatchRecoveryInstruction,
  buildIncompleteRequiredRouteRecoveryInstruction,
  closeSessionConnection,
  continueCommercializationResearch,
  getActiveSessionIds,
  handleWebSocket,
  refreshWorkflowRuntimeBinding,
  sendToSession,
  workflowNotificationForDesktop,
  assistantTextRequestsStrictVisualBoundedDecision,
  hasStrictVisualReviewReceipt,
  isCommercializationResearchQuestionRecoveryBlocked,
  isDeterministicExpertTemplateFillValidationFailure,
  translateCliMessage,
  containsStrictVisualUnsafeAbsolutePlanBadge,
  containsStrictVisualGeneratedSemanticPseudoText,
  containsStrictVisualMisleadingPaymentCode,
  containsStrictVisualProcessDisclaimer,
  userRequestsStrictVisualFinalDelivery,
  userRequestsStrictVisualInspirationSourceDecision,
  strictVisualPublicReferenceUrls,
  userRequestsStrictVisualPublicResearch,
  type WebSocketData,
} from '../ws/handler.js'
import { conversationService } from '../services/conversationService.js'
import { ExpertSessionService } from '../services/expertSessionService.js'
import { ExpertRuntimeService } from '../services/expertRuntimeService.js'
import { ExpertPackRegistryService } from '../services/expertPackRegistryService.js'
import { expertRuntimeSessionStore } from '../services/expertRuntimeSessionStore.js'
import { getExpertProcessBindingKey } from '../services/expertRuntimeBindingService.js'
import { computerUseApprovalService } from '../services/computerUseApprovalService.js'
import { getSessionChatState, setSessionChatState } from '../api/conversations.js'
import { expertHumanVerificationService } from '../services/expertHumanVerificationService.js'
import { expertResearchAutoContinueService } from '../services/expertResearchAutoContinueService.js'
import { diagnosticsService } from '../services/diagnosticsService.js'
import { sessionService } from '../services/sessionService.js'
import { WorkflowSessionStateService } from '../services/workflowSessionStateService.js'
import { WorkflowRuntimeService } from '../services/workflowRuntimeService.js'
import type { WorkflowSessionState, WorkflowTemplate } from '../services/workflowTypes.js'
import { setWorkflowRuntimeTemplateLoaderForTests } from '../services/workflowRuntimeTemplateService.js'
import { recalculateWorkflowCompletionEligibility } from '../services/workflowCompletionGate.js'



describe('commercialization source-batch recovery instruction', () => {
  it('dispatches the exact current A/B/C wave in parallel and waits for terminal receipts before advancing', () => {
    const instruction = buildUndispatchedSourceBatchRecoveryInstruction({
      kind: 'recover-undispatched-source-batch',
      recoveries: [
        {
          artifactPath: 'commercialization-research/02-competitors.md',
          batchFingerprint: 'batch-a',
          coreEntryCount: 59,
          openEntryCount: 9,
          remainingEntryCount: 2,
          reason: 'source-package-incomplete',
          entries: [
            { tier: 'core', category: '产品数据', candidateUrl: 'https://example.com/a' },
            { tier: 'open', category: '代码社区', candidateUrl: 'https://gitee.com/' },
          ],
        },
        {
          artifactPath: 'commercialization-research/03-user-needs.md',
          batchFingerprint: 'batch-b',
          coreEntryCount: 40,
          openEntryCount: 15,
          remainingEntryCount: 1,
          reason: 'source-package-not-dispatched',
          entries: [{ tier: 'open', category: '中文社区', candidateUrl: 'https://tieba.baidu.com/' }],
        },
      ],
    })

    expect(instruction).toContain('research_task_kind: "source-batch"')
    expect(instruction).toContain('Dispatch all listed artifacts before waiting')
    expect(instruction).toContain('research_artifact_path=commercialization-research/02-competitors.md')
    expect(instruction).toContain('research_artifact_path=commercialization-research/03-user-needs.md')
    expect(instruction).toContain('https://gitee.com/')
    expect(instruction).toContain('https://tieba.baidu.com/')
    expect(instruction).toContain('B站、YouTube、Reddit、GitHub、Gitee、X、小红书、知乎、百度贴吧、微博')
    expect(instruction).toContain('at most 10 per lane')
    expect(instruction).toContain('let the server re-evaluate terminal receipts')
    expect(instruction).toContain('at most one targeted retry')
    expect(instruction).toContain('opened, access_limited, or failed')
    expect(instruction).toContain('do not ask the user a question')
  })
})

describe('commercialization auto-continue visibility', () => {
  it('announces Expert settlement only after continuation checks and background tasks have finished', async () => {
    const sessionId = 'expert-settlement-' + crypto.randomUUID()
    const ws = makeClientSocket(sessionId)
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    spyOn(sessionService, 'getSession').mockResolvedValue({ id: sessionId, workDir: process.cwd(), expert: makeExpertRuntimeMetadata('active') } as any)
    spyOn(conversationService, 'getPendingPermissionRequests').mockReturnValue([])
    handleWebSocket.open(ws)
    await flushAsyncHandlers()
    ws.sent.length = 0
    sendToSession(sessionId, { type: 'status', state: 'thinking' })
    await expertResearchAutoContinueService.tryContinue(sessionId)
    const settlements = () => parseSentMessages(ws).filter(message => message.subtype === 'expert_execution_settled')
    expect(settlements()).toHaveLength(0)
    sendToSession(sessionId, { type: 'system_notification', subtype: 'task_started', data: { task_id: 'child-1' } })
    sendToSession(sessionId, { type: 'status', state: 'idle' })
    await expertResearchAutoContinueService.tryContinue(sessionId)
    expect(settlements()).toHaveLength(0)
    sendToSession(sessionId, { type: 'system_notification', subtype: 'task_notification', data: { task_id: 'child-1', status: 'completed' } })
    await expertResearchAutoContinueService.tryContinue(sessionId)
    expect(settlements()).toHaveLength(1)
    handleWebSocket.close(ws, 1000, 'test complete')
  })

  it('surfaces a report delivery stall without sending another model turn or marking delivery complete', async () => {
    const sessionId = 'report-stall-' + crypto.randomUUID()
    const ws = makeClientSocket(sessionId)
    const send = spyOn(conversationService, 'sendInternalMessage').mockReturnValue(true)
    const start = spyOn(conversationService, 'startSession').mockResolvedValue(undefined as any)
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    spyOn(sessionService, 'getSession').mockResolvedValue({ id: sessionId, workDir: process.cwd(), expert: makeExpertRuntimeMetadata('active') } as any)
    handleWebSocket.open(ws)
    await continueCommercializationResearch(sessionId, {
      kind: 'report-delivery-stalled', reportPath: 'C:/research/report.html', errorCode: 'BAD_REQUEST',
    })
    expect(send).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
    expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({ type: 'error', code: 'EXPERT_REPORT_DELIVERY_STALLED' }))
    expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({ type: 'status', state: 'idle' }))
    expect(parseSentMessages(ws).some((message) => message.type === 'message_complete')).toBe(false)
    handleWebSocket.close(ws, 1000, 'test complete')
  })

  afterEach(() => {
    __resetWebSocketHandlerStateForTests()
    mock.restore()
  })

  it('does not automatically restart an expert after a missing runtime capability', async () => {
    const sessionId = crypto.randomUUID()
    const ws = makeClientSocket(sessionId)
    const send = spyOn(conversationService, 'sendInternalMessage').mockReturnValue(true)
    const start = spyOn(conversationService, 'startSession').mockResolvedValue(undefined as any)
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    spyOn(sessionService, 'getSession').mockResolvedValue({ id: sessionId, workDir: process.cwd(), expert: makeExpertRuntimeMetadata('active') } as any)
    handleWebSocket.open(ws)
    sendToSession(sessionId, { type: 'error', code: 'CLI_ERROR', message: 'EXPERT_RUNTIME_BROWSER_UNAVAILABLE: 内置浏览器不可用。' })
    await continueCommercializationResearch(sessionId, { kind: 'continue-review', briefPath: 'commercialization-research/01-research-brief.md', researcherPaths: [] })
    expect(send).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
    handleWebSocket.close(ws, 1000, 'test complete')
  })

  it.each([false, true])('hides internal auto-continue prose while preserving Agent cards and later user-turn text (canonical=%s)', async (canonical) => {
    const sessionId = `commercialization-auto-continue-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    const expert = makeExpertRuntimeMetadata('active')
    if (canonical) {
      expert.expertId = expert.packId = 'commercialization-research-report'
      expert.runtimeBinding!.expertId = expert.runtimeBinding!.packId = 'commercialization-research-report'
    }
    Object.assign(session, { expertRuntimeBindingKey: getExpertProcessBindingKey(expert) })
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendInternalMessage = spyOn(conversationService, 'sendInternalMessage').mockReturnValue(true)
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    spyOn(sessionService, 'getSession').mockResolvedValue({ id: sessionId, workDir: process.cwd(), expert } as any)

    try {
      handleWebSocket.open(ws)
      const continued = await continueCommercializationResearch(sessionId, {
        kind: 'recover-undispatched-source-batch',
        recoveries: [{
          artifactPath: 'commercialization-research/02-competitors.md',
          batchFingerprint: 'wave-8-a',
          coreEntryCount: 59,
          openEntryCount: 9,
          remainingEntryCount: 1,
          reason: 'source-package-incomplete',
          entries: [{ tier: 'core', category: '产品数据', candidateUrl: 'http://www2.baidu.com/' }],
        }],
      })
      expect(continued).toBe(true)
      expect(sendInternalMessage).toHaveBeenCalledWith(sessionId, expect.stringContaining(canonical ? '<expert-research-bounded-recovery>' : '<expert-research-source-batch-recovery>'))
      expect(session.outputCallbacks).toHaveLength(1)

      const callback = session.outputCallbacks[0]!
      callback({ type: 'stream_event', event: { type: 'message_start' } })
      callback({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text' } } })
      callback({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'The same eighth-wave recovery instruction was already dispatched.' } } })
      callback({ type: 'stream_event', event: { type: 'content_block_stop', index: 0 } })
      callback({ type: 'stream_event', event: { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'agent-wave-8', name: 'Agent', input: {} } } })
      callback({ type: 'stream_event', event: { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"description":"A线第八波实开重取证","prompt":"open assigned URL","subagent_type":"expert-evidence-researcher"}' } } })
      callback({ type: 'stream_event', event: { type: 'content_block_stop', index: 1 } })
      callback({
        type: 'assistant',
        message: { content: [
          { type: 'text', text: 'The same eighth-wave recovery instruction was already dispatched.' },
          { type: 'tool_use', id: 'agent-wave-8', name: 'Agent', input: { description: 'A线第八波实开重取证' } },
        ] },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })
      await waitForCondition(() => parseSentMessages(ws).some((message) => message.type === 'message_complete'))

      const internalMessages = parseSentMessages(ws)
      expect(internalMessages).not.toContainEqual(expect.objectContaining({
        type: 'content_delta',
        text: expect.stringContaining('eighth-wave recovery'),
      }))
      expect(internalMessages).toContainEqual(expect.objectContaining({
        type: 'tool_use_complete',
        toolName: 'Agent',
        toolUseId: 'agent-wave-8',
      }))

      handleWebSocket.message(ws, JSON.stringify({ type: 'user_message', content: '请继续。' }))
      callback({ type: 'assistant', message: { content: [{ type: 'text', text: '这是正常用户回合的可见回复。' }] } })
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'content_delta',
        text: '这是正常用户回合的可见回复。',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })
})

describe('strict visual plan badge detection', () => {
  it('rejects an absolutely positioned plan ribbon that can cover tier copy', () => {
    expect(containsStrictVisualUnsafeAbsolutePlanBadge('.plan-badge { position: absolute; top: 0; right: 0 }')).toBe(true)
  })

  it('allows a plan ribbon in normal layout flow', () => {
    expect(containsStrictVisualUnsafeAbsolutePlanBadge('.plan-badge { position: static; margin-inline-start: auto }')).toBe(false)
  })
})

describe('strict visual semantic-label guard', () => {
  it('rejects CSS-generated words in a tab or other semantic control', () => {
    expect(containsStrictVisualGeneratedSemanticPseudoText('.tab.on:after { content: "企业" }')).toBe(true)
    expect(containsStrictVisualGeneratedSemanticPseudoText('.login::before { content: "登录" }')).toBe(true)
  })

  it('allows decorative punctuation and empty pseudo-elements', () => {
    expect(containsStrictVisualGeneratedSemanticPseudoText('.brand-mark:after { content: "" }')).toBe(false)
    expect(containsStrictVisualGeneratedSemanticPseudoText('.tab:after { content: "→" }')).toBe(false)
  })
})
describe('strict visual payment honesty guard', () => {
  it('rejects a stripe-based fake payment code but allows an ordinary payment CTA', () => {
    expect(containsStrictVisualMisleadingPaymentCode('.payment-code { background: repeating-linear-gradient(90deg, #000 0 4px, #fff 4px 8px); }')).toBe(true)
    expect(containsStrictVisualMisleadingPaymentCode('.pay-action { background: linear-gradient(90deg, #ff8c4d, #ff654e); }')).toBe(false)
  })

  it('keeps prototype-process disclaimers out of customer-facing HTML', () => {
    expect(containsStrictVisualProcessDisclaimer('<p>这是交互/视觉假设，不是已完成的用户验证。</p>')).toBe(true)
    expect(containsStrictVisualProcessDisclaimer('<button>登录后扫码支付</button>')).toBe(false)
  })
})
describe('strict visual final-delivery request detection', () => {
  it('recognizes a screenshot-driven redesign request that expects a rendered artifact', () => {
    expect(userRequestsStrictVisualFinalDelivery('请把这张截图重构成最终 PNG 视觉稿。', [{ mimeType: 'image/png', path: 'C:/tmp/source.png' }])).toBe(true)
    expect(userRequestsStrictVisualFinalDelivery('Build an HTML prototype and render it to PNG.')).toBe(true)
  })

  it('does not mistake a read-only screenshot diagnosis for a final visual delivery request', () => {
    expect(userRequestsStrictVisualFinalDelivery('先看这张截图，告诉我有什么 UX 问题。', [{ mimeType: 'image/png', path: 'C:/tmp/source.png' }])).toBe(false)
  })
})
describe('strict visual inspiration-source decision detection', () => {
  it('requires a source-scope decision for a screenshot redesign, but not read-only diagnosis', () => {
    const screenshot = [{ mimeType: 'image/png', path: 'C:/tmp/membership.png' }]
    expect(userRequestsStrictVisualInspirationSourceDecision('让这个会员购买页更有购买欲，直接按截图改版。', screenshot)).toBe(true)
    expect(userRequestsStrictVisualInspirationSourceDecision('先看这张截图，告诉我有什么 UX 问题。', screenshot)).toBe(false)
  })
})
describe('strict visual locked-reference parsing', () => {
  it('normalizes a user-supplied closed URL pair without retaining duplicate tracking variants', () => {
    expect(strictVisualPublicReferenceUrls('Use https://www.bandicam.com/buy/#plans、and https://www.raycast.com/pricing?utm_source=test，not a third site.')).toEqual([
      'https://www.bandicam.com/buy/',
      'https://www.raycast.com/pricing?utm_source=test',
    ])
    expect(strictVisualPublicReferenceUrls('https://www.bandicam.com/buy/ https://www.bandicam.com/buy/')).toEqual([
      'https://www.bandicam.com/buy/',
    ])
  })
})
describe('strict visual public-reference request detection', () => {
  it('recognizes a user-supplied public URL or explicit reference-site research request', () => {
    expect(userRequestsStrictVisualPublicResearch('Please inspect https://www.zcool.com.cn/ for visual references.')).toBe(true)
    expect(userRequestsStrictVisualPublicResearch('请找两个灵感参考网站再开始。')).toBe(true)
  })

  it('does not treat ordinary screenshot intake as an already-approved research decision', () => {
    expect(userRequestsStrictVisualPublicResearch('我上传了支付页截图，先看图后给我诊断。')).toBe(false)
  })
})
describe('strict visual review receipt', () => {
  const evidence = 'taste-redesign; impeccable-visual-refinement; ui-craft-critique; ui-craft-finalize; source-fidelity-final-pass. visual-register: practical recorder purchase window, using the source orange rail and dense transaction rhythm. removed: generic dark summary card. source-fidelity: tabs, plan labels, prices, and payment relationship match the source ledger; duplicate scan: none. collision: no badge covers a tier label or price at 390 mobile. 1440 desktop, 1024 tablet, 390 mobile reviewed.'

  it('rejects a receipt that omits the Impeccable refinement evidence', () => {
    expect(hasStrictVisualReviewReceipt(evidence.replace('impeccable-visual-refinement; ', ''))).toBe(false)
  })

  it('accepts the full source-specific receipt', () => {
    expect(hasStrictVisualReviewReceipt(evidence)).toBe(true)
  })
})

describe('strict visual choice detection', () => {
  it('does not mistake a completed direction for a new choice request', () => {
    expect(assistantTextRequestsStrictVisualBoundedDecision(
      '设计方向已选方向 A「决策路径型」。默认选项仍需由真实产品逻辑确认。',
    )).toBe(false)
  })

  it('continues to detect a direct bounded choice request', () => {
    expect(assistantTextRequestsStrictVisualBoundedDecision(
      '请选方向 A、B 或 C。',
    )).toBe(true)
  })

  it('detects the Chinese confirmation wording emitted by the prototype session', () => {
    expect(assistantTextRequestsStrictVisualBoundedDecision(
      '这套方向是否采用方案 A「记忆修复台」？',
    )).toBe(true)
  })
})

let toolDiscovery: ReturnType<typeof spyOn>
let isolatedConfigDir: string
let previousConfigDir: string | undefined
beforeEach(async () => {
  previousConfigDir = process.env.CLAUDE_CONFIG_DIR
  isolatedConfigDir = await fs.mkdtemp(path.join(os.tmpdir(), 'websocket-handler-config-'))
  process.env.CLAUDE_CONFIG_DIR = isolatedConfigDir
  // Tool availability is a fixture; credential-backed isEnabled() belongs to live tests.
  toolDiscovery = spyOn(hostTools, 'getToolsForDefaultPreset').mockReturnValue([
    'Task', 'TaskOutput', 'Bash', 'Glob', 'Grep', 'Read', 'Edit', 'Write',
    'AskUserQuestion', 'Playwright', 'PrototypePreview', 'Skill', 'image_generation',
  ])
  // This suite stubs the CLI transport. Runtime revalidation may replace a
  // pre-existing fake process; it must never spawn a real CLI from user config.
  spyOn(conversationService, 'startSession').mockResolvedValue()
  setWorkflowRuntimeTemplateLoaderForTests(async (state): Promise<WorkflowTemplate | null> => {
    if (state.templateSnapshot) return state.templateSnapshot
    const templateId = state.templateIdentity?.id ?? 'ephemeral-workflow'
    return {
      schemaVersion: 1,
      id: templateId,
      source: state.templateIdentity?.source ?? 'builtin',
      version: state.templateIdentity?.version ?? '1',
      displayName: templateId,
      description: 'Test-only current workflow template.',
      phases: state.phases.map((phase) => ({
        id: phase.id,
        label: phase.label ?? phase.id,
        instructions: `Continue workflow phase ${phase.id}.`,
        requestedModel: null,
        skillDeclarations: [],
        requiredArtifacts: [],
        completionCriteria: { type: 'agent-reported' },
        transitionAuthority: phase.transitionAuthority ?? 'auto',
      })),
    }
  })
})

afterEach(async () => {
  __resetWebSocketHandlerStateForTests()
  toolDiscovery.mockRestore()
  mock.restore()
  setWorkflowRuntimeTemplateLoaderForTests(null)
  await fs.rm(isolatedConfigDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  if (previousConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = previousConfigDir
})

it('keeps workflow transcript writes inside the test config directory', async () => {
  const id = `workflow-isolation-${crypto.randomUUID()}`
  await sessionService.appendSessionMetadata(id, { workDir: isolatedConfigDir })
  const found = await sessionService.findSessionFile(id)
  expect(found?.filePath.startsWith(path.join(isolatedConfigDir, 'projects') + path.sep)).toBe(true)
})

type TestClientSocket = ServerWebSocket<WebSocketData> & {
  sent: string[]
  setSendResult: (result: number) => void
  setSendError: (error: Error | null) => void
}

function makeClientSocket(sessionId: string): TestClientSocket {
  const sent: string[] = []
  let sendResult = 1
  let sendError: Error | null = null
  return {
    data: {
      sessionId,
      connectedAt: Date.now(),
      channel: 'client',
      sdkToken: null,
      serverPort: 0,
      serverHost: '127.0.0.1',
    },
    send: mock((payload: string) => {
      if (sendError) throw sendError
      sent.push(payload)
      return sendResult
    }),
    close: mock(() => {}),
    sent,
    setSendResult: (result: number) => {
      sendResult = result
    },
    setSendError: (error: Error | null) => {
      sendError = error
    },
  } as unknown as TestClientSocket
}

async function flushAsyncHandlers() {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 15000,
): Promise<void> {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) break
    await flushAsyncHandlers()
  }
}

async function waitForAsyncCondition(
  predicate: () => Promise<boolean>,
  timeoutMs = 2000,
): Promise<void> {
  const start = Date.now()
  while (!(await predicate())) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for asynchronous condition')
    }
    await flushAsyncHandlers()
  }
}

function parseSentMessages(ws: { sent: string[] }) {
  return ws.sent.map((payload) => JSON.parse(payload) as Record<string, unknown>)
}

function makeExpertRuntimeMetadata(status: 'active' | 'exited'): ExpertSessionMetadata {
  return {
    mode: 'expert' as const,
    expertId: 'repo-health-check',
    expertName: 'Repository health',
    packId: 'repo-health-check',
    packVersion: '1.0.0',
    status,
    materialRefs: [],
    startedAt: '2026-05-20T00:00:00.000Z',
    updatedAt: '2026-05-20T00:00:00.000Z',
    ...(status === 'active'
      ? {
          runtimeBinding: {
            schemaVersion: 1 as const,
            active: true as const,
            expertId: 'repo-health-check',
            expertName: 'Repository health',
            packId: 'repo-health-check',
            packVersion: '1.0.0',
            promptSnapshot: 'Inspect the repository carefully before offering conclusions.',
            skills: [{
              skillId: 'repository-health',
              title: 'Repository health review',
              path: 'skills/repository-health/SKILL.md',
              sha256: 'a'.repeat(64),
              content: 'Report concrete repository health findings with evidence.',
            }],
            hostTools: [],
            tools: [{
              id: 'read-project',
              name: 'Read project',
              type: 'hostBuiltinRef' as const,
              purpose: 'Inspect repository files',
              entrypoint: 'Read',
              hostToolId: 'Read',
              permissions: [],
            }],
            permissions: [{
              id: 'read-only',
              description: 'Do not mutate repository files.',
            }],
            activatedAt: '2026-05-20T00:00:00.000Z',
          },
        }
      : {
          exitedAt: '2026-05-20T00:10:00.000Z',
        }),
  }
}

describe('commercialization expert dynamic startup', () => {
  it('passes the first product description to the normal model turn instead of emitting a server-authored intake card', async () => {
    const sessionId = `commercialization-dynamic-start-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const commercializationExpert: any = makeExpertRuntimeMetadata('active')
    commercializationExpert.expertId = 'commercialization-research-report'
    commercializationExpert.expertName = '新品商业化调研报告专家'
    commercializationExpert.runtimeBinding.expertId = 'commercialization-research-report'
    commercializationExpert.runtimeBinding.expertName = '新品商业化调研报告专家'
    commercializationExpert.runtimeBinding.promptSnapshot = 'The user first product description directly enters the model. Ask product-specific questions only when a decision-critical ambiguity remains.'
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: commercializationExpert,
    }))

    try {
      handleWebSocket.open(ws)
      handleWebSocket.message(ws, JSON.stringify({
        type: 'user_message',
        content: 'AI 老照片修复：修复褪色、划痕和模糊的家庭照片。',
      }))

      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
        calledSessionId === sessionId
        && typeof content === 'string'
        && content.includes('AI 老照片修复'),
      ))

      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'permission_request',
        toolName: 'AskUserQuestion',
      }))
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'tool_use_complete',
        toolName: 'AskUserQuestion',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('recovers a prose-only commercialization clarification into AskUserQuestion instead of completing the turn', async () => {
    const sessionId = `commercialization-prose-clarification-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const commercializationExpert: any = makeExpertRuntimeMetadata('active')
    commercializationExpert.expertId = 'commercialization-research-report'
    commercializationExpert.expertName = '新品商业化调研报告专家'
    commercializationExpert.runtimeBinding.expertId = 'commercialization-research-report'
    commercializationExpert.runtimeBinding.expertName = '新品商业化调研报告专家'
    commercializationExpert.runtimeBinding.hostTools = [{
      id: 'AskUserQuestion',
      name: 'AskUserQuestion',
      purpose: 'Collect product-specific clarification.',
      supported: true,
    }]
    Object.assign(session, { expertRuntimeBindingKey: getExpertProcessBindingKey(commercializationExpert) })
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: commercializationExpert,
    }))

    try {
      handleWebSocket.open(ws)
      handleWebSocket.message(ws, JSON.stringify({
        type: 'user_message',
        content: 'Quicker-鼠标中键效率神器',
      }))
      await waitForCondition(() => sendMessage.mock.calls.some(([id, content]) =>
        id === sessionId && content === 'Quicker-鼠标中键效率神器',
      ))
      expect(sendMessage).toHaveBeenCalledWith(sessionId, 'Quicker-鼠标中键效率神器', undefined)

      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: {
          content: [{
            type: 'text',
            text: '欢迎使用「新品商业化调研报告专家」。请用一句话告诉我你想调研的产品方向和核心能力；也可以直接提供链接、截图、产品文档或已有材料。',
          }],
          stop_reason: 'end_turn',
        },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) => (
        calledSessionId === sessionId
        && typeof content === 'string'
        && content.includes('<commercialization-research-ask-user-question-recovery>')
      )))

      expect(sendMessage).toHaveBeenCalledWith(
        sessionId,
        expect.stringContaining('Immediately call exactly one AskUserQuestion'),
      )
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'status',
        state: 'thinking',
        verb: '正在生成可回答的澄清卡片',
      }))
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({ type: 'message_complete' }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('does not recover a commercialization turn that proceeds without asking the user for information', async () => {
    const sessionId = `commercialization-normal-research-start-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const commercializationExpert: any = makeExpertRuntimeMetadata('active')
    commercializationExpert.expertId = 'commercialization-research-report'
    commercializationExpert.runtimeBinding.expertId = 'commercialization-research-report'
    commercializationExpert.runtimeBinding.hostTools = [{
      id: 'AskUserQuestion',
      name: 'AskUserQuestion',
      purpose: 'Collect product-specific clarification.',
      supported: true,
    }]
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: commercializationExpert,
    }))

    try {
      handleWebSocket.open(ws)
      sendMessage.mockClear()
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: { content: [{
          type: 'text',
          text: '产品边界已可从公开信息开始验证，我现在直接开展完整商业调研。',
        }] },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => parseSentMessages(ws).some((message) => message.type === 'message_complete'))

      // Other sessions can finish asynchronous continuation checks while this
      // callback drains. The contract is no recovery turn for this session.
      expect(sendMessage.mock.calls.filter(([calledSessionId]) => calledSessionId === sessionId)).toHaveLength(0)
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({ type: 'message_complete' }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('keeps deterministic template validation errors out of commercialization user-question recovery', () => {
    expect(isDeterministicExpertTemplateFillValidationFailure(
      'EXPERT_TEMPLATE_FILL_RENDER_FAILED: EXPERT_RESEARCH_EVIDENCE_ABSORPTION_REQUIRED: SOURCE_ROWS reconciliation failed.',
    )).toBe(true)
    expect(isDeterministicExpertTemplateFillValidationFailure('Ask the user to select a research boundary.')).toBe(false)

    expect(isCommercializationResearchQuestionRecoveryBlocked({
      usedAskUserQuestion: false,
      hasPendingAskUserQuestion: false,
      expertTemplateFillValidationFailure: true,
    })).toBe(true)
    expect(isCommercializationResearchQuestionRecoveryBlocked({
      usedAskUserQuestion: false,
      hasPendingAskUserQuestion: false,
      expertTemplateFillValidationFailure: false,
    })).toBe(false)
  })

  it('recovers a direct commercialization question that omits clarification wording into AskUserQuestion', async () => {
    const sessionId = `commercialization-direct-question-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const commercializationExpert: any = makeExpertRuntimeMetadata('active')
    commercializationExpert.expertId = 'commercialization-research-report'
    commercializationExpert.expertName = '新品商业化调研报告专家'
    commercializationExpert.runtimeBinding.expertId = 'commercialization-research-report'
    commercializationExpert.runtimeBinding.expertName = '新品商业化调研报告专家'
    commercializationExpert.runtimeBinding.hostTools = [{
      id: 'AskUserQuestion',
      name: 'AskUserQuestion',
      purpose: 'Collect product-specific clarification.',
      supported: true,
    }]
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: commercializationExpert,
    }))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: { content: [{
          type: 'text',
          text: '你调研的是现有 Quicker 的商业化，还是以 Quicker 为参考开发新品？',
        }] },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) => (
        calledSessionId === sessionId
        && typeof content === 'string'
        && content.includes('<commercialization-research-ask-user-question-recovery>')
      )))

      expect(sendMessage).toHaveBeenCalledWith(
        sessionId,
        expect.stringContaining('Immediately call exactly one AskUserQuestion'),
      )
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({ type: 'message_complete' }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('retries a second prose-only commercialization clarification as a tool-only recovery without a user-visible protocol error', async () => {
    const sessionId = `commercialization-prose-clarification-twice-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const commercializationExpert: any = makeExpertRuntimeMetadata('active')
    commercializationExpert.expertId = 'commercialization-research-report'
    commercializationExpert.expertName = '新品商业化调研报告专家'
    commercializationExpert.runtimeBinding.expertId = 'commercialization-research-report'
    commercializationExpert.runtimeBinding.expertName = '新品商业化调研报告专家'
    commercializationExpert.runtimeBinding.hostTools = [{
      id: 'AskUserQuestion',
      name: 'AskUserQuestion',
      purpose: 'Collect product-specific clarification.',
      supported: true,
    }]
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: commercializationExpert,
    }))

    try {
      handleWebSocket.open(ws)
      sendMessage.mockClear()
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: { content: [{
          type: 'text',
          text: '在启动商业化调研之前，我需要您补充目标用户这一关键信息。',
        }] },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) => (
        calledSessionId === sessionId
        && typeof content === 'string'
        && content.includes('<commercialization-research-ask-user-question-recovery>')
      )))

      callback({
        type: 'assistant',
        message: { content: [{
          type: 'text',
          text: '请您补充目标用户是谁，以便我开始调研。',
        }] },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.filter(([, content]) => (
        typeof content === 'string'
        && content.includes('<commercialization-research-ask-user-question-recovery>')
      )).length === 2)

      expect(sendMessage.mock.calls.filter(([, content]) => (
        typeof content === 'string'
        && content.includes('<commercialization-research-ask-user-question-recovery>')
      ))).toHaveLength(2)
      expect(sendMessage.mock.calls.some(([, content]) => (
        typeof content === 'string'
        && content.includes('The prior tool-only correction was ignored.')
      ))).toBe(true)
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'error',
        code: 'COMMERCIALIZATION_RESEARCH_ASK_USER_QUESTION_RECOVERY_UNAVAILABLE',
      }))
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({ type: 'message_complete' }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('reports a technical recovery-unavailable error only when the correction turn cannot be sent', async () => {
    const sessionId = `commercialization-recovery-unavailable-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(false)
    const commercializationExpert: any = makeExpertRuntimeMetadata('active')
    commercializationExpert.expertId = 'commercialization-research-report'
    commercializationExpert.expertName = '新品商业化调研报告专家'
    commercializationExpert.runtimeBinding.expertId = 'commercialization-research-report'
    commercializationExpert.runtimeBinding.expertName = '新品商业化调研报告专家'
    commercializationExpert.runtimeBinding.hostTools = [{
      id: 'AskUserQuestion',
      name: 'AskUserQuestion',
      purpose: 'Collect product-specific clarification.',
      supported: true,
    }]
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: commercializationExpert,
    }))

    try {
      handleWebSocket.open(ws)
      sendMessage.mockClear()
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: { content: [{
          type: 'text',
          text: '在开始调研前，我需要您确认当前产品的核心用户。',
        }] },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => parseSentMessages(ws).some((message) => (
        message.type === 'error'
        && message.code === 'COMMERCIALIZATION_RESEARCH_ASK_USER_QUESTION_RECOVERY_UNAVAILABLE'
      )))

      expect(sendMessage).toHaveBeenCalledWith(
        sessionId,
        expect.stringContaining('<commercialization-research-ask-user-question-recovery>'),
      )
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'error',
        code: 'COMMERCIALIZATION_RESEARCH_ASK_USER_QUESTION_RECOVERY_UNAVAILABLE',
      }))
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({ type: 'message_complete' }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

})

function withCompletionEligibleRuntimeContract(state: WorkflowSessionState): WorkflowSessionState {
  const now = state.updatedAt
  // Test fixtures use this only for paths that model a phase after an explicit
  // user review. Legacy persistence tests deliberately use raw states instead.
  return recalculateWorkflowCompletionEligibility({
    ...state,
    runtimeContract: {
      schemaVersion: 1,
      migrationStatus: 'current',
      phaseStates: Object.fromEntries(state.phases.map((phase) => [phase.id, {
        phaseId: phase.id,
        workStatus: phase.id === state.activePhaseId ? 'ready-for-review' : 'not-started',
        eligibility: 'ineligible',
        blockerReasons: [],
        issues: [],
        artifactRequirements: [],
        checks: [{
          id: 'completion-criteria',
          description: 'Fixture completion review.',
          required: true,
          status: phase.id === state.activePhaseId ? 'passed' : 'pending',
          evidenceArtifactIds: [],
          updatedAt: now,
        }],
        taskSnapshots: [],
        evaluatedAt: now,
      }])),
      audit: [{
        at: now,
        type: 'runtime-contract-created',
        summary: 'Fixture workflow completion contract.',
      }],
    },
  }, state.templateSnapshot, now)
}

function makeWorkflowState(sessionId: string): WorkflowSessionState {
  const now = '2026-05-20T00:00:00.000Z'
  const state: WorkflowSessionState = {
    schemaVersion: 1,
    sessionId,
    mode: 'workflow',
    template: {
      id: 'requirements-to-implementation',
      version: '1',
      source: 'builtin',
      snapshotId: 'requirements-to-implementation-v1',
      sourceState: 'current',
    },
    templateSnapshot: {
      schemaVersion: 1,
      id: 'requirements-to-implementation',
      source: 'builtin',
      version: '1',
      displayName: 'Requirements to Implementation',
      description: 'Workflow transition fixture.',
      phases: [
        {
          id: 'requirements-clarification',
          label: 'Requirements Clarification',
          instructions: 'Clarify requirements.',
          requestedModel: null,
          skillDeclarations: [],
          requiredArtifacts: [],
          completionCriteria: { type: 'manual-checklist' },
          transitionAuthority: 'user-confirmation',
        },
        {
          id: 'technical-design',
          label: 'Technical Design',
          instructions: 'Design the solution.',
          requestedModel: null,
          skillDeclarations: [],
          requiredArtifacts: [],
          completionCriteria: { type: 'manual-checklist' },
          transitionAuthority: 'user-confirmation',
        },
      ],
    },
    templateIdentity: {
      id: 'requirements-to-implementation',
      source: 'builtin',
      version: '1',
      registryKey: 'builtin:requirements-to-implementation',
    },
    sourceTemplateStatus: 'current',
    status: 'running',
    workflowStatus: 'running',
    activePhaseId: 'requirements-clarification',
    phases: [
      {
        id: 'requirements-clarification',
        label: 'Requirements Clarification',
        transitionAuthority: 'user-confirmation',
        index: 0,
        status: 'running',
        artifactPointers: [],
      },
      {
        id: 'technical-design',
        label: 'Technical Design',
        transitionAuthority: 'user-confirmation',
        index: 1,
        status: 'created',
        artifactPointers: [],
      },
    ],
    phaseRuns: [],
    transitionHistory: [],
    artifactIndex: [],
    finalReportRef: null,
    stateVersion: 1,
    revision: 1,
    createdAt: now,
    updatedAt: now,
    pendingConfirmation: null,
  }

  return withCompletionEligibleRuntimeContract(state)
}

function makeFollowUpWorkflowStageOneState(
  sessionId: string,
  input: {
    templateId: string
    phaseId: string
    toolPolicy?: { allowedTools: string[]; disallowedTools?: string[] }
    runtimeContract?: {
      allowedActions?: string[]
      forbiddenActions?: string[]
      allowedTools?: string[]
      disallowedTools?: string[]
      toolAccess?: {
        allowed?: string[]
        forbidden?: string[]
      }
    }
  },
): WorkflowSessionState {
  const state = makeWorkflowState(sessionId)
  const phase = {
    id: input.phaseId,
    label: `${input.templateId} Stage 1`,
    instructions: 'Start the follow-up workflow safely.',
    requestedModel: null,
    skillDeclarations: [],
    requiredArtifacts: [],
    completionCriteria: { type: 'agent-reported' as const },
    transitionAuthority: 'user-confirmation' as const,
    ...(input.toolPolicy ? { toolPolicy: input.toolPolicy } : {}),
    ...(input.runtimeContract ? { runtimeContract: input.runtimeContract } : {}),
  }
  return withCompletionEligibleRuntimeContract({
    ...state,
    template: {
      ...state.template,
      id: input.templateId,
      snapshotId: `${input.templateId}-snapshot`,
    },
    templateIdentity: {
      ...state.templateIdentity,
      id: input.templateId,
      registryKey: `user:${input.templateId}`,
    },
    templateSnapshot: {
      ...requireFixtureValue(state.templateSnapshot),
      id: input.templateId,
      source: 'user',
      displayName: input.templateId,
      phases: [phase],
    },
    activePhaseId: input.phaseId,
    phases: [{
      id: input.phaseId,
      label: phase.label,
      transitionAuthority: phase.transitionAuthority,
      index: 0,
      status: 'running',
      artifactPointers: [],
    }],
  })
}

function makeCreatedWorkflowState(sessionId: string): WorkflowSessionState {
  const state = makeWorkflowState(sessionId)
  return {
    ...state,
    status: 'created',
    workflowStatus: 'created',
    runStatus: 'draft',
    phases: state.phases.map((phase) => ({
      ...phase,
      status: 'created',
    })),
    workflowRuns: [
      {
        id: `${sessionId}-run-1`,
        templateId: state.template.id,
        status: 'draft',
        workspaceRoot: process.cwd(),
        currentPhaseId: state.activePhaseId ?? undefined,
        artifacts: [],
        history: [
          {
            type: 'created',
            at: state.createdAt,
            summary: 'Workflow run created.',
          },
        ],
        createdAt: state.createdAt,
        updatedAt: state.updatedAt,
      },
    ],
  }
}

function makePendingWorkflowState(sessionId: string): WorkflowSessionState {
  const state = makeWorkflowState(sessionId)
  const artifact = {
    kind: 'phase-artifact' as const,
    sessionId,
    artifactId: 'requirements-ready-1',
    schemaVersion: 1,
    createdAt: '2026-05-20T00:01:00.000Z',
    updatedAt: '2026-05-20T00:01:00.000Z',
    label: 'Requirements completion',
    phaseId: 'requirements-clarification',
    title: 'Requirements completion',
    lifecycleStatus: 'pending' as const,
  }

  return {
    ...state,
    status: 'pending-confirmation',
    workflowStatus: 'pending-confirmation',
    stateVersion: 3,
    revision: 3,
    phases: [
      {
        ...state.phases[0],
        status: 'pending-confirmation',
        artifactPointers: [artifact],
      },
      state.phases[1],
    ],
    artifactIndex: [artifact],
    transitionHistory: [
      {
        transitionId: 'submit-requirements-ready',
        requestId: 'submit-requirements-ready',
        fromPhaseId: 'requirements-clarification',
        toPhaseId: 'technical-design',
        authority: 'completion-check',
        action: 'confirmation-requested',
        result: 'accepted',
        completionCheckId: 'submit-requirements-ready',
        artifactRefs: [artifact],
        createdAt: '2026-05-20T00:01:00.000Z',
        stateVersion: 3,
      },
    ],
    pendingConfirmation: {
      confirmationId: 'submit-requirements-ready',
      phaseId: 'requirements-clarification',
      fromPhaseId: 'requirements-clarification',
      toPhaseId: 'technical-design',
      completionCheckId: 'submit-requirements-ready',
      artifactRefs: [artifact],
      createdAt: '2026-05-20T00:01:00.000Z',
      status: 'pending',
      submission: {
        phaseId: 'requirements-clarification',
        stateVersion: 2,
        status: 'ready',
        handoff: {
          summary: 'Requirements are ready.',
          artifacts: [],
          next: 'Confirm or retry.',
        },
        rationale: 'Requirements clarification is done.',
        evidence: [],
      },
    },
  }
}

function makeFinalPendingWorkflowState(sessionId: string): WorkflowSessionState {
  const state = makePendingWorkflowState(sessionId)
  const artifact = {
    kind: 'phase-artifact' as const,
    sessionId,
    artifactId: 'requirements-final-ready-1',
    schemaVersion: 1,
    createdAt: '2026-05-20T00:01:00.000Z',
    updatedAt: '2026-05-20T00:01:00.000Z',
    label: 'Final requirements completion',
    phaseId: 'requirements-clarification',
    title: 'Final requirements completion',
    lifecycleStatus: 'pending' as const,
  }

  return {
    ...state,
    templateSnapshot: {
      ...requireFixtureValue(state.templateSnapshot),
      phases: [requireFixtureValue(state.templateSnapshot).phases[0]],
    },
    phases: [
      {
        ...state.phases[0],
        artifactPointers: [artifact],
      },
    ],
    artifactIndex: [artifact],
    pendingConfirmation: {
      confirmationId: 'submit-final-ready',
      phaseId: 'requirements-clarification',
      fromPhaseId: 'requirements-clarification',
      toPhaseId: null,
      completionCheckId: 'submit-final-ready',
      artifactRefs: [artifact],
      createdAt: '2026-05-20T00:01:00.000Z',
      status: 'pending',
      submission: {
        phaseId: 'requirements-clarification',
        stateVersion: 2,
        status: 'ready',
        handoff: {
          summary: 'Final phase is ready.',
          artifacts: [],
          next: 'Confirm final report.',
        },
        rationale: 'Final workflow phase is done.',
        evidence: [],
      },
    },
  }
}

function bindAskUserQuestionFixture(
  state: WorkflowSessionState,
  requestId: string,
  questionId: string,
) {
  const phaseId = state.activePhaseId
  if (!phaseId || !state.runtimeContract) throw new Error('Workflow fixture must have an active runtime phase.')
  const phaseState = state.runtimeContract.phaseStates[phaseId]
  if (!phaseState) throw new Error('Workflow fixture must have a runtime phase state.')
  const issueId = 'ask:' + requestId + ':0'
  state.runtimeContract.phaseStates[phaseId] = {
    ...phaseState,
    issues: [...phaseState.issues, {
      id: issueId,
      phaseId,
      sessionId: state.sessionId,
      createdAt: state.updatedAt,
      updatedAt: state.updatedAt,
      source: 'ask-user-question',
      status: 'open',
      blocksCompletion: false,
      question: questionId,
      blockingReason: 'Fixture workflow question.',
      questionRequestId: requestId,
      questionId,
      createdStateVersion: state.stateVersion,
    }],
  }
  return {
    sessionId: state.sessionId,
    phaseId,
    stateVersion: state.stateVersion,
    requestId,
    issues: [{ issueId, questionId }],
  }
}

function makeWorkflowPromptState(sessionId: string): WorkflowSessionState {
  const state = makeWorkflowState(sessionId)
  requireFixtureValue(state.templateSnapshot).phases[0] = {
    ...requireFixtureValue(state.templateSnapshot).phases[0],
    instructions: 'Clarify the user-visible requirements before implementation.',
    requestedModel: 'phase-opus',
    skillDeclarations: [
      {
        id: 'requirements-review',
        source: 'template',
        guidance: 'Use requirements-review skill guidance from the workflow template.',
        provenance: {
          templateId: 'requirements-to-implementation',
          templateVersion: '1',
          phaseId: 'requirements-clarification',
        },
      },
    ],
    requiredArtifacts: [
      {
        id: 'requirements-brief',
        kind: 'markdown',
        description: 'Requirements brief with acceptance criteria',
        required: true,
      },
    ],
    completionCriteria: ['Requirements brief is accepted'],
    phasePrompt: {
      objective: 'Freeze requirements before design.',
      handoffInput: ['Use the user message as intake.'],
      executionRules: ['Do not implement during requirements clarification.'],
      outputArtifact: {
        name: 'Requirements Brief',
        sections: ['User Goal', 'Acceptance Criteria'],
      },
      completionRules: ['Submit ready only after the Requirements Brief exists.'],
    },
  }
  return state
}

describe('WebSocket handler CLI transport messages', () => {
  it('silently ignores transport keep-alive messages', () => {
    const log = spyOn(console, 'log').mockImplementation(() => {})
    expect(translateCliMessage({ type: 'keep_alive' }, 'keep-alive-session')).toEqual([])
    expect(log).not.toHaveBeenCalled()
    log.mockRestore()
  })
})

describe('WebSocket handler session isolation', () => {
  it('does not retain a background-task lease after an explicit stop', () => {
    const sessionId = 'offline-explicit-stop-' + crypto.randomUUID()
    let expiry: (() => void) | undefined
    const originalTimeout = globalThis.setTimeout
    spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms: number, ...args: any[]) => {
      if (ms === 30_000) { expiry = fn; return originalTimeout(() => {}, 60_000).unref() }
      return originalTimeout(fn, ms, ...args)
    }) as typeof setTimeout)
    const stop = spyOn(conversationService, 'stopSession').mockImplementation(() => {})
    const ws = makeClientSocket(sessionId)
    handleWebSocket.open(ws)
    sendToSession(sessionId, { type: 'system_notification', subtype: 'task_started', data: { task_id: 'agent-1' } })
    handleWebSocket.message(ws, JSON.stringify({ type: 'stop_generation' }))
    handleWebSocket.close(ws, 1000, 'closed after stop')
    expiry?.()
    expect(stop).toHaveBeenCalledWith(sessionId)
  })

  it('keeps translating CLI completion without a connected client and never duplicates the retained listener', async () => {
    const sessionId = 'offline-cli-output-' + crypto.randomUUID()
    let output: ((msg: any) => void) | undefined
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    const onOutput = spyOn(conversationService, 'onOutput').mockImplementation((_id, callback) => { output = callback })
    spyOn(conversationService, 'removeOutputCallback').mockImplementation(() => {})
    const ws = makeClientSocket(sessionId)
    handleWebSocket.open(ws)
    output?.({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text' } } })
    handleWebSocket.close(ws, 1006, 'network interruption')
    expect(getSessionChatState(sessionId)).toBe('streaming')
    output?.({ type: 'result', subtype: 'success', result: 'offline result', usage: { input_tokens: 1, output_tokens: 2 } })
    await waitForCondition(() => getSessionChatState(sessionId) === 'idle')
    expect(getSessionChatState(sessionId)).toBe('idle')
    const reconnected = makeClientSocket(sessionId)
    handleWebSocket.open(reconnected)
    expect(onOutput).toHaveBeenCalledTimes(1)
    expect(parseSentMessages(reconnected)).toContainEqual(expect.objectContaining({
      type: 'system_notification', subtype: 'session_state', data: { state: 'idle', reconnected: true },
    }))
  })

  it('releases an idle disconnected session but preserves a live background task until its terminal receipt', () => {
    const sessionId = 'offline-background-' + crypto.randomUUID()
    let expiry: (() => void) | undefined
    const originalTimeout = globalThis.setTimeout
    spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms: number, ...args: any[]) => {
      if (ms === 30_000) { expiry = fn; return originalTimeout(() => {}, 60_000).unref() }
      return originalTimeout(fn, ms, ...args)
    }) as typeof setTimeout)
    const stop = spyOn(conversationService, 'stopSession').mockImplementation(() => {})
    const ws = makeClientSocket(sessionId)
    handleWebSocket.open(ws)
    sendToSession(sessionId, { type: 'system_notification', subtype: 'task_started', data: { task_id: 'agent-1' } })
    sendToSession(sessionId, { type: 'message_complete', usage: { input_tokens: 0, output_tokens: 0 } })
    handleWebSocket.close(ws, 1006, 'timeout')
    expiry?.()
    expect(stop).not.toHaveBeenCalledWith(sessionId)
    sendToSession(sessionId, { type: 'system_notification', subtype: 'task_notification', data: { task_id: 'agent-1', status: 'completed' } })
    expiry?.()
    expect(stop).toHaveBeenCalledWith(sessionId)
  })

  it('keeps running and waiting sessions alive beyond disconnect grace and preserves verification', () => {
    for (const state of ['tool_executing', 'permission_pending'] as const) {
      const sessionId = 'offline-active-' + crypto.randomUUID()
      let expiry: (() => void) | undefined
      const originalTimeout = globalThis.setTimeout
      const timerSpy = spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms: number, ...args: any[]) => {
        if (ms === 30_000) { expiry = fn; return originalTimeout(() => {}, 60_000).unref() }
        return originalTimeout(fn, ms, ...args)
      }) as typeof setTimeout)
      const stop = spyOn(conversationService, 'stopSession').mockImplementation(() => {})
      const cancel = spyOn(expertHumanVerificationService, 'cancelSession').mockImplementation(() => {})
      const ws = makeClientSocket(sessionId)
      handleWebSocket.open(ws)
      setSessionChatState(sessionId, state)
      handleWebSocket.close(ws, 1006, 'timeout')
      expiry?.()
      expect(stop).not.toHaveBeenCalledWith(sessionId)
      expect(cancel).not.toHaveBeenCalled()
      timerSpy.mockRestore()
    }
  })

  it('updates offline completion state and sends it on reconnect', () => {
    const sessionId = 'offline-result-' + crypto.randomUUID()
    const ws = makeClientSocket(sessionId)
    handleWebSocket.open(ws)
    setSessionChatState(sessionId, 'streaming')
    handleWebSocket.close(ws, 1006, 'timeout')
    sendToSession(sessionId, { type: 'message_complete', usage: { input_tokens: 1, output_tokens: 2 } })
    expect(getSessionChatState(sessionId)).toBe('idle')
    const next = makeClientSocket(sessionId)
    handleWebSocket.open(next)
    expect(parseSentMessages(next)).toContainEqual(expect.objectContaining({
      type: 'system_notification', subtype: 'session_state', data: expect.objectContaining({ state: 'idle' }),
    }))
  })

  it('waits for drain before sending queued deltas and the terminal frame', () => {
    const sessionId = 'flow-control-' + crypto.randomUUID()
    const ws = makeClientSocket(sessionId)
    handleWebSocket.open(ws)
    ws.sent.length = 0
    ws.setSendResult(-1)
    sendToSession(sessionId, { type: 'content_delta', text: 'a' })
    sendToSession(sessionId, { type: 'content_delta', text: 'b' })
    sendToSession(sessionId, { type: 'message_complete', usage: { input_tokens: 0, output_tokens: 0 } })
    expect(ws.sent).toHaveLength(1)
    ws.setSendResult(1)
    handleWebSocket.drain(ws)
    expect(parseSentMessages(ws).map(m => m.type)).toEqual(['content_delta', 'content_delta', 'message_complete'])
  })

  afterEach(() => {
    __resetWebSocketHandlerStateForTests()
    mock.restore()
  })

  it('ignores stale disconnects from an older socket for the same session', () => {
    const sessionId = `duplicate-${crypto.randomUUID()}`
    const first = makeClientSocket(sessionId)
    const second = makeClientSocket(sessionId)
    const clearCallbacks = spyOn(conversationService, 'clearOutputCallbacks')
    const cancelComputerUse = spyOn(computerUseApprovalService, 'cancelSession')

    handleWebSocket.open(first)
    handleWebSocket.open(second)
    clearCallbacks.mockClear()
    cancelComputerUse.mockClear()

    handleWebSocket.close(first, 1000, 'stale tab closed')

    expect(getActiveSessionIds()).toContain(sessionId)
    expect(clearCallbacks).not.toHaveBeenCalled()
    expect(cancelComputerUse).not.toHaveBeenCalled()
  })

  it('records structured client WebSocket lifecycle diagnostics and retains output callbacks during reconnect grace period', () => {
    const sessionId = `lifecycle-75f257d8-fa64-4cd4-a696-ed6dfe58ea59`
    const ws = makeClientSocket(sessionId)
    const recordEvent = spyOn(diagnosticsService, 'recordEvent').mockResolvedValue()
    const removeOutputCallback = spyOn(conversationService, 'removeOutputCallback').mockImplementation(() => {})
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})

    handleWebSocket.open(ws)
    handleWebSocket.close(ws, 1006, 'abnormal closure')

    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({
      type: 'ws_client_open',
      severity: 'info',
      sessionId,
      details: expect.objectContaining({ channel: 'client' }),
    }))
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({
      type: 'ws_client_close',
      severity: 'warn',
      sessionId,
      details: expect.objectContaining({
        channel: 'client',
        code: 1006,
        reason: 'abnormal closure',
      }),
    }))
    expect(removeOutputCallback).not.toHaveBeenCalled()
    expect(getActiveSessionIds()).not.toContain(sessionId)
  })

  it('drops a stale client when a session broadcast send returns zero', () => {
    const sessionId = `send-dropped-11f24348-37a3-4647-aa89-bd050edae407`
    const ws = makeClientSocket(sessionId)
    const recordEvent = spyOn(diagnosticsService, 'recordEvent').mockResolvedValue()

    handleWebSocket.open(ws)
    recordEvent.mockClear()
    ws.setSendResult(0)

    expect(sendToSession(sessionId, {
      type: 'system_notification',
      subtype: 'test_broadcast',
      data: { ok: true },
    })).toBe(false)

    expect(getActiveSessionIds()).not.toContain(sessionId)
    expect(ws.close).toHaveBeenCalledWith(1011, 'WebSocket send failed')
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({
      type: 'ws_client_send_failed',
      severity: 'warn',
      sessionId,
      details: expect.objectContaining({
        channel: 'client',
        reason: 'send_dropped',
        sendResult: 0,
      }),
    }))
  })

  it('keeps a backpressured client active when a session broadcast send returns minus one', () => {
    const sessionId = `send-backpressure-7495941a-4193-4b43-8dab-8f8cc4d1afbd`
    const ws = makeClientSocket(sessionId)

    handleWebSocket.open(ws)
    ws.setSendResult(-1)

    expect(sendToSession(sessionId, {
      type: 'system_notification',
      subtype: 'test_broadcast',
      data: { ok: true },
    })).toBe(true)

    expect(getActiveSessionIds()).toContain(sessionId)
    expect(ws.close).not.toHaveBeenCalled()
  })

  it('coalesces repeated client backpressure diagnostics and records recovery', () => {
    const sessionId = `send-backpressure-recovery-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const recordEvent = spyOn(diagnosticsService, 'recordEvent').mockResolvedValue()

    handleWebSocket.open(ws)
    recordEvent.mockClear()
    ws.setSendResult(-1)

    expect(sendToSession(sessionId, {
      type: 'content_delta',
      text: 'first queued delta',
    })).toBe(true)
    expect(sendToSession(sessionId, {
      type: 'content_delta',
      text: 'second queued delta',
    })).toBe(true)

    expect(recordEvent.mock.calls.filter(([event]) =>
      (event as { type?: string }).type === 'ws_client_backpressure',
    )).toHaveLength(1)

    ws.setSendResult(1)
    expect(sendToSession(sessionId, {
      type: 'message_complete',
      usage: { input_tokens: 0, output_tokens: 0 },
    })).toBe(true)

    handleWebSocket.drain(ws)
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({
      type: 'ws_client_backpressure_recovered',
      severity: 'info',
      sessionId,
      details: expect.objectContaining({ queuedSendCount: 1 }),
    }))
  })

  it('removes only dropped clients while preserving delivery to healthy clients', () => {
    const sessionId = `send-multi-3cc11bfd-7d59-4a6e-a50f-f3880ca1b395`
    const dropped = makeClientSocket(sessionId)
    const healthy = makeClientSocket(sessionId)

    handleWebSocket.open(dropped)
    handleWebSocket.open(healthy)
    dropped.setSendResult(0)

    expect(sendToSession(sessionId, {
      type: 'system_notification',
      subtype: 'test_broadcast',
      data: { ok: true },
    })).toBe(true)

    expect(dropped.close).toHaveBeenCalledWith(1011, 'WebSocket send failed')
    expect(healthy.close).not.toHaveBeenCalled()
    expect(parseSentMessages(healthy)).toContainEqual(expect.objectContaining({
      type: 'system_notification',
      subtype: 'test_broadcast',
    }))
  })

  it('drops a stale client when a session broadcast send throws', () => {
    const sessionId = `send-threw-568f2b9c-cd20-4594-9a35-265e1c2089d8`
    const ws = makeClientSocket(sessionId)
    const recordEvent = spyOn(diagnosticsService, 'recordEvent').mockResolvedValue()

    handleWebSocket.open(ws)
    recordEvent.mockClear()
    ws.setSendError(new Error('broken pipe'))

    expect(sendToSession(sessionId, {
      type: 'system_notification',
      subtype: 'test_broadcast',
      data: { ok: true },
    })).toBe(false)

    expect(getActiveSessionIds()).not.toContain(sessionId)
    expect(ws.close).toHaveBeenCalledWith(1011, 'WebSocket send failed')
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({
      type: 'ws_client_send_failed',
      severity: 'warn',
      sessionId,
      details: expect.objectContaining({
        channel: 'client',
        reason: 'broken pipe',
      }),
    }))
  })

  it('closes and removes an active client socket when a session is deleted', () => {
    const sessionId = `delete-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const clearCallbacks = spyOn(conversationService, 'clearOutputCallbacks')
    const cancelComputerUse = spyOn(computerUseApprovalService, 'cancelSession')

    handleWebSocket.open(ws)

    expect(closeSessionConnection(sessionId, 'session deleted')).toBe(true)

    expect(getActiveSessionIds()).not.toContain(sessionId)
    expect(ws.close).toHaveBeenCalledWith(1000, 'session deleted')
    expect(clearCallbacks).toHaveBeenCalledWith(sessionId)
    expect(cancelComputerUse).toHaveBeenCalledWith(sessionId)
  })

  it('broadcasts session messages to all connected clients for the same session', () => {
    const sessionId = `broadcast-${crypto.randomUUID()}`
    const first = makeClientSocket(sessionId)
    const second = makeClientSocket(sessionId)

    handleWebSocket.open(first)
    handleWebSocket.open(second)

    expect(sendToSession(sessionId, {
      type: 'system_notification',
      subtype: 'test_broadcast',
      data: { ok: true },
    })).toBe(true)

    expect(parseSentMessages(first)).toContainEqual(expect.objectContaining({
      type: 'system_notification',
      subtype: 'test_broadcast',
      data: { ok: true },
    }))
    expect(parseSentMessages(second)).toContainEqual(expect.objectContaining({
      type: 'system_notification',
      subtype: 'test_broadcast',
      data: { ok: true },
    }))
  })

  it('translates streaming SDK messages once before broadcasting to multiple clients', () => {
    const sessionId = `stream-broadcast-${crypto.randomUUID()}`
    const first = makeClientSocket(sessionId)
    const second = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)

    try {
      handleWebSocket.open(first)
      handleWebSocket.open(second)

      expect(session.outputCallbacks).toHaveLength(1)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'stream_event',
        event: {
          type: 'content_block_start',
          index: 0,
          content_block: {
            type: 'tool_use',
            id: 'tool-1',
            name: 'Read',
          },
        },
      })
      callback({
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          index: 0,
          delta: {
            type: 'input_json_delta',
            partial_json: '{"path":"README.md"}',
          },
        },
      })
      callback({
        type: 'stream_event',
        event: {
          type: 'content_block_stop',
          index: 0,
        },
      })

      const expectedToolComplete = expect.objectContaining({
        type: 'tool_use_complete',
        toolName: 'Read',
        toolUseId: 'tool-1',
        input: { path: 'README.md' },
      })
      expect(parseSentMessages(first)).toContainEqual(expectedToolComplete)
      expect(parseSentMessages(second)).toContainEqual(expectedToolComplete)
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('retries an active workflow turn that asks for a user decision in prose instead of ending at the free-form composer', async () => {
    const sessionId = `workflow-prose-question-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendInternalMessage').mockReturnValue(true)
    const state = makeWorkflowState(sessionId)
    state.workflowLanguage = 'zh'
    await stateService.writeState(sessionId, state)

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: {
          content: [{
            type: 'text',
            text: '我已经说明了本地启动方式。要我重新提交当前阶段，还是你先测试后再回来？',
          }],
        },
      })
      callback({
        type: 'result',
        is_error: false,
        usage: { input_tokens: 1, output_tokens: 1 },
      })

      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
        calledSessionId === sessionId
        && typeof content === 'string'
        && content.includes('AskUserQuestion'),
      ))

      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'message_complete',
      }))
      expect(sendMessage).toHaveBeenCalledWith(
        sessionId,
        expect.stringContaining('AskUserQuestion'),
      )
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('forces the strict UIUX Expert to issue design_direction through AskUserQuestion after prose directions', async () => {
    const sessionId = `strict-uiux-direction-card-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const strictVisualExpert: any = makeExpertRuntimeMetadata('active')
    strictVisualExpert.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.runtimePolicy = {
      mode: 'strict-visual-workflow',
      allowedToolNames: ['AskUserQuestion'],
      requiredSkillIds: [],
    }
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: strictVisualExpert,
    }))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: {
          content: [{
            type: 'text',
            text: '方向一：保留原有布局。\n方向二：强化套餐比较。\n方向三：先展示会员权益。',
          }],
        },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
        calledSessionId === sessionId
        && typeof content === 'string'
        && content.includes('<strict-visual-ask-user-question-recovery>')
      ))

      expect(sendMessage).toHaveBeenCalledWith(
        sessionId,
        expect.stringContaining('id is design_direction'),
      )
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({ type: 'message_complete' }))
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'status',
        state: 'thinking',
        verb: 'Generating required design-direction choices',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('allows the first strict UIUX capability introduction to end without AskUserQuestion', async () => {
    const sessionId = `strict-uiux-welcome-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const strictVisualExpert: any = makeExpertRuntimeMetadata('active')
    strictVisualExpert.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.runtimePolicy = {
      mode: 'strict-visual-workflow',
      allowedToolNames: ['AskUserQuestion'],
      requiredSkillIds: [],
    }
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    ;(session as any).expertRuntimeBindingKey = getExpertProcessBindingKey(strictVisualExpert)
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: strictVisualExpert,
    }))

    try {
      handleWebSocket.open(ws)
      handleWebSocket.message(ws, JSON.stringify({
        type: 'user_message',
        content: '\u4ecb\u7ecd\u4e00\u4e0b\u300cUIUX\u8bbe\u8ba1\u7cfb\u7edf\u4e13\u5bb6\u300d\uff0c\u4f60\u53ef\u4ee5\u5e2e\u6211\u505a\u4ec0\u4e48\uff1f',
      }))
      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
        calledSessionId === sessionId
        && typeof content === 'string'
        && content.includes('UIUX'),
      ))

      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: { content: [{
          type: 'text',
          text: '\u6211\u53ef\u4ee5\u5e2e\u4f60\u505a\u622a\u56fe\u91cd\u6784\u3001\u8bbe\u8ba1\u7cfb\u7edf\u3001UX \u8bca\u65ad\u4e0e\u89c6\u89c9 QA\u3002\u4f60\u60f3\u4ece\u54ea\u4e2a\u5f00\u59cb\uff1f',
        }] },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => parseSentMessages(ws).some((message) => message.type === 'message_complete'))

      expect(sendMessage.mock.calls.some(([, content]) =>
        typeof content === 'string' && content.includes('<strict-visual-ask-user-question-recovery>'),
      )).toBe(false)

      handleWebSocket.message(ws, JSON.stringify({
        type: 'user_message',
        content: '\u8bf7\u91cd\u6784\u8fd9\u4e2a\u652f\u4ed8\u9875\u9762\u3002',
      }))
      await waitForCondition(() => sendMessage.mock.calls.filter(([calledSessionId]) => calledSessionId === sessionId).length >= 2)

      const secondTurnCallback = session.outputCallbacks[0]!
      secondTurnCallback({
        type: 'assistant',
        message: { content: [{
          type: 'text',
          text: '\u4f60\u662f\u5426\u5e0c\u671b\u6211\u4f7f\u7528\u5916\u90e8\u53c2\u8003\u7f51\u7ad9\uff1f',
        }] },
      })
      secondTurnCallback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.some(([, content]) =>
        typeof content === 'string' && content.includes('<strict-visual-ask-user-question-recovery>'),
      ))

      expect(sendMessage.mock.calls.some(([, content]) =>
        typeof content === 'string' && content.includes('<strict-visual-ask-user-question-recovery>'),
      )).toBe(true)
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({ type: 'message_complete' }))
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'error',
        code: 'STRICT_VISUAL_ASK_USER_QUESTION_REQUIRED',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('does not force AskUserQuestion for strict UIUX screenshot and reference intake', async () => {
    const sessionId = `strict-uiux-basic-open-intake-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const strictVisualExpert: any = makeExpertRuntimeMetadata('active')
    strictVisualExpert.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.runtimePolicy = {
      mode: 'strict-visual-workflow',
      allowedToolNames: ['AskUserQuestion'],
      requiredSkillIds: [],
    }
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: strictVisualExpert,
    }))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: {
          content: [{
            type: 'text',
            text: '\u8bf7\u4e0a\u4f20\u622a\u56fe\uff0c\u8bf4\u660e\u60f3\u6539\u5584\u7684\u76ee\u6807\uff1b\u5982\u679c\u6709\u53c2\u8003\u7f51\u7ad9\uff0c\u4e5f\u53ef\u4ee5\u76f4\u63a5\u7c98\u8d34\u94fe\u63a5\u3002',
          }],
        },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => parseSentMessages(ws).some((message) => message.type === 'message_complete'))

      expect(sendMessage).not.toHaveBeenCalled()
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({ type: 'message_complete' }))
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'error',
        code: 'STRICT_VISUAL_ASK_USER_QUESTION_REQUIRED',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('does not force AskUserQuestion for strict UIUX narrative wording about external references', async () => {
    const sessionId = `strict-uiux-open-intake-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const strictVisualExpert: any = makeExpertRuntimeMetadata('active')
    strictVisualExpert.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.runtimePolicy = {
      mode: 'strict-visual-workflow',
      allowedToolNames: ['AskUserQuestion'],
      requiredSkillIds: [],
    }
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: strictVisualExpert,
    }))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: {
          content: [{
            type: 'text',
            text: '\u8bf7\u76f4\u63a5\u4e0a\u4f20\u9875\u9762\u622a\u56fe\uff0c\u5e76\u8865\u5145\u4f60\u5e0c\u671b\u6539\u5584\u7684\u76ee\u6807\u3002\u6536\u5230\u540e\u6211\u4f1a\u5148\u5217\u51fa\u53ef\u89c2\u5bdf\u4e8b\u5b9e\u3001\u672a\u77e5\u9879\u4e0e\u8bbe\u8ba1\u5047\u8bbe\uff0c\u518d\u786e\u8ba4\u662f\u5426\u9700\u8981\u53c2\u8003\u5916\u90e8\u7f51\u7ad9\u3002',
          }],
        },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => parseSentMessages(ws).some((message) => message.type === 'message_complete'))

      expect(sendMessage).not.toHaveBeenCalled()
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({ type: 'message_complete' }))
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'error',
        code: 'STRICT_VISUAL_ASK_USER_QUESTION_REQUIRED',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('requires a strict UIUX HTML turn to run local visual QA before completion', async () => {
    const sessionId = `strict-uiux-render-qa-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const strictVisualExpert: any = makeExpertRuntimeMetadata('active')
    strictVisualExpert.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.runtimePolicy = {
      mode: 'strict-visual-workflow',
      allowedToolNames: ['AskUserQuestion', 'Write', 'Bash'],
      requiredSkillIds: ['playwright-visual-qc'],
    }
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: strictVisualExpert,
    }))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: { content: [{
          type: 'tool_use',
          id: 'write-html',
          name: 'Write',
          input: { file_path: 'C:/tmp/payment-redesign.html', content: '<main>prototype</main>' },
        }] },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
        calledSessionId === sessionId
        && typeof content === 'string'
        && content.includes('<strict-visual-render-qa-recovery>')
      ))

      expect(sendMessage).toHaveBeenCalledWith(
        sessionId,
        expect.stringContaining('CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE'),
      )
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({ type: 'message_complete' }))
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'status',
        state: 'thinking',
        verb: 'Running required local visual QA',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('forces inspiration_sources through AskUserQuestion when a screenshot redesign stops in prose', async () => {
    const sessionId = `strict-uiux-inspiration-source-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const strictVisualExpert: any = makeExpertRuntimeMetadata('active')
    strictVisualExpert.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.runtimePolicy = {
      mode: 'strict-visual-workflow',
      allowedToolNames: ['AskUserQuestion'],
      requiredSkillIds: [],
    }
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    ;(session as any).expertRuntimeBindingKey = getExpertProcessBindingKey(strictVisualExpert)
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: strictVisualExpert,
    }))

    try {
      handleWebSocket.open(ws)
      handleWebSocket.message(ws, JSON.stringify({
        type: 'user_message',
        content: '让这个会员购买页更有购买欲，直接按截图改版。',
        attachments: [{ mimeType: 'image/png', path: 'C:/tmp/membership.png', name: 'membership.png' }],
      }))
      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId]) => calledSessionId === sessionId))
      await waitForCondition(() => session.outputCallbacks.length === 1)

      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: {
          content: [{
            type: 'text',
            text: '截图事实已整理。下一步需要先确定灵感来源范围，再做诊断与原创方向。',
          }],
        },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
        calledSessionId === sessionId
        && typeof content === 'string'
        && content.includes('<strict-visual-inspiration-source-recovery>')
      ))

      expect(sendMessage).toHaveBeenCalledWith(
        sessionId,
        expect.stringContaining('id is inspiration_sources'),
      )
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({ type: 'message_complete' }))
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'status',
        state: 'thinking',
        verb: 'Generating required inspiration-source choices',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('does not repeat inspiration_sources after its card receives a successful user selection', async () => {
    const sessionId = `strict-uiux-inspiration-selected-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const strictVisualExpert: any = makeExpertRuntimeMetadata('active')
    strictVisualExpert.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.runtimePolicy = {
      mode: 'strict-visual-workflow',
      allowedToolNames: ['AskUserQuestion'],
      requiredSkillIds: [],
    }
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: strictVisualExpert,
    }))

    try {
      handleWebSocket.open(ws)
      handleWebSocket.message(ws, JSON.stringify({
        type: 'user_message',
        content: '让这个会员购买页更有购买欲，直接按截图改版。',
        attachments: [{ mimeType: 'image/png', path: 'C:/tmp/membership.png', name: 'membership.png' }],
      }))
      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId]) => calledSessionId === sessionId))
      await waitForCondition(() => session.outputCallbacks.length === 1)

      const callback = session.outputCallbacks[0]!
      callback({ type: 'assistant', message: { content: [{
        type: 'tool_use',
        id: 'inspiration-source-card',
        name: 'AskUserQuestion',
        input: { questions: [{ id: 'inspiration_sources', prompt: '灵感来源？', options: [] }] },
      }] } })
      callback({ type: 'user', message: { content: [{
        type: 'tool_result',
        tool_use_id: 'inspiration-source-card',
        is_error: false,
        content: "User has answered your questions: \"inspiration_sources\"=\"不使用外部参考\". You can now continue with the user's answers in mind.",
      }] } })
      callback({ type: 'assistant', message: { content: [{
        type: 'text',
        text: '已记录：仅根据截图事实继续。',
      }] } })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => (
        parseSentMessages(ws).some((message) => message.type === 'message_complete')
        || sendMessage.mock.calls.some(([calledSessionId, content]) => (
          calledSessionId === sessionId
          && typeof content === 'string'
          && content.includes('<strict-visual-inspiration-source-recovery>')
        ))
      ))
      const inspirationRecoveryCalls = sendMessage.mock.calls
        .filter(([calledSessionId, content]) => (
          calledSessionId === sessionId
          && typeof content === 'string'
          && content.includes('<strict-visual-inspiration-source-recovery>')
        ))
        .map(([, content]) => content)
      expect(inspirationRecoveryCalls).toEqual([])
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({ type: 'message_complete' }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('requires Playwright when a strict UIUX user directly supplies a public reference URL', async () => {
    const sessionId = `strict-uiux-direct-public-reference-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const strictVisualExpert: any = makeExpertRuntimeMetadata('active')
    strictVisualExpert.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.runtimePolicy = {
      mode: 'strict-visual-workflow',
      allowedToolNames: ['Playwright', 'Read'],
      requiredSkillIds: ['visual-reference-lock'],
    }
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    ;(session as any).expertRuntimeBindingKey = getExpertProcessBindingKey(strictVisualExpert)
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: strictVisualExpert,
    }))

    try {
      handleWebSocket.open(ws)
      handleWebSocket.message(ws, JSON.stringify({
        type: 'user_message',
        content: 'Use https://www.zcool.com.cn/ and https://www.raycast.com/pricing as the only public visual references. Do not use a third site; then redesign my payment page.',
      }))
      await waitForCondition(() => session.outputCallbacks.length === 1)
      await waitForCondition(() => sendMessage.mock.calls.some(([id]) => id === sessionId))

      const callback = session.outputCallbacks[0]!
      callback({ type: 'assistant', message: { content: [{ type: 'text', text: 'I have finished the redesign.' }] } })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
        calledSessionId === sessionId
        && typeof content === 'string'
        && content.includes('<strict-visual-reference-research-recovery>')
      ))
      expect(sendMessage).toHaveBeenCalledWith(
        sessionId,
        expect.stringContaining('do not WebSearch or substitute another URL'),
      )
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({ type: 'message_complete' }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })
  it('requires two Playwright screenshots to be read after public visual research is selected', async () => {
    const sessionId = `strict-uiux-visual-reference-research-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const strictVisualExpert: any = makeExpertRuntimeMetadata('active')
    strictVisualExpert.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.runtimePolicy = {
      mode: 'strict-visual-workflow',
      allowedToolNames: ['AskUserQuestion', 'Read', 'Playwright'],
      requiredSkillIds: ['visual-reference-lock'],
    }
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: strictVisualExpert,
    }))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({ type: 'assistant', message: { content: [{
        type: 'tool_use',
        id: 'inspiration-choice',
        name: 'AskUserQuestion',
        input: { questions: [{ id: 'inspiration_sources', prompt: '参考来源？', options: [] }] },
      }] } })
      callback({ type: 'user', message: { content: [{
        type: 'tool_result',
        tool_use_id: 'inspiration-choice',
        is_error: false,
        content: `User has answered your questions: "inspiration_sources"="允许扩展公开网页研究". You can now continue with the user's answers in mind.`,
      }] } })
      callback({ type: 'assistant', message: { content: [{
        type: 'tool_use',
        id: 'text-only-reference',
        name: 'Playwright',
        input: { actions: [{ type: 'navigate', url: 'https://example.com/pricing' }, { type: 'extract' }], include_screenshot: false },
      }] } })
      callback({ type: 'user', message: { content: [{
        type: 'tool_result',
        tool_use_id: 'text-only-reference',
        is_error: false,
        content: 'Attempts:\n1. success: https://example.com/pricing\nLocal screenshot path: C:/tmp/not-counted.png',
      }] } })
      callback({ type: 'assistant', message: { content: [{ type: 'text', text: '已查看公开参考。' }] } })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
        calledSessionId === sessionId
        && typeof content === 'string'
        && content.includes('<strict-visual-reference-research-recovery>')
      ))
      expect(sendMessage).toHaveBeenCalledWith(
        sessionId,
        expect.stringContaining('include_screenshot: true'),
      )
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({ type: 'message_complete' }))
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'status',
        state: 'thinking',
        verb: 'Reading locked visual reference websites',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('accepts two successful safely resized website screenshots without requiring a prose receipt', async () => {
    const sessionId = `strict-uiux-visual-reference-success-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const strictVisualExpert: any = makeExpertRuntimeMetadata('active')
    strictVisualExpert.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.runtimePolicy = {
      mode: 'strict-visual-workflow',
      allowedToolNames: ['AskUserQuestion', 'Read', 'Playwright'],
      requiredSkillIds: ['visual-reference-lock'],
    }
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: strictVisualExpert,
    }))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({ type: 'assistant', message: { content: [{
        type: 'tool_use',
        id: 'inspiration-choice-success',
        name: 'AskUserQuestion',
        input: { questions: [{ id: 'inspiration_sources', prompt: '参考来源？', options: [] }] },
      }] } })
      callback({ type: 'user', message: { content: [{
        type: 'tool_result',
        tool_use_id: 'inspiration-choice-success',
        is_error: false,
        content: `User has answered your questions: "inspiration_sources"="使用内置公开参考来源". You can now continue with the user's answers in mind.`,
      }] } })
      for (const [index, source] of ['https://example.com/pricing', 'https://example.org/editorial'].entries()) {
        const screenshotPath = `C:/tmp/reference-${index}.png`
        callback({ type: 'assistant', message: { content: [{
          type: 'tool_use',
          id: `research-${index}`,
          name: 'Playwright',
          input: { actions: [{ type: 'navigate', url: source }, { type: 'extract' }, { type: 'screenshot' }], include_screenshot: true },
        }] } })
        callback({ type: 'user', message: { content: [{
          type: 'tool_result',
          tool_use_id: `research-${index}`,
          is_error: false,
          content: `Attempts:\n1. success: ${source}\nLocal screenshot path: ${screenshotPath}`,
        }] } })
        callback({ type: 'assistant', message: { content: [{
          type: 'tool_use',
          id: `read-reference-${index}`,
          name: 'Read',
          input: { file_path: screenshotPath.replace('.png', '-scaled.jpg') },
        }] } })
        callback({ type: 'user', message: { content: [{
          type: 'tool_result',
          tool_use_id: `read-reference-${index}`,
          is_error: false,
          content: [{ type: 'image', source: { type: 'base64', data: 'AA==' } }],
        }] } })
      }
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => parseSentMessages(ws).some((message) => message.type === 'message_complete'))
      expect(sendMessage).not.toHaveBeenCalled()
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('rejects an unsupported lifestyle price analogy after completed render and image review', async () => {
    const sessionId = `strict-uiux-price-analogy-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const strictVisualExpert: any = makeExpertRuntimeMetadata('active')
    strictVisualExpert.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.runtimePolicy = {
      mode: 'strict-visual-workflow',
      allowedToolNames: ['Read', 'Write', 'Bash'],
      requiredSkillIds: ['taste-redesign', 'ui-craft-critique', 'ui-craft-finalize', 'playwright-visual-qc'],
    }
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: strictVisualExpert,
    }))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      for (const revision of ['first', 'revised']) {
        callback({ type: 'assistant', message: { content: [{
          type: 'tool_use',
          id: `write-${revision}`,
          name: 'Write',
          input: { file_path: 'C:/tmp/payment-redesign.html', content: `<main>一年 ¥78 ≈ 1份水煮鱼 ${revision}</main>` },
        }] } })
        callback({ type: 'assistant', message: { content: [{
          type: 'tool_use',
          id: `render-${revision}`,
          name: 'Bash',
          input: { command: `& $env:CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE --headless --screenshot=C:/tmp/${revision}.png file:///C:/tmp/payment-redesign.html` },
        }] } })
        callback({ type: 'user', message: { content: [{
          type: 'tool_result',
          tool_use_id: `render-${revision}`,
          is_error: false,
          content: `Screenshot written: C:/tmp/${revision}.png`,
        }] } })
        callback({ type: 'assistant', message: { content: [{
          type: 'tool_use',
          id: `read-${revision}`,
          name: 'Read',
          input: { file_path: `C:/tmp/${revision}.png` },
        }] } })
        callback({ type: 'user', message: { content: [{
          type: 'tool_result',
          tool_use_id: `read-${revision}`,
          is_error: false,
          content: [{ type: 'image', source: { type: 'base64', data: 'AA==' } }],
        }] } })
      }
      callback({ type: 'assistant', message: { content: [{
        type: 'text',
        text: '<visual-review-receipt>taste-redesign; ui-craft-critique; ui-craft-finalize. 1440 desktop, 1024 tablet, 390 mobile reviewed.</visual-review-receipt>',
      }] } })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.some(([, content]) =>
        typeof content === 'string' && content.includes('<strict-visual-review-recovery>'),
      ))
      const recovery = sendMessage.mock.calls.find(([, content]) =>
        typeof content === 'string' && content.includes('<strict-visual-review-recovery>'),
      )?.[1] as string
      expect(recovery).toContain('unsupported lifestyle price analogy')
      expect(recovery).toContain('use Write to replace the complete HTML source')
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({ type: 'message_complete' }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('recovers a final PNG delivery claim even when streamed HTML-write evidence was lost', async () => {
    const sessionId = `strict-uiux-final-delivery-receipt-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const strictVisualExpert: any = makeExpertRuntimeMetadata('active')
    strictVisualExpert.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.runtimePolicy = {
      mode: 'strict-visual-workflow',
      allowedToolNames: ['AskUserQuestion', 'Read', 'Write', 'Bash'],
      requiredSkillIds: ['taste-redesign', 'ui-craft-critique', 'ui-craft-finalize', 'playwright-visual-qc'],
    }
    ;(session as any).expertRuntimeBindingKey = getExpertProcessBindingKey(strictVisualExpert)
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: strictVisualExpert,
    }))

    try {
      handleWebSocket.open(ws)
      handleWebSocket.message(ws, JSON.stringify({
        type: 'user_message',
        content: 'Build an HTML prototype and render it to final PNG images.',
      }))
      await waitForCondition(() => session.outputCallbacks.length === 1)
      await waitForCondition(() => sendMessage.mock.calls.some(([id]) => id === sessionId))

      const callback = session.outputCallbacks[0]!
      // Reproduce the observed provider edge case: the model claims final
      // delivery but this streamed turn contains no detectable Write event.
      callback({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Final visual delivered.' }] },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
        calledSessionId === sessionId
        && typeof content === 'string'
        && content.includes('<strict-visual-image-generation-recovery>')
      ))
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({ type: 'message_complete' }))
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'status',
        state: 'thinking',
        verb: 'Generating the required real image',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('requires rendered-image critique and a revised render before accepting a strict UIUX HTML turn', async () => {
    const sessionId = `strict-uiux-render-review-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const strictVisualExpert: any = makeExpertRuntimeMetadata('active')
    strictVisualExpert.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.runtimePolicy = {
      mode: 'strict-visual-workflow',
      allowedToolNames: ['AskUserQuestion', 'Read', 'Write', 'Bash'],
      requiredSkillIds: ['taste-redesign', 'ui-craft-critique', 'ui-craft-finalize', 'playwright-visual-qc'],
    }
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: strictVisualExpert,
    }))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: { content: [
          { type: 'tool_use', id: 'write-first', name: 'Write', input: { file_path: 'C:/tmp/payment-redesign.html', content: '<main>first</main>' } },
          { type: 'tool_use', id: 'render-first', name: 'Bash', input: { command: '& $env:CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE --headless --screenshot=C:/tmp/desktop-first.png file:///C:/tmp/payment-redesign.html' } },
        ] },
      })
      callback({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'render-first', is_error: false, content: 'Screenshot written: C:/tmp/desktop-first.png' }] } })
      callback({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'read-first', name: 'Read', input: { file_path: 'C:/tmp/desktop-first.png' } }] } })
      callback({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'read-first', is_error: false, content: [{ type: 'image', source: { type: 'base64', data: 'AA==' } }] }] } })
      callback({
        type: 'assistant',
        message: { content: [
          { type: 'tool_use', id: 'rewrite-revised', name: 'Bash', input: { command: "python -c \"p='C:/tmp/payment-redesign.html'; s=open(p, encoding='utf-8').read(); open(p, 'w', encoding='utf-8').write(s.replace('first', 'revised'))\"" } },
          { type: 'tool_use', id: 'render-revised', name: 'Bash', input: { command: '& $env:CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE --headless --screenshot=C:/tmp/desktop-revised.png file:///C:/tmp/payment-redesign.html' } },
        ] },
      })
      callback({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'render-revised', is_error: false, content: 'Screenshot written: C:/tmp/desktop-revised.png' }] } })
      callback({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'read-revised', name: 'Read', input: { file_path: 'C:/tmp/desktop-revised.png' } }] } })
      callback({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'read-revised', is_error: false, content: [{ type: 'image', source: { type: 'base64', data: 'AA==' } }] }] } })
      callback({ type: 'assistant', message: { content: [{ type: 'text', text: '<visual-review-receipt>taste-redesign: reduced generic gradient. impeccable-visual-refinement: visual-register: product-internal recorder purchase window, anchored in the source orange rail and compact transaction rhythm; removed: generic dark summary card. collision: 390 mobile badges reflow without covering tier labels or prices. ui-craft-critique: desktop 1440 CTA hierarchy fixed; tablet 1024 comparison spacing fixed; mobile 390 button remains visible. ui-craft-finalize: verified revised responsive hierarchy. source-fidelity-final-pass: source-fidelity tab/plan/price diff passed; duplicate scan: none.</visual-review-receipt>' }] } })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => parseSentMessages(ws).some((message) => message.type === 'message_complete'))
      expect(sendMessage).not.toHaveBeenCalled()
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({ type: 'message_complete' }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('recovers a strict UIUX turn that renders PNGs but skips image-based critique and finalization', async () => {
    const sessionId = `strict-uiux-render-review-recovery-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const strictVisualExpert: any = makeExpertRuntimeMetadata('active')
    strictVisualExpert.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.runtimePolicy = { mode: 'strict-visual-workflow', allowedToolNames: ['Read', 'Write', 'Bash'], requiredSkillIds: [] }
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({ id: sessionId, workDir: process.cwd(), expert: strictVisualExpert }))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({ type: 'assistant', message: { content: [
        { type: 'tool_use', id: 'write-html', name: 'Write', input: { file_path: 'C:/tmp/payment-redesign.html', content: '<main>prototype</main>' } },
        { type: 'tool_use', id: 'render', name: 'Bash', input: { command: '& $env:CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE --headless --screenshot=C:/tmp/desktop.png file:///C:/tmp/payment-redesign.html' } },
      ] } })
      callback({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'render', is_error: false, content: 'Screenshot written: C:/tmp/desktop.png' }] } })
      callback({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'read', name: 'Read', input: { file_path: 'C:/tmp/desktop.png' } }] } })
      callback({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'read', is_error: false, content: [{ type: 'image', source: { type: 'base64', data: 'AA==' } }] }] } })
      // A second screenshot alone is not an HTML revision. This guards against
      // accepting a render-only Bash command as proof of critique/revision.
      callback({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'render-again', name: 'Bash', input: { command: '& $env:CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE --headless --screenshot=C:/tmp/desktop-again.png file:///C:/tmp/payment-redesign.html' } }] } })
      callback({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'render-again', is_error: false, content: 'Screenshot written: C:/tmp/desktop-again.png' }] } })
      callback({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'read-again', name: 'Read', input: { file_path: 'C:/tmp/desktop-again.png' } }] } })
      callback({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'read-again', is_error: false, content: [{ type: 'image', source: { type: 'base64', data: 'AA==' } }] }] } })
      callback({ type: 'assistant', message: { content: [{ type: 'text', text: '<visual-review-receipt>taste-redesign: checked. ui-craft-critique: desktop 1440, tablet 1024, mobile 390 checked. ui-craft-finalize: claimed.</visual-review-receipt>' }] } })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) => calledSessionId === sessionId && typeof content === 'string' && content.includes('<strict-visual-review-recovery>')))
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({ type: 'message_complete' }))
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({ type: 'status', state: 'thinking', verb: 'Critiquing and finalizing rendered UI' }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('accepts 原型图demo only after three viewport reads and a high-fidelity revision', async () => {
    const sessionId = `prototype-visual-quality-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const prototypeExpert: any = makeExpertRuntimeMetadata('active')
    prototypeExpert.expertId = 'web-information-designer'
    prototypeExpert.runtimeBinding.expertId = 'web-information-designer'
    prototypeExpert.runtimeBinding.runtimePolicy = {
      mode: 'prototype-visual-workflow',
      allowedToolNames: ['AskUserQuestion', 'Read', 'Write', 'Bash'],
      requiredSkillIds: ['prototype-fidelity-workflow', 'prototype-visual-quality-gate', 'frontend-design'],
    }
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: prototypeExpert,
    }))

    const viewports = [
      { id: 'desktop', size: '1440,1000', file: 'high-desktop-1440x1000.png' },
      { id: 'tablet', size: '1024,900', file: 'high-tablet-1024x900.png' },
      { id: 'mobile', size: '390,844', file: 'high-mobile-390x844.png' },
    ]

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      const renderPass = (pass: string) => {
        callback({
          type: 'assistant',
          message: { content: viewports.map((viewport) => ({
            type: 'tool_use',
            id: `render-${pass}-${viewport.id}`,
            name: 'Bash',
            input: { command: `& $env:CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE --headless --window-size=${viewport.size} --screenshot=C:/tmp/${viewport.file} file:///C:/tmp/03-high-fidelity.html` },
          })) },
        })
        for (const viewport of viewports) {
          callback({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `render-${pass}-${viewport.id}`, is_error: false, content: `Screenshot written: C:/tmp/${viewport.file}` }] } })
        }
        callback({
          type: 'assistant',
          message: { content: viewports.map((viewport) => ({
            type: 'tool_use',
            id: `read-${pass}-${viewport.id}`,
            name: 'Read',
            input: { file_path: `C:/tmp/${viewport.file}` },
          })) },
        })
        for (const viewport of viewports) {
          callback({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `read-${pass}-${viewport.id}`, is_error: false, content: [{ type: 'image', source: { type: 'base64', data: 'AA==' } }] }] } })
        }
      }

      callback({
        type: 'assistant',
        message: { content: [
          { type: 'tool_use', id: 'write-low', name: 'Write', input: { file_path: 'C:/tmp/01-low-fidelity.html', content: '<main>low</main>' } },
          { type: 'tool_use', id: 'write-mid', name: 'Write', input: { file_path: 'C:/tmp/02-mid-fidelity.html', content: '<main>mid</main>' } },
          { type: 'tool_use', id: 'write-high-first', name: 'Write', input: { file_path: 'C:/tmp/03-high-fidelity.html', content: '<main>first</main>' } },
        ] },
      })
      for (const id of ['write-low', 'write-mid', 'write-high-first']) {
        callback({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: false, content: 'File created successfully' }] } })
      }
      renderPass('first')
      callback({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'write-high-revised', name: 'Write', input: { file_path: 'C:/tmp/03-high-fidelity.html', content: '<main>revised</main>' } }] } })
      callback({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'write-high-revised', is_error: false, content: 'File updated successfully' }] } })
      renderPass('revised')
      callback({ type: 'assistant', message: { content: [{ type: 'text', text: '<prototype-visual-review-receipt>prototype-fidelity-workflow and prototype-visual-quality-gate with frontend-design: visual register is a focused editorial product desk for a document tool. First render issue: the desktop CTA was visually weak and the mobile feature cards repeated the same weight. Revised HTML: strengthened the primary action, tightened the card hierarchy, and reflowed the mobile stack. Desktop 1440: product proof and CTA are visible. Tablet 1024: spacing retains the reading order. Mobile 390: no crop or horizontal overflow. This was viewport visual QA, not real-device testing.</prototype-visual-review-receipt>' }] } })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => parseSentMessages(ws).some((message) => message.type === 'message_complete'))
      expect(sendMessage).not.toHaveBeenCalled()
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({ type: 'message_complete' }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })



  it('continues 原型图demo into artifact production when a confirmed product brief ends as prose', async () => {
    const sessionId = `prototype-visual-prose-brief-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const prototypeExpert: any = makeExpertRuntimeMetadata('active')
    prototypeExpert.expertId = 'web-information-designer'
    prototypeExpert.runtimeBinding.expertId = 'web-information-designer'
    prototypeExpert.runtimeBinding.runtimePolicy = {
      mode: 'prototype-visual-workflow',
      allowedToolNames: ['AskUserQuestion', 'Read', 'Write', 'Bash'],
      requiredSkillIds: ['prototype-fidelity-workflow', 'prototype-visual-quality-gate', 'frontend-design'],
    }
    ;(session as any).expertRuntimeBindingKey = getExpertProcessBindingKey(prototypeExpert)
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: prototypeExpert,
    }))

    try {
      handleWebSocket.open(ws)
      handleWebSocket.message(ws, JSON.stringify({ type: 'user_message', content: 'AI 老照片修复' }))
      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
        calledSessionId === sessionId && content === 'AI 老照片修复',
      ))

      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: { content: [{
          type: 'text',
          text: '已确定为个人用户的单页对比工作台：上传旧照片，选择自然修复，在同一画布查看前后对比，再下载演示结果。',
        }] },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
        calledSessionId === sessionId
        && typeof content === 'string'
        && content.includes('<prototype-visual-production-recovery>'),
      ))
      const recovery = sendMessage.mock.calls.find(([calledSessionId, content]) =>
        calledSessionId === sessionId
        && typeof content === 'string'
        && content.includes('<prototype-visual-production-recovery>'),
      )?.[1] as string
      expect(recovery).toContain('Do not summarize the plan again')
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({ type: 'message_complete' }))
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'status',
        state: 'thinking',
        verb: 'Completing required prototype files',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('recovers 原型图demo into AskUserQuestion when it narrates the tool instead of calling it', async () => {
    const sessionId = `prototype-visual-ask-question-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const prototypeExpert: any = makeExpertRuntimeMetadata('active')
    prototypeExpert.expertId = 'web-information-designer'
    prototypeExpert.runtimeBinding.expertId = 'web-information-designer'
    prototypeExpert.runtimeBinding.runtimePolicy = {
      mode: 'prototype-visual-workflow',
      allowedToolNames: ['AskUserQuestion', 'Read', 'Write', 'Bash'],
      requiredSkillIds: ['prototype-fidelity-workflow', 'prototype-visual-quality-gate', 'frontend-design'],
    }
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: prototypeExpert,
    }))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: { content: [{
          type: 'text',
          text: '视觉方案：旧相册纸张的温度，先呈现待修复照片与修复预览。\n\nUEFN style needs likely user wants proceed? Must ask approval via AskUserQuestion, with choices.',
        }] },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
        calledSessionId === sessionId
        && typeof content === 'string'
        && content.includes('<prototype-visual-ask-user-question-recovery>'),
      ))
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({ type: 'message_complete' }))
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'status',
        state: 'thinking',
        verb: 'Preparing the required confirmation',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })


  it('recovers 原型图demo when Chinese design directions end with a prose confirmation question', async () => {
    const sessionId = `prototype-visual-chinese-direction-question-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const prototypeExpert: any = makeExpertRuntimeMetadata('active')
    prototypeExpert.expertId = 'web-information-designer'
    prototypeExpert.runtimeBinding.expertId = 'web-information-designer'
    prototypeExpert.runtimeBinding.runtimePolicy = {
      mode: 'prototype-visual-workflow',
      allowedToolNames: ['AskUserQuestion', 'Read', 'Write', 'Bash'],
      requiredSkillIds: ['prototype-fidelity-workflow', 'prototype-visual-quality-gate', 'frontend-design'],
    }
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: prototypeExpert,
    }))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: { content: [{
          type: 'text',
          text: [
            '方案 A：记忆修复台（推荐）',
            '方案 B：照片档案馆',
            '方案 C：时间折叠',
            '',
            '这套方向是否采用方案 A「记忆修复台」？',
          ].join('\n'),
        }] },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
        calledSessionId === sessionId
        && typeof content === 'string'
        && content.includes('<prototype-visual-ask-user-question-recovery>'),
      ))
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({ type: 'message_complete' }))
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'status',
        state: 'thinking',
        verb: 'Preparing the required confirmation',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })
  it('recovers 原型图demo when first screenshots are not followed by a high-fidelity revision', async () => {
    const sessionId = `prototype-visual-recovery-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const prototypeExpert: any = makeExpertRuntimeMetadata('active')
    prototypeExpert.expertId = 'web-information-designer'
    prototypeExpert.runtimeBinding.expertId = 'web-information-designer'
    prototypeExpert.runtimeBinding.runtimePolicy = {
      mode: 'prototype-visual-workflow',
      allowedToolNames: ['AskUserQuestion', 'Read', 'Write', 'Bash'],
      requiredSkillIds: ['prototype-fidelity-workflow', 'prototype-visual-quality-gate', 'frontend-design'],
    }
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({ id: sessionId, workDir: process.cwd(), expert: prototypeExpert }))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: { content: [
          { type: 'tool_use', id: 'write-low', name: 'Write', input: { file_path: 'C:/tmp/01-low-fidelity.html', content: '<main>low</main>' } },
          { type: 'tool_use', id: 'write-mid', name: 'Write', input: { file_path: 'C:/tmp/02-mid-fidelity.html', content: '<main>mid</main>' } },
          { type: 'tool_use', id: 'write-high', name: 'Write', input: { file_path: 'C:/tmp/03-high-fidelity.html', content: '<main>high</main>' } },
        ] },
      })
      for (const id of ['write-low', 'write-mid', 'write-high']) {
        callback({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: false, content: 'File created successfully' }] } })
      }
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) => calledSessionId === sessionId && typeof content === 'string' && content.includes('<prototype-visual-render-qa-recovery>')))
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({ type: 'message_complete' }))
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({ type: 'status', state: 'thinking', verb: 'Running required prototype visual QA' }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('recovers an English streamed prose decision with structured AskUserQuestion guidance', async () => {
    const sessionId = `workflow-streamed-english-question-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendInternalMessage').mockReturnValue(true)
    await stateService.writeState(sessionId, makeWorkflowState(sessionId))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({ type: 'stream_event', event: { type: 'message_start' } })
      callback({
        type: 'stream_event',
        event: { type: 'content_block_start', index: 0, content_block: { type: 'text' } },
      })
      callback({
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text: 'Would you like me to continue or pause?' },
        },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.length === 1)

      expect(sendMessage).toHaveBeenCalledWith(
        sessionId,
        expect.stringContaining('Your previous response asked the user for a decision in prose'),
      )
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'status',
        state: 'thinking',
        verb: 'Generating choices',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('continues an active workflow that ends without a question, completion, or route instead of leaving the user at the composer', async () => {
    const sessionId = `workflow-unstructured-terminal-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendInternalMessage')
    const sendHumanMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    await stateService.writeState(sessionId, makeWorkflowState(sessionId))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: {
          content: [{ type: 'text', text: '已记录本阶段的验证证据。' }],
        },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
        calledSessionId === sessionId
        && typeof content === 'string'
        && content.includes('submit_phase_completion'),
      ))

      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'message_complete',
      }))
      expect(sendMessage).toHaveBeenCalledWith(
        sessionId,
        expect.stringContaining('Continue the active phase now'),
      )
      expect(sendHumanMessage).not.toHaveBeenCalled()
      const recoveryEnvelope = JSON.parse(session.pendingOutbound.at(-1)!)
      expect(recoveryEnvelope).toMatchObject({ messageKind: 'internal_notification', isSynthetic: true })
      expect(translateCliMessage(recoveryEnvelope, sessionId)).toEqual([])
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('keeps workflow terminal recovery active through a brief desktop disconnect and reuses the output callback on reconnect', async () => {
    const sessionId = 'workflow-terminal-recovery-reconnect-' + crypto.randomUUID()
    const first = makeClientSocket(sessionId)
    const reconnected = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendInternalMessage').mockReturnValue(true)
    await stateService.writeState(sessionId, makeWorkflowState(sessionId))

    try {
      handleWebSocket.open(first)
      const callback = session.outputCallbacks[0]!
      handleWebSocket.close(first, 1001, 'network interrupted')

      expect(session.outputCallbacks).toEqual([callback])
      callback({
        type: 'assistant',
        message: {
          content: [{ type: 'text', text: 'Batch 2 is implemented. Starting reviewer now.' }],
          stop_reason: 'end_turn',
        },
      })

      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
        calledSessionId === sessionId
        && typeof content === 'string'
        && content.includes('<workflow-terminal-recovery>'),
      ), 2000)

      handleWebSocket.open(reconnected)

      expect(session.outputCallbacks).toEqual([callback])
      expect(sendMessage).toHaveBeenCalledWith(
        sessionId,
        expect.stringContaining('Continue the active phase now'),
      )
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('continues a workflow when the SDK emits assistant end_turn without a final result event', async () => {
    const sessionId = `workflow-end-turn-without-result-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendInternalMessage').mockReturnValue(true)
    await stateService.writeState(sessionId, makeWorkflowState(sessionId))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: {
          content: [{ type: 'text', text: 'B01 is complete. B02 requires a user-approved download.' }],
          stop_reason: 'end_turn',
        },
      })

      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
        calledSessionId === sessionId
        && typeof content === 'string'
        && content.includes('Continue the active phase now'),
      ), 2000)

      expect(sendMessage).toHaveBeenCalledWith(
        sessionId,
        expect.stringContaining('Continue the active phase now'),
      )
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('continues a Chinese workflow turn that ends without a structured interaction', async () => {
    const sessionId = `workflow-chinese-unstructured-terminal-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendInternalMessage').mockReturnValue(true)
    const state = makeWorkflowState(sessionId)
    state.workflowLanguage = 'zh'
    await stateService.writeState(sessionId, state)

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: { content: [{ type: 'text', text: '已记录当前阶段的验证证据。' }] },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.length === 1)

      expect(sendMessage).toHaveBeenCalledWith(
        sessionId,
        expect.stringContaining('Do not silently stop and do not wait for the user to type continue'),
      )
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'status',
        state: 'thinking',
        verb: '正在继续工作流',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('does not issue terminal recovery when AskUserQuestion is already pending', async () => {
    const sessionId = `workflow-pending-ask-user-question-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendInternalMessage').mockReturnValue(true)
    const pendingRequests = spyOn(conversationService, 'getPendingPermissionRequests').mockReturnValue([])
    await stateService.writeState(sessionId, makeWorkflowState(sessionId))

    try {
      handleWebSocket.open(ws)
      pendingRequests.mockReturnValue([{
        requestId: 'pending-question',
        toolName: 'AskUserQuestion',
        toolUseId: 'ask-tool',
        input: { questions: [] },
        description: 'Pending workflow question',
      }])
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'What would you like to do next?' }] },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => parseSentMessages(ws).some((message) => message.type === 'message_complete'))

      expect(sendMessage).not.toHaveBeenCalled()
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({ type: 'message_complete' }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('does not issue a recovery turn when the active workflow already emitted AskUserQuestion', async () => {
    const sessionId = `workflow-structured-question-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendInternalMessage').mockReturnValue(true)

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: {
          content: [
            { type: 'text', text: '我需要你选择下一步。' },
            {
              type: 'tool_use',
              id: 'ask-structured-question',
              name: 'AskUserQuestion',
              input: {
                questions: [{
                  id: 'next-step',
                  prompt: '下一步怎么做？',
                  choices: [
                    { id: 'continue', label: '继续' },
                    { id: 'pause', label: '暂停' },
                  ],
                }],
              },
            },
          ],
        },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => parseSentMessages(ws).some((message) => message.type === 'message_complete'))

      expect(sendMessage).not.toHaveBeenCalled()
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'tool_use_complete',
        toolName: 'AskUserQuestion',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('persists AskUserQuestion as a blocking phase issue before delivery and keeps its answer pending explicit processing', async () => {
    const sessionId = `workflow-persisted-ask-question-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const respondToPermission = spyOn(conversationService, 'respondToPermission').mockReturnValue(true)
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    await stateService.writeState(sessionId, makeWorkflowState(sessionId))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'control_request',
        request_id: 'ask-contract-question',
        request: {
          subtype: 'can_use_tool',
          tool_name: 'AskUserQuestion',
          tool_use_id: 'ask-contract-tool',
          input: {
            questions: [{ header: 'Decision', prompt: 'Which option should the phase use?' }],
          },
        },
      })

      await waitForCondition(() => parseSentMessages(ws).some((message) =>
        message.type === 'permission_request' && message.requestId === 'ask-contract-question',
      ))
      await flushAsyncHandlers()

      const recorded = await stateService.readState(sessionId)
      const issue = recorded.state?.runtimeContract?.phaseStates['requirements-clarification']?.issues.find(
        (candidate) => candidate.questionRequestId === 'ask-contract-question',
      )
      expect(issue).toMatchObject({
        status: 'open',
        blocksCompletion: true,
        question: 'Which option should the phase use?',
      })
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'permission_request',
        requestId: 'ask-contract-question',
        toolName: 'AskUserQuestion',
      }))

      handleWebSocket.message(ws, JSON.stringify({
        type: 'permission_response',
        requestId: 'ask-contract-question',
        allowed: true,
        updatedInput: {
          questions: [{ header: 'Decision', prompt: 'Which option should the phase use?' }],
          answers: { 'Which option should the phase use?': 'Use option B.' },
        },
      }))
      await waitForCondition(() => respondToPermission.mock.calls.length === 1)

      const answered = await stateService.readState(sessionId)
      expect(answered.state?.runtimeContract?.phaseStates['requirements-clarification']?.issues.find(
        (candidate) => candidate.questionRequestId === 'ask-contract-question',
      )).toMatchObject({
        status: 'answered-pending-processing',
        blocksCompletion: true,
        answer: { 'Which option should the phase use?': 'Use option B.' },
      })


      callback({
        type: 'control_request',
        request_id: 'ask-retry-acknowledgement',
        request: {
          subtype: 'can_use_tool',
          tool_name: 'AskUserQuestion',
          tool_use_id: 'ask-retry-tool',
          input: {
            questions: [{
              id: 'retry-stage-completion',
              header: 'Retry',
              question: 'Retry the current stage completion?',
              blocksCompletion: false,
              choices: [{ id: 'retry', label: 'Retry' }, { id: 'pause', label: 'Pause' }],
            }],
          },
        },
      })
      await waitForCondition(() => parseSentMessages(ws).some((message) =>
        message.type === 'permission_request' && message.requestId === 'ask-retry-acknowledgement',
      ))
      await flushAsyncHandlers()

      const nonBlocking = await stateService.readState(sessionId)
      expect(nonBlocking.state?.runtimeContract?.phaseStates['requirements-clarification']?.issues.find(
        (candidate) => candidate.questionRequestId === 'ask-retry-acknowledgement',
      )).toMatchObject({
        status: 'open',
        blocksCompletion: false,
        question: 'Retry the current stage completion?',
      })
    } finally {
      conversationService.stopSession(sessionId)
    }
  })


  it('rejects an invalid skills-development decision card from persisted workflow state before desktop delivery', async () => {
    const sessionId = `workflow-invalid-question-card-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const respondToPermission = spyOn(conversationService, 'respondToPermission').mockReturnValue(true)
    const state = makeWorkflowState(sessionId)
    state.activePhaseId = 'scope-plan'
    state.templateIdentity = { id: 'skills-development', source: 'user', version: '15' }
    state.templateSnapshot = {
      schemaVersion: 1,
      id: 'skills-development',
      source: 'user',
      version: '15',
      displayName: 'Skills development',
      description: 'Persisted decision-card enforcement fixture',
      phases: [{
        id: 'scope-plan',
        label: 'Scope plan',
        instructions: 'Ask one compliant decision card.',
        requestedModel: null,
        skillDeclarations: [],
        requiredArtifacts: [],
        completionCriteria: [],
        transitionAuthority: 'user-confirmation',
        runtimeContract: {
          questionPolicy: {
            exactQuestionCount: 1,
            minChoices: 2,
            maxChoices: 3,
            firstChoiceLabelIncludes: '(Recommended)',
            requireChoiceDescriptions: true,
            disallowComputerUse: true,
          },
        },
      }],
    }
    await stateService.writeState(sessionId, state)

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'control_request',
        request_id: 'invalid-skills-question',
        request: {
          subtype: 'can_use_tool',
          tool_name: 'AskUserQuestion',
          tool_use_id: 'invalid-skills-tool',
          input: {
            questions: [{
              prompt: 'Which scope should we build?',
              choices: [
                { label: 'A', description: 'First.' },
                { label: 'B', description: 'Second.' },
                { label: 'C', description: 'Third.' },
                { label: 'D', description: 'Fourth.' },
              ],
            }],
          },
        },
      })

      await waitForCondition(() => respondToPermission.mock.calls.length === 1)
      expect(respondToPermission).toHaveBeenCalledWith(
        sessionId,
        'invalid-skills-question',
        false,
        undefined,
        undefined,
        expect.stringContaining('WORKFLOW_QUESTION_CONTRACT_VIOLATION'),
      )
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'permission_request',
        requestId: 'invalid-skills-question',
      }))
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'error',
        code: 'WORKFLOW_QUESTION_CONTRACT_VIOLATION',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('marks an AskUserQuestion AbortError stale instead of forcing a second packet or terminal protocol failure', async () => {
    const sessionId = `workflow-aborted-ask-question-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    await stateService.writeState(sessionId, makeWorkflowState(sessionId))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'control_request',
        request_id: 'aborted-ask-request',
        request: {
          subtype: 'can_use_tool',
          tool_name: 'AskUserQuestion',
          tool_use_id: 'aborted-ask-tool-use',
          input: {
            questions: [{ id: 'decision', prompt: 'Which decision should apply?' }],
          },
        },
      })
      await waitForCondition(() => parseSentMessages(ws).some((message) =>
        message.type === 'permission_request' && message.requestId === 'aborted-ask-request',
      ))

      callback({
        type: 'user',
        message: {
          content: [{
            type: 'tool_result',
            tool_use_id: 'aborted-ask-tool-use',
            is_error: true,
            content: 'Tool permission request failed: AbortError',
          }],
        },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => parseSentMessages(ws).some((message) =>
        message.type === 'system_notification'
        && message.subtype === 'workflow_state'
        && (message.data as any)?.completion?.issues?.some((issue: any) =>
          issue.id === 'ask:aborted-ask-request:0' && issue.status === 'stale' && issue.blocksCompletion === false,
        ) === true,
      ))

      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'error',
        code: 'WORKFLOW_TERMINAL_PROTOCOL_REQUIRED',
      }))
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'error',
        code: 'WORKFLOW_QUESTION_CONTRACT_VIOLATION',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('marks a dismissed AskUserQuestion card stale before denying it to the CLI', async () => {
    const sessionId = `workflow-dismissed-ask-question-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const respondToPermission = spyOn(conversationService, 'respondToPermission').mockReturnValue(true)
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    await stateService.writeState(sessionId, makeWorkflowState(sessionId))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'control_request',
        request_id: 'dismissed-ask-request',
        request: {
          subtype: 'can_use_tool',
          tool_name: 'AskUserQuestion',
          tool_use_id: 'dismissed-ask-tool-use',
          input: {
            questions: [{ id: 'decision', prompt: 'Which decision should apply?' }],
          },
        },
      })
      await waitForCondition(() => parseSentMessages(ws).some((message) =>
        message.type === 'permission_request' && message.requestId === 'dismissed-ask-request',
      ))
      session.pendingPermissionRequests.set('dismissed-ask-request', {
        toolName: 'AskUserQuestion',
        toolUseId: 'dismissed-ask-tool-use',
        input: { questions: [{ id: 'decision', prompt: 'Which decision should apply?' }] },
      })

      handleWebSocket.message(ws, JSON.stringify({
        type: 'permission_response',
        requestId: 'dismissed-ask-request',
        allowed: false,
      }))
      await waitForCondition(() => respondToPermission.mock.calls.length === 1)

      const persisted = await stateService.readState(sessionId)
      expect(persisted.state?.runtimeContract?.phaseStates['requirements-clarification']?.issues.find(
        (issue) => issue.questionRequestId === 'dismissed-ask-request',
      )).toMatchObject({
        status: 'stale',
        blocksCompletion: false,
      })
      expect(respondToPermission).toHaveBeenCalledWith(
        sessionId,
        'dismissed-ask-request',
        false,
        undefined,
        undefined,
      )
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('marks a persisted AskUserQuestion error stale when the workflow session reconnects', async () => {
    const sessionId = `workflow-errored-ask-reconnect-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const state = makeWorkflowState(sessionId)
    const phaseId = state.activePhaseId!
    const phaseState = state.runtimeContract!.phaseStates[phaseId]!
    state.runtimeContract!.phaseStates[phaseId] = {
      ...phaseState,
      issues: [{
        id: 'ask:errored-question:0',
        phaseId,
        sessionId,
        createdAt: state.createdAt,
        updatedAt: state.updatedAt,
        source: 'ask-user-question',
        status: 'open',
        blocksCompletion: true,
        question: 'Decision',
        blockingReason: 'A workflow question requires an answer and explicit processing.',
        questionRequestId: 'errored-question',
        questionId: 'Decision',
        toolUseId: 'errored-ask-tool',
        createdStateVersion: state.stateVersion,
      }],
    }
    await stateService.writeState(sessionId, state)
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    spyOn(sessionService, 'getSessionMessages').mockResolvedValue([
      {
        id: 'errored-tool-use',
        type: 'tool_use',
        timestamp: state.createdAt,
        content: [{
          type: 'tool_use',
          id: 'errored-ask-tool',
          name: 'AskUserQuestion',
          input: { questions: [{ header: 'Decision', prompt: 'Which option should apply?' }] },
        }],
      },
      {
        id: 'errored-tool-result',
        type: 'tool_result',
        timestamp: state.updatedAt,
        content: [{
          type: 'tool_result',
          tool_use_id: 'errored-ask-tool',
          is_error: true,
          content: 'Tool permission request failed: AbortError',
        }],
      },
    ])

    handleWebSocket.open(ws)
    await waitForCondition(() => parseSentMessages(ws).some((message) =>
      message.type === 'system_notification'
      && message.subtype === 'workflow_state'
      && (message.data as any)?.completion?.issues?.some((issue: any) =>
        issue.id === 'ask:errored-question:0' && issue.status === 'stale' && issue.blocksCompletion === false,
      ) === true,
    ))

    const persisted = await stateService.readState(sessionId)
    expect(persisted.state?.runtimeContract?.phaseStates[phaseId]?.issues[0]).toMatchObject({
      status: 'stale',
      blocksCompletion: false,
      processing: { status: 'stale' },
    })
  })

  it('reconciles a legacy header-keyed workflow question from its persisted AskUserQuestion result', async () => {
    const sessionId = `workflow-legacy-ask-answer-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const state = makeWorkflowState(sessionId)
    const phaseId = state.activePhaseId!
    const phaseState = state.runtimeContract!.phaseStates[phaseId]!
    state.runtimeContract!.phaseStates[phaseId] = {
      ...phaseState,
      issues: [{
        id: 'ask:legacy-question:0',
        phaseId,
        sessionId,
        createdAt: state.createdAt,
        updatedAt: state.updatedAt,
        source: 'ask-user-question',
        status: 'open',
        blocksCompletion: true,
        question: 'Decision',
        blockingReason: 'A workflow question requires an answer and explicit processing.',
        questionRequestId: 'legacy-question',
        questionId: 'Decision',
        toolUseId: 'legacy-ask-tool',
        createdStateVersion: state.stateVersion,
      }],
    }
    await stateService.writeState(sessionId, state)
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    spyOn(sessionService, 'getSessionMessages').mockImplementation(async () => {
      // Reconciliation must finish before reconnect recovery discards a legacy card.
      await new Promise(resolve => setTimeout(resolve, 20))
      return [
      {
        id: 'legacy-tool-use',
        type: 'tool_use',
        timestamp: state.createdAt,
        content: [{
          type: 'tool_use',
          id: 'legacy-ask-tool',
          name: 'AskUserQuestion',
          input: {
            questions: [{
              header: 'Decision',
              prompt: 'Which option should the phase use?',
            }],
          },
        }],
      },
      {
        id: 'legacy-tool-result',
        type: 'tool_result',
        timestamp: state.updatedAt,
        content: [{
          type: 'tool_result',
          tool_use_id: 'legacy-ask-tool',
          content: "User has answered your questions: \"Which option should the phase use?\"=\"Use option B.\". You can now continue with the user's answers in mind.",
        }],
      },
      ]
    })

    handleWebSocket.open(ws)
    await waitForAsyncCondition(async () => {
      const persisted = await stateService.readState(sessionId)
      return persisted.state?.runtimeContract?.phaseStates[phaseId]?.issues[0]?.status === 'answered-pending-processing'
    })

    const persisted = await stateService.readState(sessionId)
    expect(persisted.state?.runtimeContract?.phaseStates[phaseId]?.issues[0]).toMatchObject({
      status: 'answered-pending-processing',
      answer: {
        Decision: 'Use option B.',
        'Which option should the phase use?': 'Use option B.',
      },
    })
  })

  it('keeps returning exact submit validation errors to managed workflows until the model corrects the payload', async () => {
    const sessionId = `workflow-submit-input-recovery-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const stopSessionAndWait = spyOn(conversationService, 'stopSessionAndWait').mockResolvedValue()
    const startSession = spyOn(conversationService, 'startSession').mockResolvedValue()
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const workflowState = makeFollowUpWorkflowStageOneState(sessionId, {
      templateId: 'feature-extension-workflow-v8',
      phaseId: 'feature-implement',
    })
    await stateService.writeState(sessionId, workflowState)

    const validationErrors = [
      'InputValidationError: submit_phase_completion failed due to:\n- handoff missing\n- rationale missing\n- evidence missing',
      'InputValidationError: submit_phase_completion failed due to:\n- rationale missing',
      'InputValidationError: submit_phase_completion failed due to:\n- evidence must be an array',
    ]

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      for (let index = 0; index < validationErrors.length; index += 1) {
        const content = validationErrors[index]!
        callback({
          type: 'assistant',
          message: {
            content: [{
              type: 'tool_use',
              id: `workflow-completion-tool-${index}`,
              name: 'submit_phase_completion',
              input: {},
            }],
          },
        })
        callback({
          type: 'user',
          message: {
            content: [{
              type: 'tool_result',
              tool_use_id: `workflow-completion-tool-${index}`,
              is_error: true,
              content,
            }],
          },
        })
        callback({ type: 'result', is_error: true, result: content })
        await waitForCondition(() => sendMessage.mock.calls.length === index + 1)
      }

      expect(sendMessage).toHaveBeenCalledTimes(3)
      expect(sendMessage.mock.calls[0]?.[1]).toContain('<workflow-protocol-input-error>')
      expect(sendMessage.mock.calls[0]?.[1]).toContain('\"missingFields\"')
      expect(sendMessage.mock.calls[0]?.[1]).toContain('handoff')
      expect(sendMessage.mock.calls[2]?.[1]).toContain('evidence must be an array')
      expect(sendMessage.mock.calls[2]?.[1]).toContain('Do not resend the unchanged invalid payload')
      expect(stopSessionAndWait).not.toHaveBeenCalled()
      expect(startSession).not.toHaveBeenCalled()
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'error',
        code: 'WORKFLOW_PROTOCOL_INPUT_INVALID',
      }))
      const persisted = await stateService.readState(sessionId)
      expect(persisted.state?.workflowStatus).toBe('running')
      expect(persisted.state?.activePhaseId).toBe('feature-implement')
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  describe('protocol input origin regression', () => {
    const missingPrompt = 'InputValidationError: Agent failed due to the following issue:\nThe required parameter `prompt` is missing'
    async function fixture(running = false) {
      const id = `workflow-protocol-origin-${crypto.randomUUID()}`
      const ws = makeClientSocket(id)
      const session = {
        proc: { kill() {}, exited: Promise.resolve(0) }, outputCallbacks: [] as Array<(message: any) => void>,
        workDir: isolatedConfigDir, permissionMode: 'default', sdkToken: 'fixture', sdkSocket: null,
        pendingOutbound: [], startupPending: false, startupExitCode: null, stdoutLines: [], stderrLines: [],
        outputDrain: Promise.resolve(), sdkMessages: [], initMessage: null, pendingPermissionRequests: new Map(),
      }
      ;(conversationService as any).sessions.set(id, session)
      const send = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
      const internal = spyOn(conversationService, 'sendInternalMessage').mockReturnValue(true)
      const state = makeFollowUpWorkflowStageOneState(id, { templateId: 'efficient-constrained-dev-debug-workflow-v5', phaseId: 'delegate-implement' })
      state.activeWorkflowRunId = 'fixture-run'
      if (running) state.runtimeContract!.phaseStates['delegate-implement']!.taskSnapshots.push({
        taskId: 'B1::coder', runId: 'fixture-run', sessionId: id, phaseId: 'delegate-implement', stateVersion: 1,
        status: 'running', updatedAt: new Date().toISOString(), batchId: 'B1', workflowRole: 'coder',
        agentId: 'worker-b1', agentRunId: 'worker-b1', toolUseId: 'valid-b1', attempt: 1,
      })
      await new WorkflowSessionStateService().writeState(id, state)
      handleWebSocket.open(ws)
      await flushAsyncHandlers()
      const callback = session.outputCallbacks[0]!
      const call = (toolUseId: string, batch: string, valid = false, name = 'Agent') => callback({ type: 'assistant', message: { content: [{
        type: 'tool_use', id: toolUseId, name, input: { description: `Batch ${batch}`, ...(valid ? { prompt: `Implement ${batch}` } : {}),
          workflow_role: 'coder', workflow_parallel_plan: { task_id: batch } },
      }] } })
      const result = (toolUseId: string, error = false, content: unknown = 'Async agent launched successfully.\nagentId: worker-b1') => callback({
        type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: toolUseId, is_error: error, content }] },
      })
      const terminal = (error = true) => callback({ type: 'result', is_error: error, result: error ? missingPrompt : '', usage: {} })
      const recoveryCount = () => send.mock.calls.filter(call => String(call[1]).includes('<workflow-protocol-input-recovery>')).length
      return { id, ws, state, send, internal, callback, call, result, terminal, recoveryCount }
    }

    it('acknowledges the corrected successful Agent launch before terminal recovery and ignores a late original error', async () => {
      const f = await fixture(true)
      f.call('invalid-b1', 'B1'); f.result('invalid-b1', true, missingPrompt)
      f.call('valid-b1', 'B1', true); f.result('valid-b1')
      f.result('invalid-b1', true, missingPrompt) // Delayed replay cannot re-arm an acknowledged origin.
      f.terminal(false)
      await Bun.sleep(150)
      expect(f.recoveryCount()).toBe(0)
      expect(f.internal).not.toHaveBeenCalled() // The genuine worker is still running; wait normally.
      expect(parseSentMessages(f.ws)).not.toContainEqual(expect.objectContaining({ code: 'WORKFLOW_PROTOCOL_INPUT_INVALID' }))
    })

    it('does not classify replayed internal recovery or human quoted diagnostics as fresh tool failures', async () => {
      const f = await fixture(true)
      const quoted = `<workflow-protocol-input-recovery>\n${missingPrompt}\n</workflow-protocol-input-recovery>`
      for (const kind of ['internal_notification', 'user_input']) f.callback({ type: 'user', messageKind: kind, message: { role: 'user', content: [{ type: 'text', text: quoted }] } })
      f.terminal(false)
      await Bun.sleep(150)
      expect(f.recoveryCount()).toBe(0)
      expect(f.internal).not.toHaveBeenCalled()
    })

    it.each(['description', 'prompt'] as const)('preserves exact ACK identity for large non-DAG %s fallback text', async field => {
      const f = await fixture(true)
      const text = 'large worker assignment '.repeat(8192)
      const emit = (id: string, value: string) => f.callback({ type: 'assistant', message: { content: [{
        type: 'tool_use', id, name: 'Agent', input: { [field]: value },
      }] } })
      const error = `InputValidationError: Agent failed due to:\nThe required parameter \`${field === 'description' ? 'prompt' : 'description'}\` is missing`
      emit('large-invalid', text); f.result('large-invalid', true, error)
      emit('large-unrelated', `${text}different`); f.result('large-unrelated')
      f.terminal()
      await waitForCondition(() => f.recoveryCount() === 1)
      emit('large-corrected', text); f.result('large-corrected')
      f.terminal(false)
      await Bun.sleep(100)
      emit('large-fresh-invalid', text); f.result('large-fresh-invalid', true, error)
      f.terminal()
      await waitForCondition(() => f.recoveryCount() === 2)
      expect(String(f.send.mock.calls.at(-1)?.[1])).toContain('Recovery attempt 1.')
    })

    it('ignores the first delayed error delivery from an older call already superseded by a related successful launch', async () => {
      const f = await fixture(true)
      f.call('late-original', 'B2')
      f.call('accepted-successor', 'B2', true); f.result('accepted-successor')
      f.result('late-original', true, missingPrompt)
      f.terminal(false)
      await Bun.sleep(150)
      expect(f.recoveryCount()).toBe(0)
      expect(f.internal).not.toHaveBeenCalled()
    })

    it('preserves a real provider failure instead of masking it with an older input-validation failure', async () => {
      const f = await fixture(true)
      f.call('invalid-b2', 'B2'); f.result('invalid-b2', true, missingPrompt)
      f.callback({ type: 'result', is_error: true, result: 'API Error: 429 provider quota exhausted', usage: {} })
      await Bun.sleep(100)
      expect(f.recoveryCount()).toBe(0)
      expect(parseSentMessages(f.ws)).toContainEqual(expect.objectContaining({ type: 'error', code: 'CLI_ERROR', message: 'API Error: 429 provider quota exhausted' }))
    })

    it('retains a genuine pending failure when an unrelated Agent target or Bash call succeeds', async () => {
      const f = await fixture(true)
      f.call('invalid-b2', 'B2'); f.result('invalid-b2', true, missingPrompt)
      f.call('valid-b1', 'B1', true); f.result('valid-b1')
      f.call('read-success', 'B2', true, 'Bash'); f.result('read-success', false, 'ok')
      f.terminal()
      await waitForCondition(() => f.recoveryCount() > 0)
      expect(f.recoveryCount()).toBe(1)
      expect(f.send.mock.calls.at(-1)?.[1]).toContain('required parameter `prompt`')
    })

    it('does not embed its own replayed recovery prompt in the next genuine validation error', async () => {
      const f = await fixture(true)
      f.call('invalid-b2', 'B2'); f.result('invalid-b2', true, missingPrompt); f.terminal()
      await waitForCondition(() => f.recoveryCount() === 1)
      const recovery = String(f.send.mock.calls.at(-1)?.[1])
      f.callback({ type: 'user', messageKind: 'user_input', message: { role: 'user', content: [{ type: 'text', text: recovery }] } })
      const fresh = 'InputValidationError: Agent failed due to:\nThe required parameter `description` is missing'
      f.call('invalid-b3', 'B3'); f.result('invalid-b3', true, fresh); f.terminal()
      await waitForCondition(() => f.recoveryCount() === 2)
      const next = String(f.send.mock.calls.at(-1)?.[1])
      expect(next.match(/<workflow-protocol-input-recovery>/g)).toHaveLength(1)
      expect(next).toContain('required parameter `description`')
      expect(next).not.toContain('messageKind')
    })

    it('bounds the same managed Agent field error and never falls through to business recovery on later results', async () => {
      const f = await fixture(true)
      f.call('invalid-first', 'B2'); f.result('invalid-first', true, missingPrompt); f.terminal()
      await waitForCondition(() => f.recoveryCount() === 1)
      f.call('invalid-second', 'B2'); f.result('invalid-second', true, missingPrompt.replace('failed due to the following issue:', 'failed due to:')); f.terminal()
      await Bun.sleep(150)
      for (let index = 0; index < 3; index++) {
        f.callback({ type: 'assistant', message: { content: [{ type: 'text', text: 'Waiting on the unresolved tool error.' }] } })
        f.terminal(false)
        await Bun.sleep(30)
      }
      expect(f.recoveryCount()).toBe(1)
      expect(f.internal).not.toHaveBeenCalled()
      expect(parseSentMessages(f.ws).some(message => message.code === 'WORKFLOW_PROTOCOL_INPUT_INVALID')).toBe(true)
      expect((await new WorkflowSessionStateService().readState(f.id)).state?.workflowStatus).toBe('running')
    })

    it('permits a fresh failure after the matching corrected success resets the prior recovery budget', async () => {
      const f = await fixture(true)
      f.call('invalid-first', 'B2'); f.result('invalid-first', true, missingPrompt); f.terminal()
      await waitForCondition(() => f.recoveryCount() === 1)
      f.call('valid-correction', 'B2', true); f.result('valid-correction'); f.terminal(false)
      await Bun.sleep(100)
      f.call('invalid-new', 'B2'); f.result('invalid-new', true, missingPrompt); f.terminal()
      await waitForCondition(() => f.recoveryCount() >= 2)
      expect(f.recoveryCount()).toBe(2)
      expect(String(f.send.mock.calls.at(-1)?.[1])).toContain('Recovery attempt 1.')
    })

    it('keeps one error budget when the same missing fields are reordered or duplicated', async () => {
      const f = await fixture(true)
      const diagnostics = ['The required parameter `description` is missing', 'The required parameter `prompt` is missing']
      for (let i = 0; i < 2; i++) {
        f.call(`reordered-${i}`, 'B2')
        f.result(`reordered-${i}`, true, `InputValidationError: Agent failed due to:\n${(i ? [diagnostics[1], diagnostics[0], diagnostics[1]] : diagnostics).join('\n')}`)
        f.terminal()
        await Bun.sleep(100)
      }
      expect(f.recoveryCount()).toBe(1)
      expect(parseSentMessages(f.ws).some(message => message.code === 'WORKFLOW_PROTOCOL_INPUT_INVALID')).toBe(true)
    })

    it.each(['failed', 'waiting_dependency', 'ownerless', 'stale-phase', 'stale-run', 'blocked-queued'] as const)('does not hide terminal recovery behind a %s worker', async kind => {
      const f = await fixture(true)
      const task = f.state.runtimeContract!.phaseStates['delegate-implement']!.taskSnapshots[0]!
      if (kind === 'failed' || kind === 'waiting_dependency') task.status = kind
      if (kind === 'ownerless') { task.agentId = undefined; task.agentRunId = undefined }
      if (kind === 'stale-phase') task.phaseId = 'old-phase'
      if (kind === 'stale-run') task.runId = 'old-run'
      if (kind === 'blocked-queued') { task.status = 'pending'; task.dependsOn = ['missing-prerequisite'] }
      await new WorkflowSessionStateService().writeState(f.id, f.state)
      f.terminal(false)
      await waitForCondition(() => f.internal.mock.calls.length > 0)
      expect(f.internal).toHaveBeenCalledTimes(1)
      expect(String(f.internal.mock.calls[0]?.[1])).toContain('<workflow-terminal-recovery>')
      expect(f.recoveryCount()).toBe(0)
    })

    it('waits for an owned registered queued launch only when its explicit dependency can progress', async () => {
      const f = await fixture(true)
      const tasks = f.state.runtimeContract!.phaseStates['delegate-implement']!.taskSnapshots
      const task = tasks[0]!
      task.status = 'pending'
      task.dependsOn = ['B0::reviewer']
      tasks.push({ ...task, taskId: 'B0::reviewer', batchId: 'B0', workflowRole: 'reviewer', status: 'succeeded',
        agentRunId: 'accepted-reviewer', agentId: 'accepted-reviewer', dependsOn: [] })
      await new WorkflowSessionStateService().writeState(f.id, f.state)
      f.terminal(false)
      await Bun.sleep(150)
      expect(f.internal).not.toHaveBeenCalled()
      expect(f.recoveryCount()).toBe(0)
    })
  })

  it('returns missing Agent launch fields to the active workflow for one corrected retry without restarting the CLI', async () => {
    const sessionId = `workflow-agent-input-recovery-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const stopSessionAndWait = spyOn(conversationService, 'stopSessionAndWait').mockResolvedValue()
    const startSession = spyOn(conversationService, 'startSession').mockResolvedValue()
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    await stateService.writeState(sessionId, makeFollowUpWorkflowStageOneState(sessionId, {
      templateId: 'workflow-agent-input-recovery',
      phaseId: 'delegate-implement',
      runtimeContract: {
        toolAccess: { allowed: ['Read', 'Glob', 'Grep', 'LS', 'Agent'] },
      },
    }))

    const invalidResult = {
      type: 'user',
      message: {
        content: [{
          type: 'tool_result',
          tool_use_id: 'workflow-agent-tool',
          is_error: true,
          content: 'InputValidationError: Agent failed due to:\nThe required parameter `description` is missing\nThe required parameter `prompt` is missing',
        }],
      },
    }

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback(invalidResult)
      callback({ type: 'result', is_error: true, result: invalidResult.message.content[0].content })

      await waitForCondition(() => sendMessage.mock.calls.length === 1)

      expect(sendMessage).toHaveBeenCalledWith(
        sessionId,
        expect.stringContaining('<workflow-protocol-input-recovery>'),
      )
      expect(sendMessage.mock.calls[0]?.[1]).toContain('non-empty description')
      expect(sendMessage.mock.calls[0]?.[1]).toContain('non-empty description and prompt')
      expect(sendMessage.mock.calls[0]?.[1]).toContain('workflow_role')
      expect(stopSessionAndWait).not.toHaveBeenCalled()
      expect(startSession).not.toHaveBeenCalled()

      callback({
        type: 'assistant',
        message: {
          content: [{
            type: 'tool_use',
            id: 'workflow-agent-tool-retry',
            name: 'Agent',
            input: {},
          }],
        },
      })
      callback(invalidResult)
      callback({ type: 'result', is_error: true, result: invalidResult.message.content[0].content })

      await waitForCondition(() => parseSentMessages(ws).some((message) =>
        message.type === 'error' && message.code === 'WORKFLOW_PROTOCOL_INPUT_INVALID'
      ))

      expect(sendMessage).toHaveBeenCalledTimes(1)
      expect(stopSessionAndWait).not.toHaveBeenCalled()
      expect(startSession).not.toHaveBeenCalled()
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('returns route validation errors to the model with the target-phase contract in Chinese', async () => {
    const sessionId = `workflow-route-input-recovery-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const stopSessionAndWait = spyOn(conversationService, 'stopSessionAndWait').mockResolvedValue()
    const startSession = spyOn(conversationService, 'startSession').mockResolvedValue()
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const state = makeWorkflowState(sessionId)
    state.workflowLanguage = 'zh'
    await stateService.writeState(sessionId, state)

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'user',
        message: {
          content: [{
            type: 'tool_result',
            tool_use_id: 'workflow-route-tool',
            is_error: true,
            content: 'InputValidationError: request_workflow_route failed due to:\n- targetPhaseId missing',
          }],
        },
      })
      callback({
        type: 'result', is_error: true, result: 'InputValidationError: request_workflow_route failed due to targetPhaseId missing' })

      await waitForCondition(() => sendMessage.mock.calls.length === 1)

      expect(sendMessage).toHaveBeenCalledWith(
        sessionId,
        expect.stringContaining('<workflow-protocol-input-recovery>'),
      )
      expect(sendMessage.mock.calls[0]?.[1]).toContain('Immediately call request_workflow_route again')
      expect(sendMessage.mock.calls[0]?.[1]).toContain('targetPhaseId')
      expect(stopSessionAndWait).not.toHaveBeenCalled()
      expect(startSession).not.toHaveBeenCalled()
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'status',
        state: 'thinking',
        verb: '正在修正工作流工具参数',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('rebinds a stale recovery turn without scheduling a second terminal recovery', async () => {
    const sessionId = `workflow-tool-registration-recovery-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const stopSessionAndWait = spyOn(conversationService, 'stopSessionAndWait').mockResolvedValue()
    const startSession = spyOn(conversationService, 'startSession').mockResolvedValue()
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const sendInternalMessage = spyOn(conversationService, 'sendInternalMessage').mockReturnValue(true)
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    await stateService.writeState(sessionId, makeWorkflowState(sessionId))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Would you like to continue or pause?' }] },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })
      await waitForCondition(() => sendInternalMessage.mock.calls.length === 1)

      callback({
        type: 'user',
        message: {
          content: [{
            type: 'tool_result',
            tool_use_id: 'workflow-completion-tool',
            is_error: true,
            content: 'No such tool available: submit_phase_completion',
          }],
        },
      })
      callback({
        type: 'result',
        is_error: true,
        result: 'No such tool available: submit_phase_completion',
        usage: { input_tokens: 1, output_tokens: 1 },
      })

      // A stale CLI must be rebound, but the registration error must not be
      // mistaken for a second prose-only terminal turn.
      await waitForCondition(() =>
        stopSessionAndWait.mock.calls.length === 1
        && startSession.mock.calls.length === 1
        && sendMessage.mock.calls.length === 1
      )

      expect(stopSessionAndWait).toHaveBeenCalledWith(sessionId)
      expect(sendInternalMessage.mock.calls[0]?.[1]).toContain('<workflow-terminal-recovery>')
      expect(sendMessage.mock.calls[0]?.[1]).toContain('<workflow-protocol-binding-recovery>')
      expect(sendMessage.mock.calls[0]?.[1]).toContain('submit_phase_completion')
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'error',
        code: 'WORKFLOW_TERMINAL_PROTOCOL_REQUIRED',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('immediately rebinds and retries a submit tool-result error before the old CLI can emit prose or AskUserQuestion', async () => {
    const sessionId = `workflow-protocol-tool-result-retry-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const stopSessionAndWait = spyOn(conversationService, 'stopSessionAndWait').mockResolvedValue()
    const startSession = spyOn(conversationService, 'startSession').mockResolvedValue()
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    await stateService.writeState(sessionId, makeWorkflowState(sessionId))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: {
          content: [{
            type: 'tool_use_error',
            tool_use_id: 'workflow-completion-tool',
            error: 'No such tool available: submit_phase_completion',
          }],
        },
      })
      callback({
        type: 'assistant',
        message: {
          content: [{ type: 'text', text: 'This stale CLI must not ask the user a replacement question.' }],
        },
      })

      await waitForCondition(() => startSession.mock.calls.length === 1 && sendMessage.mock.calls.length === 1)

      expect(stopSessionAndWait).toHaveBeenCalledWith(sessionId)
      expect(sendMessage).toHaveBeenCalledWith(
        sessionId,
        expect.stringContaining('<workflow-protocol-binding-recovery>'),
      )
      expect(sendMessage.mock.calls[0]?.[1]).toContain('submit_phase_completion')
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'content_delta',
        text: 'This stale CLI must not ask the user a replacement question.',
      }))
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'error',
        code: 'WORKFLOW_TERMINAL_PROTOCOL_REQUIRED',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('rebinds protocol tools and retries a Chinese route request without user-entered continue', async () => {
    const sessionId = `workflow-protocol-route-retry-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const stopSessionAndWait = spyOn(conversationService, 'stopSessionAndWait').mockResolvedValue()
    const startSession = spyOn(conversationService, 'startSession').mockResolvedValue()
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    const state = makeWorkflowState(sessionId)
    state.workflowLanguage = 'zh'
    await stateService.writeState(sessionId, state)

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'result',
        is_error: true,
        result: 'No such tool available: request_workflow_route',
        usage: { input_tokens: 1, output_tokens: 1 },
      })

      await waitForCondition(() => startSession.mock.calls.length === 1 && sendMessage.mock.calls.length === 1)

      expect(stopSessionAndWait).toHaveBeenCalledWith(sessionId)
      expect(startSession.mock.calls[0]?.[3]).toMatchObject({ workflowSessionId: sessionId })
      expect(sendMessage).toHaveBeenCalledWith(
        sessionId,
        expect.stringContaining('<workflow-protocol-binding-recovery>'),
      )
      expect(sendMessage.mock.calls[0]?.[1]).toContain('request_workflow_route')
      expect(sendMessage.mock.calls[0]?.[1]).toContain('use the current workflow language for user-visible text')
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'status',
        state: 'thinking',
        verb: '正在恢复工作流工具',
      }))
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'error',
        code: 'WORKFLOW_PROTOCOL_TOOLS_UNAVAILABLE',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('keeps rebinding protocol tools for managed workflows without exhausting a fixed retry count', async () => {
    const sessionId = `workflow-protocol-retry-managed-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const startSession = spyOn(conversationService, 'startSession').mockImplementation(async () => {
      ;(conversationService as any).sessions.set(sessionId, { ...session, outputCallbacks: [] })
    })
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(conversationService, 'stopSessionAndWait').mockResolvedValue()
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    await stateService.writeState(sessionId, makeFollowUpWorkflowStageOneState(sessionId, {
      templateId: 'feature-extension-workflow-v8',
      phaseId: 'feature-implement',
    }))

    try {
      handleWebSocket.open(ws)
      const protocolError = {
        type: 'result',
        is_error: true,
        result: 'No such tool available: submit_phase_completion',
        usage: { input_tokens: 1, output_tokens: 1 },
      }
      session.outputCallbacks[0]!(protocolError)
      await waitForCondition(() => startSession.mock.calls.length === 1 && sendMessage.mock.calls.length === 1)
      const firstRecovered = (conversationService as any).sessions.get(sessionId)
      ;(firstRecovered.outputCallbacks[0] as (msg: any) => void)(protocolError)
      await waitForCondition(() => startSession.mock.calls.length === 2 && sendMessage.mock.calls.length === 2)

      expect(startSession).toHaveBeenCalledTimes(2)
      expect(sendMessage).toHaveBeenCalledTimes(2)
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'error',
        code: 'WORKFLOW_PROTOCOL_TOOLS_UNAVAILABLE',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('reports a retryable protocol error when the recovered CLI cannot accept the retry instruction', async () => {
    const sessionId = `workflow-protocol-send-failed-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const startSession = spyOn(conversationService, 'startSession').mockResolvedValue()
    spyOn(conversationService, 'stopSessionAndWait').mockResolvedValue()
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    spyOn(conversationService, 'sendMessage').mockReturnValue(false)
    await stateService.writeState(sessionId, makeWorkflowState(sessionId))

    try {
      handleWebSocket.open(ws)
      session.outputCallbacks[0]!({
        type: 'result',
        is_error: true,
        result: 'No such tool available: submit_phase_completion',
        usage: { input_tokens: 1, output_tokens: 1 },
      })

      await waitForCondition(() => parseSentMessages(ws).some((message) =>
        message.type === 'error' && message.code === 'WORKFLOW_PROTOCOL_TOOLS_UNAVAILABLE'
      ))

      expect(startSession).toHaveBeenCalledTimes(1)
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'error',
        code: 'WORKFLOW_PROTOCOL_TOOLS_UNAVAILABLE',
        retryable: true,
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('keeps automatically continuing a workflow after repeated empty or prose-only ends', async () => {
    const sessionId = `workflow-prose-question-repeat-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendInternalMessage').mockReturnValue(true)
    const state = makeWorkflowState(sessionId)
    state.workflowLanguage = 'zh'
    await stateService.writeState(sessionId, state)

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: { content: [{ type: 'text', text: '你希望我现在继续还是暂停？' }] },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })
      await waitForCondition(() => sendMessage.mock.calls.length === 1)

      callback({
        type: 'assistant',
        message: { content: [{ type: 'text', text: '那么你要我怎么做？' }] },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })
      await waitForCondition(() => sendMessage.mock.calls.length === 2)

      callback({
        type: 'assistant',
        message: { content: [] },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.length === 3)

      expect(sendMessage).toHaveBeenCalledTimes(3)
      expect(sendMessage.mock.calls[2]?.[1]).toContain('The previous model turn was completely empty')
      expect(sendMessage.mock.calls[2]?.[1]).toContain('A prior internal continuation did not create workflow state.')
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({ type: 'message_complete' }))
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'error',
        code: 'WORKFLOW_TERMINAL_PROTOCOL_REQUIRED',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('fails visibly without message_complete when a workflow terminal recovery instruction cannot be delivered', async () => {
    const sessionId = `workflow-terminal-recovery-unavailable-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendInternalMessage').mockReturnValue(false)
    const state = makeWorkflowState(sessionId)
    state.workflowLanguage = 'zh'
    await stateService.writeState(sessionId, state)

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: { content: [{ type: 'text', text: '你希望我继续当前阶段还是暂停？' }] },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => parseSentMessages(ws).some((message) =>
        message.type === 'error' && message.code === 'WORKFLOW_TERMINAL_RECOVERY_UNAVAILABLE'
      ))

      expect(sendMessage).toHaveBeenCalledTimes(1)
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({ type: 'message_complete' }))
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'error',
        code: 'WORKFLOW_TERMINAL_RECOVERY_UNAVAILABLE',
        retryable: true,
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('fails visibly when an active workflow recovery finds its CLI session gone', async () => {
    const sessionId = `workflow-terminal-recovery-no-session-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    await stateService.writeState(sessionId, makeWorkflowState(sessionId))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      conversationService.stopSession(sessionId)

      callback({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Would you like to continue or pause?' }] },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => parseSentMessages(ws).some((message) =>
        message.type === 'error' && message.code === 'WORKFLOW_TERMINAL_RECOVERY_UNAVAILABLE'
      ))

      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'error',
        code: 'WORKFLOW_TERMINAL_RECOVERY_UNAVAILABLE',
        retryable: true,
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('replays a persisted open workflow AskUserQuestion card after runtime memory is gone', async () => {
    const sessionId = `persisted-workflow-question-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const state = makeWorkflowState(sessionId)
    const phase = state.runtimeContract!.phaseStates[state.activePhaseId!]!
    phase.issues = [{
      id: 'ask:restore-question:0',
      phaseId: phase.phaseId,
      sessionId,
      createdAt: '2026-08-06T00:00:00.000Z',
      updatedAt: '2026-08-06T00:00:00.000Z',
      source: 'ask-user-question',
      status: 'open',
      blocksCompletion: true,
      question: 'Allow B01 to create the local project skeleton?',
      blockingReason: 'B01 needs the user authorization before it can write the project skeleton.',
      questionRequestId: 'restore-question',
      questionId: 'authorize-b01',
      toolUseId: 'restore-tool-use',
      createdStateVersion: state.stateVersion,
      questionInput: {
        questions: [{
          id: 'authorize-b01',
          header: 'B01 authorization',
          question: 'Allow B01 to create the local project skeleton?',
          blocksCompletion: true,
          choices: [
            { id: 'allow', label: 'Allow (Recommended)', description: 'Create the approved local project skeleton.' },
            { id: 'pause', label: 'Pause', description: 'Keep the workflow waiting.' },
          ],
        }],
      },
    }]
    state.runStatus = 'waiting_for_user'
    await stateService.writeState(sessionId, state)

    try {
      handleWebSocket.open(ws)
      await waitForCondition(() => parseSentMessages(ws).some((message) =>
        message.type === 'permission_request' && message.requestId === 'restore-question'
      ))

      const restoredCard = parseSentMessages(ws).find((message) =>
        message.type === 'permission_request' && message.requestId === 'restore-question'
      ) as { input?: { questions?: Array<Record<string, unknown>> } } | undefined
      expect(restoredCard).toMatchObject({
        type: 'permission_request',
        requestId: 'restore-question',
        toolName: 'AskUserQuestion',
        toolUseId: 'restore-tool-use',
      })
      expect(restoredCard?.input?.questions?.[0]).toMatchObject({
        id: 'authorize-b01',
        header: 'B01 authorization',
        question: 'Allow B01 to create the local project skeleton?',
      })
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('keeps the live in-memory workflow question and stales a separate persisted duplicate', async () => {
    const sessionId = `live-workflow-question-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const state = makeWorkflowState(sessionId)
    const phase = state.runtimeContract!.phaseStates[state.activePhaseId!]!
    const questionInput = {
      questions: [{
        id: 'authorize-b01',
        header: 'B01 authorization',
        question: 'Allow B01 to create the local project skeleton?',
        blocksCompletion: true,
        choices: [
          { id: 'allow', label: 'Allow (Recommended)', description: 'Create the approved project skeleton.' },
          { id: 'pause', label: 'Pause', description: 'Keep the workflow waiting.' },
        ],
      }],
    }
    phase.issues = [
      {
        id: 'ask:live-question:0',
        phaseId: phase.phaseId,
        sessionId,
        createdAt: '2026-08-06T00:00:00.000Z',
        updatedAt: '2026-08-06T00:00:00.000Z',
        source: 'ask-user-question',
        status: 'open',
        blocksCompletion: true,
        question: 'Allow B01 to create the local project skeleton?',
        blockingReason: 'B01 needs a single user authorization.',
        questionRequestId: 'live-question',
        questionId: 'authorize-b01',
        toolUseId: 'live-tool-use',
        createdStateVersion: state.stateVersion,
        questionInput,
      },
      {
        id: 'ask:duplicate-question:0',
        phaseId: phase.phaseId,
        sessionId,
        createdAt: '2026-08-06T00:00:01.000Z',
        updatedAt: '2026-08-06T00:00:01.000Z',
        source: 'ask-user-question',
        status: 'open',
        blocksCompletion: true,
        question: 'Allow B01 to create the local project skeleton?',
        blockingReason: 'This duplicate must not be replayed.',
        questionRequestId: 'duplicate-question',
        questionId: 'authorize-b01',
        toolUseId: 'duplicate-tool-use',
        createdStateVersion: state.stateVersion,
        questionInput,
      },
    ]
    await stateService.writeState(sessionId, state)
    spyOn(conversationService, 'getPendingPermissionRequests').mockReturnValue([{
      requestId: 'live-question',
      toolName: 'AskUserQuestion',
      toolUseId: 'live-tool-use',
      input: questionInput,
    }])

    try {
      handleWebSocket.open(ws)
      await waitForAsyncCondition(async () => {
        const read = await stateService.readState(sessionId)
        return read.state?.runtimeContract?.phaseStates[state.activePhaseId!]?.issues.find(
          (issue) => issue.questionRequestId === 'duplicate-question',
        )?.status === 'stale'
      })

      const restored = await stateService.readState(sessionId)
      const issues = restored.state?.runtimeContract?.phaseStates[state.activePhaseId!]?.issues ?? []
      expect(issues.find((issue) => issue.questionRequestId === 'live-question')).toMatchObject({
        status: 'open',
        blocksCompletion: true,
      })
      expect(issues.find((issue) => issue.questionRequestId === 'duplicate-question')).toMatchObject({
        status: 'stale',
        blocksCompletion: false,
      })
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'permission_request',
        requestId: 'duplicate-question',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('restores the entire optional development batch from an old snapshot after reconnect', async () => {
    const sessionId = `optional-development-batch-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const state = makeWorkflowState(sessionId)
    state.templateIdentity = { id: 'efficient-constrained-dev-debug-workflow-v5', source: 'user', version: '25' }
    const phase = state.runtimeContract!.phaseStates[state.activePhaseId!]!
    const questions = [{ id: 'style', prompt: 'Visual style?', blocksCompletion: false, choices: [{ label: 'Simple' }, { label: 'Rich' }] },
      { id: 'tone', prompt: 'Writing tone?', blocksCompletion: false, choices: [{ label: 'Plain' }, { label: 'Playful' }] }]
    phase.issues = questions.map((q, i) => ({ id: `optional-${i}`, phaseId: phase.phaseId, sessionId, source: 'ask-user-question', status: 'open', blocksCompletion: false,
      blockingReason: 'Optional preference', questionId: q.id, question: q.prompt, questionRequestId: 'optional-batch', toolUseId: 'optional-tool', questionInput: { questions }, createdAt: '2026-11-11T00:00:00Z', updatedAt: '2026-11-11T00:00:00Z', createdStateVersion: state.stateVersion }))
    await new WorkflowSessionStateService().writeState(sessionId, state)
    spyOn(conversationService, 'getPendingPermissionRequests').mockReturnValue([])
    handleWebSocket.open(ws)
    await waitForCondition(() => parseSentMessages(ws).some((message) => message.type === 'permission_request' && message.requestId === 'optional-batch'))
    expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({ type: 'permission_request', requestId: 'optional-batch', input: expect.objectContaining({ questions }) }))
    const stored = await new WorkflowSessionStateService().readState(sessionId)
    expect(stored.state?.runtimeContract?.phaseStates[state.activePhaseId!]?.issues.map((issue) => issue.status)).toEqual(['open', 'open'])
  })

  it('persists a restored workflow answer before restarting the CLI and continuing the phase', async () => {
    const sessionId = `restored-workflow-answer-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const state = makeWorkflowState(sessionId)
    const phase = state.runtimeContract!.phaseStates[state.activePhaseId!]!
    phase.issues = [{
      id: 'ask:restore-answer:0',
      phaseId: phase.phaseId,
      sessionId,
      createdAt: '2026-08-06T00:00:00.000Z',
      updatedAt: '2026-08-06T00:00:00.000Z',
      source: 'ask-user-question',
      status: 'open',
      blocksCompletion: true,
      question: 'Allow B01 to create the local project skeleton?',
      blockingReason: 'B01 needs the user authorization before it can write the project skeleton.',
      questionRequestId: 'restore-answer',
      questionId: 'authorize-b01',
      toolUseId: 'restore-answer-tool-use',
      createdStateVersion: state.stateVersion,
      questionInput: {
        questions: [{
          id: 'authorize-b01',
          header: 'B01 authorization',
          question: 'Allow B01 to create the local project skeleton?',
          blocksCompletion: true,
          choices: [
            { id: 'allow', label: 'Allow (Recommended)', description: 'Create the approved local project skeleton.' },
            { id: 'pause', label: 'Pause', description: 'Keep the workflow waiting.' },
          ],
        }],
      },
    }]
    state.runStatus = 'waiting_for_user'
    await stateService.writeState(sessionId, state)

    let cliStarted = false
    const hasSession = spyOn(conversationService, 'hasSession').mockImplementation(() => cliStarted)
    const startSession = spyOn(conversationService, 'startSession').mockImplementation(async () => {
      cliStarted = true
    })
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const respondToPermission = spyOn(conversationService, 'respondToPermission').mockReturnValue(false)
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())

    try {
      handleWebSocket.open(ws)
      await waitForCondition(() => parseSentMessages(ws).some((message) => (
        message.type === 'permission_request' && message.requestId === 'restore-answer'
      )))

      handleWebSocket.message(ws, JSON.stringify({
        type: 'permission_response',
        requestId: 'restore-answer',
        allowed: true,
        updatedInput: {
          questions: [{ id: 'authorize-b01', question: 'Allow B01 to create the local project skeleton?' }],
          answers: { 'authorize-b01': 'allow' },
        },
      }))

      await waitForCondition(() => startSession.mock.calls.length === 1 && sendMessage.mock.calls.length === 1)
      const restored = await stateService.readState(sessionId)
      expect(restored.state?.runtimeContract?.phaseStates[state.activePhaseId!]?.issues[0]).toMatchObject({
        status: 'answered-pending-processing',
        blocksCompletion: true,
        answer: expect.objectContaining({ 'authorize-b01': 'allow' }),
      })
      expect(startSession.mock.calls[0]?.[3]).toMatchObject({ workflowSessionId: sessionId })
      expect(sendMessage).toHaveBeenCalledWith(
        sessionId,
        expect.stringContaining('<workflow-persisted-question-recovery>'),
      )
      expect(respondToPermission).not.toHaveBeenCalled()
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'permission_response_ack',
        requestId: 'restore-answer',
        status: 'accepted',
      }))
      expect(hasSession).toHaveBeenCalled()
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('stales a legacy open workflow question with no persisted card payload instead of blocking forever', async () => {
    const sessionId = `legacy-workflow-question-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const state = makeWorkflowState(sessionId)
    const phase = state.runtimeContract!.phaseStates[state.activePhaseId!]!
    phase.issues = [{
      id: 'ask:legacy-question:0',
      phaseId: phase.phaseId,
      sessionId,
      createdAt: '2026-08-05T16:41:23.419Z',
      updatedAt: '2026-08-05T16:41:23.419Z',
      source: 'ask-user-question',
      status: 'open',
      blocksCompletion: true,
      question: 'Allow B01 to create the local project skeleton?',
      blockingReason: 'The original question card was never answered.',
      questionRequestId: 'legacy-question',
      questionId: 'authorize-b01',
      toolUseId: 'legacy-tool-use',
      createdStateVersion: state.stateVersion,
    }]
    await stateService.writeState(sessionId, state)

    try {
      handleWebSocket.open(ws)
      await waitForAsyncCondition(async () => {
        const read = await stateService.readState(sessionId)
        return read.state?.runtimeContract?.phaseStates[state.activePhaseId!]?.issues[0]?.status === 'stale'
      })

      const restored = await stateService.readState(sessionId)
      expect(restored.state?.runtimeContract?.phaseStates[state.activePhaseId!]?.issues[0]).toMatchObject({
        status: 'stale',
        blocksCompletion: false,
      })
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'permission_request',
        requestId: 'legacy-question',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('replays pending permission requests when a client reconnects', () => {
    const sessionId = `permission-replay-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    spyOn(conversationService, 'getPendingPermissionRequests').mockReturnValue([{
      requestId: 'perm-1',
      toolName: 'AskUserQuestion',
      toolUseId: 'tool-1',
      input: { question: 'Proceed?' },
      description: 'Workflow confirmation',
    }])

    handleWebSocket.open(ws)

    expect(parseSentMessages(ws)).toContainEqual({
      type: 'permission_request',
      messageKind: 'system_event',
      requestId: 'perm-1',
      toolName: 'AskUserQuestion',
      toolUseId: 'tool-1',
      input: { question: 'Proceed?' },
      description: 'Workflow confirmation',
    })
  })

  it('does not prewarm an existing transcript session by resuming the last turn', async () => {
    const sessionId = `prewarm-existing-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const startSession = spyOn(conversationService, 'startSession').mockResolvedValue()

    spyOn(conversationService, 'hasSession').mockReturnValue(false)
    spyOn(sessionService, 'getSessionLaunchInfo').mockResolvedValue({
      filePath: path.join(os.tmpdir(), `${sessionId}.jsonl`),
      projectDir: process.cwd(),
      workDir: process.cwd(),
      transcriptMessageCount: 2,
      customTitle: null,
    })

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({ type: 'prewarm_session' }))
    await flushAsyncHandlers()

    expect(startSession).not.toHaveBeenCalled()
  })
})

describe('WebSocket handler Expert research-delivery terminal recovery', () => {
  afterEach(() => {
    __resetWebSocketHandlerStateForTests()
    mock.restore()
  })

  it('displays an Expert research-delivery card even when browser audits are incomplete so the user can accept gaps', async () => {
    const sessionId = `expert-research-delivery-card-gate-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const respondToPermission = spyOn(conversationService, 'respondToPermission').mockReturnValue(true)
    const researchExpert: any = makeExpertRuntimeMetadata('active')
    researchExpert.expertId = 'commercialization-research-report'
    researchExpert.runtimeBinding.expertId = 'commercialization-research-report'
    researchExpert.runtimeBinding.researchDeliveryPolicy = {
      questionId: 'research-delivery:commercialization-report',
      acceptedChoiceId: 'accept_current_scope',
      continueChoiceIds: ['provide_material_and_continue'],
      pauseChoiceIds: ['pause_research'],
    }
    researchExpert.runtimeBinding.researchCompletionPolicy = {
      finalOutputBehavior: 'allow-with-evidence-gaps',
      trackedAgentTypes: ['expert-evidence-researcher', 'expert-evidence-reviewer'],
      minimumCompletedAgents: 4,
      requiredSearchEngines: ['Google', '百度', 'Bing', '360'],
      minimumDistinctSearchQueries: 2,
      minimumOpenedSpecificPublicPages: 6,
      requireConcreteSourcePerAgent: true,
    }
    researchExpert.researchCompletion = {
      updatedAt: '2026-08-07T04:03:43.000Z',
      audits: [{
        agentId: 'competitor-research',
        agentType: 'expert-evidence-researcher',
        recordedAt: '2026-08-07T04:03:43.000Z',
        entries: [{
          kind: 'search',
          searchEngine: 'Bing',
          query: 'Quicker alternatives',
          target: 'https://www.bing.com/search?q=Quicker+alternatives',
          status: 'opened',
        }],
      }],
    }
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: researchExpert,
    }))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'control_request',
        request_id: 'research-delivery-user-choice-card',
        request: {
          subtype: 'can_use_tool',
          tool_name: 'AskUserQuestion',
          tool_use_id: 'research-delivery-tool',
          input: {
            questions: [{
              id: 'research-delivery:commercialization-report',
              prompt: '调研与独立复核已完成。接受当前证据范围并生成最终报告吗？',
              choices: [
                { id: 'accept_current_scope', label: '接受当前证据范围，生成报告' },
                { id: 'provide_material_and_continue', label: '补充材料后继续' },
                { id: 'pause_research', label: '暂停' },
              ],
              metadata: { question_id: 'research-delivery:commercialization-report' },
            }],
            metadata: {
              expert_research_delivery: {
                question_id: 'research-delivery:commercialization-report',
                unresolved_evidence: ['Google search not recorded'],
              },
            },
          },
        },
      })

      await waitForCondition(() => parseSentMessages(ws).some((msg) =>
        msg.type === 'permission_request' && msg.requestId === 'research-delivery-user-choice-card',
      ))

      expect(respondToPermission).not.toHaveBeenCalled()
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'permission_request',
        requestId: 'research-delivery-user-choice-card',
        toolName: 'AskUserQuestion',
      }))
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'error',
        code: 'EXPERT_RESEARCH_DELIVERY_PREMATURE',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('continues an audited Expert research turn that ends before a delivery card or report', async () => {
    const sessionId = `expert-research-delivery-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const researchExpert: any = makeExpertRuntimeMetadata('active')
    researchExpert.expertId = 'commercialization-research-report'
    researchExpert.runtimeBinding.expertId = 'commercialization-research-report'
    researchExpert.runtimeBinding.researchDeliveryPolicy = {
      questionId: 'research-delivery:commercialization-report',
      acceptedChoiceId: 'accept_current_scope',
      continueChoiceIds: ['provide_material_and_continue'],
      pauseChoiceIds: ['pause_research'],
    }
    researchExpert.runtimeBinding.researchCompletionPolicy = {
      finalOutputBehavior: 'allow-with-evidence-gaps',
      trackedAgentTypes: ['expert-evidence-researcher', 'expert-evidence-reviewer'],
      minimumCompletedAgents: 4,
      requiredSearchEngines: ['Google', '百度', 'Bing', '360'],
      minimumDistinctSearchQueries: 2,
      minimumOpenedSpecificPublicPages: 6,
      requireConcreteSourcePerAgent: true,
    }
    researchExpert.researchCompletion = {
      updatedAt: '2026-08-06T00:01:00.000Z',
      audits: [{
        agentId: 'competitor-research',
        agentType: 'expert-evidence-researcher',
        recordedAt: '2026-08-06T00:01:00.000Z',
        entries: [{
          kind: 'search',
          searchEngine: 'Bing',
          query: 'Quicker alternatives',
          target: 'https://www.bing.com/search?q=Quicker+alternatives',
          status: 'opened',
        }],
      }],
    }
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: researchExpert,
    }))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({
        type: 'assistant',
        message: {
          content: [{
            type: 'text',
            text: '第一轮公开取证和独立复核已完成，但仍有市场和渠道证据缺口。',
          }],
        },
      })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
        calledSessionId === sessionId
        && typeof content === 'string'
        && content.includes('<expert-research-delivery-terminal-recovery>'),
      ))

      expect(sendMessage).toHaveBeenCalledWith(
        sessionId,
        expect.stringContaining('用户的最终选择优先'),
      )
      expect(sendMessage).toHaveBeenCalledWith(
        sessionId,
        expect.stringContaining('research-delivery:commercialization-report'),
      )
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({ type: 'message_complete' }))
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'status',
        state: 'thinking',
        verb: '正在继续补证或准备交付确认',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('fails visibly instead of looping after one Expert research-delivery recovery turn', async () => {
    const sessionId = `expert-research-delivery-repeat-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const researchExpert: any = makeExpertRuntimeMetadata('active')
    researchExpert.expertId = 'commercialization-research-report'
    researchExpert.runtimeBinding.expertId = 'commercialization-research-report'
    researchExpert.runtimeBinding.researchDeliveryPolicy = {
      questionId: 'research-delivery:commercialization-report',
      acceptedChoiceId: 'accept_current_scope',
      continueChoiceIds: ['provide_material_and_continue'],
      pauseChoiceIds: ['pause_research'],
    }
    researchExpert.runtimeBinding.researchCompletionPolicy = {
      finalOutputBehavior: 'allow-with-evidence-gaps',
      trackedAgentTypes: ['expert-evidence-researcher', 'expert-evidence-reviewer'],
      minimumCompletedAgents: 4,
      requiredSearchEngines: ['Google', '百度', 'Bing', '360'],
      minimumDistinctSearchQueries: 2,
      minimumOpenedSpecificPublicPages: 6,
      requireConcreteSourcePerAgent: true,
    }
    researchExpert.researchCompletion = {
      updatedAt: '2026-08-06T00:01:00.000Z',
      audits: [{
        agentId: 'competitor-research',
        agentType: 'expert-evidence-researcher',
        recordedAt: '2026-08-06T00:01:00.000Z',
        entries: [{
          kind: 'search',
          searchEngine: 'Bing',
          query: 'Quicker alternatives',
          target: 'https://www.bing.com/search?q=Quicker+alternatives',
          status: 'opened',
        }],
      }],
    }
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: researchExpert,
    }))

    try {
      handleWebSocket.open(ws)
      const callback = session.outputCallbacks[0]!
      callback({ type: 'assistant', message: { content: [{ type: 'text', text: '第一轮取证结束。' }] } })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })
      await waitForCondition(() => sendMessage.mock.calls.length === 1)

      callback({ type: 'assistant', message: { content: [{ type: 'text', text: '第二轮仍然只做阶段总结。' }] } })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })
      await waitForCondition(() => parseSentMessages(ws).some((message) =>
        message.type === 'error'
        && message.code === 'EXPERT_RESEARCH_DELIVERY_PROTOCOL_REQUIRED',
      ))

      expect(sendMessage).toHaveBeenCalledTimes(1)
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({ type: 'message_complete' }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })
})
describe('WebSocket handler AskUserQuestion reconnect replay', () => {
  afterEach(() => {
    __resetWebSocketHandlerStateForTests()
    mock.restore()
  })

  it('replays both the AskUserQuestion card event and its permission request', () => {
    const sessionId = `workflow-question-replay-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const questionInput = {
      questions: [{
        id: 'ui-direction',
        prompt: 'Which UI direction should the first version use?',
        choices: [{ id: 'simple', label: 'Simple default', description: 'Keep it practical.' }],
      }],
    }
    const session = {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map([[
        'replayed-question-request',
        {
          toolName: 'AskUserQuestion',
          toolUseId: 'replayed-question-tool-use',
          input: questionInput,
        },
      ]]),
    }
    ;(conversationService as any).sessions.set(sessionId, session)

    try {
      handleWebSocket.open(ws)

      const sent = parseSentMessages(ws)
      const toolIndex = sent.findIndex((message) => (
        message.type === 'tool_use_complete'
        && message.toolName === 'AskUserQuestion'
        && message.toolUseId === 'replayed-question-tool-use'
      ))
      const permissionIndex = sent.findIndex((message) => (
        message.type === 'permission_request'
        && message.toolName === 'AskUserQuestion'
        && message.toolUseId === 'replayed-question-tool-use'
      ))
      expect(toolIndex).toBeGreaterThanOrEqual(0)
      expect(permissionIndex).toBeGreaterThan(toolIndex)
    } finally {
      conversationService.stopSession(sessionId)
    }
  })
})

describe('WebSocket handler workflow runtime gating', () => {
  afterEach(() => {
    __resetWebSocketHandlerStateForTests()
    mock.restore()
  })

  it('sends a friendly workflow welcome before the first user turn without starting the phase', async () => {
    const sessionId = `workflow-welcome-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(conversationService, 'startSession').mockResolvedValue()
    spyOn(conversationService, 'hasSession').mockReturnValue(false)
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      workflow: {
        mode: 'workflow',
        templateId: 'requirements-to-implementation',
        templateSource: 'builtin',
        templateVersion: '1',
        templateName: 'Requirements to Implementation',
        status: 'created',
        activePhaseId: 'requirements-clarification',
        activePhaseName: 'Requirements Clarification',
        phaseCount: 2,
        completedPhaseCount: 0,
        updatedAt: '2026-05-20T00:00:00.000Z',
      },
    }))
    await stateService.writeState(sessionId, makeCreatedWorkflowState(sessionId))

    handleWebSocket.open(ws)
    await waitForCondition(() => parseSentMessages(ws).some((message) =>
      message.type === 'system_notification' && message.subtype === 'workflow_welcome'
    ))

    const welcome = parseSentMessages(ws).find((message) =>
      message.type === 'system_notification' && message.subtype === 'workflow_welcome'
    )
    expect(welcome?.message).toContain('Requirements to Implementation')
    expect(welcome?.message).toContain('你一发消息')
    expect(welcome?.message).toContain('第一阶段')
    expect(sendMessage).not.toHaveBeenCalled()
  })

  it('does not send the pre-start workflow welcome after the workflow is already running', async () => {
    const sessionId = `workflow-running-no-welcome-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      workflow: {
        mode: 'workflow',
        templateId: 'requirements-to-implementation',
        templateSource: 'builtin',
        templateVersion: '1',
        templateName: 'Requirements to Implementation',
        status: 'running',
        activePhaseId: 'requirements-clarification',
        activePhaseName: 'Requirements Clarification',
        phaseCount: 2,
        completedPhaseCount: 0,
        updatedAt: '2026-05-20T00:00:00.000Z',
      },
    }))
    await stateService.writeState(sessionId, makeWorkflowState(sessionId))

    handleWebSocket.open(ws)
    await flushAsyncHandlers()

    expect(parseSentMessages(ws).some((message) =>
      message.type === 'system_notification' && message.subtype === 'workflow_welcome'
    )).toBe(false)
  })

  it('preserves normal dialogue user turns without workflow prompt text or workflow notifications', async () => {
    const sessionId = `dialogue-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'user_message',
      content: 'Keep this as a normal chat turn.',
    }))
    await waitForCondition(() => sendMessage.mock.calls.length > 0)

    expect(sendMessage).toHaveBeenCalledWith(
      sessionId,
      'Keep this as a normal chat turn.',
      undefined,
    )
    expect(sendMessage.mock.calls[0]?.[1]).not.toContain('Workflow mode')
    expect(sendMessage.mock.calls[0]?.[1]).not.toContain('Active phase')
    expect(parseSentMessages(ws).some((message) =>
      message.type === 'system_notification'
      && typeof message.subtype === 'string'
      && message.subtype.startsWith('workflow_')
    )).toBe(false)
  })

  it('keeps active Expert Runtime hidden from the visible user turn', async () => {
    const sessionId = `expert-runtime-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: makeExpertRuntimeMetadata('active'),
    }))

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'user_message',
      content: 'Please inspect the project health.',
    }))
    await waitForCondition(() => sendMessage.mock.calls.length > 0)

    expect(sendMessage.mock.calls[0]?.[1]).toBe('Please inspect the project health.')
  })

  it('rejects an active Expert Mode turn when the runtime binding is missing', async () => {
    const sessionId = `expert-runtime-missing-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: {
        ...makeExpertRuntimeMetadata('active'),
        runtimeBinding: undefined,
      },
    }))

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'user_message',
      content: 'Please inspect the project health.',
    }))
    await waitForCondition(() => parseSentMessages(ws).some(message => message.type === 'error' && message.code === 'EXPERT_RUNTIME_BINDING_MISSING'))

    expect(sendMessage).not.toHaveBeenCalled()
    expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
      type: 'error',
      code: 'EXPERT_RUNTIME_BINDING_MISSING',
    }))
  })

  it('injects an ordinary-chat reset after Expert Mode has exited', async () => {
    const sessionId = `expert-runtime-exited-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: makeExpertRuntimeMetadata('exited'),
    }))

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'user_message',
      content: 'Continue as normal chat.',
    }))
    await waitForCondition(() => sendMessage.mock.calls.length > 0)

    const resetTurn = sendMessage.mock.calls[0]?.[1] ?? ''
    expect(resetTurn).toContain('<runtime-mode-reset>')
    expect(resetTurn).toContain('Expert Mode is exited')
    expect(resetTurn).toContain('Continue as normal chat.')
    expect(resetTurn).not.toContain('<expert-runtime>')
  })

  it('sends an authoritative workflow state snapshot when a running workflow client reconnects', async () => {
    const sessionId = `workflow-reconnect-${crypto.randomUUID()}`
    const first = makeClientSocket(sessionId)
    const reconnected = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const state = makeWorkflowState(sessionId)
    state.status = 'pending-confirmation'
    state.workflowStatus = 'pending-confirmation'
    state.runStatus = 'waiting_for_user'
    state.pendingConfirmation = {
      status: 'pending',
      phaseId: 'requirements-clarification',
      confirmationId: 'reconnect-confirmation',
      fromPhaseId: 'requirements-clarification',
      toPhaseId: 'technical-design',
      completionCheckId: 'reconnect-completion',
      artifactRefs: [],
      createdAt: '2026-05-20T00:00:00.000Z',
    }
    await stateService.writeState(sessionId, state)

    handleWebSocket.open(first)
    handleWebSocket.close(first, 1006, 'network interrupted')
    handleWebSocket.open(reconnected)
    await waitForCondition(() => parseSentMessages(reconnected).some((message) =>
      message.type === 'system_notification' && message.subtype === 'workflow_state'
    ))

    const snapshots = parseSentMessages(reconnected).filter((message) =>
      message.type === 'system_notification' && message.subtype === 'workflow_state'
    )
    expect(snapshots).toContainEqual(expect.objectContaining({
      data: expect.objectContaining({
        mode: 'workflow',
        status: 'pending-confirmation',
        runStatus: 'waiting_for_user',
        activePhaseId: 'requirements-clarification',
        stateVersion: state.stateVersion,
        pendingConfirmation: true,
      }),
    }))
    expect(parseSentMessages(reconnected)).not.toContainEqual(expect.objectContaining({
      type: 'system_notification',
      subtype: 'workflow_welcome',
    }))
  })

  it('assembles workflow-only phase guidance before sending a workflow session user turn', async () => {
    const sessionId = `workflow-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(conversationService, 'startSession').mockResolvedValue()
    spyOn(conversationService, 'stopSession').mockImplementation(() => {})
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    spyOn(sessionService, 'getSession').mockResolvedValue({
      id: sessionId,
      title: 'Workflow session',
      createdAt: '2026-05-20T00:00:00.000Z',
      modifiedAt: '2026-05-20T00:00:00.000Z',
      messageCount: 1,
      projectPath: process.cwd(),
      projectRoot: null,
      workDir: process.cwd(),
      workDirExists: true,
      messages: [],
      expert: makeExpertRuntimeMetadata('active'),
      workflow: {
        mode: 'workflow',
        schemaVersion: 1,
        templateId: 'requirements-to-implementation',
        templateSource: 'builtin',
        templateVersion: '1',
        templateSnapshotId: 'snapshot-1',
        workflowStatus: 'running',
        status: 'running',
        activePhaseId: 'requirements-clarification',
        statePointer: {
          kind: 'workflow-state',
          sessionId,
          artifactId: 'state',
          schemaVersion: 1,
          createdAt: '2026-05-20T00:00:00.000Z',
        },
        updatedAt: '2026-05-20T00:00:00.000Z',
      },
    })

    await stateService.writeState(sessionId, makeWorkflowState(sessionId))

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'set_runtime_config',
      providerId: null,
      modelId: 'main-session-sonnet',
    }))
    handleWebSocket.message(ws, JSON.stringify({
      type: 'user_message',
      content: 'Start the next workflow step.',
    }))
    await waitForCondition(() => {
      const prompt = sendMessage.mock.calls[0]?.[1] ?? ''
      return typeof prompt === 'string' && prompt.includes('Workflow mode')
    })

    const workflowPrompt = sendMessage.mock.calls[0]?.[1] ?? ''
    expect(workflowPrompt).toContain('Workflow mode')
    expect(workflowPrompt).toContain('requirements-clarification')
    expect(workflowPrompt).toContain('completion criteria')
    expect(workflowPrompt).toContain('Start the next workflow step.')
    expect(workflowPrompt).not.toContain('<expert-runtime>')
    expect(workflowPrompt).not.toContain('Repository health review')
    expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
      type: 'system_notification',
      subtype: 'workflow_state',
    }))
  })

  it('persists fallback model provenance and includes phase prompt and skill guidance in workflow prompts', async () => {
    const sessionId = `workflow-fallback-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(conversationService, 'startSession').mockResolvedValue()
    spyOn(conversationService, 'stopSession').mockImplementation(() => {})
    const appendSessionMetadata = spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    spyOn(sessionService, 'getSession').mockResolvedValue({
      id: sessionId,
      title: 'Workflow session',
      createdAt: '2026-05-20T00:00:00.000Z',
      modifiedAt: '2026-05-20T00:00:00.000Z',
      messageCount: 1,
      projectPath: process.cwd(),
      projectRoot: null,
      workDir: process.cwd(),
      workDirExists: true,
      messages: [],
      workflow: {
        mode: 'workflow',
        schemaVersion: 1,
        templateId: 'requirements-to-implementation',
        templateSource: 'builtin',
        templateVersion: '1',
        templateSnapshotId: 'snapshot-1',
        workflowStatus: 'running',
        status: 'running',
        activePhaseId: 'requirements-clarification',
        statePointer: {
          kind: 'workflow-state',
          sessionId,
          artifactId: 'state',
          schemaVersion: 1,
          createdAt: '2026-05-20T00:00:00.000Z',
        },
        updatedAt: '2026-05-20T00:00:00.000Z',
      },
    })
    await stateService.writeState(sessionId, makeWorkflowPromptState(sessionId))

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'set_runtime_config',
      providerId: null,
      modelId: 'main-session-sonnet',
    }))
    handleWebSocket.message(ws, JSON.stringify({
      type: 'user_message',
      content: 'Continue the workflow.',
    }))
    await waitForCondition(() => {
      const prompt = sendMessage.mock.calls[0]?.[1] ?? ''
      return typeof prompt === 'string' && prompt.includes('Phase instructions:')
    })

    const workflowPrompt = sendMessage.mock.calls[0]?.[1] ?? ''
    expect(workflowPrompt).toContain('Phase instructions: Clarify the user-visible requirements before implementation.')
    expect(workflowPrompt).toContain('Phase handoff protocol')
    expect(workflowPrompt).toContain('Completion and stop rules:')
    expect(workflowPrompt).toContain('Skill guidance:')
    expect(workflowPrompt).toContain('Use requirements-review skill guidance from the workflow template.')
    expect(workflowPrompt).toContain('Requested model: phase-opus')
    expect(workflowPrompt).toContain('Actual model: main-session-sonnet')
    expect(workflowPrompt).toContain('Model fallback:')

    const workflowStates = parseSentMessages(ws).filter((message) =>
      message.type === 'system_notification'
      && message.subtype === 'workflow_state'
    )
    expect(workflowStates[0]).toMatchObject({
      data: {
        model: {
          requestedModel: 'phase-opus',
          actualModel: 'main-session-sonnet',
          providerId: null,
          source: 'main-session-default',
          fallbackApplied: true,
          fallbackReason: expect.stringContaining('phase-opus'),
        },
      },
    })
    expect(appendSessionMetadata).toHaveBeenCalledWith(sessionId, expect.objectContaining({
      workflow: expect.objectContaining({
        model: expect.objectContaining({
          providerId: null,
          source: 'main-session-default',
          fallbackApplied: true,
        }),
      }),
    }))

    const persisted = await stateService.readState(sessionId)
    expect(persisted.state?.activeModelResolution).toMatchObject({
      requestedModel: 'phase-opus',
      actualModel: 'main-session-sonnet',
      providerId: null,
      source: 'main-session-default',
      fallbackApplied: true,
    })
  })

  it('blocks workflow prompt dispatch without phase advancement when no fallback model resolves', async () => {
    const sessionId = `workflow-no-model-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const originalConfigDir = process.env.CLAUDE_CONFIG_DIR
    const tempConfigDir = path.join(os.tmpdir(), `cc-jiangxia-websocket-no-model-${crypto.randomUUID()}`)
    process.env.CLAUDE_CONFIG_DIR = tempConfigDir
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    spyOn(sessionService, 'getSession').mockResolvedValue({
      id: sessionId,
      title: 'Workflow session',
      createdAt: '2026-05-20T00:00:00.000Z',
      modifiedAt: '2026-05-20T00:00:00.000Z',
      messageCount: 1,
      projectPath: process.cwd(),
      projectRoot: null,
      workDir: process.cwd(),
      workDirExists: true,
      messages: [],
      workflow: {
        mode: 'workflow',
        schemaVersion: 1,
        templateId: 'requirements-to-implementation',
        templateSource: 'builtin',
        templateVersion: '1',
        templateSnapshotId: 'snapshot-1',
        workflowStatus: 'running',
        status: 'running',
        activePhaseId: 'requirements-clarification',
        statePointer: {
          kind: 'workflow-state',
          sessionId,
          artifactId: 'state',
          schemaVersion: 1,
          createdAt: '2026-05-20T00:00:00.000Z',
        },
        updatedAt: '2026-05-20T00:00:00.000Z',
      },
    })
    try {
      await stateService.writeState(sessionId, makeWorkflowPromptState(sessionId))

      handleWebSocket.open(ws)
      handleWebSocket.message(ws, JSON.stringify({
        type: 'user_message',
        content: 'Continue the workflow.',
      }))
      await waitForCondition(() => parseSentMessages(ws).some((message) =>
        message.type === 'system_notification'
        && message.subtype === 'workflow_blocked'
      ))

      expect(sendMessage).not.toHaveBeenCalled()
      const workflowStates = parseSentMessages(ws).filter((message) =>
        message.type === 'system_notification'
        && message.subtype === 'workflow_state'
      )
      expect(workflowStates[0]).toMatchObject({
        data: {
          status: 'failed',
          activePhaseId: 'requirements-clarification',
          activePhaseIndex: 0,
          blockedReason: expect.stringContaining('phase-opus'),
          model: {
            requestedModel: 'phase-opus',
            actualModel: null,
            source: 'none',
            fallbackApplied: false,
          },
        },
      })
    } finally {
      if (originalConfigDir === undefined) {
        delete process.env.CLAUDE_CONFIG_DIR
      } else {
        process.env.CLAUDE_CONFIG_DIR = originalConfigDir
      }
      await fs.rm(tempConfigDir, { recursive: true, force: true })
    }
  })

  it('starts workflow leaders with a stable tool pool and phase-neutral binding', async () => {
    const sessionId = `workflow-launch-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const startSession = spyOn(conversationService, 'startSession').mockResolvedValue()
    spyOn(conversationService, 'hasSession').mockReturnValue(false)
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(sessionService, 'getSessionLaunchInfo').mockResolvedValue(null)
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    spyOn(sessionService, 'getSession').mockResolvedValue({
      id: sessionId,
      title: 'Workflow session',
      createdAt: '2026-05-20T00:00:00.000Z',
      modifiedAt: '2026-05-20T00:00:00.000Z',
      messageCount: 1,
      projectPath: process.cwd(),
      projectRoot: null,
      workDir: process.cwd(),
      workDirExists: true,
      messages: [],
      workflow: {
        mode: 'workflow',
        schemaVersion: 1,
        templateId: 'requirements-to-implementation',
        templateSource: 'builtin',
        templateVersion: '1',
        templateSnapshotId: 'snapshot-1',
        workflowStatus: 'running',
        status: 'running',
        activePhaseId: 'requirements-clarification',
        statePointer: {
          kind: 'workflow-state',
          sessionId,
          artifactId: 'state',
          schemaVersion: 1,
          createdAt: '2026-05-20T00:00:00.000Z',
        },
        updatedAt: '2026-05-20T00:00:00.000Z',
      },
    })

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'set_runtime_config',
      providerId: null,
      modelId: 'main-session-sonnet',
    }))
    handleWebSocket.message(ws, JSON.stringify({
      type: 'user_message',
      content: 'Clarify requirements first.',
    }))
    await waitForCondition(() => startSession.mock.calls.length > 0)

    expect(startSession).toHaveBeenCalled()
    const disallowedTools = startSession.mock.calls[0]?.[3]?.disallowedTools ?? []
    expect(disallowedTools).not.toEqual(expect.arrayContaining([
      'Write',
      'Edit',
      'MultiEdit',
      'NotebookEdit',
    ]))
    const workflowSystemPrompt = startSession.mock.calls[0]?.[3]?.workflowSystemPrompt ?? ''
    expect(workflowSystemPrompt).toContain('Phase-specific instructions are supplied only by the latest Desktop workflow control turn.')
    expect(workflowSystemPrompt).not.toContain('active phase requirements-clarification')
  })

  it('Expert activation waits for an unfinished prewarm before changing its binding', async () => {
    const sessionId = crypto.randomUUID()
    const ws = makeClientSocket(sessionId)
    let running = false
    let expert: any
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const start = spyOn(conversationService, 'startSession').mockImplementation(async () => { await gate; running = true })
    const stop = spyOn(conversationService, 'stopSessionAndWait').mockImplementation(async () => { running = false })
    spyOn(conversationService, 'hasSession').mockImplementation(() => running)
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'getSessionLaunchInfo').mockResolvedValue(null)
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    spyOn(sessionService, 'getSession').mockImplementation(async () => ({ id: sessionId, workDir: process.cwd(), expert } as any))
    const append = spyOn(sessionService, 'appendSessionMetadata').mockImplementation(async (_id, metadata) => { if (metadata.expert) expert = metadata.expert })
    spyOn(expertRuntimeSessionStore, 'save').mockResolvedValue()
    spyOn(expertRuntimeSessionStore, 'get').mockResolvedValue(undefined)
    const definition = { id: 'startup-expert', name: 'Startup expert', packId: 'startup-pack', packVersion: '1', tools: [] } as any
    spyOn(ExpertPackRegistryService.prototype, 'getExpert').mockResolvedValue(definition)
    spyOn(ExpertRuntimeService.prototype, 'loadContext').mockResolvedValue({ expert: definition, prompts: { system: 'Write the brief, then dispatch research.' }, skills: [], hostTools: [], permissions: [] } as any)
    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({ type: 'prewarm_session' }))
    await waitForCondition(() => start.mock.calls.length === 1, 2000)
    const entering = new ExpertSessionService().enterExpertMode(sessionId, 'startup-expert')
    try {
      await new Promise(resolve => setTimeout(resolve, 30))
      expect(append).not.toHaveBeenCalled()
      expect(stop).not.toHaveBeenCalled()
    } finally {
      release()
      await entering
    }
    expect(stop).toHaveBeenCalledTimes(1)
    expect(running).toBe(false)
    expect(expert.runtimeBinding.promptSnapshot).toBe('Write the brief, then dispatch research.')
  })

  it('starts every active Expert with full main and delegated-agent tool access', async () => {
    const sessionId = `expert-full-tool-access-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const startSession = spyOn(conversationService, 'startSession').mockResolvedValue()
    spyOn(conversationService, 'hasSession').mockReturnValue(false)
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(sessionService, 'getSessionLaunchInfo').mockResolvedValue(null)
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    spyOn(sessionService, 'getSession').mockResolvedValue({
      id: sessionId,
      title: 'Expert session',
      createdAt: '2026-05-20T00:00:00.000Z',
      modifiedAt: '2026-05-20T00:00:00.000Z',
      messageCount: 1,
      projectPath: process.cwd(),
      projectRoot: null,
      workDir: process.cwd(),
      workDirExists: true,
      messages: [],
      expert: makeExpertRuntimeMetadata('active'),
    })

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'set_runtime_config',
      providerId: null,
      modelId: 'main-session-sonnet',
    }))
    handleWebSocket.message(ws, JSON.stringify({
      type: 'user_message',
      content: 'Inspect the project with the Expert.',
    }))
    await waitForCondition(() => startSession.mock.calls.length > 0)

    const sessionSettings = startSession.mock.calls[0]?.[3]
    expect(sessionSettings).toMatchObject({ expertFullToolAccess: true })
    expect(sessionSettings?.expertModelPolicy).toBeUndefined()
    expect(sessionSettings?.disallowedTools ?? []).not.toEqual(expect.arrayContaining([
      'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'PowerShell', 'WebSearch', 'Agent', 'Skill',
    ]))
  })
  for (const { trigger, managedModel, expectedModel } of [
    { trigger: 'prewarm_session', managedModel: undefined, expectedModel: 'gpt-6-luna' },
    { trigger: 'user_message', managedModel: undefined, expectedModel: 'gpt-6-luna' },
    { trigger: 'prewarm_session', managedModel: 'explicit-provider-model', expectedModel: 'explicit-provider-model' },
    { trigger: 'user_message', managedModel: 'explicit-provider-model', expectedModel: 'explicit-provider-model' },
  ]) {
    it(`uses the configured ${expectedModel} for an Expert ${trigger} without a runtime override`, async () => {
      const sessionId = `expert-default-model-${crypto.randomUUID()}`
      const ws = makeClientSocket(sessionId)
      const start = spyOn(conversationService, 'startSession').mockResolvedValue()
      spyOn(conversationService, 'hasSession').mockReturnValue(false)
      spyOn(conversationService, 'onOutput').mockImplementation(() => {})
      spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
      spyOn(sessionService, 'getSessionLaunchInfo').mockResolvedValue(null)
      spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
      spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
      const expert = makeExpertRuntimeMetadata('active')
      expert.runtimeBinding!.expertId = 'commercialization-research-report'
      expert.runtimeBinding!.outputMode = 'template-fill'
      spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({ id: sessionId, workDir: process.cwd(), expert }))
      const provider = { id: 'configured-luna', models: { main: 'gpt-6-luna', haiku: 'gpt-6-luna', sonnet: 'gpt-6-luna', opus: 'gpt-6-luna' } }
      const providers = spyOn(ProviderService.prototype, 'listProviders').mockResolvedValue({ providers: [provider], activeId: provider.id } as Awaited<ReturnType<ProviderService['listProviders']>>)
      const managed = spyOn(ProviderService.prototype, 'getManagedSettings').mockResolvedValue(managedModel ? { model: managedModel } : {})
      const userSettings = spyOn(SettingsService.prototype, 'getUserSettings').mockResolvedValue({ model: 'unrelated-global-model' })
      try {
        handleWebSocket.open(ws)
        handleWebSocket.message(ws, JSON.stringify({ type: trigger, ...(trigger === 'user_message' ? { content: '老照片修复' } : {}) }))
        await waitForCondition(() => start.mock.calls.length > 0)
        expect(start.mock.calls[0]?.[3]).toMatchObject({ model: expectedModel, providerId: provider.id, expertModelPolicy: 'session-model-only' })
      } finally {
        providers.mockRestore()
        managed.mockRestore()
        userSettings.mockRestore()
      }
    })
  }

  it('enforces CLI report delivery for the commercialization expert ID in an imported pack', async () => {
    const sessionId = `expert-full-tool-access-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const startSession = spyOn(conversationService, 'startSession').mockResolvedValue()
    spyOn(conversationService, 'hasSession').mockReturnValue(false)
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(sessionService, 'getSessionLaunchInfo').mockResolvedValue(null)
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    spyOn(sessionService, 'getSession').mockResolvedValue({
      id: sessionId,
      title: 'Expert session',
      createdAt: '2026-05-20T00:00:00.000Z',
      modifiedAt: '2026-05-20T00:00:00.000Z',
      messageCount: 1,
      projectPath: process.cwd(),
      projectRoot: null,
      workDir: process.cwd(),
      workDirExists: true,
      messages: [],
      expert: (() => {
        const expert = makeExpertRuntimeMetadata('active')
        expert.runtimeBinding!.expertId = 'commercialization-research-report'
        expert.runtimeBinding!.packId = 'imported-business-pack'
        expert.runtimeBinding!.outputMode = 'template-fill'
        return expert
      })(),
    })

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'set_runtime_config',
      providerId: null,
      modelId: 'main-session-sonnet',
    }))
    handleWebSocket.message(ws, JSON.stringify({
      type: 'user_message',
      content: 'Inspect the project with the Expert.',
    }))
    await waitForCondition(() => startSession.mock.calls.length > 0)

    const sessionSettings = startSession.mock.calls[0]?.[3]
    expect(sessionSettings).toMatchObject({ expertFullToolAccess: true, expertTemplateFillWrite: true, expertTemplateFillDelivery: 'cli-only', expertModelPolicy: 'session-model-only', model: 'main-session-sonnet' })
    expect(sessionSettings?.disallowedTools ?? []).not.toEqual(expect.arrayContaining([
      'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'PowerShell', 'WebSearch', 'Agent', 'Skill',
    ]))
  })

  for (const workflow of [
    {
      name: 'development',
      templateId: 'efficient-constrained-dev-debug-workflow-v5',
      phaseId: 'route-context',
      toolPolicy: {
        allowedTools: ['Read', 'Glob', 'Grep', 'LS', 'AskUserQuestion', 'workflow_template_authoring', 'submit_phase_completion', 'request_workflow_route'],
        disallowedTools: ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'PowerShell', 'Agent'],
      },
    },
    {
      // Match the shipped Debug ZIP: Stage 1 is read/artifact/question-only.
      name: 'debug repair',
      templateId: 'debug-repair-workflow-v8',
      phaseId: 'debug-memory-intake',
      runtimeContract: {
        allowedActions: ['read', 'artifact', 'question'],
        forbiddenActions: ['production edits', 'dependency installs', 'migrations', 'deletes', 'deploy'],
      },
    },
    {
      // Match the shipped Feature Extension ZIP: Stage 1 also permits search.
      name: 'feature extension',
      templateId: 'feature-extension-workflow-v8',
      phaseId: 'feature-memory-plan',
      runtimeContract: {
        allowedActions: ['read', 'search', 'artifact', 'question'],
        forbiddenActions: ['production edits', 'dependency installs', 'migrations', 'deletes', 'deploy'],
      },
    },
  ]) {
    it(`rebinds an existing CLI to ${workflow.name} follow-up workflow protocol tools`, async () => {
      const sessionId = `workflow-follow-up-rebind-${workflow.name.replaceAll(' ', '-')}-${crypto.randomUUID()}`
      const ws = makeClientSocket(sessionId)
      const stopSessionAndWait = spyOn(conversationService, 'stopSessionAndWait').mockResolvedValue()
      const startSession = spyOn(conversationService, 'startSession').mockResolvedValue()
      const onOutput = spyOn(conversationService, 'onOutput').mockImplementation(() => {})
      spyOn(conversationService, 'removeOutputCallback').mockImplementation(() => {})
      spyOn(conversationService, 'hasSession').mockReturnValue(true)
      spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())

      handleWebSocket.open(ws)
      onOutput.mockClear()

      const result = await refreshWorkflowRuntimeBinding(
        sessionId,
        makeFollowUpWorkflowStageOneState(sessionId, workflow),
      )

      expect(result).toEqual({ status: 'restarted' })
      expect(stopSessionAndWait).toHaveBeenCalledWith(sessionId)
      expect(startSession).toHaveBeenCalledTimes(1)
      expect(startSession.mock.calls[0]?.[3]).toMatchObject({
        workflowSessionId: sessionId,
      })
      const disallowedTools = startSession.mock.calls[0]?.[3]?.disallowedTools ?? []
      for (const toolName of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'PowerShell', 'Agent']) {
        expect(disallowedTools).not.toContain(toolName)
      }
      expect(disallowedTools).not.toEqual(expect.arrayContaining([
        'submit_phase_completion',
        'request_workflow_route',
      ]))
      expect(onOutput).toHaveBeenCalledWith(sessionId, expect.any(Function))
    })
  }

  it('waits for an in-flight prewarm before rebinding its CLI to workflow protocol tools', async () => {
    const sessionId = `workflow-prewarm-rebind-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    let hasSession = false
    let releaseStartup: (() => void) | undefined
    const startupGate = new Promise<void>((resolve) => {
      releaseStartup = resolve
    })
    const startSession = spyOn(conversationService, 'startSession').mockImplementation(async () => {
      await startupGate
      hasSession = true
    })
    const stopSessionAndWait = spyOn(conversationService, 'stopSessionAndWait').mockImplementation(async () => {
      hasSession = false
    })
    spyOn(conversationService, 'hasSession').mockImplementation(() => hasSession)
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'getSessionLaunchInfo').mockResolvedValue(null)

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({ type: 'prewarm_session' }))
    await waitForCondition(() => startSession.mock.calls.length === 1)

    const rebind = refreshWorkflowRuntimeBinding(
      sessionId,
      makeFollowUpWorkflowStageOneState(sessionId, {
        templateId: 'feature-extension-workflow-v8',
        phaseId: 'feature-memory-plan',
        runtimeContract: {
          allowedActions: ['read', 'search', 'artifact', 'question'],
          forbiddenActions: ['production edits'],
        },
      }),
    )

    await flushAsyncHandlers()
    releaseStartup?.()
    await expect(rebind).resolves.toEqual({ status: 'restarted' })
    expect(stopSessionAndWait).toHaveBeenCalledWith(sessionId)
    expect(startSession).toHaveBeenCalledTimes(2)
    expect(startSession.mock.calls[1]?.[3]).toMatchObject({
      workflowSessionId: sessionId,
    })
  })

  it('fails closed when an existing CLI cannot be rebound to a follow-up workflow', async () => {
    const sessionId = `workflow-follow-up-rebind-failure-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stopSessionAndWait = spyOn(conversationService, 'stopSessionAndWait').mockResolvedValue()
    const startSession = spyOn(conversationService, 'startSession').mockRejectedValue(new Error('replacement CLI failed'))
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())

    handleWebSocket.open(ws)
    const result = await refreshWorkflowRuntimeBinding(
      sessionId,
      makeFollowUpWorkflowStageOneState(sessionId, {
        templateId: 'debug-repair-workflow-v8',
        phaseId: 'debug-memory-intake',
        toolPolicy: { allowedTools: ['request_workflow_route'] },
      }),
    )

    expect(result).toEqual({ status: 'restart-failed' })
    expect(stopSessionAndWait).toHaveBeenCalledWith(sessionId)
    expect(startSession).toHaveBeenCalledTimes(1)
    expect(parseSentMessages(ws)).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'error', code: 'CLI_RESTART_FAILED' }),
    ]))
  })

  it('starts SuperSpec implementation workflow sessions without mutating tools denied at CLI launch', async () => {
    const sessionId = `workflow-implement-launch-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const startSession = spyOn(conversationService, 'startSession').mockResolvedValue()
    spyOn(conversationService, 'hasSession').mockReturnValue(false)
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(sessionService, 'getSessionLaunchInfo').mockResolvedValue(null)
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    spyOn(sessionService, 'getSession').mockResolvedValue({
      id: sessionId,
      title: 'SuperSpec implementation session',
      createdAt: '2026-05-20T00:00:00.000Z',
      modifiedAt: '2026-05-20T00:00:00.000Z',
      messageCount: 1,
      projectPath: process.cwd(),
      projectRoot: null,
      workDir: process.cwd(),
      workDirExists: true,
      messages: [],
      workflow: {
        mode: 'workflow',
        schemaVersion: 1,
        templateId: 'superspec-development-workflow',
        templateSource: 'user',
        templateVersion: '3',
        templateSnapshotId: 'snapshot-superspec-3',
        workflowStatus: 'running',
        status: 'running',
        activePhaseId: 'sp-implement',
        statePointer: {
          kind: 'workflow-state',
          sessionId,
          artifactId: 'state',
          schemaVersion: 1,
          createdAt: '2026-05-20T00:00:00.000Z',
        },
        updatedAt: '2026-05-20T00:00:00.000Z',
      },
    })

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'set_runtime_config',
      providerId: null,
      modelId: 'main-session-sonnet',
    }))
    handleWebSocket.message(ws, JSON.stringify({
      type: 'user_message',
      content: 'Implement the approved tasks.',
    }))
    await waitForCondition(() => startSession.mock.calls.length > 0)

    expect(startSession).toHaveBeenCalled()
    expect(startSession.mock.calls[0]?.[3]).toMatchObject({
      workflowSessionId: sessionId,
    })
    const disallowedTools = startSession.mock.calls[0]?.[3]?.disallowedTools ?? []
    expect(disallowedTools).not.toEqual(expect.arrayContaining([
      'Write',
      'Edit',
      'MultiEdit',
      'NotebookEdit',
    ]))
  })

  it('starts custom phase tool-policy workflow sessions with a stable CLI tool pool', async () => {
    const sessionId = `workflow-tool-policy-launch-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(SettingsService.prototype, 'getUserSettings').mockResolvedValue({ model: 'main-session-sonnet' })
    spyOn(ProviderService.prototype, 'listProviders').mockResolvedValue({ providers: [], activeId: null })
    const startSession = spyOn(conversationService, 'startSession').mockResolvedValue()
    spyOn(conversationService, 'hasSession').mockReturnValue(false)
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(sessionService, 'getSessionLaunchInfo').mockResolvedValue(null)
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
    spyOn(sessionService, 'getSession').mockResolvedValue({
      id: sessionId,
      title: 'Workflow tool policy session',
      createdAt: '2026-05-20T00:00:00.000Z',
      modifiedAt: '2026-05-20T00:00:00.000Z',
      messageCount: 1,
      projectPath: process.cwd(),
      projectRoot: null,
      workDir: process.cwd(),
      workDirExists: true,
      messages: [],
      expert: makeExpertRuntimeMetadata('active'),
      workflow: {
        mode: 'workflow',
        schemaVersion: 1,
        templateId: 'custom-tools',
        templateSource: 'user',
        templateVersion: '1',
        templateSnapshotId: 'snapshot-custom-tools',
        workflowStatus: 'running',
        status: 'running',
        activePhaseId: 'requirements-clarification',
        statePointer: {
          kind: 'workflow-state',
          sessionId,
          artifactId: 'state',
          schemaVersion: 1,
          createdAt: '2026-05-20T00:00:00.000Z',
        },
        updatedAt: '2026-05-20T00:00:00.000Z',
      },
    })
    const workflowState = makeWorkflowState(sessionId)
    requireFixtureValue(workflowState.templateSnapshot).phases[0] = {
      ...requireFixtureValue(workflowState.templateSnapshot).phases[0]!,
      toolPolicy: {
        allowedTools: ['Bash', 'submit_phase_completion'],
      },
    }
    workflowState.startupPrompt = [
      '<workflow-context-carryover>',
      'strategy: inherit',
      'Latest user decision: preserve the selected workspace.',
      '</workflow-context-carryover>',
    ].join('\n')
    await new WorkflowSessionStateService().writeState(sessionId, workflowState)

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'set_runtime_config',
      providerId: null,
      modelId: 'main-session-sonnet',
    }))
    handleWebSocket.message(ws, JSON.stringify({
      type: 'user_message',
      content: 'Run only the selected tools.',
    }))
    await waitForCondition(() => sendMessage.mock.calls.some(([id]) => id === sessionId))

    expect(startSession).toHaveBeenCalled()
    expect(startSession.mock.calls[0]?.[3]).toMatchObject({
      workflowSessionId: sessionId,
    })
    expect(startSession.mock.calls[0]?.[3]?.workflowSystemPrompt).toContain(
      'Historical transcript messages, including any earlier “No such tool available” result, are not a current tool-availability check and must not be reused as a reason to skip a required workflow tool call.',
    )
    expect(startSession.mock.calls[0]?.[3]?.workflowSystemPrompt).toContain(
      'Never call it merely to enter the immediate linear next phase already represented by the pending completion',
    )
    expect(startSession.mock.calls[0]?.[3]?.workflowSystemPrompt).toContain(
      'Phase-specific instructions are supplied only by the latest Desktop workflow control turn.',
    )
    expect(startSession.mock.calls[0]?.[3]?.workflowSystemPrompt).toContain(
      'This persisted handoff is project context only. It does not define the current phase',
    )
    expect(startSession.mock.calls[0]?.[3]?.workflowSystemPrompt).toContain(
      'Latest user decision: preserve the selected workspace.',
    )
    expect(startSession.mock.calls[0]?.[3]?.workflowSystemPrompt).not.toContain(
      'active phase requirements-clarification',
    )
    const sessionSettings = startSession.mock.calls[0]?.[3]
    expect(sessionSettings?.expertSystemPrompt).toBeUndefined()
    expect(sessionSettings?.expertSessionId).toBeUndefined()
    const disallowedTools = sessionSettings?.disallowedTools ?? []
    for (const toolName of ['Bash', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Agent', 'workflow_template_authoring']) {
      expect(disallowedTools).not.toContain(toolName)
    }
  })

  it('gives skills-development one recovery instruction after an external artifact Write', async () => {
    const sessionId = `skills-development-artifact-write-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const state = makeFollowUpWorkflowStageOneState(sessionId, {
      templateId: 'skills-development',
      phaseId: 'scope-plan',
      toolPolicy: { allowedTools: ['workflow_artifact_write'] },
    })
    await new WorkflowSessionStateService().writeState(sessionId, state)
    const respondToPermission = spyOn(conversationService, 'respondToPermission').mockReturnValue(true)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'getPendingPermissionRequests').mockReturnValue([{
      requestId: 'artifact-write-request',
      toolName: 'Write',
      input: { file_path: '.workflow/project-context.md' },
    }])
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'permission_response',
      requestId: 'artifact-write-request',
      allowed: true,
      updatedInput: { file_path: 'src/app.ts' },
    }))
    await waitForCondition(() => parseSentMessages(ws).some((message) => (
      message.type === 'permission_response_ack'
      && message.requestId === 'artifact-write-request'
      && message.status === 'rejected'
    )))

    expect(respondToPermission).toHaveBeenCalledWith(
      sessionId,
      'artifact-write-request',
      false,
      undefined,
      undefined,
      expect.stringContaining('workspace-relative .workflow/...'),
    )
    expect(sendMessage).toHaveBeenCalledWith(
      sessionId,
      expect.stringContaining('<workflow-artifact-write-recovery>'),
    )
    expect(sendMessage).toHaveBeenCalledWith(
      sessionId,
      expect.stringContaining('Do not write src, public, the repository root'),
    )
    expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
      type: 'permission_response_ack',
      status: 'rejected',
      message: expect.stringContaining('workspace-relative .workflow/...'),
    }))
    expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
      type: 'error',
      code: 'WORKFLOW_ARTIFACT_WRITE_FORBIDDEN',
    }))
  })

  it('keeps efficient-constrained-dev-debug-workflow-v5 on its original terminal artifact-write denial path', async () => {
    const sessionId = `efficient-artifact-write-isolation-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const originalConfigDir = process.env.CLAUDE_CONFIG_DIR
    const refinementConfigDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-jiangxia-efficient-artifact-isolation-'))
    process.env.CLAUDE_CONFIG_DIR = refinementConfigDir
    try {
      const state = makeFollowUpWorkflowStageOneState(sessionId, {
        templateId: 'efficient-constrained-dev-debug-workflow-v5',
        phaseId: 'scenario-review',
        toolPolicy: { allowedTools: ['workflow_artifact_write'] },
      })
      await new WorkflowSessionStateService().writeState(sessionId, state)
      const respondToPermission = spyOn(conversationService, 'respondToPermission').mockReturnValue(true)
      const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
      spyOn(conversationService, 'hasSession').mockReturnValue(true)
      spyOn(conversationService, 'getPendingPermissionRequests').mockReturnValue([{
        requestId: 'efficient-artifact-write-request',
        toolName: 'Write',
        input: { file_path: '.workflow/runs/run-001/quality-report.md' },
      }])
      spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())

      handleWebSocket.open(ws)
      handleWebSocket.message(ws, JSON.stringify({
        type: 'permission_response',
        requestId: 'efficient-artifact-write-request',
        allowed: true,
        updatedInput: { file_path: 'C:/Temp/qa-smoke-state.ts' },
      }))
      await waitForCondition(() => parseSentMessages(ws).some((message) => (
        message.type === 'error'
        && message.code === 'WORKFLOW_ARTIFACT_WRITE_FORBIDDEN'
      )))

      expect(respondToPermission).toHaveBeenCalledWith(
        sessionId,
        'efficient-artifact-write-request',
        false,
      )
      expect(sendMessage).not.toHaveBeenCalled()
      const terminalError = parseSentMessages(ws).find((message) => (
        message.type === 'error'
        && message.code === 'WORKFLOW_ARTIFACT_WRITE_FORBIDDEN'
      ))
      expect(terminalError).toMatchObject({
        type: 'error',
        code: 'WORKFLOW_ARTIFACT_WRITE_FORBIDDEN',
        message: 'This workflow phase may write only session-internal .workflow artifacts. Production files and unknown paths remain blocked until a phase explicitly grants normal edit capability.',
      })
      expect(terminalError).not.toHaveProperty('retryable')
      await expect(fs.access(path.join(
        refinementConfigDir,
        'cc-jiangxia',
        'workflow-refinements',
        'efficient-constrained-dev-debug-workflow-v5',
        'ledger.json',
      ))).rejects.toThrow()
    } finally {
      if (originalConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
      else process.env.CLAUDE_CONFIG_DIR = originalConfigDir
      await fs.rm(refinementConfigDir, { recursive: true, force: true })
    }
  })

  it('bounds skills-development artifact-write recovery after the same phase retries an external Write', async () => {
    const sessionId = `skills-development-artifact-write-bounded-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const state = makeFollowUpWorkflowStageOneState(sessionId, {
      templateId: 'skills-development',
      phaseId: 'scenario-review',
      toolPolicy: { allowedTools: ['workflow_artifact_write'] },
    })
    await new WorkflowSessionStateService().writeState(sessionId, state)
    const respondToPermission = spyOn(conversationService, 'respondToPermission').mockReturnValue(true)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'getPendingPermissionRequests').mockReturnValue([{
      requestId: 'artifact-write-request-1',
      toolName: 'Write',
      input: { file_path: '.workflow/runs/run-001/quality-report.md' },
    }, {
      requestId: 'artifact-write-request-2',
      toolName: 'Write',
      input: { file_path: '.workflow/runs/run-001/quality-report.md' },
    }])
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())

    handleWebSocket.open(ws)
    for (const requestId of ['artifact-write-request-1', 'artifact-write-request-2']) {
      handleWebSocket.message(ws, JSON.stringify({
        type: 'permission_response',
        requestId,
        allowed: true,
        updatedInput: { file_path: 'C:/Temp/qa-smoke-state.ts' },
      }))
      await waitForCondition(() => parseSentMessages(ws).some(message =>
        message.type === 'permission_response_ack' && message.requestId === requestId,
      ))
    }

    expect(respondToPermission).toHaveBeenCalledTimes(2)
    expect(sendMessage).toHaveBeenCalledTimes(1)
    expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
      type: 'error',
      code: 'WORKFLOW_ARTIFACT_WRITE_FORBIDDEN',
      retryable: false,
    }))
  })

  it('unlocks one later skills-development artifact-write recovery after a compliant .workflow Write makes progress', async () => {
    const sessionId = `skills-development-artifact-write-progress-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const state = makeFollowUpWorkflowStageOneState(sessionId, {
      templateId: 'skills-development',
      phaseId: 'scenario-review',
      toolPolicy: { allowedTools: ['workflow_artifact_write'] },
    })
    await new WorkflowSessionStateService().writeState(sessionId, state)
    const respondToPermission = spyOn(conversationService, 'respondToPermission').mockReturnValue(true)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'getPendingPermissionRequests').mockReturnValue([
      { requestId: 'progress-denied-1', toolName: 'Write', input: { file_path: '.workflow/runs/run-001/quality-report.md' } },
      { requestId: 'progress-safe', toolName: 'Write', input: { file_path: '.workflow/runs/run-001/quality-report.md' } },
      { requestId: 'progress-denied-2', toolName: 'Write', input: { file_path: '.workflow/runs/run-001/quality-report.md' } },
    ])
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())

    handleWebSocket.open(ws)
    for (const [requestId, filePath] of [
      ['progress-denied-1', 'C:/Temp/qa-smoke-one.ts'],
      ['progress-safe', '.workflow/runs/run-001/quality-report.md'],
      ['progress-denied-2', 'C:/Temp/qa-smoke-two.ts'],
    ]) {
      handleWebSocket.message(ws, JSON.stringify({
        type: 'permission_response',
        requestId,
        allowed: true,
        updatedInput: { file_path: filePath },
      }))
      // Rejection awaits durable refinement before its recovery is sent. The
      // permission stub runs earlier; wait for this request's completed handler.
      await waitForCondition(() => parseSentMessages(ws).some(message =>
        message.type === 'permission_response_ack' && message.requestId === requestId,
      ))
    }

    expect(respondToPermission).toHaveBeenCalledTimes(3)
    expect(sendMessage).toHaveBeenCalledTimes(2)
    expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
      type: 'error',
      code: 'WORKFLOW_ARTIFACT_WRITE_FORBIDDEN',
    }))
  })

  it('records an observed skills-development tool-contract refinement after a blocked external Write', async () => {
    const sessionId = `skills-development-artifact-ledger-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const originalConfigDir = process.env.CLAUDE_CONFIG_DIR
    const refinementConfigDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-jiangxia-artifact-ledger-'))
    process.env.CLAUDE_CONFIG_DIR = refinementConfigDir
    try {
      const state = makeFollowUpWorkflowStageOneState(sessionId, {
        templateId: 'skills-development',
        phaseId: 'scenario-review',
        toolPolicy: { allowedTools: ['workflow_artifact_write'] },
      })
      await new WorkflowSessionStateService().writeState(sessionId, state)
      spyOn(conversationService, 'respondToPermission').mockReturnValue(true)
      spyOn(conversationService, 'sendMessage').mockReturnValue(true)
      spyOn(conversationService, 'hasSession').mockReturnValue(true)
      spyOn(conversationService, 'getPendingPermissionRequests').mockReturnValue([{
        requestId: 'skills-artifact-write-request',
        toolName: 'Write',
        input: { file_path: '.workflow/runs/run-001/quality-report.md' },
      }])
      spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())

      handleWebSocket.open(ws)
      handleWebSocket.message(ws, JSON.stringify({
        type: 'permission_response',
        requestId: 'skills-artifact-write-request',
        allowed: true,
        updatedInput: { file_path: 'C:/Temp/qa-smoke-state.ts' },
      }))
      const ledgerPath = path.join(
        refinementConfigDir,
        'cc-jiangxia',
        'workflow-refinements',
        'skills-development',
        'ledger.json',
      )
      let ledgerText = ''
      for (let attempt = 0; attempt < 20; attempt += 1) {
        try {
          ledgerText = await fs.readFile(ledgerPath, 'utf-8')
          break
        } catch {
          await flushAsyncHandlers()
        }
      }
      expect(ledgerText).toBeTruthy()

      const ledger = JSON.parse(ledgerText) as { records: Array<Record<string, unknown>> }
      expect(ledger.records).toEqual([expect.objectContaining({
        templateId: 'skills-development',
        phaseId: 'scenario-review',
        kind: 'tool-contract',
        status: 'observed',
        sourceSessionId: sessionId,
      })])
    } finally {
      if (originalConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
      else process.env.CLAUDE_CONFIG_DIR = originalConfigDir
      await fs.rm(refinementConfigDir, { recursive: true, force: true })
    }
  })

  it('allows a scoped workflow artifact Write under .workflow without recovery', async () => {
    const sessionId = `workflow-scoped-artifact-write-safe-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const state = makeFollowUpWorkflowStageOneState(sessionId, {
      templateId: 'artifact-write-fixture',
      phaseId: 'scenario-review',
      toolPolicy: { allowedTools: ['workflow_artifact_write'] },
    })
    await new WorkflowSessionStateService().writeState(sessionId, state)
    const respondToPermission = spyOn(conversationService, 'respondToPermission').mockReturnValue(true)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(conversationService, 'getPendingPermissionRequests').mockReturnValue([{
      requestId: 'artifact-write-safe-request',
      toolName: 'Write',
      input: { file_path: '.workflow/runs/run-001/quality-report.md' },
    }])
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'permission_response',
      requestId: 'artifact-write-safe-request',
      allowed: true,
      updatedInput: { file_path: '.workflow/runs/run-001/quality-report.md' },
    }))
    await waitForCondition(() => parseSentMessages(ws).some((message) => (
      message.type === 'permission_response_ack'
      && message.requestId === 'artifact-write-safe-request'
      && message.status === 'accepted'
    )))

    expect(respondToPermission).toHaveBeenCalledWith(
      sessionId,
      'artifact-write-safe-request',
      true,
      undefined,
      { file_path: '.workflow/runs/run-001/quality-report.md' },
    )
    expect(sendMessage).not.toHaveBeenCalled()
  })

  it('accepts idempotent workflow retry transition commands for workflow sessions', async () => {
    const sessionId = `workflow-retry-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    // Exercise idempotency with a persisted, pinned workflow instead of an
    // unverifiable ephemeral session whose rules may no longer be loaded.
    await new WorkflowSessionStateService().writeState(sessionId, makeWorkflowState(sessionId))
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition',
      phaseId: 'requirements-clarification',
      action: 'retry',
      transitionId: 'retry-once',
      stateVersion: 1,
    }))
    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition',
      phaseId: 'requirements-clarification',
      action: 'retry',
      transitionId: 'retry-once',
      stateVersion: 1,
    }))
    await waitForCondition(() => parseSentMessages(ws).some((message) =>
      message.type === 'system_notification'
      && message.subtype === 'workflow_transition'
    ))

    const workflowTransitions = parseSentMessages(ws).filter((message) =>
      message.type === 'system_notification'
      && message.subtype === 'workflow_transition'
    )
    const errors = parseSentMessages(ws).filter((message) => message.type === 'error')

    expect(errors).toEqual([])
    expect(workflowTransitions).toHaveLength(1)
    expect(workflowTransitions[0]).toMatchObject({
      data: {
        action: 'retry',
        result: 'superseded',
        transitionId: 'retry-once',
      },
    })
  })

  it.each([
    ['confirm', 'accepted', 'technical-design', false, 'accepted'],
    ['reject', 'rejected', 'requirements-clarification', false, 'rejected'],
    ['retry', 'superseded', 'requirements-clarification', false, 'superseded'],
  ] as const)('handles websocket %s ready confirmation with canonical stateVersion and workflow notifications', async (
    action,
    expectedResult,
    expectedActivePhaseId,
    expectedPending,
    expectedArtifactStatus,
  ) => {
    const sessionId = `workflow-${action}-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    await stateService.writeState(sessionId, makePendingWorkflowState(sessionId))

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition',
      phaseId: 'requirements-clarification',
      action,
      ...(action === 'confirm' || action === 'reject' ? { confirmationId: 'submit-requirements-ready' } : {}),
      stateVersion: 3,
      transitionId: `${action}-requirements-ready`,
    }))
    await waitForCondition(() => parseSentMessages(ws).some((message) =>
      message.type === 'system_notification'
      && message.subtype === 'workflow_transition'
    ))

    const messages = parseSentMessages(ws)
    const transition = messages.find((message) =>
      message.type === 'system_notification'
      && message.subtype === 'workflow_transition'
    )
    const state = messages.find((message) =>
      message.type === 'system_notification'
      && message.subtype === 'workflow_state'
    )
    const errors = messages.filter((message) => message.type === 'error')

    expect(errors).toEqual([])
    expect(transition).toMatchObject({
      data: {
        transitionId: `${action}-requirements-ready`,
        result: expectedResult,
        stateVersion: expect.any(Number),
      },
    })
    expect(state).toMatchObject({
      data: {
        mode: 'workflow',
        activePhaseId: expectedActivePhaseId,
        pendingConfirmation: expectedPending,
      },
    })

    const persisted = await stateService.readState(sessionId)
    expect(persisted.state?.phases[0]?.artifactPointers).toContainEqual(
      expect.objectContaining({ lifecycleStatus: expectedArtifactStatus }),
    )
  })

  it('always delivers a legacy action-shaped Ask answer to the current phase without routing', async () => {
    const sessionId = `workflow-ask-action-is-answer-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const respondToPermission = spyOn(conversationService, 'respondToPermission').mockReturnValue(true)
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    const state = makeWorkflowState(sessionId)
    const workflowQuestionContext = bindAskUserQuestionFixture(state, 'ask-action-is-answer', 'adjustment')
    await stateService.writeState(sessionId, state)

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'permission_response',
      requestId: 'ask-action-is-answer',
      allowed: true,
      updatedInput: {
        workflowQuestionContext,
        questions: [{ id: 'adjustment' }],
        answers: { adjustment: 'Return to the current requirements and revise the role rules.' },
        workflowChoiceActions: [{
          questionId: 'adjustment',
          choiceId: 'legacy-route',
          action: { kind: 'workflow-route', intent: 'jump_to_phase', targetPhaseId: 'delegate-implement' },
        }],
      },
    }))

    await waitForCondition(() => respondToPermission.mock.calls.length === 1)
    const persisted = await stateService.readState(sessionId)
    expect(respondToPermission).toHaveBeenCalledWith(
      sessionId,
      'ask-action-is-answer',
      true,
      undefined,
      expect.objectContaining({ answers: { adjustment: 'Return to the current requirements and revise the role rules.' } }),
    )
    expect(persisted.state?.activePhaseId).toBe('requirements-clarification')
    expect(persisted.state?.pendingRoute).toBeFalsy()
    expect(persisted.state?.runtimeContract?.phaseStates['requirements-clarification']?.issues).toContainEqual(expect.objectContaining({
      questionId: 'adjustment',
      status: 'answered-pending-processing',
    }))
  })

  it('does not treat stale legacy action metadata as a workflow transition command', async () => {
    const sessionId = `workflow-ask-stale-action-is-answer-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const respondToPermission = spyOn(conversationService, 'respondToPermission').mockReturnValue(true)
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    const state = makeWorkflowState(sessionId)
    const workflowQuestionContext = {
      ...bindAskUserQuestionFixture(state, 'ask-stale-action-is-answer', 'clarify'),
      stateVersion: state.stateVersion - 1,
    }
    await stateService.writeState(sessionId, state)

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'permission_response',
      requestId: 'ask-stale-action-is-answer',
      allowed: true,
      updatedInput: {
        workflowQuestionContext,
        questions: [{ id: 'clarify' }],
        answers: { clarify: 'Use the teacher role for this requirement.' },
        workflowChoiceActions: [{ questionId: 'clarify', choiceId: 'legacy-advance', action: 'advance_phase' }],
      },
    }))

    await waitForCondition(() => respondToPermission.mock.calls.length === 1)
    const persisted = await stateService.readState(sessionId)
    expect(persisted.state?.activePhaseId).toBe('requirements-clarification')
    expect(persisted.state?.pendingRoute).toBeFalsy()
  })

  it('keeps a completed auto-authority submission pending until the user confirms', async () => {
    const sessionId = `workflow-completed-auto-${Date.now()}-${Math.random()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()

    const state = makeWorkflowState(sessionId)
    requireFixtureValue(state.templateSnapshot).phases[0]!.transitionAuthority = 'auto'
    await stateService.writeState(sessionId, state)

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition',
      phaseId: 'requirements-clarification',
      action: 'completed',
      stateVersion: state.stateVersion,
      handoff: { summary: 'Requirements complete.' },
      rationale: 'All requirements evidence is recorded.',
      evidence: [],
    }))

    await waitForAsyncCondition(async () => (await stateService.readState(sessionId)).state?.pendingConfirmation?.status === 'pending')
    const persisted = await stateService.readState(sessionId)
    expect(persisted.state?.activePhaseId).toBe('requirements-clarification')
    expect(persisted.state?.workflowStatus).toBe('pending-confirmation')
    expect(persisted.state?.pendingConfirmation?.toPhaseId).toBe('technical-design')
    expect(sendMessage).not.toHaveBeenCalledWith(sessionId, expect.stringContaining('Active phase: technical-design'))
  })

  it('automatically resumes a user-confirmed rework route targeting the current phase', async () => {
    const sessionId = `workflow-confirm-same-phase-rework-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    spyOn(SettingsService.prototype, 'getUserSettings').mockResolvedValue({ model: 'main-session-sonnet' })
    spyOn(ProviderService.prototype, 'listProviders').mockResolvedValue({ providers: [], activeId: null })
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const state = makeWorkflowState(sessionId)
    state.runStatus = 'blocked'
    state.blockedReason = 'Current batch requires a focused repair.'
    state.phases[0]!.blockedReason = state.blockedReason
    await stateService.writeState(sessionId, state)

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition',
      phaseId: state.activePhaseId,
      action: 'route',
      routeIntent: 'rework_current_phase',
      rationale: 'Repair only the current phase.',
      evidence: [{ kind: 'review', ref: 'fixture:needs-fix' }],
      requireUserConfirmation: true,
      stateVersion: state.stateVersion,
      transitionId: 'request-same-phase-rework',
    }))
    await waitForAsyncCondition(async () => Boolean((await stateService.readState(sessionId)).state?.pendingRoute))
    const requested = requireFixtureValue((await stateService.readState(sessionId)).state)
    expect(sendMessage).not.toHaveBeenCalled()

    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition',
      phaseId: requested.activePhaseId,
      action: 'confirm',
      confirmationId: requested.pendingRoute!.routeId,
      stateVersion: requested.stateVersion,
      transitionId: 'confirm-same-phase-rework',
    }))
    await waitForCondition(() => sendMessage.mock.calls.some(([id, prompt]) =>
      id === sessionId && prompt.includes('confirmed workflow route target phase: requirements-clarification'),
    ))
    expect(sendMessage.mock.calls.filter(([id]) => id === sessionId)).toHaveLength(1)
    const resumed = (await stateService.readState(sessionId)).state
    expect(resumed).toMatchObject({ activePhaseId: state.activePhaseId, runStatus: 'active', pendingRoute: null })
  })

  it.each(['success', 'late-finalizer', 'assembly-error', 'enqueue-error'] as const)('delivers the confirmed phase contract before terminal recovery from the previous phase can start a turn (%s)', async mode => {
    spyOn(SettingsService.prototype, 'getUserSettings').mockResolvedValue({ model: 'fixture-model' })
    spyOn(ProviderService.prototype, 'listProviders').mockResolvedValue({ providers: [], activeId: null })
    const sessionId = `workflow-confirm-contract-race-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const sent = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    if (mode === 'enqueue-error') sent.mockReturnValueOnce(false)
    const internal = spyOn(conversationService, 'sendInternalMessage').mockReturnValue(true)
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(isolatedConfigDir)
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(isolatedConfigDir)
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId, workDir: isolatedConfigDir, workflow: {
        mode: 'workflow', templateId: 'requirements-to-implementation', templateSource: 'builtin', templateVersion: '1',
        templateName: 'Requirements to Implementation', status: 'pending-confirmation', activePhaseId: 'requirements-clarification',
        activePhaseName: 'Requirements Clarification', phaseCount: 2, completedPhaseCount: 0, updatedAt: '2026-05-20T00:00:00.000Z',
      },
    }))
    let output: ((message: any) => void) | undefined
    spyOn(conversationService, 'onOutput').mockImplementation((_id, callback) => { output = callback })
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let assembling = false
    let firstAssembly = true
    const assemble = WorkflowRuntimeService.prototype.assemblePrompt
    spyOn(WorkflowRuntimeService.prototype, 'assemblePrompt').mockImplementation(async function (input) {
      assembling = true
      await gate
      if (mode === 'assembly-error' && firstAssembly) {
        firstAssembly = false
        throw new Error('Fixture phase contract assembly failed')
      }
      return assemble.call(this, input)
    })
    await stateService.writeState(sessionId, makePendingWorkflowState(sessionId))
    handleWebSocket.open(ws)
    translateCliMessage({ type: 'assistant', message: { content: [{ type: 'text', text: 'Scope completion submitted. Waiting for confirmation.' }], stop_reason: 'end_turn' } }, sessionId)
    let releaseRead = () => {}
    if (mode === 'late-finalizer') {
      let hold = true
      let reading = false
      const readGate = new Promise<void>(resolve => { releaseRead = resolve })
      const read = WorkflowSessionStateService.prototype.readState
      spyOn(WorkflowSessionStateService.prototype, 'readState').mockImplementation(async function (...args) {
        if (hold && args[0] === sessionId) { hold = false; reading = true; await readGate }
        return read.apply(this, args)
      })
      output!({ type: 'result', subtype: 'success', is_error: false, result: '', session_id: sessionId })
      await waitForCondition(() => reading)
      expect(reading).toBe(true)
    }
    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition', phaseId: 'requirements-clarification', action: 'confirm',
      confirmationId: 'submit-requirements-ready', stateVersion: 3, transitionId: 'confirm-contract-race',
    }))
    await waitForCondition(() => assembling)
    try {
      expect(assembling).toBe(true)
      expect(output).toBeDefined()
      if (mode === 'success') output!({ type: 'assistant', message: { content: [{ type: 'text', text: 'Old phase completion is waiting for confirmation.' }], stop_reason: 'end_turn' } })
      if (mode !== 'late-finalizer') output!({ type: 'result', subtype: 'success', is_error: false, result: '', session_id: sessionId })
      await new Promise(resolve => setTimeout(resolve, mode === 'success' ? 350 : 100))
      expect(internal).not.toHaveBeenCalled()
      expect(sent).not.toHaveBeenCalled()
    } finally {
      release()
      await waitForCondition(() => mode === 'success' || mode === 'late-finalizer'
        ? sent.mock.calls.some(([id, prompt]) => id === sessionId && prompt.includes('Active phase: technical-design'))
        : parseSentMessages(ws).some(message => message.type === 'error'))
      releaseRead()
    }
    if (mode === 'success' || mode === 'late-finalizer') {
      expect(sent.mock.calls.filter(([id]) => id === sessionId)).toHaveLength(1)
      // A second real terminal event from that same old generation stays fenced
      // even after the contract is queued and the active handoff guard releases.
      output!({ type: 'result', subtype: 'success', is_error: false, result: '', session_id: sessionId })
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(internal).not.toHaveBeenCalled()
    } else {
      expect(parseSentMessages(ws).some(message => message.type === 'error')).toBe(true)
      // Both assembly and transport failures release the guard. A normal retry
      // of the same phase must enqueue a real contract rather than deadlock.
      const current = requireFixtureValue((await stateService.readState(sessionId)).state)
      handleWebSocket.message(ws, JSON.stringify({ type: 'workflow_transition', phaseId: current.activePhaseId,
        action: 'retry', stateVersion: current.stateVersion, transitionId: `retry-after-${mode}` }))
      await waitForCondition(() => sent.mock.calls.some(([id, prompt]) => id === sessionId && prompt.includes('retried current workflow phase')))
      expect(sent.mock.calls.some(([id, prompt]) => id === sessionId && prompt.includes('retried current workflow phase'))).toBe(true)
    }
    // A genuine result from the newly started generation still has ordinary
    // workflow recovery; only the pre-handoff generation is obsolete.
    output!({ type: 'assistant', message: { content: [{ type: 'text', text: 'Continue active phase work.' }], stop_reason: 'end_turn' } })
    output!({ type: 'result', subtype: 'success', is_error: false, result: '', session_id: sessionId })
    await waitForCondition(() => internal.mock.calls.length > 0)
    expect(internal.mock.calls[0]?.[1]).toContain('Active phase: technical-design')
    if (mode === 'late-finalizer') {
      const otherId = `workflow-other-handoff-${crypto.randomUUID()}`
      await stateService.writeState(otherId, makeWorkflowState(otherId))
      handleWebSocket.open(makeClientSocket(otherId))
      output!({ type: 'assistant', message: { content: [{ type: 'text', text: 'Work continues in this separate session.' }], stop_reason: 'end_turn' } })
      output!({ type: 'result', subtype: 'success', is_error: false, result: '', session_id: otherId })
      await waitForCondition(() => internal.mock.calls.some(([id]) => id === otherId))
      expect(internal.mock.calls.some(([id]) => id === otherId)).toBe(true)
    }
  })

  it.each(['text', 'ask', 'clear'] as const)('does not resume an old awaited finalizer after session close and reopen (%s)', async newTurn => {
    const sessionId = `workflow-close-finalizer-${crypto.randomUUID()}`
    const stateService = new WorkflowSessionStateService()
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(isolatedConfigDir)
    spyOn(conversationService, 'getPendingPermissionRequests').mockReturnValue([])
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    const internal = spyOn(conversationService, 'sendInternalMessage').mockReturnValue(true)
    let output: ((message: any) => void) | undefined
    spyOn(conversationService, 'onOutput').mockImplementation((_id, callback) => { output = callback })
    await stateService.writeState(sessionId, makeWorkflowState(sessionId))
    const oldSocket = makeClientSocket(sessionId)
    handleWebSocket.open(oldSocket)
    output!({ type: 'assistant', message: { content: [{ type: 'text', text: 'Old phase work ended without a structured receipt.' }] } })
    let reading = false
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const read = WorkflowSessionStateService.prototype.readState
    let hold = true
    spyOn(WorkflowSessionStateService.prototype, 'readState').mockImplementation(async function (...args) {
      if (hold && args[0] === sessionId) { hold = false; reading = true; await gate }
      return read.apply(this, args)
    })
    output!({ type: 'result', subtype: 'success', is_error: false, result: '', session_id: sessionId })
    await waitForCondition(() => reading)
    expect(reading).toBe(true)
    // Public production close path tears down stream state, not an artificial Map deletion.
    if (newTurn === 'clear') {
      spyOn(sessionService, 'clearSessionTranscript').mockResolvedValue()
      handleWebSocket.message(oldSocket, JSON.stringify({ type: 'user_message', content: '/clear' }))
      await waitForCondition(() => parseSentMessages(oldSocket).some(message => message.type === 'system_notification' && message.subtype === 'session_cleared'))
    } else {
      closeSessionConnection(sessionId, 'Fixture closes old runtime')
    }
    handleWebSocket.open(makeClientSocket(sessionId))
    output!({ type: 'assistant', message: { content: newTurn !== 'text'
      ? [{ type: 'tool_use', id: 'new-generation-question', name: 'AskUserQuestion', input: { questions: [{ question: 'Choose the new scope', options: [{ label: 'Continue' }, { label: 'Pause' }] }] } }]
      : [{ type: 'text', text: 'A new generation is still doing its own work.' }] } })
    release()
    await new Promise(resolve => setTimeout(resolve, 250))
    expect(internal).not.toHaveBeenCalled()
    if (newTurn !== 'text') {
      output!({ type: 'result', subtype: 'success', is_error: false, result: '', session_id: sessionId })
      await new Promise(resolve => setTimeout(resolve, 150))
      expect(internal).not.toHaveBeenCalled()
    }
  })

  it.each([1, 2])('does not enqueue a new phase contract when authoritative handoff write %i fails', async failAt => {
    spyOn(SettingsService.prototype, 'getUserSettings').mockResolvedValue({ model: 'fixture-model' })
    spyOn(ProviderService.prototype, 'listProviders').mockResolvedValue({ providers: [], activeId: null })
    const sessionId = `workflow-handoff-write-${failAt}-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const sent = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(isolatedConfigDir)
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(isolatedConfigDir)
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    await stateService.writeState(sessionId, makePendingWorkflowState(sessionId))
    let writes = 0
    const write = WorkflowSessionStateService.prototype.writeState
    spyOn(WorkflowSessionStateService.prototype, 'writeState').mockImplementation(async function (...args) {
      if (++writes === failAt) throw new Error('Fixture authoritative handoff write rejected')
      return write.apply(this, args)
    })
    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({ type: 'workflow_transition', phaseId: 'requirements-clarification', action: 'confirm',
      confirmationId: 'submit-requirements-ready', stateVersion: 3, transitionId: 'confirm-write-failure' }))
    await waitForCondition(() => sent.mock.calls.length > 0 || parseSentMessages(ws).some(message => message.type === 'error'))
    expect(parseSentMessages(ws).some(message => message.type === 'error' && String(message.message).includes('handoff write rejected'))).toBe(true)
    expect(sent).not.toHaveBeenCalled()
    const current = requireFixtureValue((await stateService.readState(sessionId)).state)
    handleWebSocket.message(ws, JSON.stringify({ type: 'workflow_transition', phaseId: current.activePhaseId,
      action: failAt === 1 ? 'confirm' : 'retry', confirmationId: current.pendingConfirmation?.confirmationId,
      stateVersion: current.stateVersion, transitionId: 'recover-write-failure' }))
    await waitForCondition(() => sent.mock.calls.length > 0)
    expect(sent.mock.calls[0]?.[1]).toContain('Active phase: technical-design')
  })

  it('automatically starts the next workflow phase after user-confirmed advancement', async () => {
    const sessionId = `workflow-auto-confirm-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const startSession = spyOn(conversationService, 'startSession').mockResolvedValue()
    const stopSessionAndWait = spyOn(conversationService, 'stopSessionAndWait').mockResolvedValue()
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    const pendingState = makePendingWorkflowState(sessionId)
    requireFixtureValue(pendingState.templateSnapshot).phases.push({
      id: 'future-release-secret',
      label: 'Future Release Secret',
      instructions: 'FUTURE_STAGE_INSTRUCTIONS_MUST_NOT_BE_INJECTED',
      requestedModel: null,
      skillDeclarations: [],
      requiredArtifacts: [],
      completionCriteria: { type: 'manual-checklist' },
      transitionAuthority: 'user-confirmation',
    })
    pendingState.phases.push({
      id: 'future-release-secret',
      label: 'Future Release Secret',
      transitionAuthority: 'user-confirmation',
      index: 2,
      status: 'created',
      artifactPointers: [],
    })
    await stateService.writeState(sessionId, pendingState)

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'set_runtime_config',
      providerId: null,
      modelId: 'main-session-sonnet',
    }))
    await waitForCondition(() => startSession.mock.calls.length === 1)
    startSession.mockClear()
    stopSessionAndWait.mockClear()
    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition',
      phaseId: 'requirements-clarification',
      action: 'confirm',
      confirmationId: 'submit-requirements-ready',
      stateVersion: 3,
      transitionId: 'confirm-auto-continue',
    }))
    await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
      calledSessionId === sessionId
      && typeof content === 'string'
      && content.includes('Active phase: technical-design')
    ))

    expect(startSession).not.toHaveBeenCalled()
    expect(stopSessionAndWait).not.toHaveBeenCalled()
    const autoContinuePrompts = sendMessage.mock.calls.filter(([calledSessionId, content]) =>
      calledSessionId === sessionId
      && typeof content === 'string'
      && content.includes('Continue automatically with the newly confirmed workflow phase: technical-design.')
    )
    expect(autoContinuePrompts).toHaveLength(1)
    expect(autoContinuePrompts[0]?.[1]).toContain('Workflow mode')
    expect(autoContinuePrompts[0]?.[1]).toContain('Active phase: technical-design')
    expect(autoContinuePrompts[0]?.[1]).not.toContain('Clarify requirements.')
    expect(autoContinuePrompts[0]?.[1]).not.toContain('FUTURE_STAGE_INSTRUCTIONS_MUST_NOT_BE_INJECTED')
  })

  it('resumes the current phase with an adjustment question after the user rejects its completion', async () => {
    const sessionId = `workflow-adjust-reject-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    let cliSessionRunning = true
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const startSession = spyOn(conversationService, 'startSession').mockImplementation(async () => {
      cliSessionRunning = true
    })
    const stopSessionAndWait = spyOn(conversationService, 'stopSessionAndWait').mockImplementation(async () => {
      cliSessionRunning = false
    })
    spyOn(conversationService, 'hasSession').mockImplementation(() => cliSessionRunning)
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    await stateService.writeState(sessionId, makePendingWorkflowState(sessionId))

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'set_runtime_config',
      providerId: null,
      modelId: 'main-session-sonnet',
    }))
    await waitForCondition(() => startSession.mock.calls.length === 1)

    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition',
      phaseId: 'requirements-clarification',
      action: 'reject',
      confirmationId: 'submit-requirements-ready',
      stateVersion: 3,
      transitionId: 'reject-and-adjust',
    }))

    await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
      calledSessionId === sessionId
      && typeof content === 'string'
      && content.includes('The user rejected the completion result for the current workflow phase: requirements-clarification.')
    ))

    expect(stopSessionAndWait).toHaveBeenCalledTimes(1)
    expect(startSession).toHaveBeenCalledTimes(1)
    expect(sendMessage).toHaveBeenCalledWith(
      sessionId,
      expect.stringContaining('Immediately use AskUserQuestion'),
    )
    expect(sendMessage).toHaveBeenCalledWith(
      sessionId,
      expect.stringContaining('Active phase: requirements-clarification'),
    )
  })

  it('starts a missing CLI session before automatically continuing the next confirmed workflow phase', async () => {
    spyOn(SettingsService.prototype, 'getUserSettings').mockResolvedValue({ model: 'main-session-sonnet' })
    spyOn(ProviderService.prototype, 'listProviders').mockResolvedValue({ providers: [], activeId: null })
    const sessionId = `workflow-auto-confirm-recover-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    let cliSessionRunning = false
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const startSession = spyOn(conversationService, 'startSession').mockImplementation(async () => {
      cliSessionRunning = true
    })
    spyOn(conversationService, 'hasSession').mockImplementation(() => cliSessionRunning)
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    await stateService.writeState(sessionId, makePendingWorkflowState(sessionId))

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition',
      phaseId: 'requirements-clarification',
      action: 'confirm',
      confirmationId: 'submit-requirements-ready',
      stateVersion: 3,
      transitionId: 'confirm-auto-continue-recover',
    }))

    await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
      calledSessionId === sessionId
      && typeof content === 'string'
      && content.includes('Continue automatically with the newly confirmed workflow phase: technical-design.')
    ))

    expect(startSession).toHaveBeenCalledTimes(1)
    expect(sendMessage).toHaveBeenCalledWith(
      sessionId,
      expect.stringContaining('Active phase: technical-design'),
    )
  })

  it('rejects a partial batch using server-owned required questions even if the client removes them', async () => {
    const sessionId = `workflow-required-batch-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const state = makeWorkflowState(sessionId)
    const phase = state.runtimeContract!.phaseStates[state.activePhaseId!]!
    phase.issues = [{ id: 'ask:required', phaseId: phase.phaseId, sessionId, source: 'ask-user-question', status: 'open', blocksCompletion: true, blockingReason: 'The target platform must be chosen before implementation.',
      questionId: 'platform', question: 'Target platform?', questionRequestId: 'batch-required', toolUseId: 'batch-tool', questionInput: { questions: [{ id: 'platform', prompt: 'Target platform?', blocksCompletion: true, choices: [{ label: 'Mac' }, { label: 'Windows' }] }] }, createdAt: '2026-11-11T00:00:00Z', updatedAt: '2026-11-11T00:00:00Z', createdStateVersion: state.stateVersion }]
    await new WorkflowSessionStateService().writeState(sessionId, state)
    const respond = spyOn(conversationService, 'respondToPermission').mockReturnValue(true)
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    handleWebSocket.open(ws)
    await waitForCondition(() => parseSentMessages(ws).some((message) => message.type === 'permission_request' && message.requestId === 'batch-required'))
    handleWebSocket.message(ws, JSON.stringify({ type: 'permission_response', requestId: 'batch-required', allowed: true,
      updatedInput: { questions: [{ id: 'style', prompt: 'Style?', blocksCompletion: false }], answers: { style: 'Simple' } } }))
    await waitForCondition(() => parseSentMessages(ws).some((message) => message.type === 'permission_response_ack' && message.requestId === 'batch-required'))
    expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({ type: 'permission_response_ack', requestId: 'batch-required', status: 'rejected', message: expect.stringContaining('Target platform?') }))
    expect(respond).not.toHaveBeenCalled()
    const stored = await new WorkflowSessionStateService().readState(sessionId)
    expect(stored.state?.runtimeContract?.phaseStates[state.activePhaseId!]?.issues[0]?.status).toBe('open')
  })

  it('reports when a structured question answer cannot be delivered to the CLI session', async () => {
    const sessionId = `workflow-question-undeliverable-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const respondToPermission = spyOn(conversationService, 'respondToPermission').mockReturnValue(false)

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'permission_response',
      requestId: 'question-permission-1',
      allowed: true,
      updatedInput: {
        questions: [{ question: 'Continue?', options: [{ label: 'Yes' }] }],
        answers: { 'Continue?': 'Yes' },
      },
    }))

    await waitForCondition(() => parseSentMessages(ws).some((message) =>
      message.type === 'error' && message.code === 'CLI_NOT_RUNNING'
    ))
    expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
      type: 'error',
      code: 'CLI_NOT_RUNNING',
    }))

    expect(respondToPermission).toHaveBeenCalledWith(
      sessionId,
      'question-permission-1',
      true,
      undefined,
      expect.objectContaining({ answers: { 'Continue?': 'Yes' } }),
    )
  })
  it('adds a clear-context boundary to the auto-continue prompt when requested', async () => {
    const sessionId = `workflow-auto-confirm-clear-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(conversationService, 'startSession').mockResolvedValue()
    spyOn(conversationService, 'stopSessionAndWait').mockResolvedValue()
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    await stateService.writeState(sessionId, makePendingWorkflowState(sessionId))

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'set_runtime_config',
      providerId: null,
      modelId: 'main-session-sonnet',
    }))
    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition',
      phaseId: 'requirements-clarification',
      action: 'confirm',
      confirmationId: 'submit-requirements-ready',
      stateVersion: 3,
      transitionId: 'confirm-auto-clear-context',
      nextPhaseContextStrategy: 'clear',
    }))
    await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
      calledSessionId === sessionId
      && typeof content === 'string'
      && content.includes('Context boundary: use only accepted handoff materials')
    ))

    const autoContinuePrompt = sendMessage.mock.calls.find(([calledSessionId, content]) =>
      calledSessionId === sessionId
      && typeof content === 'string'
      && content.includes('Active phase: technical-design')
    )?.[1]
    expect(autoContinuePrompt).toContain('Context boundary: use only accepted handoff materials')
    expect(autoContinuePrompt).toContain('Do not rely on inherited transcript history')
  })

  it('waits for a prewarm startup to settle before applying a runtime selection', async () => {
    const sessionId = `runtime-after-prewarm-d225a278-9cd3-42e9-923b-d9a752b93901`
    const ws = makeClientSocket(sessionId)
    let cliSessionRunning = false
    let startCount = 0
    let releaseInitialStartup: (() => void) | undefined
    const initialStartup = new Promise<void>((resolve) => {
      releaseInitialStartup = resolve
    })
    const startSession = spyOn(conversationService, 'startSession').mockImplementation(async () => {
      startCount += 1
      cliSessionRunning = true
      if (startCount === 1) await initialStartup
    })
    const stopSessionAndWait = spyOn(conversationService, 'stopSessionAndWait').mockImplementation(async () => {
      cliSessionRunning = false
    })
    spyOn(conversationService, 'hasSession').mockImplementation(() => cliSessionRunning)
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'getSessionLaunchInfo').mockResolvedValue(null)

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({ type: 'prewarm_session' }))
    await waitForCondition(() => startSession.mock.calls.length === 1)

    handleWebSocket.message(ws, JSON.stringify({
      type: 'set_runtime_config',
      providerId: null,
      modelId: 'deepseek-v4-flash',
    }))
    await new Promise((resolve) => setTimeout(resolve, 25))

    expect(stopSessionAndWait).not.toHaveBeenCalled()
    expect(startSession).toHaveBeenCalledTimes(1)

    releaseInitialStartup?.()
    await waitForCondition(() => (
      stopSessionAndWait.mock.calls.length === 1 && startSession.mock.calls.length === 2
    ))

    expect(startSession.mock.calls[1]?.[3]).toEqual(expect.objectContaining({
      providerId: null,
      model: 'deepseek-v4-flash',
    }))
  })

  it('restarts an active CLI when the same runtime selection is force-reapplied', async () => {
    const sessionId = `runtime-force-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const startSession = spyOn(conversationService, 'startSession').mockResolvedValue()
    spyOn(conversationService, 'stopSessionAndWait').mockResolvedValue()
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'set_runtime_config',
      providerId: null,
      modelId: 'mimo-v2.5-pro[1m]',
    }))
    await waitForCondition(() => startSession.mock.calls.length === 1)

    startSession.mockClear()
    handleWebSocket.message(ws, JSON.stringify({
      type: 'set_runtime_config',
      providerId: null,
      modelId: 'mimo-v2.5-pro[1m]',
      force: true,
    }))
    await waitForCondition(() => startSession.mock.calls.length === 1)

    expect(startSession).toHaveBeenCalledWith(
      sessionId,
      process.cwd(),
      expect.stringContaining(`/sdk/${sessionId}`),
      expect.objectContaining({
        providerId: null,
        model: 'mimo-v2.5-pro[1m]',
      }),
    )
  })

  it('rolls back a failed runtime override before the next startup', async () => {
    const sessionId = `runtime-rollback-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const startCalls: Array<{ model?: string; providerId?: string | null }> = []
    let hasActiveSession = true

    spyOn(conversationService, 'hasSession').mockImplementation(() => hasActiveSession)
    spyOn(conversationService, 'stopSessionAndWait').mockImplementation(async () => {
      hasActiveSession = false
    })
    spyOn(conversationService, 'startSession').mockImplementation(async (
      _sid,
      _workDir,
      _sdkUrl,
      options,
    ) => {
      startCalls.push({
        model: options?.model,
        providerId: options?.providerId,
      })
      if (options?.model === 'bad-model') {
        throw new Error('CLI exited during startup with code 143')
      }
      hasActiveSession = true
    })
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'getSessionLaunchInfo').mockResolvedValue(null)

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'set_runtime_config',
      providerId: null,
      modelId: 'stable-model',
    }))
    await waitForCondition(() => startCalls.length === 1)

    handleWebSocket.message(ws, JSON.stringify({
      type: 'set_runtime_config',
      providerId: null,
      modelId: 'bad-model',
    }))
    await waitForCondition(() =>
      parseSentMessages(ws).some((message) =>
        message.type === 'error' &&
        message.code === 'CLI_RESTART_FAILED' &&
        String(message.message).includes('bad-model')
      ),
    )

    handleWebSocket.message(ws, JSON.stringify({ type: 'prewarm_session' }))
    await waitForCondition(() => startCalls.length === 3)

    expect(startCalls.map((call) => call.model)).toEqual([
      'stable-model',
      'bad-model',
      'stable-model',
    ])
  })

  it('does not let a delayed stop force-kill terminate a newer runtime switch process', async () => {
    const sessionId = `runtime-stop-race-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const delayedStopCapture: { callback: (() => void) | null } = { callback: null }
    const sessions = (conversationService as any).sessions as Map<string, any>
    const makeSession = (proc: { kill: ReturnType<typeof mock>; exited: Promise<number> }) => ({
      proc,
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    })
    const oldProc = { kill: mock(() => {}), exited: Promise.resolve(143) }
    const newProc = { kill: mock(() => {}), exited: Promise.resolve(0) }

    sessions.set(sessionId, makeSession(oldProc))

    const stopSessionAndWait = spyOn(conversationService, 'stopSessionAndWait').mockImplementation(async (sid) => {
      const session = sessions.get(sid)
      if (session) {
        session.proc.kill()
        sessions.delete(sid)
      }
    })
    const stopSessionIfCurrent = spyOn(conversationService, 'stopSessionIfCurrent')
    const sendInterrupt = spyOn(conversationService, 'sendInterrupt').mockReturnValue(true)
    const startSession = spyOn(conversationService, 'startSession').mockImplementation(async () => {
      sessions.set(sessionId, makeSession(newProc))
    })

    try {
      handleWebSocket.open(ws)

      const originalSetTimeout = globalThis.setTimeout
      globalThis.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
        if (timeout === 3_000 && typeof handler === 'function') {
          delayedStopCapture.callback = () => {
            handler(...args)
          }
          return 0 as unknown as ReturnType<typeof setTimeout>
        }
        return originalSetTimeout(handler, timeout, ...args)
      }) as typeof setTimeout
      try {
        handleWebSocket.message(ws, JSON.stringify({ type: 'stop_generation' }))
      } finally {
        globalThis.setTimeout = originalSetTimeout
      }

      expect(sendInterrupt).toHaveBeenCalledWith(sessionId)
      expect(delayedStopCapture.callback).not.toBeNull()

      handleWebSocket.message(ws, JSON.stringify({
        type: 'set_runtime_config',
        providerId: null,
        modelId: 'deepseek-v4-flash',
      }))
      await waitForCondition(() => startSession.mock.calls.length === 1)

      expect(stopSessionAndWait).toHaveBeenCalledTimes(1)
      expect(oldProc.kill).toHaveBeenCalledTimes(1)
      expect(newProc.kill).not.toHaveBeenCalled()

      delayedStopCapture.callback?.()

      expect(stopSessionAndWait).toHaveBeenCalledTimes(1)
      expect(stopSessionIfCurrent).toHaveBeenCalledTimes(1)
      expect(newProc.kill).not.toHaveBeenCalled()
      expect(conversationService.hasSession(sessionId)).toBe(true)
    } finally {
      sessions.delete(sessionId)
    }
  })

  it('pauses a workflow without restarting the agent or sending a follow-up turn', async () => {
    const sessionId = `workflow-pause-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const startSession = spyOn(conversationService, 'startSession').mockResolvedValue()
    const stopSessionAndWait = spyOn(conversationService, 'stopSessionAndWait').mockResolvedValue()
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    await stateService.writeState(sessionId, makePendingWorkflowState(sessionId))

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition',
      phaseId: 'requirements-clarification',
      action: 'pause',
      stateVersion: 3,
      transitionId: 'pause-without-restart',
    }))
    await waitForCondition(() => parseSentMessages(ws).some((message) =>
      message.type === 'system_notification'
      && message.subtype === 'workflow_transition'
    ))
    await flushAsyncHandlers()

    const paused = await stateService.readState(sessionId)
    expect(paused.state).toMatchObject({
      activePhaseId: 'requirements-clarification',
      runStatus: 'paused',
    })
    expect(stopSessionAndWait).not.toHaveBeenCalled()
    expect(startSession).not.toHaveBeenCalled()
    expect(sendMessage).not.toHaveBeenCalled()
  })

  it.each(['reject', 'retry'] as const)(
    'does not auto-start a next workflow phase after %s transition decisions',
    async (action) => {
      const sessionId = `workflow-no-auto-${action}-${crypto.randomUUID()}`
      const ws = makeClientSocket(sessionId)
      const stateService = new WorkflowSessionStateService()
      const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
      spyOn(conversationService, 'startSession').mockResolvedValue()
      spyOn(conversationService, 'stopSessionAndWait').mockResolvedValue()
      spyOn(conversationService, 'hasSession').mockReturnValue(true)
      spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
      spyOn(conversationService, 'onOutput').mockImplementation(() => {})
      spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
      spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
      spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
      await stateService.writeState(sessionId, makePendingWorkflowState(sessionId))

      handleWebSocket.open(ws)
      handleWebSocket.message(ws, JSON.stringify({
        type: 'workflow_transition',
        phaseId: 'requirements-clarification',
        action,
        confirmationId: 'submit-requirements-ready',
        stateVersion: 3,
        transitionId: `${action}-no-auto-continue`,
      }))
      await waitForCondition(() => parseSentMessages(ws).some((message) =>
        message.type === 'system_notification'
        && message.subtype === 'workflow_transition'
      ))
      await flushAsyncHandlers()

      expect(sendMessage).not.toHaveBeenCalled()
    },
  )

  it('rejects stale websocket workflow transitions without advancing ready state', async () => {
    const sessionId = `workflow-stale-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    await stateService.writeState(sessionId, makePendingWorkflowState(sessionId))

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition',
      phaseId: 'requirements-clarification',
      action: 'confirm',
      confirmationId: 'submit-requirements-ready',
      stateVersion: 2,
      transitionId: 'stale-requirements-ready',
    }))
    await waitForCondition(() => parseSentMessages(ws).some((message) => message.type === 'error'))

    const messages = parseSentMessages(ws)
    const authoritativeStateIndex = messages.findIndex((message) =>
      message.type === 'system_notification' && message.subtype === 'workflow_state'
    )
    const staleErrorIndex = messages.findIndex((message) =>
      message.type === 'error' && message.code === 'WORKFLOW_STATE_STALE'
    )
    expect(authoritativeStateIndex).toBeGreaterThanOrEqual(0)
    expect(staleErrorIndex).toBeGreaterThan(authoritativeStateIndex)
    expect(messages[authoritativeStateIndex]).toMatchObject({
      type: 'system_notification',
      subtype: 'workflow_state',
      data: {
        activePhaseId: 'requirements-clarification',
        stateVersion: 3,
        pendingConfirmation: true,
        pendingConfirmationId: 'submit-requirements-ready',
      },
    })
    const persisted = await stateService.readState(sessionId)
    expect(persisted.state?.activePhaseId).toBe('requirements-clarification')
    expect(persisted.state?.pendingConfirmation).toMatchObject({ status: 'pending' })
  })

  it('releases a stopped output fence only after a valid explicit phase confirmation is persisted', async () => {
    const sessionId = `workflow-stopped-confirm-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(SettingsService.prototype, 'getUserSettings').mockResolvedValue({ model: 'main-session-sonnet' })
    spyOn(ProviderService.prototype, 'listProviders').mockResolvedValue({ providers: [], activeId: null })
    spyOn(conversationService, 'startSession').mockResolvedValue()
    spyOn(conversationService, 'stopSessionAndWait').mockResolvedValue()
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    await stateService.writeState(sessionId, makePendingWorkflowState(sessionId))
    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({ type: 'stop_generation' }))
    const progress = { type: 'system', subtype: 'task_progress', task_id: 'worker', message: 'progress' }
    expect(translateCliMessage(progress, sessionId).some(message => message.type === 'status')).toBe(false)
    handleWebSocket.message(ws, JSON.stringify({ type: 'workflow_transition', phaseId: 'requirements-clarification',
      action: 'confirm', confirmationId: 'submit-requirements-ready', stateVersion: 2, transitionId: 'stale-stopped-confirm' }))
    await waitForCondition(() => parseSentMessages(ws).some(message => message.type === 'error' && message.code === 'WORKFLOW_STATE_STALE'))
    expect(translateCliMessage(progress, sessionId).some(message => message.type === 'status')).toBe(false)
    handleWebSocket.message(ws, JSON.stringify({ type: 'workflow_transition', phaseId: 'requirements-clarification',
      action: 'confirm', confirmationId: 'submit-requirements-ready', stateVersion: 3, transitionId: 'valid-stopped-confirm' }))
    await waitForCondition(() => sendMessage.mock.calls.some(([id]) => id === sessionId))
    expect(translateCliMessage(progress, sessionId).some(message => message.type === 'status')).toBe(true)
  })

  it('replays duplicate websocket transitionId without duplicate advancement and returns the authoritative state', async () => {
    const sessionId = `workflow-duplicate-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(SettingsService.prototype, 'getUserSettings').mockResolvedValue({ model: 'main-session-sonnet' })
    spyOn(ProviderService.prototype, 'listProviders').mockResolvedValue({ providers: [], activeId: null })
    spyOn(conversationService, 'startSession').mockResolvedValue()
    spyOn(conversationService, 'stopSessionAndWait').mockResolvedValue()
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    await stateService.writeState(sessionId, makePendingWorkflowState(sessionId))

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition',
      phaseId: 'requirements-clarification',
      action: 'confirm',
      confirmationId: 'submit-requirements-ready',
      stateVersion: 3,
      transitionId: 'confirm-requirements-idempotent',
    }))
    // Confirmation and the resumed phase each emit state. Wait for the resume
    // turn to finish before replaying, so that its state cannot mimic the replay.
    await waitForCondition(() => sendMessage.mock.calls.filter(([id]) => id === sessionId).length === 1)
    expect(parseSentMessages(ws).filter((message) =>
      message.type === 'system_notification' && message.subtype === 'workflow_state'
    )).toHaveLength(2)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition',
      phaseId: 'requirements-clarification',
      action: 'confirm',
      confirmationId: 'submit-requirements-ready',
      stateVersion: 4,
      transitionId: 'confirm-requirements-idempotent',
    }))
    await waitForCondition(() => parseSentMessages(ws).filter((message) =>
      message.type === 'system_notification' && message.subtype === 'workflow_state'
    ).length >= 3)

    const messages = parseSentMessages(ws)
    const transitions = messages.filter((message) =>
      message.type === 'system_notification'
      && message.subtype === 'workflow_transition'
    )
    const workflowStates = messages.filter((message) =>
      message.type === 'system_notification'
      && message.subtype === 'workflow_state'
    )
    const persisted = await stateService.readState(sessionId)
    expect(transitions.filter((message) =>
      (message.data as { transitionId?: string }).transitionId === 'confirm-requirements-idempotent'
    )).toHaveLength(1)
    expect(workflowStates).toHaveLength(3)
    expect(sendMessage.mock.calls.filter(([id]) => id === sessionId)).toHaveLength(1)
    expect(workflowStates.at(-1)).toMatchObject({
      data: {
        activePhaseId: 'technical-design',
        pendingConfirmation: false,
      },
    })
    expect(persisted.state?.activePhaseId).toBe('technical-design')
    expect(persisted.state?.phases[0]?.artifactPointers).toHaveLength(1)
  })

  it('rejects a superseded websocket confirmation after sending the current authoritative card', async () => {
    const sessionId = `workflow-superseded-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    await stateService.writeState(sessionId, makePendingWorkflowState(sessionId))

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition',
      phaseId: 'requirements-clarification',
      action: 'confirm',
      confirmationId: 'superseded-requirements-ready',
      stateVersion: 3,
      transitionId: 'superseded-requirements-confirm',
    }))
    await waitForCondition(() => parseSentMessages(ws).some((message) =>
      message.type === 'error' && message.code === 'WORKFLOW_CONFIRMATION_SUPERSEDED'
    ))

    const messages = parseSentMessages(ws)
    const authoritativeStateIndex = messages.findIndex((message) =>
      message.type === 'system_notification' && message.subtype === 'workflow_state'
    )
    const supersededErrorIndex = messages.findIndex((message) =>
      message.type === 'error' && message.code === 'WORKFLOW_CONFIRMATION_SUPERSEDED'
    )
    expect(authoritativeStateIndex).toBeGreaterThanOrEqual(0)
    expect(supersededErrorIndex).toBeGreaterThan(authoritativeStateIndex)
    expect(messages[authoritativeStateIndex]).toMatchObject({
      type: 'system_notification',
      subtype: 'workflow_state',
      data: {
        activePhaseId: 'requirements-clarification',
        stateVersion: 3,
        pendingConfirmation: true,
        pendingConfirmationId: 'submit-requirements-ready',
      },
    })
    const persisted = await stateService.readState(sessionId)
    expect(persisted.state?.activePhaseId).toBe('requirements-clarification')
    expect(persisted.state?.pendingConfirmation).toMatchObject({
      confirmationId: 'submit-requirements-ready',
      status: 'pending',
    })
  })

  it('rejects websocket ready submissions when a pending confirmation already exists', async () => {
    const sessionId = `workflow-pending-conflict-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    await stateService.writeState(sessionId, makePendingWorkflowState(sessionId))

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition',
      phaseId: 'requirements-clarification',
      action: 'ready',
      stateVersion: 3,
      transitionId: 'submit-second-ready',
      handoff: {
        summary: 'Second ready attempt.',
        artifacts: [],
        next: 'Confirm.',
      },
      rationale: 'Trying to submit ready again.',
      evidence: [],
    }))
    await waitForCondition(() => parseSentMessages(ws).some((message) => message.type === 'error'))

    expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
      type: 'error',
      code: 'WORKFLOW_PENDING_CONFLICT',
    }))
  })

  it.each([
    [
      'blocked',
      'Waiting for the user to provide an OAuth account.',
      'Missing OAuth account selection.',
    ],
    [
      'unable',
      'The referenced implementation notes are unavailable.',
      'Implementation notes could not be read.',
    ],
  ] as const)('records websocket %s submissions with evidence and emits additive workflow_blocked notification', async (
    action,
    rationale,
    evidenceRef,
  ) => {
    const sessionId = `workflow-${action}-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    await stateService.writeState(sessionId, makeWorkflowState(sessionId))

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition',
      phaseId: 'requirements-clarification',
      action,
      stateVersion: 1,
      transitionId: `${action}-requirements-evidence`,
      handoff: {
        summary: `${action} handoff summary`,
        artifacts: [],
        next: 'Continue the discussion or resolve manually.',
      },
      rationale,
      evidence: [
        {
          kind: 'runtime-status',
          label: `${action} evidence`,
          ref: evidenceRef,
        },
      ],
    }))
    await waitForCondition(() => parseSentMessages(ws).some((message) =>
      message.type === 'system_notification'
      && message.subtype === 'workflow_blocked'
    ))

    const messages = parseSentMessages(ws)
    expect(messages).toContainEqual(expect.objectContaining({
      type: 'system_notification',
      subtype: 'workflow_blocked',
      data: expect.objectContaining({
        sessionId,
        phaseId: 'requirements-clarification',
        status: action,
        reason: rationale,
        evidence: [expect.objectContaining({ ref: evidenceRef })],
      }),
    }))
    expect(messages).toContainEqual(expect.objectContaining({
      type: 'system_notification',
      subtype: 'workflow_state',
      data: expect.objectContaining({
        mode: 'workflow',
        activePhaseId: 'requirements-clarification',
        pendingConfirmation: false,
        blockedReason: rationale,
        blockedStatus: action,
        blockedEvidence: [expect.objectContaining({ ref: evidenceRef })],
      }),
    }))

    const persisted = await stateService.readState(sessionId)
    expect(persisted.state?.activePhaseId).toBe('requirements-clarification')
    expect(persisted.state?.workflowStatus).toBe('running')
    expect(persisted.state?.pendingConfirmation).toBeNull()
    expect(persisted.state?.phases[0]?.artifactPointers).toContainEqual(expect.objectContaining({
      lifecycleStatus: action,
      submission: expect.objectContaining({
        status: action,
        rationale,
        evidence: [expect.objectContaining({ ref: evidenceRef })],
      }),
    }))
  })

  it('does not project stale blocked recovery fields when pending confirmation is active', () => {
    const sessionId = `workflow-stale-blocked-${crypto.randomUUID()}`
    const pendingState = makePendingWorkflowState(sessionId)
    const staleBlockedArtifact = {
      kind: 'phase-artifact' as const,
      sessionId,
      artifactId: 'requirements-blocked-before-ready',
      schemaVersion: 1,
      createdAt: '2026-05-20T00:00:30.000Z',
      updatedAt: '2026-05-20T00:00:30.000Z',
      label: 'Requirements blocked before ready',
      phaseId: 'requirements-clarification',
      title: 'Requirements blocked before ready',
      lifecycleStatus: 'blocked' as const,
      submission: {
        phaseId: 'requirements-clarification',
        stateVersion: 1,
        status: 'blocked' as const,
        handoff: {
          summary: 'Old blocked handoff.',
          artifacts: [],
          next: 'Resolve the blocker before continuing.',
        },
        rationale: 'Old blocked recovery reason.',
        evidence: [
          {
            kind: 'runtime-status',
            label: 'Old blocked evidence',
            ref: '.planning/debug/old-blocker.md',
          },
        ],
      },
    }
    const activePhase = pendingState.phases[0]!
    const state = {
      ...pendingState,
      phases: [
        {
          ...activePhase,
          artifactPointers: [
            staleBlockedArtifact,
            ...(activePhase?.artifactPointers ?? []),
          ],
        },
        ...pendingState.phases.slice(1),
      ],
      artifactIndex: [
        staleBlockedArtifact,
        ...(Array.isArray(pendingState.artifactIndex) ? pendingState.artifactIndex : Object.values(pendingState.artifactIndex)),
      ],
    } satisfies WorkflowSessionState

    const notification = workflowNotificationForDesktop({
      type: 'system_notification',
      subtype: 'workflow_state',
      data: state,
    })
    const data = notification.data as Record<string, unknown>

    expect(data).toMatchObject({
      mode: 'workflow',
      status: 'pending-confirmation',
      pendingConfirmation: true,
    })
    expect(data).not.toHaveProperty('blockedReason')
    expect(data).not.toHaveProperty('blockedStatus')
    expect(data).not.toHaveProperty('blockedEvidence')
    expect(data).not.toHaveProperty('blockedArtifact')
  })

  it('emits workflow_report_ready after websocket confirmation of final ready phase', async () => {
    const sessionId = `workflow-final-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const originalConfigDir = process.env.CLAUDE_CONFIG_DIR
    const tempConfigDir = path.join(os.tmpdir(), `cc-jiangxia-websocket-final-report-${crypto.randomUUID()}`)
    process.env.CLAUDE_CONFIG_DIR = tempConfigDir
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()

    try {
      await stateService.writeState(sessionId, makeFinalPendingWorkflowState(sessionId))

      handleWebSocket.open(ws)
      handleWebSocket.message(ws, JSON.stringify({
        type: 'workflow_transition',
        phaseId: 'requirements-clarification',
        action: 'confirm',
        confirmationId: 'submit-final-ready',
        stateVersion: 3,
        transitionId: 'confirm-final-ready',
      }))
      await waitForCondition(() => parseSentMessages(ws).some((message) =>
        message.type === 'system_notification'
        && message.subtype === 'workflow_report_ready'
      ))

      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'system_notification',
        subtype: 'workflow_report_ready',
        data: expect.objectContaining({
          sessionId,
          reportPointer: expect.objectContaining({
            kind: 'final-report',
            artifactId: 'final',
          }),
        }),
      }))

      const reportPath = path.join(tempConfigDir, 'cc-jiangxia', 'workflow-sessions', sessionId, 'reports', 'final.json')
      const report = JSON.parse(await fs.readFile(reportPath, 'utf-8')) as Record<string, unknown>
      expect(report).toMatchObject({
        sessionId,
        status: 'completed',
        conversationSummary: 'Workflow completed.',
      })
    } finally {
      if (originalConfigDir === undefined) {
        delete process.env.CLAUDE_CONFIG_DIR
      } else {
        process.env.CLAUDE_CONFIG_DIR = originalConfigDir
      }
      await fs.rm(tempConfigDir, { recursive: true, force: true })
    }
  })

  it('rejects dialogue websocket workflow transitions without leaking workflow metadata', async () => {
    const sessionId = `dialogue-transition-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition',
      phaseId: 'requirements-clarification',
      action: 'confirm',
      stateVersion: 1,
      transitionId: 'dialogue-confirm',
    }))
    await waitForCondition(() => parseSentMessages(ws).some((message) => message.type === 'error'))

    const messages = parseSentMessages(ws)
    expect(messages).toContainEqual(expect.objectContaining({
      type: 'error',
      code: 'WORKFLOW_NOT_ENABLED',
    }))
    const serialized = JSON.stringify(messages)
    expect(serialized).not.toContain('workflow_state')
    expect(serialized).not.toContain('workflow_transition')
    expect(serialized).not.toContain('pendingConfirmation')
    expect(serialized).not.toContain('activePhaseId')
  })

  it.each(['blocked', 'active'] as const)('retries a current phase without reviving a stale next-phase confirmation (previous=%s)', async previousRunStatus => {
    spyOn(SettingsService.prototype, 'getUserSettings').mockResolvedValue({ model: 'main-session-sonnet' })
    spyOn(ProviderService.prototype, 'listProviders').mockResolvedValue({ providers: [], activeId: null })
    const sessionId = `workflow-retry-blocked-current-phase-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const blockedReason = 'Finish the required B4 verification before advancing.'
    const state = makePendingWorkflowState(sessionId)
    state.status = 'failed'
    state.workflowStatus = 'failed'
    state.runStatus = previousRunStatus
    state.blockedReason = blockedReason
    state.phases[0] = {
      ...state.phases[0],
      status: 'failed',
      blockedReason,
    }

    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    spyOn(conversationService, 'stopSessionAndWait').mockResolvedValue()
    spyOn(conversationService, 'startSession').mockResolvedValue()
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    await stateService.writeState(sessionId, state)

    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition',
      phaseId: 'requirements-clarification',
      action: 'retry',
      stateVersion: state.stateVersion,
      transitionId: 'retry-blocked-current-phase',
    }))

    await waitForCondition(() => sendMessage.mock.calls.some(([receivedSessionId, prompt]) => (
      receivedSessionId === sessionId
      && typeof prompt === 'string'
      && prompt.includes('retried current workflow phase: requirements-clarification')
    )))

    const persisted = await stateService.readState(sessionId)
    expect(persisted.state).toMatchObject({
      workflowStatus: 'running',
      runStatus: 'active',
      activePhaseId: 'requirements-clarification',
      pendingConfirmation: null,
    })
    expect(persisted.state?.phases[0]).toMatchObject({
      id: 'requirements-clarification',
      status: 'running',
    })
    expect(persisted.state?.phases[0]?.blockedReason).toBeUndefined()
    expect(persisted.state?.blockedReason).toBeUndefined()
    expect(persisted.state?.transitionHistory.at(-1)).toMatchObject({
      action: 'retry',
      result: previousRunStatus === 'blocked' ? 'accepted' : 'superseded',
      fromPhaseId: 'requirements-clarification',
      toPhaseId: 'requirements-clarification',
    })
    expect(sendMessage).toHaveBeenCalledWith(
      sessionId,
      expect.stringContaining('Repair the recorded blocker before attempting any next-phase completion.'),
    )
  })

  it.each([false, true])('sends desktop-consumable workflow summaries after websocket phase transitions (reconnect=%s)', async (reconnect) => {
    const sessionId = `workflow-confirm-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const stateService = new WorkflowSessionStateService()
    const appendSessionMetadata = spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
    spyOn(sessionService, 'getSessionWorkDir').mockResolvedValue(process.cwd())
    // Confirming this transition schedules workflow_auto_continue; keep this state-summary test isolated from the real CLI.
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    spyOn(conversationService, 'startSession').mockResolvedValue()
    spyOn(conversationService, 'stopSessionAndWait').mockResolvedValue()
    spyOn(conversationService, 'hasSession').mockReturnValue(true)
    spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(process.cwd())
    spyOn(conversationService, 'onOutput').mockImplementation(() => {})
    spyOn(conversationService, 'clearOutputCallbacks').mockImplementation(() => {})
    await stateService.writeState(sessionId, makeWorkflowState(sessionId))

    // A reconnect adds an independent initial snapshot; it is not a phase transition.
    if (reconnect) handleWebSocket.open(makeClientSocket(sessionId))
    handleWebSocket.open(ws)
    handleWebSocket.message(ws, JSON.stringify({ type: 'set_runtime_config', providerId: null, modelId: 'fixture-main-model' }))
    if (reconnect) {
      await waitForCondition(() => parseSentMessages(ws).some(message => message.type === 'system_notification'
        && message.subtype === 'workflow_state' && (message.data as Record<string, unknown>)?.stateVersion === 1))
      expect(parseSentMessages(ws).some(message => message.subtype === 'workflow_state'
        && (message.data as Record<string, unknown>)?.stateVersion === 1)).toBe(true)
    }
    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition',
      phaseId: 'requirements-clarification',
      action: 'ready',
      stateVersion: 1,
      transitionId: 'submit-ready',
      handoff: { summary: 'Requirements confirmed.', artifacts: [], next: 'Technical design.' },
      rationale: 'The requirements are verified.',
      evidence: [{ kind: 'test', ref: 'fixture://requirements', label: 'Requirements verification' }],
    }))
    await waitForCondition(() => parseSentMessages(ws).some((message) =>
      message.type === 'system_notification'
      && message.subtype === 'workflow_state'
      && (message.data as Record<string, unknown>)?.pendingConfirmationId === 'submit-ready'
    ))
    const pendingWorkflowState = parseSentMessages(ws).find((message) =>
      message.type === 'system_notification'
      && message.subtype === 'workflow_state'
      && (message.data as Record<string, unknown>)?.pendingConfirmationId === 'submit-ready'
    )
    const pendingWorkflow = pendingWorkflowState?.data as {
      pendingConfirmationId?: string
      stateVersion?: number
    } | undefined
    expect(pendingWorkflow?.pendingConfirmationId).toBeTruthy()
    expect(pendingWorkflow?.stateVersion).toBeTypeOf('number')
    const pendingState = (await stateService.readState(sessionId)).state!
    expect(pendingState.transitionHistory.filter(record => record.transitionId === 'submit-ready')).toEqual([expect.objectContaining({
      action: 'confirmation-requested', result: 'accepted', stateVersion: pendingWorkflow?.stateVersion,
      fromPhaseId: 'requirements-clarification', toPhaseId: 'technical-design',
    })])

    handleWebSocket.message(ws, JSON.stringify({
      type: 'workflow_transition',
      phaseId: 'requirements-clarification',
      action: 'confirm',
      confirmationId: pendingWorkflow?.pendingConfirmationId,
      stateVersion: pendingWorkflow?.stateVersion,
      transitionId: 'confirm-ready',
    }))
    // Confirm also starts the next phase asynchronously and sends its own summary.
    await waitForCondition(() => sendMessage.mock.calls.some(([id]) => id === sessionId))
    expect(sendMessage.mock.calls.filter(([id]) => id === sessionId)).toHaveLength(1)
    const workflowStates = parseSentMessages(ws).filter((message) =>
      message.type === 'system_notification'
      && message.subtype === 'workflow_state'
    )

    const currentState = (await stateService.readState(sessionId)).state!
    const confirmedTransitions = currentState.transitionHistory.filter(record => record.transitionId === 'confirm-ready')
    expect(confirmedTransitions).toEqual([expect.objectContaining({
      action: 'confirmed', result: 'accepted',
      fromPhaseId: 'requirements-clarification', toPhaseId: 'technical-design',
    })])
    const confirmedVersion = confirmedTransitions[0]!.stateVersion
    const readySummary = workflowStates.find(message => (message.data as Record<string, unknown>)?.stateVersion === pendingWorkflow?.stateVersion)
    const confirmedSummary = workflowStates.find(message => (message.data as Record<string, unknown>)?.stateVersion === confirmedVersion)
    const startedSummary = workflowStates.find(message => (message.data as Record<string, unknown>)?.stateVersion === currentState.stateVersion)
    expect(readySummary).toMatchObject({
      data: {
        mode: 'workflow',
        templateId: 'requirements-to-implementation',
        status: 'pending-confirmation',
        activePhaseId: 'requirements-clarification',
        activePhaseIndex: 0,
        pendingConfirmation: true,
        statePointer: {
          kind: 'workflow-state',
          sessionId,
        },
      },
    })
    for (const message of workflowStates) {
      expect(message.data).not.toHaveProperty('phases')
      expect(message.data).toMatchObject({ statePointer: { kind: 'workflow-state', sessionId } })
    }
    expect(confirmedVersion).toBeGreaterThan(pendingWorkflow!.stateVersion!)
    expect(confirmedSummary).toMatchObject({
      data: {
        mode: 'workflow',
        status: 'running',
        activePhaseId: 'technical-design',
        activePhaseIndex: 1,
        pendingConfirmation: false,
        transitionAuthority: 'user-confirmation',
      },
    })
    expect(currentState.stateVersion).toBeGreaterThan(confirmedVersion!)
    expect(startedSummary).toMatchObject({ data: {
      mode: 'workflow', status: 'running', activePhaseId: 'technical-design', activePhaseIndex: 1,
      pendingConfirmation: false, completion: { workStatus: 'in-progress' },
    } })
    expect(appendSessionMetadata).toHaveBeenLastCalledWith(sessionId, expect.objectContaining({
      workDir: process.cwd(),
      workflow: expect.objectContaining({
        mode: 'workflow',
        status: 'running',
        activePhaseId: 'technical-design',
        transitionAuthority: 'user-confirmation',
      }),
    }))
  })
})


describe('strict UIUX real image delivery gate', () => {
  function makeStrictImageSession(sessionId: string) {
    return {
      proc: { kill() {}, exited: Promise.resolve(0) },
      outputCallbacks: [] as Array<(msg: any) => void>,
      workDir: process.cwd(),
      permissionMode: 'default',
      sdkToken: 'sdk-token',
      sdkSocket: null,
      pendingOutbound: [],
      startupPending: false,
      startupExitCode: null,
      stdoutLines: [],
      stderrLines: [],
      outputDrain: Promise.resolve(),
      sdkMessages: [],
      initMessage: null,
      pendingPermissionRequests: new Map(),
    }
  }

  function configureStrictImageExpert(sessionId: string, imageOnly = false) {
    const strictVisualExpert: any = makeExpertRuntimeMetadata('active')
    strictVisualExpert.expertId = 'uiux-design-system-expert'
    strictVisualExpert.runtimeBinding.expertId = 'uiux-design-system-expert'
    if (imageOnly) {
      strictVisualExpert.packId = 'uiux-design-system-expert'
      strictVisualExpert.runtimeBinding.packId = 'uiux-design-system-expert'
      strictVisualExpert.runtimeBinding.outputProtocol = { path: 'output-protocol.json', content: JSON.stringify({ deliveryMode: 'generated-image-only' }) }
    }
    strictVisualExpert.runtimeBinding.runtimePolicy = {
      mode: 'strict-visual-workflow',
      allowedToolNames: ['AskUserQuestion', 'Read', 'image_generation'],
      requiredSkillIds: ['taste-redesign', 'impeccable-visual-refinement', 'ui-craft-critique', 'ui-craft-finalize', 'source-fidelity-final-pass'],
    }
    ;(conversationService as any).sessions.get(sessionId).expertRuntimeBindingKey = getExpertProcessBindingKey(strictVisualExpert)
    return spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({
      id: sessionId,
      workDir: process.cwd(),
      expert: strictVisualExpert,
    }))
  }

  it.each(['html', 'failure', 'plain-completion'])('UIUX image-only routes %s to image handling, never browser-render recovery', async (scenario) => {
    const sessionId = 'uiux-only-' + crypto.randomUUID()
    const ws = makeClientSocket(sessionId)
    const session = makeStrictImageSession(sessionId)
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    configureStrictImageExpert(sessionId, true)
    try {
      handleWebSocket.open(ws)
      handleWebSocket.message(ws, JSON.stringify({ type: 'user_message', content: 'Create and deliver a final PNG visual redesign.' }))
      await waitForCondition(() => session.outputCallbacks.length === 1)
      await waitForCondition(() => sendMessage.mock.calls.some(([, text]) => text === 'Create and deliver a final PNG visual redesign.'))
      sendMessage.mockClear()
      const emit = session.outputCallbacks[0]!
      const use = (id: string, name: string, input: unknown) => emit({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } })
      if (scenario === 'html') {
        use('bad-html', 'Write', { file_path: 'C:/tmp/uiux.html', content: '<!doctype html><html><body>page</body></html>' })
        emit({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'bad-html', content: 'written' }] } })
      }
      if (scenario === 'failure') {
        use('failed-generate', 'image_generation', { operation: 'generate', prompt: 'A specific design' })
        emit({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'failed-generate', content: 'Image generation status: failed. Provider unavailable.' }] } })
      }
      emit({ type: 'assistant', message: { content: [{ type: 'text', text: '已处理。' }] } })
      emit({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })
      await waitForCondition(() => sendMessage.mock.calls.length > 0)
      const recovery = String(sendMessage.mock.calls.at(-1)?.[1])
      expect(recovery).toContain('UIUX_GENERATED_IMAGE_ONLY')
      expect(recovery).not.toContain('image_generation_fallback')
      expect(recovery).not.toContain('1440x1000')
      expect(recovery).toContain(scenario === 'failure' ? 'do not automatically retry' : 'operation="generate"')
    } finally { conversationService.stopSession(sessionId) }
  })

  it.each(['unread', 'failed', 'previous-turn', 'already-read'])('UIUX image-only recovers the exact latest WebP: %s', async (scenario) => {
    const sessionId = 'uiux-latest-preview-' + crypto.randomUUID()
    const ws = makeClientSocket(sessionId)
    const session = makeStrictImageSession(sessionId)
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    const sessionSpy = configureStrictImageExpert(sessionId, true)
    const storedSession = await sessionService.getSession(sessionId)
    const persisted: any[] = []
    const previewFailed = scenario === 'failed' || scenario === 'previous-turn'
    try {
      handleWebSocket.open(ws)
      handleWebSocket.message(ws, JSON.stringify({ type: 'user_message', content: 'Create and deliver a final PNG visual redesign.' }))
      await waitForCondition(() => session.outputCallbacks.length === 1)
      await waitForCondition(() => sendMessage.mock.calls.some(([, text]) => text === 'Create and deliver a final PNG visual redesign.'))
      sendMessage.mockClear()
      const emit = session.outputCallbacks[0]!
      const record = (role: 'assistant' | 'user', block: any) => {
        if (scenario === 'previous-turn') persisted.push({ id: crypto.randomUUID(), type: block.type, content: block, timestamp: new Date().toISOString() })
        else emit({ type: role, message: { content: [block] } })
      }
      const use = (id: string, name: string, input: unknown) => record('assistant', { type: 'tool_use', id, name, input })
      const result = (id: string, content: unknown, is_error = false) => record('user', { type: 'tool_result', tool_use_id: id, content, is_error })
      use('first', 'image_generation', { operation: 'generate' })
      result('first', 'Image generation status: generated.\nImage: C:/tmp/old.png')
      use('latest', 'image_generation', { operation: 'generate' })
      result('latest', 'Image generation status: generated.\nImage: C:/tmp/latest.webp')
      if (previewFailed) {
        use('latest-read', 'Read', { file_path: 'C:/tmp/latest.webp' })
        result('latest-read', 'IMAGE_PROCESSOR_UNAVAILABLE: failed to create bounded preview', true)
      }
      if (scenario === 'previous-turn') sessionSpy.mockResolvedValue({ ...storedSession!, messages: persisted })
      if (scenario === 'already-read') {
        use('read-success', 'Read', { file_path: 'C:/tmp/latest.webp' })
        result('read-success', [{ type: 'image', source: { type: 'base64', media_type: 'image/webp', data: 'dGVzdA==' } }])
      }
      emit({ type: 'assistant', message: { content: [{ type: 'text', text: '图片已生成，尚未完成像素复审。' }] } })
      emit({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })
      await waitForCondition(() => sendMessage.mock.calls.length > 0)
      const recovery = String(sendMessage.mock.calls.at(-1)?.[1])
      expect(recovery).toContain('C:/tmp/latest.webp')
      expect(recovery).not.toContain('C:/tmp/old.png')
      expect(recovery).toContain('Do not regenerate')
      if (scenario === 'already-read') expect(recovery).toContain('Reuse those pixels')
      if (previewFailed) {
        expect(recovery).toContain('AskUserQuestion')
        expect(recovery).toContain('repair_preview_then_read')
        expect(recovery).not.toContain('configure-then-retry')
      }
    } finally { conversationService.stopSession(sessionId) }
  })

  it('recovers a final visual request that skips real image generation instead of accepting HTML-like delivery prose', async () => {
    const sessionId = `strict-uiux-image-required-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = makeStrictImageSession(sessionId)
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    configureStrictImageExpert(sessionId)

    try {
      handleWebSocket.open(ws)
      handleWebSocket.message(ws, JSON.stringify({
        type: 'user_message',
        content: 'Create and deliver a final PNG visual redesign.',
      }))
      await waitForCondition(() => session.outputCallbacks.length === 1)
      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
        calledSessionId === sessionId && content === 'Create and deliver a final PNG visual redesign.',
      ))
      const callback = session.outputCallbacks[0]!
      callback({ type: 'assistant', message: { content: [{ type: 'text', text: 'Final visual delivered.' }] } })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })
      await waitForCondition(() => sendMessage.mock.calls.some(([calledSessionId, content]) =>
        calledSessionId === sessionId
        && typeof content === 'string'
        && content.includes('<strict-visual-image-generation-recovery>'),
      ))
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'status', state: 'thinking', verb: 'Generating the required real image',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it('recovers a real image delivery when the final generated image was not Read as bounded visual input', async () => {
    const sessionId = `strict-uiux-image-unreviewed-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = makeStrictImageSession(sessionId)
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    configureStrictImageExpert(sessionId)

    try {
      handleWebSocket.open(ws)
      handleWebSocket.message(ws, JSON.stringify({
        type: 'user_message',
        content: 'Create and deliver a final PNG visual redesign.',
      }))
      await waitForCondition(() => session.outputCallbacks.length === 1)
      const callback = session.outputCallbacks[0]!
      sendMessage.mockClear()
      callback({ type: 'assistant', message: { content: [{
        type: 'tool_use', id: 'generate-real-image', name: 'image_generation', input: { operation: 'generate', prompt: 'A source-faithful polished membership page visual' },
      }] } })
      callback({ type: 'user', message: { content: [{
        type: 'tool_result', tool_use_id: 'generate-real-image', is_error: false, content: [{
          type: 'text', text: 'Image generation status: generated.\nImage: C:/tmp/generated-membership.png',
        }],
      }] } })
      callback({ type: 'assistant', message: { content: [{
        type: 'text',
        text: '<generated-image-review-receipt>taste-redesign; impeccable-visual-refinement; ui-craft-critique; ui-craft-finalize; source-fidelity-final-pass. visual-register: focused editorial conversion hierarchy. removed: a generic gradient hero. source-fidelity: source labels were checked; duplicate scan: none. image_generation produced the final generated image.</generated-image-review-receipt> Final image delivered.',
      }] } })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.some(([, content]) =>
        typeof content === 'string' && content.includes('<strict-visual-image-generation-review-recovery>'),
      ))
      expect(sendMessage.mock.calls.some(([, content]) =>
        typeof content === 'string' && content.includes('Immediately call Read exactly once on the returned Image path'),
      )).toBe(true)
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it.each([{ imageOnly: false, structured: false, verdict: 'PASS' }, { imageOnly: true, structured: true, verdict: 'PASS' }, { imageOnly: true, structured: true, verdict: 'NEEDS_WORK' }, { imageOnly: true, structured: false, verdict: 'PASS' }, { imageOnly: true, structured: true, verdict: 'PASS', premature: true }, { imageOnly: true, structured: true, verdict: 'PASS', wrongRead: true }])('validates structured UIUX image review while preserving legacy review (%j)', async ({ imageOnly, structured, verdict, premature = false, wrongRead = false }) => {
    const sessionId = `strict-uiux-image-reviewed-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = makeStrictImageSession(sessionId)
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    configureStrictImageExpert(sessionId, imageOnly)

    try {
      handleWebSocket.open(ws)
      handleWebSocket.message(ws, JSON.stringify({
        type: 'user_message',
        content: 'Create and deliver a final PNG visual redesign.',
      }))
      await waitForCondition(() => session.outputCallbacks.length === 1)
      const callback = session.outputCallbacks[0]!
      sendMessage.mockClear()
      callback({ type: 'assistant', message: { content: [{
        type: 'tool_use', id: 'generate-real-image', name: 'image_generation', input: { operation: 'generate', prompt: 'A source-faithful polished membership page visual' },
      }] } })
      callback({ type: 'user', message: { content: [{
        type: 'tool_result', tool_use_id: 'generate-real-image', is_error: false, content: [{
          type: 'text', text: 'Image generation status: generated.\nImage: C:/tmp/generated-membership.png',
        }],
      }] } })
      const reviewText = structured ? '<generated-image-review-receipt>' + JSON.stringify({ ...uiuxImageReviewFixture, status: verdict, remainingIssues: verdict === 'NEEDS_WORK' ? ['The small footer text remains unclear in this image'] : [] }) + '</generated-image-review-receipt>' : '<generated-image-review-receipt>taste-redesign; impeccable-visual-refinement; ui-craft-critique; ui-craft-finalize; source-fidelity-final-pass. visual-register: focused hierarchy. removed: gradient hero. source-fidelity: checked. duplicate scan: none. image_generation.</generated-image-review-receipt>'
      if (premature) callback({ type: 'assistant', message: { content: [{ type: 'text', text: reviewText }] } })
      callback({ type: 'assistant', message: { content: [{
        type: 'tool_use', id: 'review-generated-image', name: 'Read', input: { file_path: 'C:/tmp/generated-membership.png' + (wrongRead ? '.old' : '') },
      }] } })
      callback({ type: 'user', message: { content: [{
        type: 'tool_result', tool_use_id: 'review-generated-image', is_error: false, content: [{
          type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'dGVzdA==' },
        }],
      }] } })
      callback({ type: 'assistant', message: { content: [{
        type: 'text',
        text: premature ? 'Final image delivered.' : reviewText,
      }] } })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      if (imageOnly && (!structured || premature || wrongRead)) await waitForCondition(() => sendMessage.mock.calls.some(([, content]) => typeof content === 'string' && content.includes('<strict-visual-image-generation-review-recovery>')))
      else await waitForCondition(() => parseSentMessages(ws).some((message) => message.type === 'message_complete'))
      expect(sendMessage.mock.calls.some(([, content]) => typeof content === 'string' && content.includes('<strict-visual-image-generation-review-recovery>'))).toBe(imageOnly && (!structured || premature || wrongRead))
      if (!imageOnly || (structured && !premature && !wrongRead)) expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({ type: 'message_complete' }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })
  it('requires a bounded visual preview for the latest generated revision, not a prior image', async () => {
    const sessionId = `strict-uiux-image-latest-preview-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = makeStrictImageSession(sessionId)
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    configureStrictImageExpert(sessionId)

    try {
      handleWebSocket.open(ws)
      handleWebSocket.message(ws, JSON.stringify({
        type: 'user_message',
        content: 'Create and deliver a final PNG visual redesign.',
      }))
      await waitForCondition(() => session.outputCallbacks.length === 1)
      const callback = session.outputCallbacks[0]!
      sendMessage.mockClear()
      callback({ type: 'assistant', message: { content: [{
        type: 'tool_use', id: 'generate-first-image', name: 'image_generation', input: { operation: 'generate', prompt: 'first visual' },
      }] } })
      callback({ type: 'user', message: { content: [{
        type: 'tool_result', tool_use_id: 'generate-first-image', is_error: false, content: [{
          type: 'text', text: 'Image generation status: generated.\nImage: C:/tmp/first.png',
        }],
      }] } })
      callback({ type: 'assistant', message: { content: [{
        type: 'tool_use', id: 'read-first-image', name: 'Read', input: { file_path: 'C:/tmp/first.png' },
      }] } })
      callback({ type: 'user', message: { content: [{
        type: 'tool_result', tool_use_id: 'read-first-image', is_error: false, content: [{
          type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'dGVzdA==' },
        }],
      }] } })
      callback({ type: 'assistant', message: { content: [{
        type: 'tool_use', id: 'generate-final-image', name: 'image_generation', input: { operation: 'generate', prompt: 'revised final visual' },
      }] } })
      callback({ type: 'user', message: { content: [{
        type: 'tool_result', tool_use_id: 'generate-final-image', is_error: false, content: [{
          type: 'text', text: 'Image generation status: generated.\nImage: C:/tmp/final.png',
        }],
      }] } })
      callback({ type: 'assistant', message: { content: [{
        type: 'text',
        text: '<generated-image-review-receipt>taste-redesign; impeccable-visual-refinement; ui-craft-critique; ui-craft-finalize; source-fidelity-final-pass. visual-register: focused editorial conversion hierarchy. removed: a generic gradient hero. source-fidelity: source labels were checked; duplicate scan: none. image_generation produced the final generated image.</generated-image-review-receipt> Final image delivered.',
      }] } })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.some(([, content]) =>
        typeof content === 'string' && content.includes('<strict-visual-image-generation-review-recovery>'),
      ))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })

  it.each([false, true])('settles an exhausted generated-image review recovery without a red protocol error (imageOnly=%s)', async (imageOnly) => {
    const sessionId = `strict-uiux-image-review-settles-${crypto.randomUUID()}`
    const ws = makeClientSocket(sessionId)
    const session = makeStrictImageSession(sessionId)
    ;(conversationService as any).sessions.set(sessionId, session)
    const sendMessage = spyOn(conversationService, 'sendMessage').mockReturnValue(true)
    configureStrictImageExpert(sessionId, imageOnly)

    try {
      handleWebSocket.open(ws)
      handleWebSocket.message(ws, JSON.stringify({
        type: 'user_message',
        content: 'Create and deliver a final PNG visual redesign.',
      }))
      await waitForCondition(() => session.outputCallbacks.length === 1)
      const callback = session.outputCallbacks[0]!
      sendMessage.mockClear()

      callback({ type: 'assistant', message: { content: [{
        type: 'tool_use', id: 'generate-real-image', name: 'image_generation', input: { operation: 'generate', prompt: 'source-faithful visual' },
      }] } })
      callback({ type: 'user', message: { content: [{
        type: 'tool_result', tool_use_id: 'generate-real-image', is_error: false, content: [{
          type: 'text', text: 'Image generation status: generated.\nImage: C:/tmp/generated-membership.png',
        }],
      }] } })
      callback({ type: 'assistant', message: { content: [{
        type: 'text', text: 'The image was generated, but the visual preview is unavailable.',
      }] } })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => sendMessage.mock.calls.some(([, content]) =>
        typeof content === 'string' && content.includes('<strict-visual-image-generation-review-recovery>'),
      ))

      callback({ type: 'assistant', message: { content: [{
        type: 'text', text: 'I still cannot complete the pixel review for the generated image.',
      }] } })
      callback({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 1 } })

      await waitForCondition(() => parseSentMessages(ws).some((message) =>
        message.type === 'system_notification' && message.subtype === 'strict_visual_incomplete',
      ))

      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({
        type: 'system_notification',
        subtype: 'strict_visual_incomplete',
        data: { code: 'STRICT_VISUAL_IMAGE_GENERATION_REVIEW_REQUIRED' },
      }))
      if (imageOnly) expect(JSON.stringify(parseSentMessages(ws))).toContain('不要因此重新生成或修改生图配置')
      expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({ type: 'status', state: 'idle' }))
      expect(parseSentMessages(ws)).not.toContainEqual(expect.objectContaining({
        type: 'error',
        code: 'STRICT_VISUAL_IMAGE_GENERATION_REVIEW_REQUIRED',
      }))
    } finally {
      conversationService.stopSession(sessionId)
    }
  })


})


it('required-route recovery explicitly requests targeted evidence instead of another source-library batch', () => {
  const instruction = buildIncompleteRequiredRouteRecoveryInstruction({
    kind: 'recover-incomplete-required-routes', recoveries: [],
  })
  expect(instruction).toContain('research_task_kind: "targeted-evidence"')
  expect(instruction).toContain('ordinary planned platform work')
  expect(instruction).toContain('checkpoint saves do not end remaining assigned tasks')
  expect(instruction).not.toContain('inject the correct source package')
})

it.each([false, true])('binds adaptive Expert scope to the actual issued permission card and actual user answer (restored=%s)', async (restored) => {
  const { assessResearchIntake, issueResearchIntakeQuestion } = await import('../services/expertResearchIntakeService.js')
  const sessionId = crypto.randomUUID()
  const ws = makeClientSocket(sessionId)
  const expert: any = makeExpertRuntimeMetadata('active')
  expert.expertId = expert.runtimeBinding.expertId = 'commercialization-research-report'
  expert.runtimeBinding.promptSnapshot = '当前默认规则：面向教育个人用户；平台保持开放假设。'
  expert.researchIntake = assessResearchIntake(undefined, { dimensions: [
    { id: 'coreTask', provenance: 'unknown', materialImpact: '决定竞品集合', userOwnedReason: '用户尚未决定产品任务' },
    { id: 'audience', provenance: 'known-business-default', evidence: { messageId: 'active-business-rules', quote: '面向教育个人用户' } },
    { id: 'deliveryBoundary', provenance: 'known-business-default', evidence: { messageId: 'active-business-rules', quote: '平台保持开放假设' } },
  ] }, [], undefined, expert.runtimeBinding.promptSnapshot)
  if (restored) expert.researchIntake = JSON.parse(JSON.stringify(issueResearchIntakeQuestion(expert.researchIntake, 'scope-card', 'scope-tool', { questions: [{ id: 'coreTask', prompt: '最先帮用户完成什么？', choices: [{ id: 'writing', label: '写作' }, { id: 'delegate', label: '先探索，你来决定' }] }] })))
  const session = {
    proc: { kill() {}, exited: Promise.resolve(0) }, outputCallbacks: [] as Array<(msg: any) => void>,
    workDir: process.cwd(), permissionMode: 'default', sdkToken: 'sdk-token', sdkSocket: null,
    pendingOutbound: [], startupPending: false, startupExitCode: null, stdoutLines: [], stderrLines: [],
    outputDrain: Promise.resolve(), sdkMessages: [], initMessage: null, pendingPermissionRequests: new Map(),
    expertRuntimeBindingKey: getExpertProcessBindingKey(expert),
  }
  ;(conversationService as any).sessions.set(sessionId, session)
  spyOn(sessionService, 'getSession').mockImplementation(async () => ({ id: sessionId, workDir: process.cwd(), expert } as any))
  spyOn(sessionService, 'appendSessionMetadata').mockImplementation(async (_id, metadata) => { if (metadata.expert) Object.assign(expert, metadata.expert) })
  spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
  spyOn(expertRuntimeSessionStore, 'save').mockResolvedValue()
  const respond = spyOn(conversationService, 'respondToPermission').mockReturnValue(true)
  try {
    handleWebSocket.open(ws)
    if (!restored) session.outputCallbacks[0]!({ type: 'control_request', request_id: 'scope-card', request: {
      subtype: 'can_use_tool', tool_name: 'AskUserQuestion', tool_use_id: 'scope-tool', input: {
        questions: [{ id: 'coreTask', prompt: '最先帮用户完成什么？', choices: [{ id: 'writing', label: '写作' }, { id: 'delegate', label: '先探索，你来决定' }] }],
      },
    } })
    await waitForCondition(() => parseSentMessages(ws).some(m => m.type === 'permission_request' && m.requestId === 'scope-card'))
    expect(expert.researchIntake.pending.requestId).toBe('scope-card')
    const shown = parseSentMessages(ws).find(m => m.type === 'permission_request' && m.requestId === 'scope-card')
    expect((shown as any).input.questions[0].id).toBe('expert-intake:coreTask')
    handleWebSocket.message(ws, JSON.stringify({ type: 'permission_response', requestId: 'scope-card', allowed: true, updatedInput: {
      metadata: { expert_research_delivery: { question_id: 'scope-clarification-001' } }, questions: [{ id: 'forged', prompt: 'ignored replacement' }], answers: { 'expert-intake:coreTask': restored ? '先探索，你来决定' : '帮助学生复习' },
      ...(restored ? { answerChoiceIds: { 'expert-intake:coreTask': ['delegate'] } } : {}),
    } }))
    await waitForCondition(() => expert.researchIntake.status === (restored ? 'delegated' : 'clear'))
    expect(expert.researchIntake.dimensions[0].value).toBe(restored ? '先探索，你来决定' : '帮助学生复习')
    expect(expert.researchIntake.receipts[0]).toMatchObject({ requestId: 'scope-card', toolUseId: 'scope-tool' })
    await waitForCondition(() => respond.mock.calls.some(call => call[1] === 'scope-card'))
    const response = respond.mock.calls.find(call => call[1] === 'scope-card')![4] as any
    expect(response.questions[0].id).toBe('expert-intake:coreTask')
    expect(response.answers['expert-intake:coreTask']).toBe(restored ? '先探索，你来决定' : '帮助学生复习')
    expect(response.metadata).toBeUndefined()
    const { syncExpertResearchDeliveryDecision } = await import('../../services/tools/expertResearchDeliveryRuntime.js')
    await syncExpertResearchDeliveryDecision(response, { env: {}, fetch: globalThis.fetch })
    spyOn(sessionService, 'getSessionMessages').mockResolvedValue([{ id: 'assistant-1', content: [{ type: 'tool_use', name: 'AskUserQuestion', id: 'scope-tool', input: { questions: [{ id: 'coreTask', prompt: '最先帮用户完成什么？' }] } }] }] as any)
    session.outputCallbacks[0]!({ type: 'control_request', request_id: 'repeat-scope-card', request: {
      subtype: 'can_use_tool', tool_name: 'AskUserQuestion', tool_use_id: 'repeat-tool', input: {
        questions: [{ id: 'scope-object', prompt: '最先帮用户完成什么？', choices: [{ id: 'writing', label: '写作' }, { id: 'delegate', label: '先探索，你来决定' }] }],
        metadata: { expert_research_delivery: { question_id: 'wrong' } },
      },
    } })
    await waitForCondition(() => respond.mock.calls.some(call => call[1] === 'repeat-scope-card'))
    const reused = respond.mock.calls.find(call => call[1] === 'repeat-scope-card')![4] as any
    expect(reused.answers['scope-object']).toBe(restored ? '先探索，你来决定' : '帮助学生复习')
    expect(reused.metadata).toBeUndefined()
    expect(parseSentMessages(ws).some(m => m.type === 'permission_request' && m.requestId === 'repeat-scope-card')).toBe(false)
    expect(expert.researchIntake.receipts).toHaveLength(1)

  } finally { handleWebSocket.close(ws, 1000, 'test complete'); mock.restore(); (conversationService as any).sessions.delete(sessionId) }
})

it('restarts a missing CLI for an answered persisted intake card and forwards only internal continuation', async () => {
  const intake = await import('../services/expertResearchIntakeService.js')
  const sessionId = crypto.randomUUID()
  const ws = makeClientSocket(sessionId)
  const pending = { requestId: 'late-intake-card', toolUseId: 'late-tool', revision: 1, card: { questions: [{ id: 'expert-intake:coreTask', prompt: 'Which task?', choices: [{ id: 'notes', label: 'Review notes' }, { id: 'delegate', label: 'Explore' }] }] } }
  spyOn(intake, 'getPendingExpertIntakeQuestion').mockResolvedValue(pending)
  const recordAnswer = spyOn(intake, 'recordExpertIntakeAnswer').mockResolvedValue(undefined)
  spyOn(conversationService, 'respondToPermission').mockReturnValue(false)
  let running = false
  spyOn(conversationService, 'hasSession').mockImplementation(id => id === sessionId && running)
  const start = spyOn(conversationService, 'startSession').mockImplementation(async id => {
    if (id === sessionId) running = true
  })
  const internal = spyOn(conversationService, 'sendInternalMessage').mockReturnValue(true)
  spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
  spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({ id: sessionId, workDir: isolatedConfigDir }))
  const updatedInput = { answers: { 'expert-intake:coreTask': 'Review notes' } }
  handleWebSocket.open(ws)
  try {
    handleWebSocket.message(ws, JSON.stringify({ type: 'permission_response', requestId: pending.requestId, allowed: true, updatedInput }))
    await waitForCondition(() => internal.mock.calls.some(([id]) => id === sessionId)
      && parseSentMessages(ws).some(message => message.type === 'permission_response_ack' && message.requestId === pending.requestId))
    expect(recordAnswer).toHaveBeenCalledWith(sessionId, pending.requestId, true, updatedInput)
    expect(start.mock.calls.filter(([id]) => id === sessionId)).toHaveLength(1)
    expect(internal).toHaveBeenCalledWith(sessionId, expect.stringContaining('do not ask answered decisions again'))
    expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({ type: 'permission_response_ack', requestId: pending.requestId, status: 'accepted' }))
  } finally { handleWebSocket.close(ws, 1000, 'test complete') }
})

it.each(['save', 'delivery'] as const)('rejects the answer receipt when %s fails and preserves recovery evidence', async failure => {
  const sessionId = crypto.randomUUID()
  const ws = makeClientSocket(sessionId)
  const store = new WorkflowSessionStateService()
  const state = makeWorkflowState(sessionId)
  bindAskUserQuestionFixture(state, 'recoverable-answer', 'framing')
  state.runStatus = 'waiting_for_user'
  await store.writeState(sessionId, state)
  spyOn(conversationService, 'hasSession').mockReturnValue(true)
  spyOn(conversationService, 'getSessionWorkDir').mockReturnValue(isolatedConfigDir)
  spyOn(conversationService, 'getPendingPermissionRequests').mockReturnValue([{ requestId: 'recoverable-answer', toolName: 'AskUserQuestion', input: { questions: [{ id: 'framing' }] } }])
  spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
  const deliver = spyOn(conversationService, 'respondToPermission').mockReturnValue(false)
  if (failure === 'save') spyOn(WorkflowSessionStateService.prototype, 'updateState').mockRejectedValue(new Error('fixture: disk unavailable'))
  handleWebSocket.open(ws)
  handleWebSocket.message(ws, JSON.stringify({ type: 'permission_response', requestId: 'recoverable-answer', allowed: true,
    updatedInput: { questions: [{ id: 'framing' }], answers: { framing: 'Yes' } } }))
  await waitForCondition(() => parseSentMessages(ws).some(m => m.type === 'permission_response_ack' && m.requestId === 'recoverable-answer'))
  expect(parseSentMessages(ws)).toContainEqual(expect.objectContaining({ type: 'permission_response_ack', requestId: 'recoverable-answer', status: 'rejected' }))
  const persisted = (await store.readState(sessionId)).state!
  const question = persisted.runtimeContract!.phaseStates[persisted.activePhaseId!]!.issues.find(issue => issue.questionRequestId === 'recoverable-answer')!
  if (failure === 'save') {
    expect(deliver).not.toHaveBeenCalled()
    expect(question.status).toBe('open')
    expect(persisted.runStatus).toBe('waiting_for_user')
  } else {
    expect(question.answer).toMatchObject({ framing: 'Yes' })
    expect(question.answerReceivedAt).toBeDefined()
    deliver.mockReturnValue(true)
    handleWebSocket.message(ws, JSON.stringify({ type: 'permission_response', requestId: 'recoverable-answer', allowed: true,
      updatedInput: { questions: [{ id: 'framing' }], answers: { framing: 'Changed by stale client' } } }))
    await waitForCondition(() => deliver.mock.calls.length === 2)
    expect(deliver.mock.calls[1]?.[4]).toMatchObject({ answers: { framing: 'Yes' } })
  }
  handleWebSocket.close(ws, 1000, 'test complete')
})

it.each(['active', 'paused'] as const)('reuses answered workflow calls without another card and preserves %s execution control', async runStatus => {
  const sessionId = crypto.randomUUID()
  const ws = makeClientSocket(sessionId)
  const store = new WorkflowSessionStateService()
  const state = makeFollowUpWorkflowStageOneState(sessionId, {
    templateId: 'efficient-constrained-dev-debug-workflow-v5', phaseId: 'requirements-clarification',
    toolPolicy: { allowedTools: ['AskUserQuestion', 'Read', 'workflow_artifact_write'] },
  })
  state.runStatus = 'active'
  await store.writeState(sessionId, state)
  const session = {
    proc: { kill() {}, exited: Promise.resolve(0) }, outputCallbacks: [] as Array<(msg: any) => void>,
    workDir: isolatedConfigDir, permissionMode: 'default', sdkToken: 'sdk-token', sdkSocket: null,
    pendingOutbound: [], startupPending: false, startupExitCode: null, stdoutLines: [], stderrLines: [],
    outputDrain: Promise.resolve(), sdkMessages: [], initMessage: null, pendingPermissionRequests: new Map(),
  }
  ;(conversationService as any).sessions.set(sessionId, session)
  spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
  const respond = spyOn(conversationService, 'respondToPermission').mockReturnValue(true)
  const question = { id: 'framing', prompt: 'Confirm the application framing?', header: 'Framing',
    choices: [{ label: 'Yes' }, { label: 'No' }], blocksCompletion: true,
    blockingReason: 'User owns the product decision.', answerImpact: 'Records the agreed application framing.' }
  const issue = (requestId: string, questions: Array<typeof question & { reask?: { issueId: string; reason: string } }> = [question]) => session.outputCallbacks[0]!({
    type: 'control_request', request_id: requestId, request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', tool_use_id: requestId, input: { questions } },
  })
  try {
    handleWebSocket.open(ws)
    await waitForCondition(() => session.outputCallbacks.length > 0)
    issue('first-call')
    await waitForCondition(() => parseSentMessages(ws).some(m => m.type === 'permission_request' && m.requestId === 'first-call'))
    issue('first-call')
    await waitForCondition(() => parseSentMessages(ws).filter(m => m.type === 'permission_request' && m.requestId === 'first-call').length === 2)
    expect(parseSentMessages(ws).filter(m => m.type === 'permission_request' && m.requestId === 'first-call')).toHaveLength(2)
    expect(respond.mock.calls.some(call => call[1] === 'first-call')).toBe(false)
    issue('first-call', [{ ...question, prompt: 'Changed content under the same request ID?' }])
    await waitForCondition(() => parseSentMessages(ws).some(m => m.type === 'error' && m.code === 'WORKFLOW_QUESTION_REQUEST_CONFLICT'))
    expect(respond.mock.calls.some(call => call[1] === 'first-call')).toBe(false)
    issue('open-duplicate')
    await waitForCondition(() => respond.mock.calls.some(call => call[1] === 'open-duplicate'))
    expect(parseSentMessages(ws).some(m => m.type === 'permission_request' && m.requestId === 'open-duplicate')).toBe(false)
    issue('mixed-open-duplicate', [question, { ...question, id: 'other', prompt: 'A separate decision?' }])
    await waitForCondition(() => respond.mock.calls.some(call => call[1] === 'mixed-open-duplicate'))
    expect(parseSentMessages(ws).some(m => m.type === 'permission_request' && m.requestId === 'mixed-open-duplicate')).toBe(false)
    if (runStatus === 'paused') await store.updateState(sessionId, current => ({ ...current, runStatus }))
    handleWebSocket.message(ws, JSON.stringify({ type: 'permission_response', requestId: 'first-call', allowed: true,
      updatedInput: { questions: [question], answers: { framing: 'Yes' } } }))
    await waitForCondition(() => parseSentMessages(ws).some(m => m.type === 'permission_response_ack' && m.requestId === 'first-call'))
    expect((await store.readState(sessionId)).state?.runStatus).toBe(runStatus)
    issue('answered-replay', [{ ...question, id: 'new-transport-question-id' }])
    await waitForCondition(() => respond.mock.calls.some(call => call[1] === 'answered-replay'))
    expect(respond.mock.calls.find(call => call[1] === 'answered-replay')?.[4]).toMatchObject({ answers: { 'new-transport-question-id': 'Yes' } })
    expect(parseSentMessages(ws).some(m => m.type === 'permission_request' && m.requestId === 'answered-replay')).toBe(false)
    const persisted = (await store.readState(sessionId)).state!
    expect(persisted.runStatus).toBe(runStatus)
    expect(persisted.runtimeContract?.phaseStates[persisted.activePhaseId!]?.issues).toHaveLength(1)
    if (runStatus === 'active') {
      issue('invalid-reask', [{ ...question, reask: { issueId: 'unknown-decision', reason: 'Unbound reask' } }])
      await waitForCondition(() => respond.mock.calls.some(call => call[1] === 'invalid-reask'))
      expect(respond.mock.calls.find(call => call[1] === 'invalid-reask')?.[2]).toBe(false)
      respond.mockImplementation((_session, requestId) => requestId !== 'offline-replay')
      issue('offline-replay')
      await waitForCondition(() => parseSentMessages(ws).some(m => m.type === 'error' && m.code === 'WORKFLOW_QUESTION_REPLAY_DELIVERY_FAILED'))
      expect((await store.readState(sessionId)).state?.runStatus).toBe('active')
      respond.mockReturnValue(true)
      await store.updateState(sessionId, current => ({ ...current, runStatus: 'waiting_for_user' }))
      issue('legacy-replayed')
      await waitForCondition(() => respond.mock.calls.some(call => call[1] === 'legacy-replayed'))
      expect((await store.readState(sessionId)).state?.runStatus).toBe('active')
      const other = { ...question, id: 'second-decision', prompt: 'Confirm a separate decision?' }
      session.pendingPermissionRequests.set('mixed-answered', { requestId: 'mixed-answered', toolName: 'AskUserQuestion', input: { questions: [question, other] } })
      issue('mixed-answered', [question, other])
      await waitForCondition(() => parseSentMessages(ws).some(m => m.type === 'permission_request' && m.requestId === 'mixed-answered'))
      const shown = parseSentMessages(ws).find(m => m.type === 'permission_request' && m.requestId === 'mixed-answered') as any
      expect(shown.input.questions.map((q: any) => q.id)).toEqual(['second-decision'])
      handleWebSocket.message(ws, JSON.stringify({ type: 'permission_response', requestId: 'mixed-answered', allowed: true,
        updatedInput: { questions: [other], answers: { 'second-decision': 'No' } } }))
      await waitForCondition(() => respond.mock.calls.some(call => call[1] === 'mixed-answered'))
      expect(respond.mock.calls.find(call => call[1] === 'mixed-answered')?.[4]).toMatchObject({ answers: { framing: 'Yes', 'second-decision': 'No' } })
      session.pendingPermissionRequests.delete('mixed-answered')
      const { developmentToolCallViolation } = await import('../services/developmentToolExecutionPolicy.js')
      expect(developmentToolCallViolation('Write', { file_path: '.workflow/proof.md', content: 'Agreed framing' }, persisted)).toBeNull()
      // Exercise the actual filesystem after the production execution guard.
      const proof = path.join(isolatedConfigDir, '.workflow', 'proof.md')
      await fs.mkdir(path.dirname(proof), { recursive: true })
      await fs.writeFile(proof, 'Agreed framing')
      expect(await fs.readFile(proof, 'utf8')).toBe('Agreed framing')
      const firstIssue = persisted.runtimeContract!.phaseStates[persisted.activePhaseId!]!.issues[0]!
      issue('user-requested-reask', [{ ...question, reask: { issueId: firstIssue.id, reason: 'User explicitly requested another choice.' } }])
      await waitForCondition(() => parseSentMessages(ws).some(m => m.type === 'permission_request' && m.requestId === 'user-requested-reask'))
      const reasked = (await store.readState(sessionId)).state!
      expect(reasked.runtimeContract!.phaseStates[reasked.activePhaseId!]!.issues).toHaveLength(3)
      expect(reasked.runtimeContract!.phaseStates[reasked.activePhaseId!]!.issues[0]!.answer).toMatchObject({ framing: 'Yes' })
      expect(reasked.runtimeContract!.phaseStates[reasked.activePhaseId!]!.issues[2]!.decisionRound).toBe(1)
    }
  } finally { handleWebSocket.close(ws, 1000, 'test complete'); (conversationService as any).sessions.delete(sessionId) }
})

it.each([false, true])('persists an upgraded Expert binding only with an owning workspace (workspace=%s)', async hasWorkspace => {
  const bindings = await import('../services/expertRuntimeBindingService.js')
  const sessionId = crypto.randomUUID()
  const ws = makeClientSocket(sessionId)
  const warn = spyOn(console, 'warn').mockImplementation(() => {})
  const expert = makeExpertRuntimeMetadata('active')
  const upgraded = { ...expert, updatedAt: '2026-11-10T10:00:00Z' }
  spyOn(bindings, 'upgradeUiuxImageOnlyRuntime').mockResolvedValue(upgraded)
  spyOn(conversationService, 'hasSession').mockReturnValue(false)
  const start = spyOn(conversationService, 'startSession').mockResolvedValue()
  const append = spyOn(sessionService, 'appendSessionMetadata').mockResolvedValue()
  const save = spyOn(expertRuntimeSessionStore, 'save').mockResolvedValue()
  spyOn(sessionService, 'getCustomTitle').mockResolvedValue(null)
  spyOn(sessionService, 'getSessionLaunchInfo').mockResolvedValue({ filePath: path.join(isolatedConfigDir, 'fixture.jsonl'), projectDir: isolatedConfigDir, workDir: isolatedConfigDir, transcriptMessageCount: 0, customTitle: null })
  spyOn(sessionService, 'getSession').mockResolvedValue(makeSessionDetailFixture({ id: sessionId, expert, workDir: hasWorkspace ? isolatedConfigDir : null, projectPath: '', projectRoot: null }))
  handleWebSocket.open(ws)
  try {
    handleWebSocket.message(ws, JSON.stringify({ type: 'prewarm_session' }))
    await waitForCondition(() => hasWorkspace ? start.mock.calls.length > 0 : warn.mock.calls.some(args => String(args[0]).includes('workspace is unavailable')))
    if (hasWorkspace) {
      expect(append).toHaveBeenCalledWith(sessionId, { workDir: isolatedConfigDir, expert: upgraded })
      expect(save).toHaveBeenCalledWith(sessionId, upgraded)
      expect(start).toHaveBeenCalledTimes(1)
    } else {
      expect(append).not.toHaveBeenCalled()
      expect(save).not.toHaveBeenCalled()
      expect(start).not.toHaveBeenCalled()
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('workspace is unavailable'))
    }
  } finally { handleWebSocket.close(ws, 1000, 'test complete') }
})
