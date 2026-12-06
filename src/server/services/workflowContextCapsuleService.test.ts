import { describe, expect, it } from 'bun:test'
import {
  attachWorkflowContextCapsule,
  contextCapsulePrompt,
  createWorkflowContextCapsule,
} from './workflowContextCapsuleService.js'
import type { WorkflowSessionState } from './workflowTypes.js'

function state(): WorkflowSessionState {
  return {
    schemaVersion: 1,
    sessionId: 'session-1',
    mode: 'workflow',
    template: { id: 'feature-extension-workflow-v8', version: '20', source: 'pack', snapshotId: 'v20', sourceState: 'current' },
    templateIdentity: { id: 'feature-extension-workflow-v8', version: '20', source: 'pack' },
    sourceTemplateStatus: 'current',
    status: 'running',
    workflowStatus: 'running',
    activeWorkflowRunId: 'session-1-run-1',
    activePhaseId: 'feature-scope',
    phases: [
      { id: 'feature-scope', index: 0, status: 'running', artifactPointers: [{ kind: 'phase-artifact', sessionId: 'session-1', artifactId: 'feature-delta', schemaVersion: 1, createdAt: '2026-09-17T00:00:00.000Z' }] },
      { id: 'feature-implement', index: 1, status: 'created', artifactPointers: [] },
    ],
    phaseRuns: [],
    transitionHistory: [],
    artifactIndex: [],
    finalReportRef: null,
    stateVersion: 7,
    revision: 7,
    createdAt: '2026-09-17T00:00:00.000Z',
    updatedAt: '2026-09-17T00:00:00.000Z',
    runtimeContract: {
      schemaVersion: 1,
      migrationStatus: 'current',
      phaseStates: {
        'feature-scope': {
          phaseId: 'feature-scope',
          workStatus: 'ready-for-review',
          eligibility: 'eligible',
          blockerReasons: [],
          issues: [{
            id: 'issue-1', phaseId: 'feature-scope', sessionId: 'session-1', createdAt: '2026-09-17T00:00:00.000Z', updatedAt: '2026-09-17T00:00:00.000Z', source: 'runtime', status: 'resolved', blocksCompletion: false, blockingReason: 'old hypothesis excluded', createdStateVersion: 4,
          }],
          artifactRequirements: [], checks: [],
          taskSnapshots: [
            { taskId: 'task-1', sessionId: 'session-1', phaseId: 'feature-scope', stateVersion: 7, status: 'succeeded', updatedAt: '2026-09-17T00:00:00.000Z', batchId: 'B1', workflowRole: 'coder' },
            { taskId: 'task-2', sessionId: 'session-1', phaseId: 'feature-scope', stateVersion: 7, status: 'pending', updatedAt: '2026-09-17T00:00:00.000Z', batchId: 'B2', workflowRole: 'coder' },
          ],
          evaluatedAt: '2026-09-17T00:00:00.000Z',
        },
      },
      audit: [],
    },
  }
}

describe('workflow context capsule', () => {
  it('keeps legacy states without capsules unchanged', () => {
    expect(contextCapsulePrompt(state())).toBe('')
  })
  it('distinguishes the latest repair from cumulative recorded files in final delivery without claiming git proof', () => {
    const session = state()
    session.templateIdentity.id = 'efficient-constrained-dev-debug-workflow-v5'
    session.phases.push({ id: 'final-handoff', index: 2, status: 'running', artifactPointers: [] })
    session.activePhaseId = 'final-handoff'
    const earlier = createWorkflowContextCapsule(session, {
      fromPhaseId: 'feature-scope', toPhaseId: 'feature-implement', createdAt: session.updatedAt,
      handoff: { changedFiles: ['index.html', 'styles.css', 'app.js'] },
    })
    attachWorkflowContextCapsule(session, earlier)
    const foreignRun = { ...earlier, id: 'other-run', runId: 'other-run', modifiedFiles: ['foreign-run.ts'] }
    const foreignSession = { ...earlier, id: 'other-session', sessionId: 'other-session', modifiedFiles: ['foreign-session.ts'] }
    const future = { ...earlier, id: 'future', sourceStateVersion: 999, modifiedFiles: ['future.ts'] }
    session.contextCapsules!.push(foreignRun, foreignSession, future)
    session.stateVersion++
    const latest = createWorkflowContextCapsule(session, {
      fromPhaseId: 'feature-implement', toPhaseId: 'final-handoff', createdAt: session.updatedAt,
      handoff: { changedFiles: ['app.js'] },
    })
    attachWorkflowContextCapsule(session, latest)
    const before = JSON.stringify(session)
    const prompt = contextCapsulePrompt(session)
    expect(prompt).toContain('"recordedFiles": [\n      "index.html",\n      "styles.css",\n      "app.js"')
    expect(prompt).toContain(earlier.id)
    expect(prompt).toContain(latest.id)
    expect(prompt).not.toContain('foreign-run.ts')
    expect(prompt).not.toContain('foreign-session.ts')
    expect(prompt).not.toContain('future.ts')
    expect(prompt).toContain('not an exhaustive or Git-verified diff')
    expect(prompt).toContain('workflow Git checkpoints')
    expect(latest.modifiedFiles).toEqual(['app.js'])
    expect(JSON.stringify(session)).toBe(before)
  })

  it('does not aggregate unrelated legacy capsules without an explicit current run id', () => {
    const session = state()
    session.templateIdentity.id = 'efficient-constrained-dev-debug-workflow-v5'
    session.activePhaseId = 'feature-implement'
    const capsule = createWorkflowContextCapsule(session, {
      fromPhaseId: 'feature-scope', toPhaseId: 'feature-implement', createdAt: session.updatedAt,
      handoff: { changedFiles: ['latest.js'] },
    })
    attachWorkflowContextCapsule(session, capsule)
    session.contextCapsules!.push({ ...capsule, id: 'old', modifiedFiles: ['old.js'] })
    delete session.activeWorkflowRunId
    const prompt = contextCapsulePrompt(session)
    expect(prompt).not.toContain('old.js')
    expect(prompt).toContain('current run identity is unavailable')
  })
  it('deduplicates canonical handoff aliases without dropping unique facts or mutating stored recovery data', () => {
    const session = state()
    session.templateIdentity.id = 'efficient-constrained-dev-debug-workflow-v5'
    const capsule = createWorkflowContextCapsule(session, {
      fromPhaseId: 'feature-scope', toPhaseId: 'feature-implement', createdAt: '2026-09-17T01:00:00.000Z',
      handoff: {
        requirements: ['preserve-unique-requirement'], decisions: ['accepted-choice'],
        changedFiles: ['src/preserved.ts'], evidence: ['fixture-pass'],
        excludedCauses: ['excluded-cause'], risks: ['known-risk'], nextPhaseInputs: ['next-action'],
        customDetail: { nonstandardFact: 'keep-custom-detail' },
      },
    })
    attachWorkflowContextCapsule(session, capsule)
    const before = JSON.stringify(session)
    const prompt = contextCapsulePrompt(session)
    for (const fact of ['preserve-unique-requirement', 'accepted-choice', 'src/preserved.ts', 'fixture-pass', 'excluded-cause', 'known-risk', 'next-action']) {
      expect(prompt.split(fact)).toHaveLength(2)
    }
    expect(prompt).toContain('keep-custom-detail')
    expect(prompt).not.toContain('runChangeSummary')
    expect(JSON.stringify(session)).toBe(before)
  })

  it('preserves specialized handoff aliases and canonical alias details that differ from normalized facts', () => {
    const session = state()
    const capsule = createWorkflowContextCapsule(session, {
      fromPhaseId: 'feature-scope', toPhaseId: 'feature-implement', createdAt: '2026-09-17T01:00:00.000Z',
      handoff: { requirements: ['specialized-requirement'], evidence: [{ command: 'npm test', outcome: 'pass' }] },
    })
    attachWorkflowContextCapsule(session, capsule)
    expect(contextCapsulePrompt(session)).toContain('"requirements"')
    session.templateIdentity.id = 'efficient-constrained-dev-debug-workflow-v5'
    expect(contextCapsulePrompt(session)).toContain('"command"')
  })

  it('renders accepted handoff facts once without replaying nested submissions or changing stored data', () => {
    const session = state()
    session.phases[0]!.artifactPointers[0]!.submission = {
      phaseId: 'feature-scope', status: 'blocked', stateVersion: 1,
      handoff: { summary: 'obsolete-recovery-payload' }, rationale: 'old attempt', evidence: [],
    }
    const capsule = createWorkflowContextCapsule(session, {
      fromPhaseId: 'feature-scope', toPhaseId: 'feature-implement', createdAt: '2026-09-17T01:00:00.000Z',
      handoff: { userRequirements: ['unique-required-fact'], summary: 'accepted summary' },
    })
    attachWorkflowContextCapsule(session, capsule)
    const stored = JSON.stringify(capsule)
    const prompt = contextCapsulePrompt(session)
    expect(prompt.split('unique-required-fact')).toHaveLength(2)
    expect(prompt).not.toContain('obsolete-recovery-payload')
    expect(prompt).toContain('accepted summary')
    expect(prompt).toContain('feature-delta')
    expect(JSON.stringify(capsule)).toBe(stored)
    expect(stored).toContain('obsolete-recovery-payload')
  })

  it('creates a stable structured handoff from accepted state and completion handoff', () => {
    const capsule = createWorkflowContextCapsule(state(), {
      fromPhaseId: 'feature-scope',
      toPhaseId: 'feature-implement',
      createdAt: '2026-09-17T01:00:00.000Z',
      handoff: {
        userRequirements: ['translate multiple subtitle files'],
        userDecisions: ['keep the current export format'],
        modifiedFiles: ['src/queue.ts'],
        verificationEvidence: ['fixture passes'],
        unresolvedRisks: ['provider quota'],
        nextActions: ['implement B2'],
      },
    })

    expect(capsule).toMatchObject({
      schemaVersion: 1,
      sessionId: 'session-1',
      runId: 'session-1-run-1',
      fromPhaseId: 'feature-scope',
      toPhaseId: 'feature-implement',
      sourceStateVersion: 7,
      userRequirements: ['translate multiple subtitle files'],
      userDecisions: ['keep the current export format'],
      completedTaskIds: ['task-1'],
      incompleteTaskIds: ['task-2'],
      modifiedFiles: ['src/queue.ts'],
      excludedIssues: ['old hypothesis excluded'],
      unresolvedRisks: ['provider quota'],
      nextActions: ['implement B2'],
    })
    expect(capsule.sourceHash).toMatch(/^sha256-[a-f0-9]{64}$/)
    expect(capsule.artifactRefs).toEqual([expect.objectContaining({ artifactId: 'feature-delta' })])
  })

  it('attaches one capsule idempotently and exposes only the active capsule to the next phase', () => {
    const session = state()
    const capsule = createWorkflowContextCapsule(session, {
      fromPhaseId: 'feature-scope',
      toPhaseId: 'feature-implement',
      createdAt: '2026-09-17T01:00:00.000Z',
      handoff: { summary: 'scope confirmed' },
    })

    attachWorkflowContextCapsule(session, capsule)
    attachWorkflowContextCapsule(session, capsule)

    expect(session.contextCapsules).toHaveLength(1)
    expect(session.activeContextCapsuleId).toBe(capsule.id)
    expect(session.nextPhaseContextStrategy).toBe('capsule')
    expect(contextCapsulePrompt(session)).toContain('scope confirmed')
    expect(contextCapsulePrompt(session)).not.toContain('future phase')
  })
})
