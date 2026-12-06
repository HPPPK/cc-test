import { describe, expect, test } from 'bun:test'
import { developmentBatchCoverageSource, developmentBatchCoverageStagePrompt, developmentScopeFactsIssues, validateDevelopmentBatchCoverage } from './developmentBatchCoverage.js'
import { developmentBatchCoveragePrompt, parseDevelopmentBatchPlanDocument, prepareDevelopmentDeliveryPlanHandoff } from './workflowDevelopmentBatchAgentPolicy.js'
import type { WorkflowSessionState } from './workflowTypes.js'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { developmentToolCallViolation } from './developmentToolExecutionPolicy.js'

const start = '2026-12-01T00:00:00Z'
const acceptedAt = '2026-12-01T01:00:00Z'
const now = '2026-12-01T02:00:00Z'
const tasks = [
  { id: 'B1', dependsOn: [], writeScopes: ['app.js'], resourceClaims: [], executionMode: 'write' as const },
  { id: 'B2', dependsOn: ['B1'], writeScopes: [], resourceClaims: [], executionMode: 'read' as const },
]
function accepted(id = 'scope-accepted', decisions: unknown = { mvpFeatures: ['新增报名', '搜索、筛选；签到/撤销'], coreUserFlows: '空名单 → 新增 → 签到', acceptanceCriteria: ['刷新后保留成功数据'] }) {
  return { kind: 'phase-artifact', sessionId: 'session', artifactId: id, schemaVersion: 1, createdAt: acceptedAt, phaseId: 'scope-plan', lifecycleStatus: 'accepted', submission: { phaseId: 'scope-plan', stateVersion: 5, status: 'ready', handoff: { keyDecisions: decisions } } }
}
function state() {
  return { sessionId: 'session', activeWorkflowRunId: 'run', activePhaseId: 'delivery-plan', template: { id: 'efficient-constrained-dev-debug-workflow-v5' }, artifactIndex: [accepted()], phases: [], workflowRuns: [{ id: 'run', templateId: 'efficient-constrained-dev-debug-workflow-v5', status: 'active', artifacts: [], createdAt: start, updatedAt: now }], updatedAt: now } as unknown as WorkflowSessionState
}
function contract(current = state()) {
  const source = developmentBatchCoverageSource(current)!
  return { version: 1, source: source.source, requirements: source.requirements.map(requirement => ({ ...requirement, implementation_batches: requirement.kind === 'acceptance' ? [] : ['B1'], validation_batches: ['B2'] })) }
}
function references(current = state()) {
  const full = contract(current)
  return { ...full, requirements: full.requirements.map(({ text: _text, kind: _kind, ...reference }) => reference) }
}
const document = (coverage?: unknown) => JSON.stringify({ workspace_mode: 'blank-create', tasks: tasks.map(task => ({ id: task.id, depends_on: task.dependsOn, write_scopes: task.writeScopes, resource_claims: task.resourceClaims, execution_mode: task.executionMode })), ...(coverage === undefined ? {} : { coverage_contract: coverage }) })

describe('accepted development requirement ownership', () => {
  test('scope submission facts validate named fields without interpreting narrative decisions', () => {
    const facts = { mvpFeatures: ['新增、签到'], coreUserFlows: '新增 → 签到', acceptanceCriteria: ['刷新保留'] }
    expect(developmentScopeFactsIssues(facts)).toEqual([])
    expect(developmentScopeFactsIssues({ keyDecisions: facts })).toEqual([])
    expect(developmentScopeFactsIssues({ keyDecisions: ['已确认新增签到，刷新保留'] })).toHaveLength(3)
    expect(developmentScopeFactsIssues({ ...facts, mvpFeatures: '', keyDecisions: facts }).join(' ')).toContain('handoff.mvpFeatures')
  })
  test('keeps exact accepted strings as stable facts without semantic splitting or state mutation', () => {
    const current = state()
    const before = JSON.stringify(current)
    const first = developmentBatchCoverageSource(current)!
    expect(first.requirements.map(fact => fact.text)).toEqual(['新增报名', '搜索、筛选；签到/撤销', '空名单 → 新增 → 签到', '刷新后保留成功数据'])
    expect(first.requirements.map(fact => fact.id)).toEqual(['mvpFeatures:1', 'mvpFeatures:2', 'coreUserFlows:1', 'acceptanceCriteria:1'])
    expect(developmentBatchCoverageSource(current)).toEqual(first)
    expect(JSON.stringify(current)).toBe(before)
  })

  test('reads explicit named handoff facts while keyDecisions remains a narrative array', () => {
    const current = state()
    const handoff = Object.values(current.artifactIndex)[0]!.submission!.handoff
    handoff.keyDecisions = ['用户确认已记录，不能据此猜测具体功能']
    handoff.mvpFeatures = ['新增、搜索；签到/撤销']
    handoff.coreUserFlows = '空列表 → 新增 → 签到'
    handoff.acceptanceCriteria = ['刷新保留成功数据']
    expect(developmentBatchCoverageSource(current)?.requirements.map(fact => fact.text)).toEqual(['新增、搜索；签到/撤销', '空列表 → 新增 → 签到', '刷新保留成功数据'])
  })

  test('equivalent legacy object and direct named facts retain the same accepted source identity', () => {
    const current = state()
    const expected = developmentBatchCoverageSource(current)
    const handoff = Object.values(current.artifactIndex)[0]!.submission!.handoff
    Object.assign(handoff, handoff.keyDecisions)
    handoff.keyDecisions = ['解释可以继续保留在数组中']
    expect(developmentBatchCoverageSource(current)).toEqual(expected)
  })

  test('takes the latest accepted record, including a phase-pointer-only legacy representation', () => {
    const current = state()
    current.phases = [{ id: 'scope-plan', artifactPointers: [{ ...accepted('new', { mvpFeatures: '整段功能，保持原文' }), createdAt: '2026-12-01T01:30:00Z' }] }] as never
    expect(developmentBatchCoverageSource(current)?.source.artifactId).toBe('new')
    expect(developmentBatchCoverageSource(current)?.requirements[0]?.text).toBe('整段功能，保持原文')
  })

  test('reads old object-index fixtures identically and idempotently without migrating persistence', () => {
    const current = state()
    const expected = developmentBatchCoverageSource(current)
    current.artifactIndex = { 'scope-accepted': Object.values(current.artifactIndex)[0]! }
    const before = JSON.stringify(current)
    expect(developmentBatchCoverageSource(current)).toEqual(expected)
    expect(developmentBatchCoverageSource(current)).toEqual(expected)
    expect(JSON.stringify(current)).toBe(before)
  })

  test.each(['foreign-session', 'old-run', 'rejected', 'wrong-phase', 'future-run', 'invalid-time'])('ignores unsafe accepted evidence: %s', kind => {
    const current = state()
    const record = Object.values(current.artifactIndex)[0]!
    if (kind === 'foreign-session') record.sessionId = 'other'
    if (kind === 'old-run') record.createdAt = '2026-11-01T00:00:00Z'
    if (kind === 'rejected') record.lifecycleStatus = 'rejected'
    if (kind === 'wrong-phase') record.submission!.phaseId = 'route-context'
    if (kind === 'future-run') record.createdAt = '2026-12-02T00:00:00Z'
    if (kind === 'invalid-time') record.createdAt = 'invalid'
    expect(developmentBatchCoverageSource(current)).toBeNull()
  })

  test('does not revive older facts when the latest accepted handoff has no machine-readable facts', () => {
    const current = state()
    current.artifactIndex = [...Object.values(current.artifactIndex), { ...accepted('new', { mvpFeatures: ['valid', 1] }), createdAt: '2026-12-01T01:30:00Z' } as never]
    expect(developmentBatchCoverageSource(current)).toBeNull()
  })

  test('does not borrow accepted records from a subsequent run even when an old run has a later updatedAt', () => {
    const current = state()
    current.workflowRuns!.push({ ...current.workflowRuns![0]!, id: 'later-run', createdAt: '2026-12-01T00:30:00Z' })
    expect(developmentBatchCoverageSource(current)).toBeNull()
  })

  test('ignores noncanonical templates and missing or invalid run identity', () => {
    const current = state()
    current.template.id = 'other'
    expect(developmentBatchCoverageSource(current)).toBeNull()
    expect(validateDevelopmentBatchCoverage(current, tasks, undefined)).toEqual([])
    expect(developmentBatchCoveragePrompt(current, 'B1', 'coder')).toBe('')
    current.template.id = 'efficient-constrained-dev-debug-workflow-v5'
    current.activeWorkflowRunId = 'missing'
    expect(developmentBatchCoverageSource(current)).toBeNull()
    current.activeWorkflowRunId = 'run'
    current.workflowRuns![0]!.createdAt = 'invalid'
    expect(developmentBatchCoverageSource(current)).toBeNull()
  })

  test('requires a coverage contract for a new write plan with accepted scope facts', () => {
    expect(validateDevelopmentBatchCoverage(state(), tasks, undefined).join(' ')).toContain('coverage_contract')
    expect(validateDevelopmentBatchCoverage(state(), tasks, contract())).toEqual([])
  })

  test('ID-only version 1 ownership references validate and deliver full host facts to both worker roles', () => {
    const current = state()
    const reference = references(current)
    expect(validateDevelopmentBatchCoverage(current, tasks, reference)).toEqual([])
    expect(parseDevelopmentBatchPlanDocument(document(reference)).coverageContract).toEqual(reference)
    current.activePhaseId = 'delegate-implement'
    current.workflowRuns![0]!.artifacts = [{ id: 'delivery-plan', content: document(reference) }] as never
    for (const role of ['coder', 'reviewer'] as const) {
      expect(developmentBatchCoveragePrompt(current, 'B1', role)).toContain('搜索、筛选；签到/撤销')
      expect(developmentBatchCoveragePrompt(current, 'B1', role)).toContain('空名单 → 新增 → 签到')
      expect(developmentBatchCoveragePrompt(current, 'B2', role)).toContain('刷新后保留成功数据')
    }
    expect(reference.requirements.every(fact => !Object.hasOwn(fact, 'text') && !Object.hasOwn(fact, 'kind'))).toBe(true)
  })

  test.each([{ text: '伪造原文' }, { text: null }, { text: 1 }, { text: undefined }, { kind: 'acceptance' }, { kind: null }, { kind: 1 }, { kind: undefined }])('explicit redundant text/kind must still exactly match accepted facts: %j', extra => {
    const reference = references()
    reference.requirements[0] = { ...reference.requirements[0]!, ...extra }
    expect(validateDevelopmentBatchCoverage(state(), tasks, reference).join(' ')).toContain('exact accepted text and kind')
  })

  test('references preserve source, complete ID inventory and write/validation owner gates', () => {
    const badSource = references()
    badSource.source.contentHash = 'not-the-accepted-source'
    expect(validateDevelopmentBatchCoverage(state(), tasks, badSource).join(' ')).toContain('source.contentHash')
    const readOwner = references()
    readOwner.requirements[0]!.implementation_batches = ['B2']
    expect(validateDevelopmentBatchCoverage(state(), tasks, readOwner).join(' ')).toContain('existing write Batch')
    const unknown = references()
    unknown.requirements[0]!.id = 'invented'
    expect(validateDevelopmentBatchCoverage(state(), tasks, unknown).join(' ')).toContain('unknown requirement ID')
    const missing = references()
    missing.requirements.pop()
    expect(validateDevelopmentBatchCoverage(state(), tasks, missing).join(' ')).toContain('missing accepted requirement')
    const missingValidation = references()
    missingValidation.requirements.at(-1)!.validation_batches = []
    expect(validateDevelopmentBatchCoverage(state(), tasks, missingValidation).join(' ')).toContain('needs a validation owner')
  })

  test('Stage 3 provides an ID-only owner draft and separate read-only accepted facts', () => {
    const prompt = developmentBatchCoverageStagePrompt(state())
    const draft = JSON.parse(prompt.match(/<coverage-contract-draft>\n([\s\S]*?)\n<\/coverage-contract-draft>/)![1]!).coverage_contract
    expect(draft.source).toEqual(developmentBatchCoverageSource(state())!.source)
    expect(draft.requirements).toEqual(developmentBatchCoverageSource(state())!.requirements.map(fact => ({ id: fact.id, implementation_batches: [], validation_batches: [] })))
    expect(prompt).toContain('read-only reference')
    expect(prompt).toContain('do not copy text or kind back')
    expect(prompt).toContain('搜索、筛选；签到/撤销')
  })

  test.each(['unknown', 'duplicate', 'missing', 'text', 'hash', 'run', 'session', 'version', 'read-owner', 'empty-owner', 'unknown-owner', 'missing-validation', 'invalid-array'])('rejects malformed or uncovered ownership: %s', kind => {
    const coverage = contract()
    if (kind === 'unknown') coverage.requirements[0]!.id = 'invented'
    if (kind === 'duplicate') coverage.requirements.push(coverage.requirements[0]!)
    if (kind === 'missing') coverage.requirements.pop()
    if (kind === 'text') coverage.requirements[0]!.text = 'changed'
    if (kind === 'hash') coverage.source.contentHash = 'stale'
    if (kind === 'run') coverage.source.runId = 'other'
    if (kind === 'session') coverage.source.sessionId = 'other'
    if (kind === 'version') coverage.version = 2
    if (kind === 'read-owner') coverage.requirements[0]!.implementation_batches = ['B2']
    if (kind === 'empty-owner') coverage.requirements[0]!.implementation_batches = []
    if (kind === 'unknown-owner') coverage.requirements[0]!.implementation_batches = ['B99']
    if (kind === 'missing-validation') coverage.requirements.at(-1)!.validation_batches = []
    if (kind === 'invalid-array') coverage.requirements[0]!.implementation_batches = 'B1' as never
    expect(validateDevelopmentBatchCoverage(state(), tasks, coverage).length).toBeGreaterThan(0)
  })

  test('old-format parsing stays idempotent and already accepted Stage 4 plans are not retroactively blocked', () => {
    const parsed = parseDevelopmentBatchPlanDocument(document())
    expect(parsed.plan).toEqual(tasks)
    expect(parseDevelopmentBatchPlanDocument(document())).toEqual(parsed)
    const current = state()
    current.activePhaseId = 'delegate-implement'
    expect(validateDevelopmentBatchCoverage(current, tasks, undefined)).toEqual([])
    expect(developmentBatchCoveragePrompt(current, 'B1', 'coder')).toContain('Legacy')
    current.artifactIndex = []
    current.activePhaseId = 'delivery-plan'
    expect(validateDevelopmentBatchCoverage(current, tasks, undefined)).toEqual([])
    expect(developmentBatchCoverageStagePrompt(current)).toContain('cannot prove')
  })

  test('a read-only plan does not demand product implementation ownership', () => {
    expect(validateDevelopmentBatchCoverage(state(), [tasks[1]!], undefined)).toEqual([])
  })

  test('malformed contracts and unknown validation owners cannot claim coverage', () => {
    for (const value of [null, [], { version: 1 }, { version: 1, source: {}, requirements: 'invalid' }]) {
      expect(validateDevelopmentBatchCoverage(state(), tasks, value).length).toBeGreaterThan(0)
    }
    const invalid = contract()
    invalid.requirements[0]!.validation_batches = ['B99']
    expect(validateDevelopmentBatchCoverage(state(), tasks, invalid).join(' ')).toContain('validation owner B99')
    invalid.requirements[0]!.implementation_batches = ['B1', 'B1']
    expect(validateDevelopmentBatchCoverage(state(), tasks, invalid).join(' ')).toContain('distinct Batch ID arrays')
    const current = state()
    current.artifactIndex = []
    expect(validateDevelopmentBatchCoverage(current, tasks, invalid).join(' ')).toContain('cannot bind')
  })

  test('worker prompt refuses stale coverage and reads legacy wrapped plan forms without state changes', () => {
    const current = state()
    current.activePhaseId = 'delegate-implement'
    const coverage = contract(current)
    const before = JSON.stringify(coverage)
    for (const key of ['workflow_parallel_plan', 'workflowParallelPlan', 'batchPlan']) {
      const plan = JSON.parse(document(coverage))
      current.workflowRuns![0]!.artifacts = [{ id: 'delivery-plan', content: '```json\n' + JSON.stringify({ [key]: plan }) + '\n```' }] as never
      expect(developmentBatchCoveragePrompt(current, 'B1', 'reviewer')).toContain('搜索、筛选；签到/撤销')
    }
    expect(JSON.stringify(coverage)).toBe(before)
    coverage.source.contentHash = 'stale'
    current.workflowRuns![0]!.artifacts = [{ filename: '.workflow/runs/run/delivery-plan.md', content: document(coverage) }] as never
    expect(developmentBatchCoveragePrompt(current, 'B1', 'coder')).toContain('evidence mismatch')
    current.workflowRuns![0]!.artifacts = [{ id: 'delivery-plan', content: '```json\ninvalid\n```' }] as never
    expect(developmentBatchCoveragePrompt(current, 'B1', 'coder')).toContain('Legacy')
  })

  test('worker receives the same valid second JSON candidate selected by the Stage 3 parser', () => {
    const current = state()
    current.activePhaseId = 'delegate-implement'
    const invalidFirst = '```json\n' + JSON.stringify({ tasks: [{ id: 'invalid' }] }) + '\n```\n'
    const content = invalidFirst + '```json\n' + document(contract(current)) + '\n```'
    const parsed = parseDevelopmentBatchPlanDocument(content)
    expect(parsed.issues).toEqual([])
    expect(parsed.plan).toEqual(tasks)
    current.workflowRuns![0]!.artifacts = [{ id: 'delivery-plan', content }] as never
    for (const role of ['coder', 'reviewer'] as const) {
      const prompt = developmentBatchCoveragePrompt(current, 'B1', role)
      expect(prompt).toContain('搜索、筛选；签到/撤销')
      expect(prompt).not.toContain('Legacy')
    }
  })

  test('prompts enumerate exact host facts and hand full assigned text to both worker roles', () => {
    const current = state()
    expect(developmentBatchCoverageStagePrompt(current)).toContain('搜索、筛选；签到/撤销')
    expect(developmentBatchCoverageStagePrompt(current)).toContain('coverage_contract')
    current.activePhaseId = 'delegate-implement'
    current.workflowRuns![0]!.artifacts = [{ id: 'delivery-plan', content: document(contract(current)) }] as never
    for (const role of ['coder', 'reviewer'] as const) {
      const prompt = developmentBatchCoveragePrompt(current, 'B1', role)
      expect(prompt).toContain('搜索、筛选；签到/撤销')
      expect(prompt).toContain('空名单 → 新增 → 签到')
      expect(prompt).toContain('does not prove')
    }
    expect(developmentBatchCoveragePrompt(current, 'B2', 'coder')).toContain('刷新后保留成功数据')
    expect(developmentBatchCoveragePrompt(current, 'B99', 'coder')).toContain('No requirements')
  })

  test('shared facts carry all peer owners while each worker stays within its approved scoped portion', () => {
    const current = state()
    current.activePhaseId = 'delegate-implement'
    const coverage = contract(current)
    coverage.requirements[0]!.implementation_batches = ['B1', 'B3']
    coverage.requirements[0]!.validation_batches = ['B2', 'B3']
    const plan = JSON.parse(document(coverage))
    plan.tasks.push({ id: 'B3', depends_on: ['B1'], write_scopes: ['index.html'], resource_claims: [], execution_mode: 'write' })
    current.workflowRuns![0]!.artifacts = [{ id: 'delivery-plan', content: JSON.stringify(plan) }] as never
    for (const id of ['B1', 'B2', 'B3']) {
      const prompt = developmentBatchCoveragePrompt(current, id, 'coder')
      expect(prompt).toContain('新增报名')
      expect(prompt).toContain('implementation owners: B1, B3')
      expect(prompt).toContain('validation owners: B2, B3')
      expect(prompt).toContain('approved scoped portion')
      expect(prompt).toContain('all implementation owners')
    }
    expect(developmentBatchCoveragePrompt(current, 'B3', 'reviewer')).toContain('[implementation + validation]')
    expect(developmentBatchCoveragePrompt(current, 'B2', 'coder')).toContain('[validation]')
    expect(developmentBatchCoverageStagePrompt(current)).not.toContain('assigns ALL of that exact text to its implementation owners')
  })

  test('shared requirement ownership never grants a Coder a peer Batch file scope', async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), 'shared-coverage-scope-'))
    try {
      await writeFile(path.join(workspace, 'app.js'), 'existing script')
      await writeFile(path.join(workspace, 'index.html'), 'existing markup')
      const current = state()
      current.activePhaseId = 'delegate-implement'
      current.workspaceRoot = workspace
      current.runtimeContract = { phaseStates: { 'delegate-implement': { taskSnapshots: [{ batchId: 'B1', workflowRole: 'coder', status: 'running', agentRunId: 'coder-b1' }] } } } as never
      const worker = { sessionId: 'session', runId: 'run', phaseId: 'delegate-implement', batchId: 'B1', agentId: 'coder-b1', role: 'coder' as const, workspaceRoot: workspace, writeScopes: ['app.js'] }
      expect(developmentToolCallViolation('Write', { file_path: 'app.js', content: 'allowed' }, current, worker)).toBeNull()
      expect(developmentToolCallViolation('Write', { file_path: 'index.html', content: 'outside scope' }, current, worker)).toContain('WORKFLOW_WRITE_SCOPE')
    } finally { await rm(workspace, { recursive: true, force: true }) }
  })

  test('preparation rejects missing coverage before persistence and accepts a grounded contract without altering tasks', async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), 'development-coverage-'))
    try {
      const current = state()
      current.workspaceRoot = workspace
      current.workflowRuns![0]!.workspaceRoot = workspace
      const directory = path.join(workspace, '.workflow', 'runs', 'run')
      await mkdir(directory, { recursive: true })
      const planPath = path.join(directory, 'delivery-plan.md')
      await writeFile(planPath, document())
      const failed = await prepareDevelopmentDeliveryPlanHandoff(current, now)
      expect(failed.plan).toBeNull()
      expect(failed.issues.join(' ')).toContain('coverage_contract')
      expect(current.workflowRuns![0]!.artifacts).toEqual([])
      await writeFile(planPath, document(contract(current)))
      const ready = await prepareDevelopmentDeliveryPlanHandoff(current, now)
      expect(ready.issues).toEqual([])
      expect(ready.plan).toEqual(tasks)
      expect(await readFile(planPath, 'utf8')).toContain('coverage_contract')
    } finally { await rm(workspace, { recursive: true, force: true }) }
  })
})
