import { invokeUncheckedFixture } from '../__tests__/fixtureAssertions.js'
import type { WorkflowPhaseIssue } from './workflowTypes.js'
import { describe, expect, test } from 'bun:test'
import {
  applyWorkflowPhaseProgress,
  getWorkflowCompletionEligibility,
  markAskUserQuestionIssuesStale,
  migrateWorkflowRuntimeContract,
  rebuildWorkflowCompletionContract,
  recordAskUserQuestionAnswer,
  recordAskUserQuestionIssue,
  recalculateWorkflowCompletionEligibility,
  getWorkflowQuestionReplay,
  getWorkflowQuestionReaskViolation,
  hasOpenWorkflowQuestionReplay,
  reconcileWorkflowQuestionReplayWait,
  migrateWorkflowQuestionBindings,
} from './workflowCompletionGate.js'
import type { WorkflowSessionState, WorkflowTemplate } from './workflowTypes.js'

const NOW = '2026-07-23T00:00:00.000Z'
const SESSION_ID = 'workflow-completion-gate-test'
const PHASE_ID = 'analysis'

function template(): WorkflowTemplate {
  return {
    schemaVersion: 1,
    id: 'generic-completion-contract',
    source: 'builtin',
    version: '1',
    displayName: 'Generic completion contract',
    description: 'Fixture',
    phases: [{
      id: PHASE_ID,
      label: 'Analysis',
      instructions: 'Produce the required decision artifact.',
      skillDeclarations: [],
      requiredArtifacts: [{ id: 'decision-record', kind: 'markdown', description: 'Decision record', required: true }],
      completionCriteria: ['Decision record was reviewed.'],
      transitionAuthority: 'user-confirmation',
    }],
  }
}

function legacyState(): WorkflowSessionState {
  const snapshot = template()
  return {
    schemaVersion: 1,
    sessionId: SESSION_ID,
    mode: 'workflow',
    template: { id: snapshot.id, source: snapshot.source, version: String(snapshot.version), snapshotId: 'fixture', sourceState: 'current' },
    templateSnapshot: snapshot,
    templateIdentity: { id: snapshot.id, source: snapshot.source, version: String(snapshot.version), registryKey: 'fixture', contentHash: 'fixture' },
    sourceTemplateStatus: 'current',
    status: 'running',
    workflowStatus: 'running',
    runStatus: 'active',
    activePhaseId: PHASE_ID,
    phases: [{ id: PHASE_ID, index: 0, status: 'running', artifactPointers: [] }],
    phaseRuns: [],
    transitionHistory: [],
    artifactIndex: [{ kind: 'phase-artifact', sessionId: SESSION_ID, artifactId: 'decision-record', schemaVersion: 1, createdAt: NOW }],
    finalReportRef: null,
    stateVersion: 7,
    revision: 3,
    createdAt: NOW,
    updatedAt: NOW,
  }
}

describe('workflow completion contract', () => {
  test('historical pause or stop evidence prevents repairing an overwritten question wait until an explicit resume', () => {
    const base = rebuildWorkflowCompletionContract(legacyState(), template(), NOW, 'Fixture')
    base.templateIdentity!.id = 'efficient-constrained-dev-debug-workflow-v5'
    const question = { id: 'framing', prompt: 'Confirm framing?' }
    const waiting = recordAskUserQuestionIssue(base, { requestId: 'first', questions: [question], now: NOW })
    for (const decision of ['paused', 'stopped', 'cancelled'] as const) {
      const protectedWait = { ...waiting, transitionHistory: [{ transitionId: decision, fromPhaseId: PHASE_ID,
        toPhaseId: PHASE_ID, authority: 'system' as const, decision, completionCheckId: null, createdAt: NOW }] }
      const answered = recordAskUserQuestionAnswer(protectedWait, { requestId: 'first', answers: { framing: 'Yes' }, now: NOW })
      const replay = getWorkflowQuestionReplay(answered, [question])
      expect(answered.runStatus).toBe('waiting_for_user')
      expect(reconcileWorkflowQuestionReplayWait(answered, replay.issueIds, NOW)).toBe(answered)
      const resumed = { ...answered, transitionHistory: [...answered.transitionHistory,
        { ...protectedWait.transitionHistory[0]!, transitionId: 'resume', decision: 'resumed' as const }] }
      expect(reconcileWorkflowQuestionReplayWait(resumed, replay.issueIds, NOW).runStatus).toBe('active')
      const retried = { ...answered, transitionHistory: [...answered.transitionHistory,
        { ...protectedWait.transitionHistory[0]!, transitionId: 'retry', decision: undefined, action: 'retry' as const, result: 'accepted' as const }] }
      expect(reconcileWorkflowQuestionReplayWait(retried, replay.issueIds, NOW).runStatus).toBe('active')
    }
    const pausedRun = { ...waiting, activeWorkflowRunId: 'paused-run', workflowRuns: [{
      id: 'paused-run', templateId: base.templateIdentity!.id, status: 'paused' as const,
      currentPhaseId: PHASE_ID, artifacts: [], history: [], createdAt: NOW, updatedAt: NOW,
    }] }
    const answered = recordAskUserQuestionAnswer(pausedRun, { requestId: 'first', answers: { framing: 'Yes' }, now: NOW })
    expect(answered.runStatus).toBe('waiting_for_user')
    expect(reconcileWorkflowQuestionReplayWait(answered, getWorkflowQuestionReplay(answered, [question]).issueIds, NOW)).toBe(answered)
  })
  test('a failed unanswered card can be retried without colliding with its stale stable ID', () => {
    const base = rebuildWorkflowCompletionContract(legacyState(), template(), NOW, 'Fixture')
    base.templateIdentity!.id = 'efficient-constrained-dev-debug-workflow-v5'
    const question = { id: 'framing', prompt: 'Confirm framing?' }
    const first = recordAskUserQuestionIssue(base, { requestId: 'failed', questions: [question], now: NOW })
    const stale = markAskUserQuestionIssuesStale(first, { requestId: 'failed', now: NOW, rationale: 'Delivery failed.' })
    const retry = recordAskUserQuestionIssue(stale, { requestId: 'retry', questions: [question], now: NOW })
    expect(retry.runtimeContract!.phaseStates[PHASE_ID]!.issues).toHaveLength(2)
    expect(retry.runtimeContract!.phaseStates[PHASE_ID]!.issues[1]).toMatchObject({ status: 'open', questionRequestId: 'retry', decisionRound: 0 })
  })
  test('question replay maps IDs, retains unknown questions, validates reasks and recovers only evidenced question waits', () => {
    const base = rebuildWorkflowCompletionContract(legacyState(), template(), NOW, 'Fixture')
    base.templateIdentity!.id = 'efficient-constrained-dev-debug-workflow-v5'
    const question = { id: 'framing', prompt: 'Confirm framing?', blocksCompletion: true }
    const issued = recordAskUserQuestionIssue(base, { requestId: 'first', questions: [question], now: NOW })
    expect(hasOpenWorkflowQuestionReplay(issued, [question])).toBe(true)
    expect(getWorkflowQuestionReplay(issued, [question]).questions).toEqual([question])
    expect(getWorkflowQuestionReaskViolation(issued, [{ ...question, reask: { issueId: 'missing', reason: '' } }])).toContain('REASK_INVALID')
    const answered = recordAskUserQuestionAnswer(issued, { requestId: 'first', answers: { framing: 'Yes' }, now: NOW })
    const issue = answered.runtimeContract!.phaseStates[PHASE_ID]!.issues[0]!
    const replay = getWorkflowQuestionReplay(answered, [{ ...question, id: 'changed-id' }, { id: 'separate', prompt: 'Another decision?' }])
    expect(replay.answers).toEqual({ 'changed-id': 'Yes' })
    expect(replay.questions).toHaveLength(1)
    expect(getWorkflowQuestionReaskViolation(answered, [{ ...question, reask: { issueId: issue.id, reason: 'User changed direction.' } }])).toBeNull()
    const broken = { ...answered, runStatus: 'waiting_for_user' as const }
    expect(reconcileWorkflowQuestionReplayWait(broken, [issue.id], NOW).runStatus).toBe('active')
    expect(reconcileWorkflowQuestionReplayWait(broken, ['unproven'], NOW)).toBe(broken)
    const noAudit = { ...broken, runtimeContract: { ...broken.runtimeContract!, audit: [] } }
    expect(reconcileWorkflowQuestionReplayWait(noAudit, [issue.id], NOW)).toBe(noAudit)
    for (const runStatus of ['paused', 'stopped', 'blocked'] as const) {
      const controlled = { ...broken, runStatus }
      expect(reconcileWorkflowQuestionReplayWait(controlled, [issue.id], NOW)).toBe(controlled)
    }
    const old = structuredClone(answered)
    delete old.runtimeContract!.phaseStates[PHASE_ID]!.issues[0]!.decisionRound
    delete old.runtimeContract!.phaseStates[PHASE_ID]!.issues[0]!.questionFingerprint
    const migrated = migrateWorkflowQuestionBindings(old)
    expect(migrated.runtimeContract!.phaseStates[PHASE_ID]!.issues[0]!.decisionRound).toBe(0)
    expect(migrateWorkflowQuestionBindings(migrated)).toBe(migrated)
  })
  test('an answered identical question replay never recreates an execution wait', () => {
    const base = rebuildWorkflowCompletionContract(legacyState(), template(), NOW, 'Fixture')
    base.templateIdentity!.id = 'efficient-constrained-dev-debug-workflow-v5'
    const question = { id: 'framing', prompt: 'Confirm framing?', choices: [{ label: 'Yes' }, { label: 'No' }] }
    const issued = recordAskUserQuestionIssue(base, { requestId: 'first', questions: [question], now: NOW })
    const answered = recordAskUserQuestionAnswer(issued, { requestId: 'first', answers: { framing: 'Yes' }, now: NOW })
    const replay = recordAskUserQuestionIssue(answered, { requestId: 'second', questions: [question], now: NOW })
    expect(replay.runStatus).toBe('active')
    expect(replay.runtimeContract!.phaseStates[PHASE_ID]!.issues).toHaveLength(1)
  })

  test.each(['paused', 'stopped', 'blocked', 'cancelled'] as const)('question answers preserve a real %s execution boundary', runStatus => {
    const base = rebuildWorkflowCompletionContract(legacyState(), template(), NOW, 'Fixture')
    const issued = recordAskUserQuestionIssue(base, { requestId: 'question', questions: [{ id: 'framing', prompt: 'Confirm?' }], now: NOW })
    const answered = recordAskUserQuestionAnswer({ ...issued, runStatus }, { requestId: 'question', answers: { framing: 'Yes' }, now: NOW })
    expect(answered.runStatus).toBe(runStatus)
  })

  test('explicit reasking retains the previous decision and creates a new round', () => {
    const base = rebuildWorkflowCompletionContract(legacyState(), template(), NOW, 'Fixture')
    base.templateIdentity!.id = 'efficient-constrained-dev-debug-workflow-v5'
    const question = { id: 'framing', prompt: 'Confirm framing?' }
    const issued = recordAskUserQuestionIssue(base, { requestId: 'first', questions: [question], now: NOW })
    const answered = recordAskUserQuestionAnswer(issued, { requestId: 'first', answers: { framing: 'Yes' }, now: NOW })
    const issue = answered.runtimeContract!.phaseStates[PHASE_ID]!.issues[0]!
    const reasked = recordAskUserQuestionIssue(answered, { requestId: 'second', questions: [{ ...question, reask: { issueId: issue.id, reason: 'User requested a new decision.' } }], now: NOW })
    expect(reasked.runtimeContract!.phaseStates[PHASE_ID]!.issues).toHaveLength(2)
    expect(reasked.runtimeContract!.phaseStates[PHASE_ID]!.issues[0]!.answer).toEqual({ framing: 'Yes' })
    expect(reasked.runtimeContract!.phaseStates[PHASE_ID]!.issues[1]).toMatchObject({ decisionRound: 1, supersedesIssueId: issue.id, status: 'open' })
  })

  test('migrates legacy state fail-closed and requires an explicit rebuild and verified work', () => {
    const migrated = migrateWorkflowRuntimeContract(legacyState(), template(), NOW)

    expect(migrated.runtimeContract?.migrationStatus).toBe('needs-rebuild')
    expect(getWorkflowCompletionEligibility(migrated)).toMatchObject({ status: 'ineligible' })
    expect(getWorkflowCompletionEligibility(migrated).reasons.join(' ')).toContain('rebuilt')

    const rebuilt = rebuildWorkflowCompletionContract(migrated, template(), NOW, 'Re-evaluated current phase state.')
    expect(rebuilt.runtimeContract?.migrationStatus).toBe('current')
    expect(getWorkflowCompletionEligibility(rebuilt).status).toBe('ineligible')
    expect(getWorkflowCompletionEligibility(rebuilt).reasons).toEqual(expect.arrayContaining([
      'Phase work is not ready for completion review.',
      'Required artifact is not verified: decision-record',
      'Required completion check is not passed: completion-criteria:0',
    ]))
  })



  test('keeps old workflow fixtures compatible and strips malformed automatic recovery metadata', () => {
    const legacy = legacyState()
    const migratedLegacy = migrateWorkflowRuntimeContract(legacy, template(), NOW)
    expect(migratedLegacy).not.toHaveProperty('autoRecovery')
    expect(migratedLegacy).not.toHaveProperty('autoRecoveryAttempts')

    const malformed = {
      ...rebuildWorkflowCompletionContract(legacyState(), template(), NOW, 'Build the current contract before recovery metadata migration.'),
      autoRecovery: {
        phaseId: 'unknown-phase',
        startedAt: 'not-a-date',
        expiresAt: 'not-a-date',
        attempt: 0,
        source: 'unknown-source',
      },
      autoRecoveryAttempts: {
        run: { [PHASE_ID]: 1, invalid: -1 },
        invalid: 'not-a-record',
      },
    }
    const migrated = invokeUncheckedFixture(migrateWorkflowRuntimeContract, undefined, [malformed, template(), NOW])

    expect(migrated).not.toHaveProperty('autoRecovery')
    expect(migrated).toHaveProperty('autoRecoveryAttempts', { run: { [PHASE_ID]: 1 } })
  })

  test('upgrades a legacy timed recovery window to a one-time recovery credential', () => {
    const state = {
      ...rebuildWorkflowCompletionContract(legacyState(), template(), NOW, 'Build the current contract before recovery metadata migration.'),
      autoRecovery: {
        phaseId: PHASE_ID,
        startedAt: NOW,
        expiresAt: '2026-05-20T00:00:10.000Z',
        attempt: 1,
        source: 'phase-completion-blocked',
      },
    }

    const migrated = invokeUncheckedFixture(migrateWorkflowRuntimeContract, undefined, [state, template(), NOW]) as ReturnType<typeof migrateWorkflowRuntimeContract>

    expect(migrated.autoRecovery).toMatchObject({
      phaseId: PHASE_ID,
      startedAt: NOW,
      attempt: 1,
      source: 'phase-completion-blocked',
      credentialId: expect.stringContaining(PHASE_ID),
    })
    expect(migrated.autoRecovery).not.toHaveProperty('expiresAt')
  })

  test('drops recovery metadata that belongs to a phase which is no longer active', () => {
    const rebuilt = rebuildWorkflowCompletionContract(legacyState(), template(), NOW, 'Build the current contract before recovery metadata migration.')
    const activePhaseId = 'delivery-plan'
    const state = {
      ...rebuilt,
      activePhaseId,
      phases: [
        ...rebuilt.phases,
        { id: activePhaseId, index: 1, status: 'running', artifactPointers: [] },
      ],
      autoRecovery: {
        phaseId: PHASE_ID,
        startedAt: NOW,
        credentialId: `workflow-recovery:${PHASE_ID}:1`,
        attempt: 1,
        source: 'phase-completion-blocked',
      },
    }

    const migrated = invokeUncheckedFixture(migrateWorkflowRuntimeContract, undefined, [state, template(), NOW]) as ReturnType<typeof migrateWorkflowRuntimeContract>

    expect(migrated).not.toHaveProperty('autoRecovery')
  })

  test('keeps AskUserQuestion answers blocking until explicit processing and linked evidence are complete', () => {
    let state = rebuildWorkflowCompletionContract(legacyState(), template(), NOW, 'Re-evaluated current phase state.')
    state = applyWorkflowPhaseProgress(state, PHASE_ID, {
      type: 'work-ready-for-review', actor: 'user', rationale: 'The active phase work is ready for review.',
    }, NOW)
    state = applyWorkflowPhaseProgress(state, PHASE_ID, {
      type: 'artifact-satisfied', actor: 'user', artifactRequirementId: 'decision-record', artifactIds: ['decision-record'], rationale: 'Verified the decision record.',
    }, NOW)
    state = applyWorkflowPhaseProgress(state, PHASE_ID, {
      type: 'check-passed', actor: 'user', checkId: 'completion-criteria:0', evidenceArtifactIds: ['decision-record'], rationale: 'Reviewed the decision record.',
    }, NOW)
    expect(getWorkflowCompletionEligibility(state).status).toBe('eligible')

    state = recordAskUserQuestionIssue(state, {
      requestId: 'question-1',
      toolUseId: 'tool-1',
      questions: [{ id: 'decision-option', header: 'Decision', question: 'Which option should the phase use?', blocksCompletion: true }],
      now: NOW,
    })
    state = recordAskUserQuestionAnswer(state, {
      requestId: 'question-1',
      answers: { 'decision-option': 'Use option B.' },
      now: NOW,
    })
    const question = state.runtimeContract!.phaseStates[PHASE_ID]!.issues[0]!
    expect(question).toMatchObject({
      status: 'answered-pending-processing',
      blocksCompletion: true,
      answer: { 'decision-option': 'Use option B.' },
    })
    expect(getWorkflowCompletionEligibility(state).status).toBe('ineligible')

    state = applyWorkflowPhaseProgress(state, PHASE_ID, {
      type: 'process-issue',
      actor: 'user',
      issueId: question.id,
      status: 'resolved',
      artifactIds: ['decision-record'],
      checkIds: ['completion-criteria:0'],
      rationale: 'Applied the answer and verified the affected decision record.',
    }, NOW)
    expect(getWorkflowCompletionEligibility(state)).toMatchObject({ status: 'eligible', reasons: [] })
  })


  test('deduplicates managed workflow questions by stable content fingerprint across retries and answered state', () => {
    const base = rebuildWorkflowCompletionContract(legacyState(), template(), NOW, 'Re-evaluated current phase state.')
    let state = {
      ...base,
      template: { ...base.template, id: 'feature-extension-workflow-v8' },
      templateIdentity: { ...base.templateIdentity, id: 'feature-extension-workflow-v8' },
    }
    const question = {
      id: 'decision-option',
      header: 'Decision',
      question: 'Which option should the phase use?',
      options: [{ label: 'Option B', description: 'Use option B.' }],
      blocksCompletion: true,
    }

    state = recordAskUserQuestionIssue(state, {
      requestId: 'question-first',
      toolUseId: 'tool-first',
      questions: [question],
      now: NOW,
    })
    const firstIssue = state.runtimeContract!.phaseStates[PHASE_ID]!.issues[0]!
    state = recordAskUserQuestionIssue(state, {
      requestId: 'question-retry',
      toolUseId: 'tool-retry',
      questions: [{ ...question, question: '  Which option should the phase use?  ' }],
      now: '2026-09-17T00:01:00.000Z',
    })

    expect(state.runtimeContract!.phaseStates[PHASE_ID]!.issues).toHaveLength(1)
    expect(state.runtimeContract!.phaseStates[PHASE_ID]!.issues[0]).toMatchObject({
      id: firstIssue.id,
      questionRequestId: 'question-first',
      status: 'open',
    })
    expect(typeof state.runtimeContract!.phaseStates[PHASE_ID]!.issues[0]!.questionFingerprint).toBe('string')

    state = recordAskUserQuestionAnswer(state, {
      requestId: 'question-first',
      answers: { 'decision-option': 'Option B' },
      now: '2026-09-17T00:02:00.000Z',
    })
    state = recordAskUserQuestionIssue(state, {
      requestId: 'question-after-answer',
      toolUseId: 'tool-after-answer',
      questions: [question],
      now: '2026-09-17T00:03:00.000Z',
    })

    expect(state.runtimeContract!.phaseStates[PHASE_ID]!.issues).toHaveLength(1)
    expect(state.runtimeContract!.phaseStates[PHASE_ID]!.issues[0]?.status).toBe('answered-pending-processing')
  })

  test('records an AskUserQuestion without blocksCompletion as non-blocking', () => {
    let state = rebuildWorkflowCompletionContract(legacyState(), template(), NOW, 'Re-evaluated current phase state.')
    state = recordAskUserQuestionIssue(state, {
      requestId: 'optional-question',
      toolUseId: 'optional-tool-use',
      questions: [{ id: 'format', question: 'Which distribution format should the preview use?' }],
      now: NOW,
    })

    expect(state.runtimeContract!.phaseStates[PHASE_ID]!.issues[0]).toMatchObject({
      status: 'open',
      blocksCompletion: false,
    })
  })

  test('persists full AskUserQuestion card input so an open workflow question can be rendered again after restart', () => {
    let state = rebuildWorkflowCompletionContract(legacyState(), template(), NOW, 'Re-evaluated current phase state.')
    const questions = [{
      id: 'authorize-b01',
      header: 'B01 authorization',
      question: 'Allow the workflow to create the project skeleton?',
      blocksCompletion: true,
      choices: [
        { id: 'allow', label: 'Allow (Recommended)', description: 'Create the approved local skeleton.' },
        { id: 'pause', label: 'Pause', description: 'Keep the workflow waiting.' },
      ],
    }]

    state = recordAskUserQuestionIssue(state, {
      requestId: 'persisted-question',
      toolUseId: 'persisted-tool-use',
      questions,
      now: NOW,
    })

    const issue = state.runtimeContract!.phaseStates[PHASE_ID]!.issues[0] as WorkflowPhaseIssue & {
      questionInput?: unknown
    }
    expect(issue.questionInput).toEqual({ questions })
  })

  test('marks a failed AskUserQuestion delivery stale so it cannot block completion', () => {
    let state = rebuildWorkflowCompletionContract(legacyState(), template(), NOW, 'Re-evaluated current phase state.')
    state = applyWorkflowPhaseProgress(state, PHASE_ID, {
      type: 'work-ready-for-review', actor: 'user', rationale: 'The active phase work is ready for review.',
    }, NOW)
    state = applyWorkflowPhaseProgress(state, PHASE_ID, {
      type: 'artifact-satisfied', actor: 'user', artifactRequirementId: 'decision-record', artifactIds: ['decision-record'], rationale: 'Verified the decision record.',
    }, NOW)
    state = applyWorkflowPhaseProgress(state, PHASE_ID, {
      type: 'check-passed', actor: 'user', checkId: 'completion-criteria:0', evidenceArtifactIds: ['decision-record'], rationale: 'Reviewed the decision record.',
    }, NOW)
    state = recordAskUserQuestionIssue(state, {
      requestId: 'aborted-question',
      toolUseId: 'aborted-tool-use',
      questions: [{ id: 'decision-option', question: 'Which option should the phase use?' }],
      now: NOW,
    })

    const stale = markAskUserQuestionIssuesStale(state, {
      toolUseId: 'aborted-tool-use',
      now: NOW,
      rationale: 'The question tool request failed before an answer was delivered.',
    })

    expect(stale.runtimeContract?.phaseStates[PHASE_ID]?.issues[0]).toMatchObject({
      status: 'stale',
      blocksCompletion: false,
      processing: {
        status: 'stale',
        rationale: 'The question tool request failed before an answer was delivered.',
      },
    })
    expect(getWorkflowCompletionEligibility(stale)).toMatchObject({ status: 'eligible', reasons: [] })
  })

  test('repairs only legacy Debug intake evidence bindings without advancing the workflow', () => {
    const debugTemplate: WorkflowTemplate = {
      ...template(),
      id: 'debug-repair-workflow-v8',
      version: '8',
      phases: [{
        id: 'debug-memory-intake',
        label: 'Debug intake',
        instructions: 'Capture the debugging context.',
        skillDeclarations: [],
        requiredArtifacts: [{ id: 'debug-context', kind: 'markdown', description: 'Debug context', required: true }],
        completionCriteria: ['Debug context is reviewed.'],
        transitionAuthority: 'user-confirmation',
      }],
    }
    const base = legacyState()
    const debugState = rebuildWorkflowCompletionContract({
      ...base,
      template: { id: debugTemplate.id, source: debugTemplate.source, version: String(debugTemplate.version), snapshotId: 'debug-fixture', sourceState: 'current' },
      templateSnapshot: debugTemplate,
      templateIdentity: { id: debugTemplate.id, source: debugTemplate.source, version: String(debugTemplate.version), registryKey: 'debug-fixture', contentHash: 'debug-fixture' },
      activePhaseId: 'debug-memory-intake',
      phases: [{ id: 'debug-memory-intake', index: 0, status: 'running', artifactPointers: [] }],
      workflowRuns: [{
        id: 'debug-run',
        templateId: debugTemplate.id,
        status: 'active',
        currentPhaseId: 'debug-memory-intake',
        artifacts: [{ id: 'debug-context', filename: 'debug-context.md', kind: 'markdown', required: true, phaseId: 'route-context', createdAt: NOW, updatedAt: NOW }],
        history: [],
        createdAt: NOW,
        updatedAt: NOW,
      }],
      artifactIndex: [{ kind: 'phase-artifact', sessionId: SESSION_ID, artifactId: 'debug-context', schemaVersion: 1, createdAt: NOW, phaseId: 'route-context' }],
      pendingConfirmation: null,
    }, debugTemplate, NOW, 'Loaded current Debug completion contract.')
    const blockedQuestion = {
      id: 'ask:phase-blocked',
      phaseId: 'debug-memory-intake',
      sessionId: SESSION_ID,
      createdAt: NOW,
      updatedAt: NOW,
      source: 'ask-user-question' as const,
      status: 'open' as const,
      blocksCompletion: true,
      blockingReason: 'A workflow question requires an answer and explicit processing.',
      questionId: 'phase_blocked',
      createdStateVersion: debugState.stateVersion,
    }
    const answeredQuestion = {
      ...blockedQuestion,
      id: 'ask:real-answer',
      questionId: 'confirm_debug',
      status: 'answered-pending-processing' as const,
    }
    debugState.runtimeContract!.phaseStates['debug-memory-intake']!.issues = [blockedQuestion, answeredQuestion]

    const migrated = migrateWorkflowRuntimeContract(debugState, debugTemplate, NOW)
    const pointer = Array.isArray(migrated.artifactIndex) ? migrated.artifactIndex[0] : migrated.artifactIndex['debug-context']

    expect(migrated).not.toBe(debugState)
    expect(migrated.activePhaseId).toBe('debug-memory-intake')
    expect(migrated.status).toBe('running')
    expect(migrated.workflowStatus).toBe('running')
    expect(migrated.pendingConfirmation).toBeNull()
    expect(migrated.workflowRuns?.[0]?.artifacts[0]?.phaseId).toBe('debug-memory-intake')
    expect((pointer as { phaseId?: string }).phaseId).toBe('debug-memory-intake')
    expect(migrated.phases[0]?.artifactPointers).toEqual([expect.objectContaining({ artifactId: 'debug-context', phaseId: 'debug-memory-intake' })])
    expect(migrated.runtimeContract?.phaseStates['debug-memory-intake']?.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ questionId: 'phase_blocked', status: 'stale', blocksCompletion: false }),
      expect.objectContaining({ questionId: 'confirm_debug', status: 'answered-pending-processing', blocksCompletion: true }),
    ]))
    expect(migrated.runtimeContract?.phaseStates['debug-memory-intake']?.artifactRequirements[0]?.status).toBe('pending')

    const developmentState = {
      ...debugState,
      template: { ...debugState.template, id: 'efficient-constrained-dev-debug-workflow-v5' },
      templateIdentity: { ...debugState.templateIdentity, id: 'efficient-constrained-dev-debug-workflow-v5' },
    }
    expect(migrateWorkflowRuntimeContract(developmentState, undefined, NOW)).toBe(developmentState)
  })

  test('fails closed when a progress update references an artifact that is not persisted for this session', () => {
    const state = rebuildWorkflowCompletionContract(legacyState(), template(), NOW, 'Re-evaluated current phase state.')
    expect(() => applyWorkflowPhaseProgress(state, PHASE_ID, {
      type: 'artifact-satisfied', actor: 'user', artifactRequirementId: 'decision-record', artifactIds: ['not-persisted'], rationale: 'Claimed evidence.',
    }, NOW)).toThrow('unknown workflow artifact')
  })
  test('blocks managed workflow phase completion until every persisted Agent task succeeds', () => {
    const base = legacyState()
    const managed = {
      ...base,
      template: { ...base.template, id: 'feature-extension-workflow-v8' },
      templateIdentity: { ...base.templateIdentity, id: 'feature-extension-workflow-v8' },
      runtimeContract: {
        schemaVersion: 1 as const,
        migrationStatus: 'current' as const,
        phaseStates: {
          [PHASE_ID]: {
            phaseId: PHASE_ID,
            workStatus: 'ready-for-review' as const,
            eligibility: 'eligible' as const,
            blockerReasons: [],
            issues: [],
            artifactRequirements: [],
            checks: [],
            taskSnapshots: [{
              taskId: 'B1::reviewer',
              sessionId: SESSION_ID,
              phaseId: PHASE_ID,
              stateVersion: 7,
              status: 'needs_fix' as const,
              updatedAt: NOW,
              batchId: 'B1',
              workflowRole: 'reviewer' as const,
              reviewStatus: 'needs-fix' as const,
              requiredFixes: ['wire the start action'],
            }],
            evaluatedAt: NOW,
          },
        },
        audit: [],
      },
    } as WorkflowSessionState

    const evaluated = recalculateWorkflowCompletionEligibility(managed, undefined, NOW)
    expect(getWorkflowCompletionEligibility(evaluated)).toMatchObject({
      status: 'ineligible',
      reasons: ['Workflow task is not safely settled: B1::reviewer'],
    })
  })

})

test('a submitted batch closes skipped optional questions without inventing an answer', () => {
  let state = rebuildWorkflowCompletionContract(legacyState(), template(), NOW, 'Rebuilt old fixture')
  state = recordAskUserQuestionIssue(state, { requestId: 'batch', questions: [
    { id: 'platform', prompt: 'Platform?', blocksCompletion: true },
    { id: 'style', prompt: 'Style?', blocksCompletion: false },
  ], now: NOW })
  state = recordAskUserQuestionAnswer(state, { requestId: 'batch', answers: { platform: 'Mac' }, now: NOW })
  const issues = state.runtimeContract!.phaseStates[PHASE_ID]!.issues
  expect(issues.find((issue) => issue.questionId === 'platform')?.status).toBe('answered-pending-processing')
  expect(issues.find((issue) => issue.questionId === 'style')).toMatchObject({ status: 'resolved', blocksCompletion: false })
  expect(issues.find((issue) => issue.questionId === 'style')?.answer).toBeUndefined()
})
