import { describe, expect, test, spyOn } from 'bun:test'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { toWorkflowTemplate } from './workflowRuntimeTemplateService.js'
import { validateAndNormalizeWorkflowTemplate } from './workflowTemplateValidation.js'
import raw from './__fixtures__/workflow-upgrade/official-v35.workflow.json'
import rawV36 from './__fixtures__/workflow-upgrade/official-v36.workflow.json'
import rawV37 from './__fixtures__/workflow-upgrade/official-v37.workflow.json'
import runtimeV37 from './__fixtures__/workflow-upgrade/official-v37-runtime.snapshot.json'
import current from '../../../workflows/efficient-constrained-dev-debug-workflow-v5/workflows/efficient-constrained-dev-debug-workflow-v5.workflow.json'
import { assessWorkflowTemplateUpgrade, applyWorkflowTemplateUpgrade, workflowTemplateRulesHash, WorkflowTemplateUpgradeService } from './workflowTemplateUpgradeService.js'
import { WorkflowSessionStateService } from './workflowSessionStateService.js'
import type { WorkflowSessionState, WorkflowTemplate } from './workflowTypes.js'

function fixture() {
  const validated = validateAndNormalizeWorkflowTemplate({ ...raw, source: 'pack' }, { basePath: 'fixture', source: 'import' })
  if (!validated.template) throw new Error('invalid official fixture')
  const old = toWorkflowTemplate(validated.template)
  const target = structuredClone(old)
  target.version = '36'
  target.phases[0]!.instructions += '\nPublic research capability'
  const state = { sessionId: 'old', stateVersion: 7, revision: 7, runStatus: 'paused', template: old,
    templateSnapshot: old, templateIdentity: { id: old.id, source: old.source, version: old.version },
    runtimeContract: { schemaVersion: 1, migrationStatus: 'current', phaseStates: {}, audit: [] },
    phases: [], artifactIndex: [{ id: 'retained' }], unknownField: { retained: true } } as unknown as WorkflowSessionState
  return { old, target, state }
}

describe('explicit workflow template upgrade', () => {
  test('previews v36 to v38 local validation changes without replacing the old snapshot until confirmed', () => {
    const normalize = (value: typeof rawV36 | typeof current) => toWorkflowTemplate(validateAndNormalizeWorkflowTemplate({ ...value, source: 'pack' }, { basePath: 'fixture', source: 'import' }).template!)
    const source = normalize(rawV36); const target = normalize(current)
    const { state } = fixture()
    Object.assign(state, { template: source, templateSnapshot: source, templateIdentity: { id: source.id, source: source.source, version: source.version } })
    const preview = assessWorkflowTemplateUpgrade(state, target)
    expect(preview.blockers).toEqual([])
    expect(preview.eligible).toBe(true)
    expect(preview.changes.join('\n')).toContain('本地页面验证')
    expect(state.templateSnapshot?.version).toBe('36')
    const upgraded = applyWorkflowTemplateUpgrade(state, target, preview)
    expect(upgraded.templateSnapshot?.version).toBe('38')
    expect(upgraded.runStatus).toBe('paused')
    expect(assessWorkflowTemplateUpgrade(upgraded, target).alreadyCurrent).toBe(true)
  })
  test('upgrades both official v37 rules and the actual frozen v37 runtime snapshot explicitly and idempotently', () => {
    const normalize = (value: object) => toWorkflowTemplate(validateAndNormalizeWorkflowTemplate({ ...value, source: 'pack' }, { basePath: 'fixture', source: 'import' }).template!)
    const target = normalize(current)
    for (const source of [normalize(rawV37), structuredClone(runtimeV37) as unknown as WorkflowTemplate]) {
      const { state } = fixture()
      Object.assign(state, { templateSnapshot: source, templateIdentity: { id: source.id, source: source.source, version: source.version } })
      const preview = assessWorkflowTemplateUpgrade(state, target)
      expect(preview.blockers).toEqual([])
      expect(preview.changes.join('\n')).toContain('受管预览')
      expect(state.templateSnapshot?.version).toBe('37')
      const upgraded = applyWorkflowTemplateUpgrade(state, target, preview)
      expect(upgraded.templateSnapshot?.version).toBe('38')
      expect(upgraded.runStatus).toBe('paused')
      expect(applyWorkflowTemplateUpgrade(upgraded, target, preview)).toEqual(upgraded)
      source.phases[0]!.instructions += ' custom'
      expect(assessWorkflowTemplateUpgrade(state, target).eligible).toBe(false)
    }
  })
  test('recognizes frozen official v35 and migrates missing history additively', () => {
    const { state, target } = fixture()
    const preview = assessWorkflowTemplateUpgrade(state, target)
    expect(preview.eligible).toBe(true)
    const upgraded = applyWorkflowTemplateUpgrade(state, target, preview)
    expect(upgraded.runStatus).toBe('paused')
    expect(upgraded.artifactIndex).toEqual(state.artifactIndex)
    expect(upgraded.unknownField).toEqual(state.unknownField)
    expect(upgraded.templateUpgradeHistory).toHaveLength(1)
    expect(state.templateUpgradeHistory).toBeUndefined()
    expect(applyWorkflowTemplateUpgrade(upgraded, target, preview)).toEqual(upgraded)
  })
  test('refuses modified rules, incompatible mappings and corrupted snapshot hashes', () => {
    const { state, target } = fixture()
    state.templateSnapshot!.phases[0]!.instructions += ' custom'
    expect(assessWorkflowTemplateUpgrade(state, target).eligible).toBe(false)
    const clean = fixture()
    clean.target.phases.reverse()
    expect(assessWorkflowTemplateUpgrade(clean.state, clean.target).eligible).toBe(false)
    clean.state.templateSnapshotHash = 'wrong'
    expect(assessWorkflowTemplateUpgrade(clean.state, target).eligible).toBe(false)
  })
  test('requires paused quiescence and fresh version plus target confirmation', () => {
    const { state, target } = fixture()
    const preview = assessWorkflowTemplateUpgrade(state, target)
    for (const patch of [{ runStatus: 'running' }, { pendingConfirmation: {} }, { pendingRoute: {} }]) {
      expect(assessWorkflowTemplateUpgrade({ ...state, ...patch } as WorkflowSessionState, target).eligible).toBe(false)
    }
    expect(() => applyWorkflowTemplateUpgrade({ ...state, stateVersion: 8 }, target, preview)).toThrow()
    target.phases[0]!.instructions += ' changed after preview'
    expect(() => applyWorkflowTemplateUpgrade(state, target, preview)).toThrow()
  })
  test('source/package metadata never permits modified behavior', () => {
    const { old } = fixture()
    expect(workflowTemplateRulesHash({ ...old, source: 'user', registryKey: 'user:local' })).toBe(workflowTemplateRulesHash(old))
  })
  test('blocks unresolved questions, running tasks, busy runtime, and incomplete migration', () => {
    const { state, target } = fixture()
    for (const completion of [
      { issues: [{ status: 'open' }], taskSnapshots: [] },
      { issues: [{ status: 'answered-pending-processing' }], taskSnapshots: [] },
      { issues: [], taskSnapshots: [{ status: 'running' }] },
    ]) {
      state.runtimeContract!.phaseStates = { phase: completion as never }
      expect(assessWorkflowTemplateUpgrade(state, target).eligible).toBe(false)
    }
    state.runtimeContract!.phaseStates = {}
    expect(assessWorkflowTemplateUpgrade(state, target, true).eligible).toBe(false)
    state.runtimeContract!.migrationStatus = 'needs-rebuild'
    expect(assessWorkflowTemplateUpgrade(state, target).eligible).toBe(false)
  })
  test('old-format state persists once through versioned transaction; failed saves cannot report success', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'workflow-upgrade-'))
    const previousConfig = process.env.CLAUDE_CONFIG_DIR
    process.env.CLAUDE_CONFIG_DIR = root
    try {
      const { state, target } = fixture()
      Object.assign(state, { schemaVersion: 2, mode: 'workflow', status: 'active', workflowStatus: 'active', activePhaseId: null, phaseRuns: [], transitionHistory: [], artifactIndex: [], finalReportRef: null, createdAt: '2026-05-20T00:00:00Z', updatedAt: '2026-05-20T00:00:00Z' })
      const states = new WorkflowSessionStateService()
      await states.writeState(state.sessionId, state)
      const officialPreview = await new WorkflowTemplateUpgradeService(states).preview(state.sessionId)
      expect(officialPreview.blockers).toEqual([])
      expect(officialPreview.targetVersion).toBe('38')
      expect(officialPreview.changes.filter(change => change.includes('无需搜索 Key'))).toHaveLength(2)
      const service = new WorkflowTemplateUpgradeService(states, async () => target)
      const preview = await service.preview(state.sessionId)
      expect(preview.eligible).toBe(true)
      const failure = spyOn(states, 'updateState').mockRejectedValueOnce(new Error('disk full'))
      await expect(service.confirm(state.sessionId, preview)).rejects.toThrow('disk full')
      failure.mockRestore()
      expect((await states.readState(state.sessionId)).state!.templateSnapshot!.version).toBe('35')
      const first = await service.confirm(state.sessionId, preview)
      expect(first.changed).toBe(true)
      expect(first.state.stateVersion).toBe(preview.stateVersion + 1)
      const replay = await service.confirm(state.sessionId, preview)
      expect(replay.changed).toBe(false)
      expect(replay.state.stateVersion).toBe(first.state.stateVersion)
      expect(replay.state.templateUpgradeHistory).toHaveLength(1)
      expect(replay.state.unknownField).toEqual({ retained: true })
    } finally {
      if (previousConfig === undefined) delete process.env.CLAUDE_CONFIG_DIR
      else process.env.CLAUDE_CONFIG_DIR = previousConfig
      await fs.rm(root, { recursive: true, force: true })
    }
  })
})
