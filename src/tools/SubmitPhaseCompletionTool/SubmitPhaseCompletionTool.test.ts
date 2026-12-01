import { callToolFixture } from '../toolFixtures.test.js'
import { getDefaultAppState } from '../../state/AppStateStore.js'
import { customToolSchemaFixture } from '../toolFixtures.test.js'
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test'
import type { Tool, ToolUseContext } from '../../Tool.js'
import { findToolByName, getEmptyToolPermissionContext } from '../../Tool.js'
import { assembleWorkflowToolPool, getAllBaseTools, getHeadlessToolPool } from "../../tools.js"
import { isDeferredTool } from "../ToolSearchTool/prompt.js"

import * as modelConfig from '../../utils/model/model.js'

beforeEach(() => {
  spyOn(modelConfig, 'getMainLoopModel').mockReturnValue('claude-sonnet-4')
})

const TOOL_NAME = 'submit_phase_completion'
const originalDesktopServerUrl = process.env.CC_JIANGXIA_DESKTOP_SERVER_URL
const originalWorkflowSessionId = process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID
const originalEmbeddedSearchTools = process.env.EMBEDDED_SEARCH_TOOLS
const originalClaudeCodeEntrypoint = process.env.CLAUDE_CODE_ENTRYPOINT

afterEach(() => {
  if (originalDesktopServerUrl === undefined) delete process.env.CC_JIANGXIA_DESKTOP_SERVER_URL
  else process.env.CC_JIANGXIA_DESKTOP_SERVER_URL = originalDesktopServerUrl

  if (originalWorkflowSessionId === undefined) delete process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID
  else process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID = originalWorkflowSessionId

  mock.restore()

  if (originalEmbeddedSearchTools === undefined) delete process.env.EMBEDDED_SEARCH_TOOLS
  else process.env.EMBEDDED_SEARCH_TOOLS = originalEmbeddedSearchTools

  if (originalClaudeCodeEntrypoint === undefined) delete process.env.CLAUDE_CODE_ENTRYPOINT
  else process.env.CLAUDE_CODE_ENTRYPOINT = originalClaudeCodeEntrypoint
})

async function loadTool(): Promise<typeof import('./SubmitPhaseCompletionTool.js')['SubmitPhaseCompletionTool']> {
  const mod = await import('./SubmitPhaseCompletionTool.js')

  expect(mod.SubmitPhaseCompletionTool).toBeDefined()
  if (!mod.SubmitPhaseCompletionTool) {
    throw new Error('SubmitPhaseCompletionTool export is required')
  }
  return mod.SubmitPhaseCompletionTool
}

function contextFor(mode: 'workflow' | 'dialogue'): ToolUseContext {
  return {
    options: {
      commands: [],
      debug: false,
      mainLoopModel: 'claude-sonnet-4',
      tools: [],
      verbose: false,
      thinkingConfig: { type: 'disabled' },
      mcpClients: [],
      mcpResources: {},
      isNonInteractiveSession: false,
      agentDefinitions: { activeAgents: [], allAgents: [] },
    },
    abortController: new AbortController(),
    readFileState: {} as ToolUseContext['readFileState'],
    getAppState: () => (({ ...getDefaultAppState(),
      workflow: mode === 'workflow'
        ? {
            mode: 'workflow',
            activePhaseId: 'requirements',
            workflowStatus: 'running',
            status: 'running',
            stateVersion: 3,
          }
        : undefined,
      toolPermissionContext: getEmptyToolPermissionContext(),
     })),
    setAppState: () => {},
    setInProgressToolUseIDs: () => {},
    setResponseLength: () => {},
    updateFileHistoryState: () => {},
    updateAttributionState: () => {},
    messages: [],
  }
}

function validInput(overrides: Record<string, unknown> = {}) {
  return {
    phaseId: 'requirements',
    stateVersion: 3,
    status: 'ready' as const,
    handoff: {
      summary: 'Requirements are ready for user confirmation.',
      artifacts: [],
      next: 'Confirm or reject this phase completion.',
    },
    rationale: 'The required requirements artifact was produced.',
    evidence: [
      {
        kind: 'artifact',
        label: 'Requirements',
        ref: '.specify/features/004-workflow-session-mode/spec.md',
      },
    ],
    ...overrides,
  }
}

describe('SubmitPhaseCompletionTool', () => {
  test('managed preview hides Leader shell tools while retaining Debug diagnostics and old snapshots', () => {
    const state = {
      mode: 'workflow', activePhaseId: 'local-preview', workflowStatus: 'running', status: 'running',
      templateIdentity: { id: 'efficient-constrained-dev-debug-workflow-v5' },
      templateSnapshot: { phases: [{ id: 'local-preview', runtimeContract: { forbiddenActions: ['leader-shell-preview'] } }] },
    } as any
    const pool = (role?: 'debug') => assembleWorkflowToolPool(getEmptyToolPermissionContext(), [], state, role)
    expect(findToolByName(pool(), 'Bash')).toBeUndefined()
    expect(findToolByName(pool(), 'PowerShell')).toBeUndefined()
    expect(findToolByName(pool('debug'), 'Bash')).toBeDefined()
    state.templateSnapshot.phases[0].runtimeContract.forbiddenActions = []
    expect(findToolByName(pool(), 'Bash')).toBeDefined()
  })

  test('uses the exact workflow completion tool name and is absent from the base dialogue registry', async () => {
    const SubmitPhaseCompletionTool = await loadTool()

    expect(SubmitPhaseCompletionTool.name).toBe(TOOL_NAME)
    expect(findToolByName(getAllBaseTools(), TOOL_NAME)).toBeUndefined()
  })

  test('removes mutation and delegation tools from reviewer workflow child pools', () => {
    const reviewerTools = assembleWorkflowToolPool(
      getEmptyToolPermissionContext(),
      [],
      {
        mode: 'workflow',
        activePhaseId: 'delegate-implement',
        workflowStatus: 'running',
        status: 'running',
      } as any,
      'reviewer',
    )

    expect(findToolByName(reviewerTools, 'Read')).toBeDefined()
    expect(findToolByName(reviewerTools, 'Write')).toBeUndefined()
    expect(findToolByName(reviewerTools, 'Edit')).toBeUndefined()
    expect(findToolByName(reviewerTools, 'MultiEdit')).toBeUndefined()
    expect(findToolByName(reviewerTools, 'NotebookEdit')).toBeUndefined()
    expect(findToolByName(reviewerTools, 'Agent')).toBeUndefined()
    expect(findToolByName(reviewerTools, 'AskUserQuestion')).toBeUndefined()
  })

  test('does not expose retired report-rendering tools to dialogue or workflow pools', () => {
    expect(findToolByName(getAllBaseTools(), 'EvidenceReport')).toBeUndefined()

    const workflowTools = assembleWorkflowToolPool(
      getEmptyToolPermissionContext(),
      [],
      {
        mode: 'workflow',
        activePhaseId: 'discussion',
        workflowStatus: 'running',
        status: 'running',
      } as any,
    )

    expect(findToolByName(workflowTools, 'EvidenceReport')).toBeUndefined()
  })

  test('retains dedicated read-only discovery tools for an active workflow when embedded shell search is enabled', () => {
    process.env.EMBEDDED_SEARCH_TOOLS = '1'
    process.env.CLAUDE_CODE_ENTRYPOINT = 'cli'
    process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID = 'workflow-read-only-discovery'

    const tools = getAllBaseTools()

    expect(findToolByName(tools, 'Glob')?.name).toBe('Glob')
    expect(findToolByName(tools, 'Grep')?.name).toBe('Grep')
  })

  test('is included in the initial headless tool pool when Desktop supplies a workflow binding', () => {
    process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID = 'workflow-session'

    const tools = getHeadlessToolPool(getEmptyToolPermissionContext())

    expect(findToolByName(tools, 'submit_phase_completion')?.name).toBe('submit_phase_completion')
    expect(findToolByName(tools, 'request_workflow_route')?.name).toBe('request_workflow_route')
  })

  test('is added to the assembled tool pool for active workflow sessions', () => {
    const tools = assembleWorkflowToolPool(
      getEmptyToolPermissionContext(),
      [],
      {
        mode: 'workflow',
        activePhaseId: 'discussion',
        workflowStatus: 'running',
        status: 'running',
      } as any,
    )

    expect(findToolByName(tools, TOOL_NAME)?.name).toBe(TOOL_NAME)
  })

  test('keeps the direct submit tool in the pool while an active phase is completion-ineligible', () => {
    const tools = assembleWorkflowToolPool(
      getEmptyToolPermissionContext(),
      [],
      {
        mode: 'workflow',
        activePhaseId: 'discussion',
        workflowStatus: 'running',
        status: 'running',
        runtimeContract: {
          migrationStatus: 'current',
          phaseStates: {
            discussion: {
              eligibility: 'ineligible',
              blockerReasons: ['A required question still needs explicit processing.'],
            },
          },
        },
      } as any,
    )

    expect(findToolByName(tools, 'submit_phase_completion')?.name).toBe('submit_phase_completion')
    expect(findToolByName(tools, 'request_workflow_route')?.name).toBe('request_workflow_route')
  })

  test('requires status, handoff, rationale, and evidence while allowing phaseId and stateVersion to be inferred', async () => {
    const SubmitPhaseCompletionTool = await loadTool()

    for (const field of ['status', 'handoff', 'rationale', 'evidence']) {
      const input = validInput({ [field]: undefined })

      expect(SubmitPhaseCompletionTool.inputSchema.safeParse(input).success, field).toBe(false)
    }

    expect(SubmitPhaseCompletionTool.inputSchema.safeParse(validInput({
      phaseId: undefined,
      stateVersion: undefined,
    })).success).toBe(true)
  })

  test('keeps repeated unavailable completion statuses recoverable without blocking the workflow', async () => {
    const mod = await import('./SubmitPhaseCompletionTool.js') as typeof import('./SubmitPhaseCompletionTool.js')
    let appState: any = {
      workflow: {
        mode: 'workflow',
        sessionId: 'workflow-unavailable-status-recovery',
        workflowStatus: 'running',
        status: 'running',
        runStatus: 'active',
        activePhaseId: 'requirements',
        stateVersion: 3,
        phases: [{
          id: 'requirements',
          status: 'running',
          artifactPointers: [],
        }],
        transitionHistory: [],
        artifactIndex: {},
      },
      toolPermissionContext: getEmptyToolPermissionContext(),
    }
    const context = contextFor('workflow')
    context.getAppState = () => appState
    context.setAppState = (updater) => { appState = updater(appState) }
    const invalidStatusError = 'InputValidationError: submit_phase_completion: [{"code":"invalid_value","values":["ready","needs_user","completed","blocked","unable"],"path":["status"],"message":"Invalid option: expected one of \"ready\"|\"needs_user\"|\"completed\"|\"blocked\"|\"unable\""}]'

    const first = await mod.handleSubmitPhaseCompletionFailure(context, invalidStatusError, { status: 'unavailable' })

    expect(first.retryAllowed).toBe(true)
    expect(first.message).toContain('WORKFLOW_SUBMIT_RETRY_ALLOWED')
    expect(appState.workflow.runStatus).toBe('active')
    expect(appState.workflow.stateVersion).toBe(3)

    const second = await mod.handleSubmitPhaseCompletionFailure(context, invalidStatusError, { status: 'unavailable' })

    expect(second.retryAllowed).toBe(true)
    expect(second.message).toContain('WORKFLOW_SUBMIT_RETRY_ALLOWED')
    expect(second.message).not.toContain('WORKFLOW_SUBMIT_BLOCKED')
    expect(appState.workflow.runStatus).toBe('active')
  })

  test('keeps repeated submit schema errors recoverable in the current phase', async () => {
    const mod = await import('./SubmitPhaseCompletionTool.js') as typeof import('./SubmitPhaseCompletionTool.js')
    let appState: any = {
      workflow: {
        mode: 'workflow',
        sessionId: 'workflow-submit-recovery',
        workflowStatus: 'running',
        status: 'running',
        runStatus: 'active',
        activePhaseId: 'requirements',
        stateVersion: 3,
        phases: [{
          id: 'requirements',
          status: 'running',
          artifactPointers: [],
        }],
        transitionHistory: [],
        artifactIndex: {},
      },
      toolPermissionContext: getEmptyToolPermissionContext(),
    }
    const context = contextFor('workflow')
    context.getAppState = () => appState
    context.setAppState = (updater) => { appState = updater(appState) }

    const first = await mod.handleSubmitPhaseCompletionFailure(
      context,
      'InputValidationError: handoff is required.',
    )
    expect(first.retryAllowed).toBe(true)
    expect(appState.workflow.runStatus).toBe('active')

    const second = await mod.handleSubmitPhaseCompletionFailure(
      context,
      'InputValidationError: handoff is required.',
    )
    expect(second.retryAllowed).toBe(true)
    expect(second.message).toContain('WORKFLOW_SUBMIT_RETRY_ALLOWED')
    expect(second.message).not.toContain('WORKFLOW_SUBMIT_BLOCKED')
    expect(appState.workflow.runStatus).toBe('active')
    expect(appState.workflow.activePhaseId).toBe('requirements')
  })

  test('uses strict structured output and explains the complete phase-completion payload', async () => {
    const SubmitPhaseCompletionTool = await loadTool()

    expect(SubmitPhaseCompletionTool.strict).toBe(true)

    const prompt = await SubmitPhaseCompletionTool.prompt({} as any)
    expect(prompt).toContain('status, handoff, rationale, and evidence')
    expect(prompt).toContain('handoff must be an object')
    expect(prompt).toContain('rationale must be a non-empty string')
    expect(prompt).toContain('evidence must be an array')
    expect(prompt).toContain('Plain assistant text does not satisfy')
    expect(prompt).toContain('wait for the controlled user confirmation')
    expect(prompt).toContain('do not initiate a route or begin another phase in the same turn')
    expect(prompt).toContain('Do not hide a route inside handoff')
  })

  test('rejects executable workflow routing fields hidden inside a completion handoff', async () => {
    const SubmitPhaseCompletionTool = await loadTool()

    expect(SubmitPhaseCompletionTool.inputSchema.safeParse(validInput({
      handoff: {
        summary: 'Validation found a critical defect.',
        routeRequest: {
          intent: 'jump_to_phase',
          targetPhaseId: 'delegate-implement',
        },
      },
    })).success).toBe(false)
  })

  test('serializes the mandatory completion fields into the provider tool schema', async () => {
    const SubmitPhaseCompletionTool = await loadTool()
    const { toolToAPISchema } = await import('../../utils/api.js')

    const schema = customToolSchemaFixture(await toolToAPISchema(SubmitPhaseCompletionTool, {
      getToolPermissionContext: async () => getEmptyToolPermissionContext(),
      tools: [],
      agents: [],
    }))

    expect(schema.input_schema).toMatchObject({ type: 'object' })
    expect(schema.input_schema.required).toEqual(expect.arrayContaining([
      'status',
      'handoff',
      'rationale',
      'evidence',
    ]))
    const { WORKFLOW_COMPLETION_STATUS_GUIDANCE, WORKFLOW_COMPLETION_SUBMISSION_STATUSES } = await import('../../server/services/workflowTypes.js')
    expect(schema.input_schema).toMatchObject({
      properties: { status: { enum: [...WORKFLOW_COMPLETION_SUBMISSION_STATUSES], description: WORKFLOW_COMPLETION_STATUS_GUIDANCE } },
    })
    expect(await SubmitPhaseCompletionTool.prompt({
      getToolPermissionContext: async () => getEmptyToolPermissionContext(), tools: [], agents: [],
    })).toContain(WORKFLOW_COMPLETION_STATUS_GUIDANCE)
  })

  test.each(['ready', 'needs_user', 'completed', 'blocked', 'unable'] as const)('accepts %s completion status', async (status) => {
    const SubmitPhaseCompletionTool = await loadTool()

    expect(SubmitPhaseCompletionTool.inputSchema.safeParse(validInput({ status })).success).toBe(true)
  })

  test('rejects unsupported completion statuses', async () => {
    const SubmitPhaseCompletionTool = await loadTool()
    const result = SubmitPhaseCompletionTool.inputSchema.safeParse(validInput({ status: 'done' }))

    expect(result.success).toBe(false)
  })

  test('fails closed when used outside a workflow session', async () => {
    const SubmitPhaseCompletionTool = await loadTool()
    const result = await SubmitPhaseCompletionTool.validateInput?.(
      validInput(),
      contextFor('dialogue'),
    )

    expect(result).toMatchObject({
      result: false,
      message: expect.stringContaining('workflow'),
    })
  })

  test('allows validation to continue for active workflow sessions', async () => {
    const SubmitPhaseCompletionTool = await loadTool()
    const result = await SubmitPhaseCompletionTool.validateInput?.(
      validInput(),
      contextFor('workflow'),
    )

    expect(result).toEqual({ result: true })
  })

  test('refreshes a stale stateVersion from the active workflow state', async () => {
    const SubmitPhaseCompletionTool = await loadTool()
    const result = await SubmitPhaseCompletionTool.validateInput?.(
      validInput({ phaseId: undefined, stateVersion: 2 }),
      contextFor('workflow'),
    )

    expect(result).toEqual({ result: true })
  })

  test('refreshes Desktop workflow state during validation before allowing completion submission', async () => {
    const requests: Array<{ method: string; url: string }> = []
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(req) {
        const url = new URL(req.url)
        requests.push({ method: req.method, url: url.pathname })
        return Response.json({
          state: {
            mode: 'workflow',
            activePhaseId: 'requirements',
            stateVersion: 3,
          },
        })
      },
    })

    process.env.CC_JIANGXIA_DESKTOP_SERVER_URL = `http://127.0.0.1:${server.port}`
    process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID = 'workflow-session-123'

    try {
      const SubmitPhaseCompletionTool = await loadTool()
      const result = await SubmitPhaseCompletionTool.validateInput?.(validInput(), contextFor('workflow'))

      expect(result).toEqual({ result: true })
      expect(requests).toEqual([
        { method: 'GET', url: '/api/sessions/workflow-session-123/workflow' },
      ])
    } finally {
      server.stop(true)
    }
  })

  test('blocks the workflow completion path when the Desktop transition service is unavailable', async () => {
    process.env.CC_JIANGXIA_DESKTOP_SERVER_URL = 'http://127.0.0.1:1'
    process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID = 'workflow-session-123'

    const SubmitPhaseCompletionTool = await loadTool()
    const result = await SubmitPhaseCompletionTool.validateInput?.(validInput(), contextFor('workflow'))

    expect(result).toMatchObject({
      result: false,
      message: expect.stringContaining('WORKFLOW_TRANSITION_BLOCKED'),
    })
  })

  test.each(['ready', 'needs_user', 'completed'] as const)('submits %s through Desktop and returns the confirmation wait contract', async (status) => {
    const requests: Array<{ method: string; url: string; body: unknown }> = []
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      async fetch(req) {
        const url = new URL(req.url)
        if (req.method === 'GET' && url.pathname === '/api/sessions/workflow-session-123/workflow') {
          requests.push({ method: req.method, url: url.pathname, body: null })
          return Response.json({
            state: {
              mode: 'workflow',
              activePhaseId: 'requirements',
              stateVersion: 8,
            },
            workflow: { activePhaseId: 'requirements' },
          })
        }

        requests.push({
          method: req.method,
          url: url.pathname,
          body: await req.json(),
        })
        return Response.json({
          workflow: { status: 'pending-confirmation', activePhaseId: 'requirements' },
          state: { mode: 'workflow', activePhaseId: 'requirements', stateVersion: 4 },
        })
      },
    })

    process.env.CC_JIANGXIA_DESKTOP_SERVER_URL = `http://127.0.0.1:${server.port}`
    process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID = 'workflow-session-123'

    try {
      const SubmitPhaseCompletionTool = await loadTool()
      const result = await callToolFixture(SubmitPhaseCompletionTool, validInput({ status }), contextFor('workflow'))

      expect(requests).toHaveLength(2)
      expect(requests[0]?.method).toBe('GET')
      expect(requests[0]?.url).toBe('/api/sessions/workflow-session-123/workflow')
      expect(requests[1]?.method).toBe('POST')
      expect(requests[1]?.url).toBe('/api/sessions/workflow-session-123/workflow/transition')
      expect(requests[1]?.body).toMatchObject({
        action: status,
        phaseId: 'requirements',
        stateVersion: 8,
        rationale: 'The required requirements artifact was produced.',
      })
      expect(result.data.status).toBe('pending')
      expect(result.data.message).toContain('user confirmation')
      expect(result.data.message).toContain('stop current-phase business progression')
      expect(result.data.message).toContain('Do not produce next-phase questions')
      expect(result.data.message).toContain('Do not hide a route inside handoff')
    } finally {
      server.stop(true)
    }
  })



  test('instructs the model to consume the one-time constrained repair credential', async () => {
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      async fetch(req) {
        const url = new URL(req.url)
        if (req.method === 'GET') {
          return Response.json({
            state: { mode: 'workflow', activePhaseId: 'requirements', stateVersion: 8 },
          })
        }
        expect(url.pathname).toBe('/api/sessions/workflow-session-123/workflow/transition')
        return Response.json({
          workflow: {
            mode: 'workflow',
            activePhaseId: 'requirements',
            autoRecovery: {
              phaseId: 'requirements',
              startedAt: '2026-05-20T00:00:00.000Z',
              attempt: 1,
              source: 'phase-completion-blocked',
              credentialId: 'recovery:requirements:1',
            },
          },
          state: { mode: 'workflow', activePhaseId: 'requirements', stateVersion: 9 },
        })
      },
    })
    process.env.CC_JIANGXIA_DESKTOP_SERVER_URL = `http://127.0.0.1:${server.port}`
    process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID = 'workflow-session-123'

    try {
      const SubmitPhaseCompletionTool = await loadTool()
      const result = await callToolFixture(SubmitPhaseCompletionTool, validInput({
        status: 'blocked',
        rationale: 'A repairable defect requires a focused correction.',
      }), contextFor('workflow'))

      expect(result.data.message).toContain('one-time recovery credential')
      expect(result.data.message).toContain('Immediately call request_workflow_route')
      expect(result.data.message).toContain('remains valid until that route call consumes it')
      expect(result.data.message).toContain('Do not wait for the user')
    } finally {
      server.stop(true)
    }
  })

  test('infers phaseId and stateVersion from the latest Desktop workflow state', async () => {
    const requests: Array<{ method: string; url: string; body: unknown }> = []
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      async fetch(req) {
        const url = new URL(req.url)
        if (req.method === 'GET' && url.pathname === '/api/sessions/workflow-session-123/workflow') {
          requests.push({ method: req.method, url: url.pathname, body: null })
          return Response.json({
            state: {
              mode: 'workflow',
              activePhaseId: 'requirements',
              stateVersion: 11,
            },
            workflow: { activePhaseId: 'requirements' },
          })
        }

        requests.push({
          method: req.method,
          url: url.pathname,
          body: await req.json(),
        })
        return Response.json({
          workflow: { status: 'pending-confirmation', activePhaseId: 'requirements' },
          state: { mode: 'workflow', activePhaseId: 'requirements', stateVersion: 12 },
        })
      },
    })

    process.env.CC_JIANGXIA_DESKTOP_SERVER_URL = `http://127.0.0.1:${server.port}`
    process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID = 'workflow-session-123'

    try {
      const SubmitPhaseCompletionTool = await loadTool()
      await callToolFixture(SubmitPhaseCompletionTool, validInput({
        phaseId: undefined,
        stateVersion: undefined,
      }), contextFor('workflow'))

      expect(requests[1]?.body).toMatchObject({
        action: 'ready',
        phaseId: 'requirements',
        stateVersion: 11,
      })
    } finally {
      server.stop(true)
    }
  })

  test('does not submit stale phase completions when the desktop active phase changed', async () => {
    const requests: Array<{ method: string; url: string }> = []
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(req) {
        const url = new URL(req.url)
        requests.push({ method: req.method, url: url.pathname })
        return Response.json({
          state: {
            mode: 'workflow',
            activePhaseId: 'design',
            stateVersion: 9,
          },
          workflow: { activePhaseId: 'design' },
        })
      },
    })

    process.env.CC_JIANGXIA_DESKTOP_SERVER_URL = `http://127.0.0.1:${server.port}`
    process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID = 'workflow-session-123'

    try {
      const SubmitPhaseCompletionTool = await loadTool()
      await expect(callToolFixture(SubmitPhaseCompletionTool, validInput(), contextFor('workflow')))
        .rejects
        .toThrow('active workflow phase')

      expect(requests).toEqual([
        { method: 'GET', url: '/api/sessions/workflow-session-123/workflow' },
      ])
    } finally {
      server.stop(true)
    }
  })
  test("keeps active phase tool schemas loaded for the three managed workflows", () => {
    const tools = assembleWorkflowToolPool(
      getEmptyToolPermissionContext(),
      [],
      {
        mode: "workflow",
        activePhaseId: "delegate-implement",
        workflowStatus: "running",
        templateIdentity: { id: "efficient-constrained-dev-debug-workflow-v5", source: "pack", version: "22" },
        templateSnapshot: {
          schemaVersion: 2,
          id: "efficient-constrained-dev-debug-workflow-v5",
          source: "pack",
          version: "22",
          displayName: "Development",
          phases: [{
            id: "delegate-implement",
            label: "Implement",
            instructions: "Implement",
            requestedModel: null,
            skills: [],
            skillDeclarations: [],
            requiredArtifacts: [],
            completionCriteria: [],
            transitionAuthority: "user-confirmation",
            toolPolicy: { allowedTools: ["AskUserQuestion"] },
          }],
        },
      } as any,
    )

    expect(isDeferredTool(findToolByName(tools, "AskUserQuestion")!)).toBe(false)
  })

})
