import { createHash } from 'node:crypto'
import type {
  WorkflowAutoRecovery,
  WorkflowCompletionEligibilityStatus,
  WorkflowPhaseArtifactRequirementState,
  WorkflowPhaseCheckState,
  WorkflowPhaseCompletionState,
  WorkflowPhaseDefinition,
  WorkflowPhaseIssue,
  WorkflowRuntimeContractState,
  WorkflowSessionState,
  WorkflowTemplate,
} from './workflowTypes.js'
import { developmentBatchAgentBlockerReasons } from './workflowDevelopmentBatchAgentPolicy.js'

export type WorkflowCompletionEligibility = {
  status: WorkflowCompletionEligibilityStatus
  reasons: string[]
  phaseState: WorkflowPhaseCompletionState | null
}

export type WorkflowPhaseProgressUpdate =
  | { type: 'rebuild'; actor: 'user' | 'runtime'; rationale: string }
  | { type: 'work-ready-for-review'; actor: 'user' | 'runtime'; rationale: string }
  | { type: 'artifact-satisfied'; actor: 'user' | 'runtime'; artifactRequirementId: string; artifactIds: string[]; rationale: string }
  | { type: 'check-passed'; actor: 'user' | 'runtime'; checkId: string; evidenceArtifactIds?: string[]; rationale: string }
  | { type: 'process-issue'; actor: 'user' | 'runtime'; issueId: string; status: Extract<WorkflowPhaseIssue['status'], 'resolved' | 'requires-artifact-update' | 'requires-check' | 'needs-clarification' | 'conflict' | 'deferred-with-user-approval'>; rationale: string; artifactIds?: string[]; checkIds?: string[]; followUp?: string }

const CONTRACT_SCHEMA_VERSION = 1 as const

function templateFromState(state: WorkflowSessionState, template?: WorkflowTemplate | null): WorkflowTemplate | null {
  if (template) return template
  if (state.template && typeof state.template === 'object' && Array.isArray((state.template as WorkflowTemplate).phases)) {
    return state.template as WorkflowTemplate
  }
  return state.templateSnapshot ?? null
}

function phaseDefinition(template: WorkflowTemplate | null, phaseId: string): WorkflowPhaseDefinition | null {
  return template?.phases.find((phase) => phase.id === phaseId) ?? null
}

function requirementsFor(phase: WorkflowPhaseDefinition | null, now: string): WorkflowPhaseArtifactRequirementState[] {
  const declared = [
    ...(phase?.requiredArtifacts ?? []),
    ...(phase?.evidencePolicy?.requiredArtifacts ?? []),
    ...(phase?.evidencePolicy?.outputArtifact ? [phase.evidencePolicy.outputArtifact] : []),
  ]
  const unique = new Map<string, { id: string; required?: boolean; description?: string }>()
  for (const artifact of declared) {
    if (!artifact?.id || artifact.required === false || unique.has(artifact.id)) continue
    unique.set(artifact.id, artifact)
  }
  return [...unique.values()].map((artifact) => ({
    id: artifact.id,
    required: true,
    description: artifact.description,
    status: 'pending' as const,
    artifactIds: [],
    updatedAt: now,
  }))
}

function checksFor(phase: WorkflowPhaseDefinition | null, now: string): WorkflowPhaseCheckState[] {
  if (!phase) return []
  if (Array.isArray(phase.completionCriteria)) {
    return phase.completionCriteria
      .filter((criterion) => typeof criterion === 'string' && criterion.trim())
      .map((criterion, index) => ({
        id: `completion-criteria:${index}`,
        description: criterion,
        required: true,
        status: 'pending' as const,
        evidenceArtifactIds: [],
        updatedAt: now,
      }))
  }
  const criteria = phase.evidencePolicy?.completionCriteria ?? phase.completionCriteria
  if (!criteria || typeof criteria !== 'object') return []
  return [{
    id: 'completion-criteria',
    description: typeof criteria.description === 'string' ? criteria.description : 'Phase completion criteria',
    required: true,
    status: 'pending',
    evidenceArtifactIds: [],
    updatedAt: now,
  }]
}

function phaseStateFor(
  state: WorkflowSessionState,
  phaseId: string,
  template: WorkflowTemplate | null,
  now: string,
  workStatus: WorkflowPhaseCompletionState['workStatus'],
): WorkflowPhaseCompletionState {
  const phase = phaseDefinition(template, phaseId)
  return {
    phaseId,
    workStatus,
    eligibility: 'ineligible',
    blockerReasons: ['Phase work has not been verified for completion.'],
    issues: [],
    artifactRequirements: requirementsFor(phase, now),
    checks: checksFor(phase, now),
    taskSnapshots: [],
    evaluatedAt: now,
  }
}

function phaseIds(state: WorkflowSessionState, template: WorkflowTemplate | null): string[] {
  const ids = Array.isArray(state.phases)
    ? state.phases.map((phase) => phase.id).filter((phaseId): phaseId is string => typeof phaseId === 'string' && phaseId.length > 0)
    : []
  if (ids.length) return ids

  const legacyRunIds = Array.isArray(state.phaseRuns)
    ? state.phaseRuns.map((phaseRun) => phaseRun.phaseId).filter((phaseId): phaseId is string => typeof phaseId === 'string' && phaseId.length > 0)
    : []
  if (legacyRunIds.length) return [...new Set(legacyRunIds)]

  const templateIds = (template?.phases ?? []).map((phase) => phase.id)
  if (templateIds.length) return templateIds
  return state.activePhaseId ? [state.activePhaseId] : []
}

export function createWorkflowRuntimeContract(
  state: WorkflowSessionState,
  template: WorkflowTemplate | null | undefined,
  now: string,
): WorkflowRuntimeContractState {
  const resolvedTemplate = templateFromState(state, template)
  const phaseStates = Object.fromEntries(phaseIds(state, resolvedTemplate).map((phaseId) => [
    phaseId,
    phaseStateFor(
      state,
      phaseId,
      resolvedTemplate,
      now,
      phaseId === state.activePhaseId ? 'in-progress' : 'not-started',
    ),
  ]))
  const contract: WorkflowRuntimeContractState = {
    schemaVersion: CONTRACT_SCHEMA_VERSION,
    migrationStatus: 'current',
    phaseStates,
    audit: [{
      at: now,
      type: 'runtime-contract-created',
      summary: 'Created fail-closed workflow completion contract.',
    }],
  }
  return recalculateWorkflowCompletionEligibility({ ...state, runtimeContract: contract }, resolvedTemplate, now).runtimeContract!
}

function migrateLegacyDebugIntakeArtifactBinding(
  state: WorkflowSessionState,
  template: WorkflowTemplate | null | undefined,
  now: string,
): WorkflowSessionState {
  const resolvedTemplate = templateFromState(state, template)
  const stateTemplateId = state.template && typeof state.template === 'object'
    ? (state.template as { id?: string }).id
    : undefined
  const templateId = template?.id ?? stateTemplateId ?? state.templateIdentity?.id ?? resolvedTemplate?.id
  if (templateId !== 'debug-repair-workflow-v8') return state

  const debugPhaseId = 'debug-memory-intake'
  const legacyPhaseId = 'route-context'
  if (!state.phases.some((phase) => phase.id === debugPhaseId)) return state

  const hasLegacyBinding = (state.workflowRuns ?? []).some((run) =>
    run.artifacts.some((artifact) => artifact.id === 'debug-context' && artifact.phaseId === legacyPhaseId)
  ) || artifactPointersFor(state).some((pointer) =>
    pointer.artifactId === 'debug-context' && (pointer as { phaseId?: unknown }).phaseId === legacyPhaseId
  )
  if (!hasLegacyBinding) return state

  const rebindArtifact = <T extends { id?: string; phaseId?: string }>(artifact: T): T =>
    artifact.id === 'debug-context' && artifact.phaseId === legacyPhaseId
      ? { ...artifact, phaseId: debugPhaseId }
      : artifact
  const rebindPointer = <T extends { artifactId?: string; phaseId?: string }>(pointer: T): T =>
    pointer.artifactId === 'debug-context' && pointer.phaseId === legacyPhaseId
      ? { ...pointer, phaseId: debugPhaseId }
      : pointer

  const artifactIndex = Array.isArray(state.artifactIndex)
    ? state.artifactIndex.map(rebindPointer)
    : Object.fromEntries(Object.entries(state.artifactIndex ?? {}).map(([id, pointer]) => [id, rebindPointer(pointer)]))
  const debugContextPointer = (Array.isArray(artifactIndex) ? artifactIndex : Object.values(artifactIndex))
    .find((pointer) => pointer.artifactId === 'debug-context')

  const phases = state.phases.map((phase) => {
    const pointers = phase.artifactPointers.map(rebindPointer)
    if (phase.id === debugPhaseId) {
      return debugContextPointer && !pointers.some((pointer) => pointer.artifactId === 'debug-context')
        ? { ...phase, artifactPointers: [...pointers, debugContextPointer] }
        : { ...phase, artifactPointers: pointers }
    }
    return {
      ...phase,
      artifactPointers: pointers.filter((pointer) => pointer.artifactId !== 'debug-context'),
    }
  })

  const runtimeContract = state.runtimeContract
    ? {
        ...state.runtimeContract,
        phaseStates: Object.fromEntries(Object.entries(state.runtimeContract.phaseStates).map(([phaseId, phaseState]) => [
          phaseId,
          phaseId === debugPhaseId
            ? {
                ...phaseState,
                issues: phaseState.issues.map((issue) =>
                  issue.source === 'ask-user-question' && issue.questionId === 'phase_blocked'
                    ? {
                        ...issue,
                        status: 'stale' as const,
                        blocksCompletion: false,
                        updatedAt: now,
                        processing: {
                          status: 'stale' as const,
                          rationale: 'Marked stale because the legacy Debug intake artifact binding was repaired; this question was generated only by that obsolete completion blocker.',
                          processedAt: now,
                          processedBy: 'runtime' as const,
                        },
                      }
                    : issue
                ),
              }
            : phaseState,
        ])),
        audit: [
          ...(state.runtimeContract.audit ?? []),
          {
            at: now,
            type: 'debug-intake-artifact-binding-migrated',
            summary: 'Rebound legacy debug-context evidence from route-context to debug-memory-intake without advancing the workflow.',
          },
        ],
      }
    : undefined

  return {
    ...state,
    workflowRuns: state.workflowRuns?.map((run) => ({
      ...run,
      artifacts: run.artifacts.map(rebindArtifact),
    })),
    artifactIndex,
    phases,
    runtimeContract,
  }
}

function normalizedAutoRecoveryAttempts(value: unknown): Record<string, Record<string, number>> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const normalized: Record<string, Record<string, number>> = {}
  for (const [runId, phaseAttempts] of Object.entries(value as Record<string, unknown>)) {
    if (!runId || !phaseAttempts || typeof phaseAttempts !== 'object' || Array.isArray(phaseAttempts)) continue
    const phases = Object.fromEntries(
      Object.entries(phaseAttempts as Record<string, unknown>)
        .filter((entry): entry is [string, number] => (
          Boolean(entry[0]) && typeof entry[1] === 'number' && Number.isInteger(entry[1]) && entry[1] > 0
        )),
    )
    if (Object.keys(phases).length) normalized[runId] = phases
  }
  return Object.keys(normalized).length ? normalized : undefined
}

function normalizedAutoRecovery(
  value: unknown,
  state: WorkflowSessionState,
): WorkflowAutoRecovery | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const recovery = value as Partial<WorkflowAutoRecovery>
  if (
    typeof recovery.phaseId !== 'string'
    || !state.phases.some((phase) => phase.id === recovery.phaseId)
    || recovery.phaseId !== state.activePhaseId
    || typeof recovery.startedAt !== 'string'
    || Number.isNaN(Date.parse(recovery.startedAt))
    || typeof recovery.attempt !== 'number'
    || !Number.isInteger(recovery.attempt)
    || recovery.attempt <= 0
    || (recovery.source !== 'phase-completion-blocked' && recovery.source !== 'phase-completion-unable')
  ) return undefined
  const credentialId = typeof recovery.credentialId === 'string' && recovery.credentialId.trim()
    ? recovery.credentialId.trim()
    : typeof recovery.expiresAt === 'string' && !Number.isNaN(Date.parse(recovery.expiresAt))
      ? `workflow-recovery:${recovery.phaseId}:${recovery.startedAt}:${recovery.attempt}`
      : null
  if (!credentialId) return undefined
  return {
    phaseId: recovery.phaseId,
    startedAt: recovery.startedAt,
    credentialId,
    attempt: recovery.attempt,
    source: recovery.source,
  }
}

function migrateWorkflowAutoRecoveryState(state: WorkflowSessionState): WorkflowSessionState {
  const autoRecovery = normalizedAutoRecovery(state.autoRecovery, state)
  const autoRecoveryAttempts = normalizedAutoRecoveryAttempts(state.autoRecoveryAttempts)
  const recoveryChanged = JSON.stringify(state.autoRecovery ?? null) !== JSON.stringify(autoRecovery ?? null)
  const attemptsChanged = JSON.stringify(state.autoRecoveryAttempts ?? null) !== JSON.stringify(autoRecoveryAttempts ?? null)
  if (!recoveryChanged && !attemptsChanged) return state

  const next = { ...state }
  if (autoRecovery) next.autoRecovery = autoRecovery
  else delete next.autoRecovery
  if (autoRecoveryAttempts) next.autoRecoveryAttempts = autoRecoveryAttempts
  else delete next.autoRecoveryAttempts
  return next
}

export function migrateWorkflowRuntimeContract(
  inputState: WorkflowSessionState,
  template: WorkflowTemplate | null | undefined,
  now: string,
): WorkflowSessionState {
  const state = migrateWorkflowQuestionBindings(migrateWorkflowAutoRecoveryState(migrateLegacyDebugIntakeArtifactBinding(inputState, template, now)))
  if (state.runtimeContract?.schemaVersion === CONTRACT_SCHEMA_VERSION) {
    const resolvedTemplate = templateFromState(state, template)
    const missingPhaseStates = Object.fromEntries(
      phaseIds(state, resolvedTemplate)
        .filter((phaseId) => !state.runtimeContract!.phaseStates[phaseId])
        .map((phaseId) => [
          phaseId,
          phaseStateFor(
            state,
            phaseId,
            resolvedTemplate,
            now,
            phaseId === state.activePhaseId ? 'in-progress' : 'not-started',
          ),
        ]),
    )
    if (!Object.keys(missingPhaseStates).length) return state
    return recalculateWorkflowCompletionEligibility(
      {
        ...state,
        runtimeContract: {
          ...state.runtimeContract,
          phaseStates: { ...state.runtimeContract.phaseStates, ...missingPhaseStates },
        },
      },
      resolvedTemplate,
      now,
    )
  }

  const resolvedTemplate = templateFromState(state, template)
  const phaseStates = Object.fromEntries(phaseIds(state, resolvedTemplate).map((phaseId) => [
    phaseId,
    {
      ...phaseStateFor(
        state,
        phaseId,
        resolvedTemplate,
        now,
        phaseId === state.activePhaseId ? 'interrupted' : 'not-started',
      ),
      blockerReasons: ['Legacy workflow state must be rebuilt and re-evaluated before phase transition tools are available.'],
      issues: [{
        id: 'migration:' + phaseId,
        phaseId,
        sessionId: state.sessionId,
        createdAt: now,
        updatedAt: now,
        source: 'migration',
        status: 'open',
        blocksCompletion: true,
        blockingReason: 'Legacy workflow state has no completion contract.',
        createdStateVersion: state.stateVersion,
      } satisfies WorkflowPhaseIssue],
    } satisfies WorkflowPhaseCompletionState,
  ]))

  return {
    ...state,
    runtimeContract: {
      schemaVersion: CONTRACT_SCHEMA_VERSION,
      migrationStatus: 'needs-rebuild',
      migratedAt: now,
      phaseStates,
      audit: [{
        at: now,
        type: 'runtime-contract-migrated',
        summary: 'Migrated legacy workflow state in fail-closed mode; rebuild is required.',
      }],
    },
  }
}

export function recalculateWorkflowCompletionEligibility(
  state: WorkflowSessionState,
  _template?: WorkflowTemplate | null,
  now = new Date().toISOString(),
): WorkflowSessionState {
  const contract = state.runtimeContract
  if (!contract) return state
  const phaseStates: Record<string, WorkflowPhaseCompletionState> = {}
  for (const [phaseId, phaseState] of Object.entries(contract.phaseStates)) {
    const reasons = completionBlockerReasons(state, phaseState)
    phaseStates[phaseId] = {
      ...phaseState,
      eligibility: reasons.length ? 'ineligible' : 'eligible',
      blockerReasons: reasons,
      evaluatedAt: now,
    }
  }
  return {
    ...state,
    runtimeContract: {
      ...contract,
      phaseStates,
    },
  }
}

function completionBlockerReasons(
  state: WorkflowSessionState,
  phaseState: WorkflowPhaseCompletionState,
): string[] {
  const reasons: string[] = []
  if (state.runtimeContract?.migrationStatus === 'needs-rebuild') {
    reasons.push('Workflow state must be rebuilt and re-evaluated after migration.')
  }
  if (phaseState.workStatus !== 'ready-for-review' && phaseState.workStatus !== 'completed') {
    reasons.push('Phase work is not ready for completion review.')
  }
  for (const issue of phaseState.issues) {
    if (issue.blocksCompletion && issue.status !== 'resolved' && issue.status !== 'stale') {
      reasons.push('Unresolved phase issue: ' + issue.blockingReason)
    }
  }
  for (const requirement of phaseState.artifactRequirements) {
    if (requirement.required && requirement.status !== 'satisfied') {
      reasons.push('Required artifact is not verified: ' + requirement.id)
    }
  }
  for (const check of phaseState.checks) {
    if (check.required && check.status !== 'passed') {
      reasons.push('Required completion check is not passed: ' + check.id)
    }
  }
  const activeTemplateId = state.templateIdentity?.id || ('id' in state.template ? state.template.id : '')
  const requiresSuccessfulTaskReceipts = activeTemplateId === 'efficient-constrained-dev-debug-workflow-v5'
    || activeTemplateId === 'stradn-managed-development-workflow-v1'
    || activeTemplateId === 'feature-extension-workflow-v8'
    || activeTemplateId === 'debug-repair-workflow-v8'
  for (const task of phaseState.taskSnapshots) {
    const unsettled = requiresSuccessfulTaskReceipts
      ? task.status !== 'succeeded'
      : task.status === 'pending' || task.status === 'running' || task.status === 'interrupted'
    if (unsettled) {
      reasons.push('Workflow task is not safely settled: ' + task.taskId)
    }
    if (task.integrationStatus && task.integrationStatus !== 'not-required' && task.integrationStatus !== 'verified') {
      reasons.push('Workflow task is not integrated and verified: ' + task.taskId)
    }
  }
  reasons.push(...developmentBatchAgentBlockerReasons(state, phaseState))
  return [...new Set(reasons)]
}

export function getWorkflowCompletionEligibility(
  state: WorkflowSessionState | null | undefined,
): WorkflowCompletionEligibility {
  if (!state || state.mode !== 'workflow' || !state.activePhaseId) {
    return { status: 'ineligible', reasons: ['Workflow has no active phase.'], phaseState: null }
  }
  const phaseState = state.runtimeContract?.phaseStates[state.activePhaseId] ?? null
  if (!phaseState) {
    return { status: 'ineligible', reasons: ['Workflow completion contract is unavailable.'], phaseState: null }
  }
  return {
    status: phaseState.eligibility,
    reasons: phaseState.blockerReasons,
    phaseState,
  }
}

export function rebuildWorkflowCompletionContract(
  state: WorkflowSessionState,
  template: WorkflowTemplate | null | undefined,
  now: string,
  rationale: string,
): WorkflowSessionState {
  const contract = createWorkflowRuntimeContract(state, template, now)
  return recalculateWorkflowCompletionEligibility({
    ...state,
    runtimeContract: {
      ...contract,
      phaseStates: Object.fromEntries(Object.entries(contract.phaseStates).map(([phaseId, phaseState]) => [
        phaseId,
        { ...phaseState, lastRebuiltAt: now },
      ])),
      audit: [
        ...contract.audit,
        {
          at: now,
          type: 'runtime-contract-rebuilt',
          phaseId: state.activePhaseId ?? undefined,
          summary: rationale,
        },
      ],
    },
  }, template, now)
}

const MANAGED_QUESTION_WORKFLOW_IDS = new Set([
  'efficient-constrained-dev-debug-workflow-v5',
  'feature-extension-workflow-v8',
  'debug-repair-workflow-v8',
])

function managedQuestionWorkflowId(state: WorkflowSessionState): string {
  return state.templateIdentity?.id || ('id' in state.template ? state.template.id : '')
}

function normalizeQuestionFingerprintText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const normalized = value.trim().replace(/\s+/g, ' ')
  return normalized || undefined
}

export function workflowQuestionFingerprint(question: Record<string, unknown>): string {
  const options = Array.isArray(question.options)
    ? question.options
    : Array.isArray(question.choices)
      ? question.choices
      : []
  const normalized = {
    header: normalizeQuestionFingerprintText(question.header),
    question: normalizeQuestionFingerprintText(question.question ?? question.prompt),
    options: options.map(option => {
      if (!option || typeof option !== 'object' || Array.isArray(option)) return option
      const record = option as Record<string, unknown>
      return {
        label: normalizeQuestionFingerprintText(record.label ?? record.value),
        description: normalizeQuestionFingerprintText(record.description),
      }
    }),
    multiSelect: question.multiSelect === true,
    blocksCompletion: question.blocksCompletion === true,
  }
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex')
}

type WorkflowQuestion = { id?: string; question?: string; prompt?: string; header?: string; blocksCompletion?: boolean; [key: string]: unknown }

function questionKey(question: WorkflowQuestion): string | undefined {
  return question.id ?? question.question ?? question.prompt ?? question.header
}

function issueQuestionFingerprint(issue: WorkflowPhaseIssue): string | undefined {
  if (issue.questionFingerprint) return issue.questionFingerprint
  const questions = issue.questionInput?.questions
  if (!Array.isArray(questions)) return undefined
  const question = questions.find(value => value && typeof value === 'object' && (
    questionKey(value as WorkflowQuestion) === issue.questionId
    || (value as WorkflowQuestion).prompt === issue.question
    || (value as WorkflowQuestion).question === issue.question
  ))
  return question ? workflowQuestionFingerprint(question as Record<string, unknown>) : undefined
}

/** Additive, idempotent migration. Never infers an answer or changes an execution boundary. */
export function migrateWorkflowQuestionBindings(state: WorkflowSessionState): WorkflowSessionState {
  if (!state.runtimeContract || !MANAGED_QUESTION_WORKFLOW_IDS.has(managedQuestionWorkflowId(state))) return state
  let changed = false
  const phaseStates = Object.fromEntries(Object.entries(state.runtimeContract.phaseStates).map(([phaseId, phase]) => {
    let phaseChanged = false
    const issues = phase.issues.map(issue => {
      if (issue.source !== 'ask-user-question') return issue
      const fingerprint = issueQuestionFingerprint(issue)
      // Incomplete historical cards cannot establish content identity. Read an
      // absent round as zero, but preserve their original evidence unchanged.
      if (!fingerprint && issue.decisionRound === undefined) return issue
      const round = Number.isInteger(issue.decisionRound) && (issue.decisionRound ?? -1) >= 0 ? issue.decisionRound! : 0
      if (issue.decisionRound === round && (!fingerprint || issue.questionFingerprint === fingerprint)) return issue
      changed = phaseChanged = true
      return { ...issue, decisionRound: round, ...(fingerprint ? { questionFingerprint: fingerprint } : {}) }
    })
    return [phaseId, phaseChanged ? { ...phase, issues } : phase]
  }))
  return changed ? { ...state, runtimeContract: { ...state.runtimeContract, phaseStates } } : state
}

function matchingQuestionIssue(state: WorkflowSessionState, question: WorkflowQuestion): WorkflowPhaseIssue | undefined {
  if (!state.activePhaseId || !MANAGED_QUESTION_WORKFLOW_IDS.has(managedQuestionWorkflowId(state))) return undefined
  const fingerprint = workflowQuestionFingerprint(question)
  return [...(state.runtimeContract?.phaseStates[state.activePhaseId]?.issues ?? [])].reverse().find(issue =>
    issue.source === 'ask-user-question' && issue.status !== 'stale' && issueQuestionFingerprint(issue) === fingerprint)
}

export function getWorkflowQuestionReaskViolation(state: WorkflowSessionState, questions: WorkflowQuestion[]): string | null {
  for (const question of questions) {
    if (question.reask === undefined) continue
    const reask = question.reask as { issueId?: unknown; reason?: unknown } | null
    const previous = matchingQuestionIssue(state, question)
    if (!reask || typeof reask.issueId !== 'string' || typeof reask.reason !== 'string' || !reask.reason.trim()
      || previous?.id !== reask.issueId || previous.status === 'open' || !previous.answerReceivedAt) {
      return 'WORKFLOW_QUESTION_REASK_INVALID: reask must reference the latest answered current-phase issue and explain the user-requested new decision.'
    }
  }
  return null
}

export function hasOpenWorkflowQuestionReplay(state: WorkflowSessionState, questions: WorkflowQuestion[]): boolean {
  return questions.some(question => question.reask === undefined && matchingQuestionIssue(state, question)?.status === 'open')
}

/** Answers are remapped to this call's question IDs; content identity is not a transport request ID. */
export function getWorkflowQuestionReplay(state: WorkflowSessionState, questions: WorkflowQuestion[]): {
  answers: Record<string, unknown>; questions: WorkflowQuestion[]; issueIds: string[]
} {
  const answers: Record<string, unknown> = {}
  const remaining: WorkflowQuestion[] = []
  const issueIds: string[] = []
  for (const question of questions) {
    const issue = question.reask === undefined ? matchingQuestionIssue(state, question) : undefined
    const key = questionKey(question)
    const recorded = issue?.answer && typeof issue.answer === 'object' && !Array.isArray(issue.answer)
      ? issue.answer as Record<string, unknown> : null
    const oldKeys = [issue?.questionId, issue?.question, question.header].filter((value): value is string => Boolean(value))
    const oldKey = recorded && oldKeys.find(value => Object.hasOwn(recorded, value))
    if (key && issue && issue.status !== 'open' && issue.answerReceivedAt && oldKey && recorded) {
      answers[key] = recorded[oldKey]
      issueIds.push(issue.id)
    } else remaining.push(question)
  }
  return { answers, questions: remaining, issueIds }
}

function questionWaitCanResume(state: WorkflowSessionState, issues: WorkflowPhaseIssue[]): boolean {
  const control = state.transitionHistory.at(-1)
  const run = state.workflowRuns?.find(run => run.id === state.activeWorkflowRunId)
  return state.runStatus === 'waiting_for_user'
    && !['paused', 'stopped', 'cancelled'].includes(control?.decision ?? control?.action ?? '')
    && !['paused', 'stopped', 'cancelled'].includes(run?.status ?? '')
    && !state.pendingConfirmation && !state.pendingRoute
    && !['pending-confirmation', 'completed', 'cancelled', 'failed'].includes(state.workflowStatus ?? state.status)
    && !issues.some(issue => issue.source === 'ask-user-question' && issue.status === 'open')
}

/** Recover only a proven answered replay, never an unexplained wait or explicit pause. */
export function reconcileWorkflowQuestionReplayWait(state: WorkflowSessionState, issueIds: string[], now: string): WorkflowSessionState {
  const phase = state.activePhaseId ? state.runtimeContract?.phaseStates[state.activePhaseId] : undefined
  if (!phase || !issueIds.length || !questionWaitCanResume(state, phase.issues)
    || !issueIds.every(id => phase.issues.some(issue => issue.id === id && issue.answerReceivedAt && issue.status !== 'open'))
    || !state.runtimeContract?.audit.some(event => event.type === 'workflow-question-recorded' && (!event.phaseId || event.phaseId === state.activePhaseId))) return state
  return { ...state, runStatus: 'active', runtimeContract: { ...state.runtimeContract, audit: [...state.runtimeContract.audit, {
    at: now, type: 'workflow-question-replay-reconciled', phaseId: state.activePhaseId ?? undefined,
    summary: 'Reused persisted answers for a matching question replay; no unresolved question or control wait remains.',
  }] } }
}

export function recordAskUserQuestionIssue(
  state: WorkflowSessionState,
  input: {
    requestId: string
    toolUseId?: string
    questions: Array<{
      id?: string
      question?: string
      prompt?: string
      header?: string
      blocksCompletion?: boolean
      [key: string]: unknown
    }>
    questionInput?: Record<string, unknown>
    questionDescription?: string
    now: string
  },
): WorkflowSessionState {
  if (!state.activePhaseId || !state.runtimeContract || !input.questions.length) return state
  const phaseState = state.runtimeContract.phaseStates[state.activePhaseId]
  if (!phaseState) return state
  const reaskViolation = getWorkflowQuestionReaskViolation(state, input.questions)
  if (reaskViolation) throw new Error(reaskViolation)
  const existingIssueIds = new Set(phaseState.issues.map((issue) => issue.id))
  const issues = [...phaseState.issues]
  const useStableQuestionIdentity = MANAGED_QUESTION_WORKFLOW_IDS.has(managedQuestionWorkflowId(state))
  for (const [index, question] of input.questions.entries()) {
    const questionFingerprint = workflowQuestionFingerprint(question as Record<string, unknown>)
    const duplicateQuestion = useStableQuestionIdentity
      ? issues.find(issue =>
        issue.source === 'ask-user-question'
        && issue.questionFingerprint === questionFingerprint
        && issue.status !== 'stale'
      )
      : undefined
    const reask = question.reask as { issueId: string; reason: string } | undefined
    if (duplicateQuestion && !reask) continue
    const previous = reask ? issues.find(issue => issue.id === reask.issueId) : undefined
    const latestRound = [...issues].reverse().find(issue => issue.source === 'ask-user-question' && issueQuestionFingerprint(issue) === questionFingerprint)?.decisionRound ?? 0
    const round = previous ? (previous.decisionRound ?? 0) + 1 : latestRound
    let id = useStableQuestionIdentity
      ? 'ask:' + phaseState.phaseId + ':' + questionFingerprint.slice(0, 24) + (round ? ':round-' + round : '')
      : 'ask:' + input.requestId + ':' + index
    if (useStableQuestionIdentity && existingIssueIds.has(id) && !duplicateQuestion && !previous) {
      id += ':retry-' + createHash('sha256').update(input.requestId).digest('hex').slice(0, 16)
    }
    const questionId = question.id ?? question.question ?? question.prompt ?? question.header ?? 'question-' + index
    if (existingIssueIds.has(id)) continue
    if (previous) {
      const index = issues.indexOf(previous)
      issues[index] = { ...previous, status: 'stale', blocksCompletion: false, updatedAt: input.now,
        processing: { status: 'stale', rationale: reask!.reason, processedAt: input.now, processedBy: 'runtime' } }
    }
    issues.push({
      id,
      phaseId: phaseState.phaseId,
      sessionId: state.sessionId,
      createdAt: input.now,
      updatedAt: input.now,
      source: 'ask-user-question',
      status: 'open',
      blocksCompletion: question.blocksCompletion === true,
      question: question.question ?? question.prompt ?? question.header ?? 'Workflow question',
      questionInput: input.questionInput
        ? { ...input.questionInput }
        : { questions: input.questions.map((entry) => ({ ...entry })) },
      ...(input.questionDescription ? { questionDescription: input.questionDescription } : {}),
      blockingReason: 'A workflow question requires an answer and explicit processing.',
      questionRequestId: input.requestId,
      questionId,
      ...(useStableQuestionIdentity ? { questionFingerprint } : {}),
      decisionRound: round,
      ...(previous ? { supersedesIssueId: previous.id, reaskReason: reask!.reason } : {}),
      toolUseId: input.toolUseId,
      createdStateVersion: state.stateVersion,
    })
  }
  if (issues.length === phaseState.issues.length) return state
  return recalculateWorkflowCompletionEligibility({
    ...state,
    runStatus: !state.runStatus || state.runStatus === 'active' ? 'waiting_for_user' : state.runStatus,
    runtimeContract: {
      ...state.runtimeContract,
      phaseStates: {
        ...state.runtimeContract.phaseStates,
        [phaseState.phaseId]: { ...phaseState, issues },
      },
      audit: [...state.runtimeContract.audit, {
        at: input.now,
        type: 'workflow-question-recorded',
        phaseId: phaseState.phaseId,
        summary: 'Recorded workflow question(s) as blocking phase issues.',
      }],
    },
  }, undefined, input.now)
}

export function markAskUserQuestionIssuesStale(
  state: WorkflowSessionState,
  input: { requestId?: string; toolUseId?: string; now: string; rationale: string },
): WorkflowSessionState {
  if (!state.runtimeContract || (!input.requestId && !input.toolUseId)) return state

  let changed = false
  const phaseStates = Object.fromEntries(Object.entries(state.runtimeContract.phaseStates).map(([phaseId, phaseState]) => {
    let phaseChanged = false
    const issues = phaseState.issues.map((issue) => {
      const matchesRequest = Boolean(input.requestId && issue.questionRequestId === input.requestId)
      const matchesToolUse = Boolean(input.toolUseId && issue.toolUseId === input.toolUseId)
      if (
        issue.source !== 'ask-user-question'
        || issue.status !== 'open'
        || (!matchesRequest && !matchesToolUse)
      ) return issue

      changed = true
      phaseChanged = true
      return {
        ...issue,
        status: 'stale' as const,
        blocksCompletion: false,
        updatedAt: input.now,
        processing: {
          status: 'stale' as const,
          rationale: input.rationale,
          processedAt: input.now,
          processedBy: 'runtime' as const,
        },
      }
    })
    return [phaseId, phaseChanged ? { ...phaseState, issues } : phaseState]
  })) as Record<string, WorkflowPhaseCompletionState>
  if (!changed) return state

  return recalculateWorkflowCompletionEligibility({
    ...state,
    runtimeContract: {
      ...state.runtimeContract,
      phaseStates,
      audit: [...state.runtimeContract.audit, {
        at: input.now,
        type: 'workflow-question-staled',
        phaseId: state.activePhaseId ?? undefined,
        summary: input.rationale,
      }],
    },
  }, undefined, input.now)
}

export function recordAskUserQuestionAnswer(
  state: WorkflowSessionState,
  input: { requestId: string; answers: Record<string, unknown>; now: string },
): WorkflowSessionState {
  if (!state.runtimeContract || !state.activePhaseId) return state
  let changed = false
  const phaseStates = Object.fromEntries(Object.entries(state.runtimeContract.phaseStates).map(([phaseId, phaseState]) => {
    let phaseChanged = false
    const issues = phaseState.issues.map((issue) => {
      if (phaseId !== state.activePhaseId || issue.phaseId !== state.activePhaseId || issue.questionRequestId !== input.requestId || issue.status !== 'open') return issue
      if (issue.questionId && !Object.hasOwn(input.answers, issue.questionId)) {
        if (issue.blocksCompletion || !Object.keys(input.answers).length) return issue
        changed = true
        phaseChanged = true
        // Closing an optional question is not a user decision or authorization.
        return { ...issue, status: 'resolved' as const, updatedAt: input.now,
          blockingReason: 'Optional question skipped in the submitted batch; use a proposed reversible default, not inferred consent.' }
      }
      changed = true
      phaseChanged = true
      return {
        ...issue,
        status: 'answered-pending-processing' as const,
        answer: input.answers,
        answerReceivedAt: input.now,
        answeredStateVersion: state.stateVersion,
        updatedAt: input.now,
      }
    })
    return [phaseId, phaseChanged ? { ...phaseState, issues } : phaseState]
  })) as Record<string, WorkflowPhaseCompletionState>
  if (!changed) return state
  return recalculateWorkflowCompletionEligibility({
    ...state,
    runStatus: questionWaitCanResume(state, phaseStates[state.activePhaseId]?.issues ?? []) ? 'active' : state.runStatus,
    runtimeContract: {
      ...state.runtimeContract,
      phaseStates,
      audit: [...state.runtimeContract.audit, {
        at: input.now,
        type: 'workflow-question-answered',
        summary: 'Recorded workflow question answer; explicit phase processing is still required.',
      }],
    },
  }, undefined, input.now)
}

function artifactPointersFor(state: WorkflowSessionState): Array<{ artifactId: string; sessionId: string }> {
  return Array.isArray(state.artifactIndex)
    ? state.artifactIndex
    : Object.values(state.artifactIndex ?? {})
}

function assertKnownArtifactIds(state: WorkflowSessionState, artifactIds: string[], context: string): void {
  if (!artifactIds.length) throw new Error(`${context} requires at least one persisted artifact reference.`)
  const known = new Map(artifactPointersFor(state).map((pointer) => [pointer.artifactId, pointer]))
  for (const artifactId of artifactIds) {
    const pointer = known.get(artifactId)
    if (!pointer || pointer.sessionId !== state.sessionId) {
      throw new Error(`${context} references an unknown workflow artifact: ${artifactId}`)
    }
  }
}

function assertIssueDependencies(
  phaseState: WorkflowPhaseCompletionState,
  update: Extract<WorkflowPhaseProgressUpdate, { type: 'process-issue' }>,
): void {
  for (const artifactId of update.artifactIds ?? []) {
    const requirement = phaseState.artifactRequirements.find((candidate) => candidate.id === artifactId)
    if (!requirement || requirement.status !== 'satisfied') {
      throw new Error(`Workflow issue references an artifact requirement that is not satisfied: ${artifactId}`)
    }
  }
  for (const checkId of update.checkIds ?? []) {
    const check = phaseState.checks.find((candidate) => candidate.id === checkId)
    if (!check || check.status !== 'passed') {
      throw new Error(`Workflow issue references a completion check that is not passed: ${checkId}`)
    }
  }
}

export function applyWorkflowPhaseProgress(
  state: WorkflowSessionState,
  phaseId: string,
  update: WorkflowPhaseProgressUpdate,
  now: string,
  template?: WorkflowTemplate | null,
): WorkflowSessionState {
  const phaseState = state.runtimeContract?.phaseStates[phaseId]
  if (!phaseState || !state.runtimeContract) throw new Error('Workflow completion contract is unavailable for this phase.')
  if (update.type === 'rebuild') return rebuildWorkflowCompletionContract(state, template, now, update.rationale)

  let nextPhaseState: WorkflowPhaseCompletionState = phaseState
  if (update.type === 'work-ready-for-review') {
    nextPhaseState = { ...phaseState, workStatus: 'ready-for-review' }
  } else if (update.type === 'artifact-satisfied') {
    assertKnownArtifactIds(state, update.artifactIds, 'Artifact satisfaction')
    let found = false
    const artifactRequirements = phaseState.artifactRequirements.map((requirement) => {
      if (requirement.id !== update.artifactRequirementId) return requirement
      found = true
      return { ...requirement, status: 'satisfied' as const, artifactIds: [...new Set(update.artifactIds)], updatedAt: now }
    })
    if (!found) throw new Error('Unknown workflow artifact requirement: ' + update.artifactRequirementId)
    nextPhaseState = { ...phaseState, artifactRequirements }
  } else if (update.type === 'check-passed') {
    const evidenceArtifactIds = update.evidenceArtifactIds ?? []
    assertKnownArtifactIds(state, evidenceArtifactIds, 'Completion check')
    let found = false
    const checks = phaseState.checks.map((check) => {
      if (check.id !== update.checkId) return check
      found = true
      return { ...check, status: 'passed' as const, evidenceArtifactIds: [...new Set(update.evidenceArtifactIds ?? [])], updatedAt: now }
    })
    if (!found) throw new Error('Unknown workflow completion check: ' + update.checkId)
    nextPhaseState = { ...phaseState, checks }
  } else if (update.type === 'process-issue') {
    assertIssueDependencies(phaseState, update)
    let found = false
    const issues = phaseState.issues.map((issue) => {
      if (issue.id !== update.issueId) return issue
      found = true
      return {
        ...issue,
        status: update.status,
        updatedAt: now,
        artifactIds: update.artifactIds ?? issue.artifactIds,
        checkIds: update.checkIds ?? issue.checkIds,
        followUp: update.followUp ?? issue.followUp,
        processing: {
          status: update.status,
          rationale: update.rationale,
          processedAt: now,
          processedBy: update.actor,
        },
      }
    })
    if (!found) throw new Error('Unknown workflow phase issue: ' + update.issueId)
    nextPhaseState = { ...phaseState, issues }
  }

  return recalculateWorkflowCompletionEligibility({
    ...state,
    runtimeContract: {
      ...state.runtimeContract,
      migrationStatus: 'current',
      phaseStates: { ...state.runtimeContract.phaseStates, [phaseId]: nextPhaseState },
      audit: [...state.runtimeContract.audit, {
        at: now,
        type: 'workflow-phase-progress-updated',
        phaseId,
        summary: update.rationale,
      }],
    },
  }, template, now)
}

export function markWorkflowPhaseStarted(
  state: WorkflowSessionState,
  phaseId: string,
  now: string,
): WorkflowSessionState {
  const phaseState = state.runtimeContract?.phaseStates[phaseId]
  if (!phaseState || !state.runtimeContract || phaseState.workStatus !== 'not-started') return state
  return recalculateWorkflowCompletionEligibility({
    ...state,
    runtimeContract: {
      ...state.runtimeContract,
      phaseStates: {
        ...state.runtimeContract.phaseStates,
        [phaseId]: { ...phaseState, workStatus: 'in-progress' },
      },
      audit: [...state.runtimeContract.audit, {
        at: now,
        type: 'workflow-phase-started',
        phaseId,
        summary: 'Workflow phase started and is not yet completion-eligible.',
      }],
    },
  }, undefined, now)
}
