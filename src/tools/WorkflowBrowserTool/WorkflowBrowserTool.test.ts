import { expect, test, spyOn } from 'bun:test'
import { WorkflowBrowserTool } from './WorkflowBrowserTool.js'
import { createToolContextFixture } from '../toolFixtures.test.js'
import * as bridge from '../../server/services/prototypePreviewNodeBridge.js'

test('local browser refuses ordinary, undeclared, stale and paused workflow contexts', async () => {
  for (const workflow of [undefined,
    { mode: 'workflow', activePhaseId: 'scope-plan', templateIdentity: { id: 'efficient-constrained-dev-debug-workflow-v5' } },
    { mode: 'workflow', activePhaseId: 'delegate-implement', runStatus: 'paused', templateIdentity: { id: 'efficient-constrained-dev-debug-workflow-v5' } },
  ]) {
    const context = createToolContextFixture({ getAppState: () => ({ workflow }) } as never)
    await expect(WorkflowBrowserTool.call(WorkflowBrowserTool.inputSchema.parse({}), context)).rejects.toThrow('WORKFLOW_')
  }
})

test('local browser provider input rejects scripts, URLs as actions and unbounded sequences', () => {
  expect(WorkflowBrowserTool.inputSchema.safeParse({ actions: [{ type: 'evaluate', script: 'anything' }] }).success).toBe(false)
  expect(WorkflowBrowserTool.inputSchema.safeParse({ actions: Array.from({ length: 31 }, () => ({ type: 'reload' })) }).success).toBe(false)
})

test('advertises compact repeated boundary text without changing literal fill semantics', async () => {
  expect(await WorkflowBrowserTool.prompt()).toContain('repeatCount')
  expect(WorkflowBrowserTool.inputSchema.parse({ actions: [{ type: 'fill', selector: '#title', value: '😀', repeatCount: 61 }] }).actions[0])
    .toEqual({ type: 'fill', selector: '#title', value: '😀', repeatCount: 61 })
})

test('advertises bounded native controls and marks synthetic navigation as non-research evidence', async () => {
  const prompt = await WorkflowBrowserTool.prompt()
  for (const field of ['select', 'dialogResponse', 'inspectSelectors', 'observeNewTab', 'contentNotFetched']) expect(prompt).toContain(field)
  expect(prompt).toContain('not source content')
  for (const field of ['storage.seed', 'json-array', 'itemJson', 'containerJson', '{{index}}', 'storage_fault', 'hashScope']) expect(prompt).toContain(field)
})

test('uses the declared active workspace and returns actual renderer observations', async () => {
  const result = { status: 'observed', entry: '/isolated/index.html', viewport: { width: 390, height: 844 }, body: 'Observed book', steps: [],
    screenshotPath: '/isolated/.workflow/validation/page.png', pageErrors: [], consoleErrors: [], resourceErrors: [], blockedResources: [], evidenceBoundary: 'isolated local evidence',
    layout: { viewportWidth: 390, documentWidth: 390, bodyWidth: 390, horizontalOverflow: false }, clockTime: '2026-11-27T16:00:01.000Z' }
  const run = spyOn(bridge, 'runWorkflowBrowserWithNode').mockResolvedValue(result)
  const workflow = { mode: 'workflow', workflowStatus: 'running', runStatus: 'active', workspaceRoot: '/isolated',
    activePhaseId: 'delegate-implement', templateIdentity: { id: 'efficient-constrained-dev-debug-workflow-v5' },
    templateSnapshot: { phases: [{ id: 'delegate-implement', toolPolicy: { allowedTools: ['WorkflowBrowser'] } }] } }
  const context = createToolContextFixture({ getAppState: () => ({ workflow }) } as never)
  try {
    const input = WorkflowBrowserTool.inputSchema.parse({})
    expect((await WorkflowBrowserTool.call(input, context)).data).toEqual(result)
    expect(run.mock.calls[0]?.[0]).toMatchObject({ workDir: '/isolated', input })
    expect(WorkflowBrowserTool.mapToolResultToToolResultBlockParam(result, 'tool-1').content).toContain('Observed book')
    expect((await WorkflowBrowserTool.checkPermissions!(input)).behavior).toBe('allow')
  } finally { run.mockRestore() }
})

test('describes the isolated module-capable entry and all failure observations', async () => {
  const prompt = await WorkflowBrowserTool.prompt()
  expect(prompt).toContain('intercepted isolated HTTP origin')
  expect(prompt).toContain('without a listening server')
  for (const field of ['consoleErrors', 'resourceErrors', 'blockedResources']) expect(prompt).toContain(field)
  expect(prompt).toContain('No script/evaluate action, public or private network')
})

test('uses the current worker worktree and refuses Reviewer or stale worker authority', async () => {
  const run = spyOn(bridge, 'runWorkflowBrowserWithNode').mockResolvedValue({ status: 'observed' } as never)
  const workflow = { mode: 'workflow', sessionId: 'session', activeWorkflowRunId: 'run', workflowStatus: 'running', runStatus: 'active', workspaceRoot: '/project',
    activePhaseId: 'delegate-implement', templateIdentity: { id: 'efficient-constrained-dev-debug-workflow-v5' },
    templateSnapshot: { phases: [{ id: 'delegate-implement', toolPolicy: { allowedTools: ['WorkflowBrowser'] } }] } }
  const worker = { sessionId: 'session', phaseId: 'delegate-implement', runId: 'run', role: 'qa', workspaceRoot: '/isolated/worktree', writeScopes: [] }
  const context = (overrides = {}) => createToolContextFixture({ getAppState: () => ({ workflow }), agentId: 'qa-agent', workflowWorkerContract: { ...worker, ...overrides } } as never)
  try {
    const input = WorkflowBrowserTool.inputSchema.parse({})
    await WorkflowBrowserTool.call(input, context())
    expect(run.mock.calls[0]?.[0].workDir).toBe('/isolated/worktree')
    await expect(WorkflowBrowserTool.call(input, context({ role: 'reviewer' }))).rejects.toThrow('WORKFLOW_WORKER_READ_ONLY')
    await expect(WorkflowBrowserTool.call(input, context({ runId: 'old-run' }))).rejects.toThrow('WORKFLOW_WORKER_STALE')
    expect(run).toHaveBeenCalledTimes(1)
  } finally { run.mockRestore() }
})
