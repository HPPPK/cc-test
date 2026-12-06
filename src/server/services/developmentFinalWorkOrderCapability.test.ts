import { expect, test } from 'bun:test'
import type { WorkflowSessionState } from './workflowTypes.js'
import { hasDevelopmentFinalWorkOrderEditCapability } from './developmentFinalWorkOrderCapability.js'

function fixture(): WorkflowSessionState {
  return { mode: 'workflow', activePhaseId: 'finish-memory', workflowStatus: 'running',
    templateIdentity: { id: 'efficient-constrained-dev-debug-workflow-v5' },
    template: { id: 'efficient-constrained-dev-debug-workflow-v5' },
    templateSnapshot: { id: 'efficient-constrained-dev-debug-workflow-v5', phases: [{ id: 'finish-memory', toolPolicy: { allowedTools: ['Read', 'workflow_artifact_write'] } }] },
  } as WorkflowSessionState
}

test('declared final work-order capability is pure and retains template identity precedence', () => {
  let state = fixture()
  const original = JSON.stringify(state)
  expect(hasDevelopmentFinalWorkOrderEditCapability(state)).toBe(true)
  expect(JSON.stringify(state)).toBe(original)
  const { templateIdentity: _identity, ...legacySnapshot } = state
  state = legacySnapshot as WorkflowSessionState
  expect(hasDevelopmentFinalWorkOrderEditCapability(state)).toBe(true)
  state.templateSnapshot!.id = 'other-template'
  expect(hasDevelopmentFinalWorkOrderEditCapability(state)).toBe(false)
  delete state.templateSnapshot
  expect(hasDevelopmentFinalWorkOrderEditCapability(state)).toBe(false)
})

test.each(['tool-policy', 'runtime-tools', 'runtime-access', 'runtime-actions'] as const)('recognizes the existing artifact capability declaration: %s', source => {
  const state = fixture()
  const phase = state.templateSnapshot!.phases[0]!
  phase.toolPolicy = undefined
  if (source === 'tool-policy') phase.toolPolicy = { allowedTools: [' WORKFLOW_ARTIFACT_WRITE '] }
  if (source === 'runtime-tools') phase.runtimeContract = { allowedTools: ['workflow_artifact_write'] }
  if (source === 'runtime-access') phase.runtimeContract = { toolAccess: { allowed: ['workflow_artifact_write'] } }
  if (source === 'runtime-actions') phase.runtimeContract = { allowedActions: ['workflow_artifact_write'] }
  expect(hasDevelopmentFinalWorkOrderEditCapability(state)).toBe(true)
})

test('does not invent authority for another workflow, phase, missing declaration or terminal session', () => {
  expect(hasDevelopmentFinalWorkOrderEditCapability(null)).toBe(false)
  expect(hasDevelopmentFinalWorkOrderEditCapability(undefined)).toBe(false)
  for (const mutate of [
    (state: WorkflowSessionState) => { state.mode = 'dialogue' as WorkflowSessionState['mode'] },
    (state: WorkflowSessionState) => { state.activePhaseId = 'scope-plan' },
    (state: WorkflowSessionState) => { state.templateIdentity!.id = 'feature-extension-workflow-v8' },
    (state: WorkflowSessionState) => { state.templateIdentity!.id = 'debug-repair-workflow-v8' },
    (state: WorkflowSessionState) => { state.templateIdentity!.id += '-copy' },
    (state: WorkflowSessionState) => { state.templateSnapshot!.phases = [] },
    (state: WorkflowSessionState) => { state.templateSnapshot!.phases[0]!.toolPolicy = undefined },
    (state: WorkflowSessionState) => { state.workflowStatus = 'completed' },
    (state: WorkflowSessionState) => { state.workflowStatus = 'cancelled' },
    (state: WorkflowSessionState) => { state.workflowStatus = 'failed' },
  ]) {
    const state = fixture()
    mutate(state)
    expect(hasDevelopmentFinalWorkOrderEditCapability(state)).toBe(false)
  }
})

test.each(['tool-disallowed', 'tool-forbidden', 'runtime-disallowed', 'runtime-forbidden'] as const)('preserves explicit Edit denial: %s', source => {
  const state = fixture()
  const phase = state.templateSnapshot!.phases[0]!
  if (source === 'tool-disallowed') phase.toolPolicy!.disallowedTools = ['Edit']
  if (source === 'tool-forbidden') phase.toolPolicy!.forbidden = ['Edit']
  if (source === 'runtime-disallowed') phase.runtimeContract = { disallowedTools: ['Edit'] }
  if (source === 'runtime-forbidden') phase.runtimeContract = { toolAccess: { forbidden: ['Edit'] } }
  expect(hasDevelopmentFinalWorkOrderEditCapability(state)).toBe(false)
})

test('retains the existing alias meanings without broadening exact unrelated tool bans', () => {
  for (const alias of ['edit', 'apply_patch', 'repair', 'change files', 'write']) {
    const state = fixture()
    state.templateSnapshot!.phases[0]!.toolPolicy!.forbidden = [alias]
    expect(hasDevelopmentFinalWorkOrderEditCapability(state)).toBe(false)
  }
  for (const tool of ['Write', 'MultiEdit', 'NotebookEdit', 'Read', 'inspect', 'question', 'Agent', 'subagent', 'Bash', 'PowerShell', 'test', 'build', 'lint', 'preview', 'terminal command', 'workflow_artifact_write']) {
    const state = fixture()
    state.templateSnapshot!.phases[0]!.toolPolicy!.forbidden = [tool]
    expect(hasDevelopmentFinalWorkOrderEditCapability(state)).toBe(true)
  }
})

test('keeps structured tool policy precedence and conservative legacy action inference', () => {
  const state = fixture()
  const phase = state.templateSnapshot!.phases[0]!
  phase.actionPolicy = { allowedActions: [], forbiddenActions: ['Create, edit or delete source files'] }
  expect(hasDevelopmentFinalWorkOrderEditCapability(state)).toBe(true)
  phase.toolPolicy = undefined
  phase.runtimeContract = { allowedActions: ['workflow_artifact_write'] }
  expect(hasDevelopmentFinalWorkOrderEditCapability(state)).toBe(false)
  phase.actionPolicy.forbiddenActions = []
  phase.runtimeContract.forbiddenActions = ['production edit']
  expect(hasDevelopmentFinalWorkOrderEditCapability(state)).toBe(false)
  phase.runtimeContract.forbiddenActions = ['Do not execute tests']
  expect(hasDevelopmentFinalWorkOrderEditCapability(state)).toBe(true)
})
