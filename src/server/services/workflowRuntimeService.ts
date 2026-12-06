import { usesDevelopmentQuestionBatches } from './workflowDevelopmentQuestionPolicy.js'
import { DEVELOPMENT_BATCH_COMPLETION_ORDER, developmentExecutionCapabilityPrompt } from './developmentToolExecutionPolicy.js'
import { assessDependencyRisk, dependencyRiskDecisionOptions } from './workflowDependencyRiskPolicy.js'
import { applyScopeAmendment, prepareScopeAmendment } from './workflowScopeAmendment.js'
import { isWorkflowReadyCompletionStatus as isReadyCompletionStatus } from './workflowTypes.js'
import { createHash } from 'node:crypto'
import type {
  CompletionSubmission,
  JsonObject,
  WorkflowArtifactPointer,
  WorkflowCompletionSubmissionStatus,
  WorkflowClientMessage,
  WorkflowCompletionResult,
  WorkflowArtifactLifecycleStatus,
  WorkflowPendingConfirmation,
  WorkflowPendingRoute,
  WorkflowRouteIntent,
  WorkflowRouteRequest,
  WorkflowPhaseDefinition,
  WorkflowPhaseSkillResolution,
  WorkflowPhaseSkillResolutionStatus,
  WorkflowPhaseSkillSnapshot,
  WorkflowPhaseState,
  WorkflowRun,
  WorkflowSessionState,
  WorkflowSkillBinding,
  WorkflowSkillBindingResolution,
  WorkflowSkillProvenance,
  WorkflowTransitionRecord,
  WorkflowTransitionRequest,
  WorkflowTemplate,
  WorkflowTaskSnapshot,
} from './workflowTypes.js'
import { ApiError } from '../middleware/errorHandler.js'
import {
  collectTemplateSkillCatalog,
} from './workflowTemplateRegistryService.js'
import {
  resolveWorkflowPhaseSkills,
  type WorkflowPhaseSkillCatalogEntry,
} from './workflowPhaseSkillResolver.js'
import { getWorkflowPhaseActionPolicy } from './workflowToolPolicy.js'
import {
  applyWorkflowPhaseProgress,
  markWorkflowPhaseStarted,
  migrateWorkflowRuntimeContract,
  recalculateWorkflowCompletionEligibility,
} from './workflowCompletionGate.js'
import { loadCurrentWorkflowTemplate } from './workflowRuntimeTemplateService.js'
import {
  attachWorkflowContextCapsule,
  contextCapsulePrompt,
  createWorkflowContextCapsule,
  workflowUsesContextCapsule,
} from './workflowContextCapsuleService.js'
import { workflowSummaryFromState } from './workflowSummary.js'
import {
  buildWorkflowRuntimePrompt,
  sanitizeWorkflowToolNameText,
} from './workflowRuntimeEnforcement.js'
import { resolveWorkflowSkillBindings } from './workflowSkillRegistry.js'
import {
  BUNDLED_BRAINSTORMING_REFERENCE_ID,
  loadWorkflowBrainstormingContract,
  loadWorkflowBindingContracts,
} from './workflowBrainstormingFallback.js'
import {
  DEVELOPMENT_WORKFLOW_TEMPLATE_ID,
  DEVELOPMENT_IMPLEMENT_PHASE_ID,
  developmentBatchAgentBlockerReasons,
  isDevelopmentBatchTaskSnapshot,
  developmentBatchHandoffPrompt,
  isDevelopmentImplementationPhase,
  isDevelopmentPlanPhase,
  prepareDevelopmentDeliveryPlanHandoff,
} from './workflowDevelopmentBatchAgentPolicy.js'
import { developmentScopeFactsIssues } from './developmentBatchCoverage.js'

const PHASE_MODEL_PINNED_WORKFLOW_IDS = new Set([
  "efficient-constrained-dev-debug-workflow-v5",
  "feature-extension-workflow-v8",
  "debug-repair-workflow-v8",
])

function pinnedActivePhaseModel(state: WorkflowSessionState, phase: WorkflowPhaseState): ModelSelector | null {
  if (!PHASE_MODEL_PINNED_WORKFLOW_IDS.has(state.templateIdentity?.id ?? "")) return null
  if (phase.status !== "running" || !phase.actualModel || !phase.startedAt) return null
  const resolution = state.activeModelResolution
  if (!resolution || typeof resolution !== "object" || Array.isArray(resolution)) return null
  const actualModel = (resolution as Record<string, unknown>).actualModel
  const providerId = (resolution as Record<string, unknown>).providerId
  if (actualModel !== phase.actualModel) return null
  return {
    providerId: typeof providerId === "string" ? providerId : null,
    modelId: phase.actualModel,
  }
}

export type WorkflowNotification = {
  type: 'system_notification'
  subtype: 'workflow_state' | 'workflow_transition' | 'workflow_blocked' | 'workflow_report_ready'
  message?: string
  data: unknown
}

type ModelSelector = {
  providerId: string | null
  modelId: string | null
}

type StartPhaseInput = {
  state: WorkflowSessionState
  requestedAt: string
  resolveDefaultModel: () => Promise<ModelSelector>
  isRequestedModelAvailable: (modelId: string) => Promise<boolean>
}

type RuntimeResult = {
  state: WorkflowSessionState
  notifications: WorkflowNotification[]
}

type AssemblePromptInput = {
  state: WorkflowSessionState
  userMessage: string
  priorArtifactSummaries?: string[]
}

type AssemblePromptResult = {
  content: string
  skillProvenance: WorkflowSkillProvenance[]
  scheduledToolCalls?: []
}

type TransitionInput = {
  state: WorkflowSessionState
  request: WorkflowTransitionRequest | WorkflowClientMessage
  requestedAt: string
  completion?: {
    passed: boolean
    blockedReason?: string
    artifactPointers?: unknown[]
  }
}

type SubmitPhaseCompletionInput = {
  state: WorkflowSessionState
  submission: CompletionSubmission
  requestedAt: string
  transitionId?: string
  nextPhaseContextStrategy?: WorkflowTransitionRequest['nextPhaseContextStrategy']
}

type SubmitPhaseCompletionResult = {
  status: 'pending' | 'recorded'
  state: WorkflowSessionState
  artifact: Record<string, unknown>
  notifications: WorkflowNotification[]
}

type RequestWorkflowRouteInput = {
  state: WorkflowSessionState
  request: WorkflowRouteRequest
  requestedAt: string
  transitionId?: string
}

type RequestWorkflowRouteResult = RuntimeResult & {
  approvedTargetPhaseId: string | null
  routeReason: string
  requiresConfirmation: boolean
}

const IMMEDIATE_HUMAN_INTERVENTION_PATTERN = /(?:permission|authorization|authentication|login|credential|api key|token|model unavailable|provider unavailable|data safety|sensitive data|data loss|权限|认证|登录|凭据|密钥|模型不可用|服务商不可用|数据安全|敏感数据|数据丢失)/i

type RecordCompletionSubmissionOptions = {
  readyLifecycleStatus: WorkflowArtifactLifecycleStatus
  advanceReady: boolean
  readyAuthority: WorkflowTransitionRecord['authority']
  readyAction: NonNullable<WorkflowTransitionRecord['action']>
  requestAction: string
}

type WorkflowCompletionArtifactPointer = WorkflowArtifactPointer & {
  phaseId: string
  title: string
  lifecycleStatus: WorkflowArtifactLifecycleStatus | WorkflowCompletionSubmissionStatus
  submission?: CompletionSubmission
}

const WORKFLOW_PHASE_SKILL_RESOLVER_VERSION = 'workflow-phase-skill-resolver-v1'
const UNAVAILABLE_RECOMMENDATION_STATUSES = new Set<WorkflowPhaseSkillResolutionStatus>([
  'missing',
  'unsupported-source',
  'plugin-disabled',
  'invalid-reference',
])
const DEGRADED_RECOMMENDATION_STATUSES = new Set<WorkflowPhaseSkillResolutionStatus>([
  'ambiguous',
  'installable',
])

function isWorkflowState(state: WorkflowSessionState): boolean {
  return state?.mode === 'workflow' && Array.isArray(state.phases)
}

function cloneState(state: WorkflowSessionState): WorkflowSessionState {
  return JSON.parse(JSON.stringify(state)) as WorkflowSessionState
}

function nextVersion(state: WorkflowSessionState): number {
  return (typeof state.stateVersion === 'number' ? state.stateVersion : 0) + 1
}

function touchState(state: WorkflowSessionState, requestedAt: string): WorkflowSessionState {
  return {
    ...state,
    status: state.workflowStatus,
    stateVersion: nextVersion(state),
    revision: typeof state.revision === 'number' ? state.revision : state.stateVersion + 1,
    updatedAt: requestedAt,
  }
}

function activePhase(state: WorkflowSessionState): WorkflowPhaseState | null {
  if (!state.activePhaseId) return null
  return state.phases.find((phase) => phase.id === state.activePhaseId) ?? null
}

function phaseDefinition(template: WorkflowTemplate | null, phaseId: string): WorkflowPhaseDefinition | null {
  return template?.phases?.find((phase) => phase.id === phaseId) ?? null
}

function phaseSkillSnapshots(state: WorkflowSessionState): WorkflowPhaseSkillSnapshot[] {
  return Array.isArray(state.phaseSkillSnapshots)
    ? state.phaseSkillSnapshots as WorkflowPhaseSkillSnapshot[]
    : []
}

function activePhaseSkillSnapshot(state: WorkflowSessionState): WorkflowPhaseSkillSnapshot | null {
  if (!state.activePhaseId) return null
  return phaseSkillSnapshots(state).find((snapshot) => snapshot.phaseId === state.activePhaseId) ?? null
}

function developmentBatchNextActions(state: WorkflowSessionState, tasks: WorkflowTaskSnapshot[]): string {
  tasks = tasks.filter(task => task.sessionId === state.sessionId && task.phaseId === state.activePhaseId
    && (!task.runId || task.runId === state.activeWorkflowRunId))
  const batchIds = [...new Set(tasks.map(task => task.batchId).filter((id): id is string => Boolean(id)))]
  const directives = batchIds.flatMap(batchId => {
    const coder = tasks.find(task => task.batchId === batchId && task.workflowRole === 'coder')
    const reviewer = tasks.find(task => task.batchId === batchId && task.workflowRole === 'reviewer')
    const waiting = [coder, reviewer].find(task => task?.status === 'waiting_user')
    if (waiting) {
      return [`${batchId}: ${waiting.workflowRole === 'coder' ? 'Coder' : 'Reviewer'} waiting for user; resolve the existing permission/question, then continue the same attempt. Do not create a duplicate question or wait for completion before handling that pending decision.`]
    }
    const inFlight = [coder, reviewer].find(task => task?.status === 'running')
    if (inFlight) {
      const agent = inFlight.agentRunId ?? inFlight.agentId
      return [`${batchId}: ${inFlight.workflowRole === 'coder' ? 'Coder' : 'Reviewer'} running${agent ? ` (agent ${agent.slice(0, 80)})` : ''}; wait for the current attempt via TaskOutput or SendMessage. Do not launch a duplicate or declare a scheduler contradiction while it is active.`]
    }
    if (reviewer?.status === 'needs_fix' || reviewer?.reviewStatus === 'needs-fix') {
      const fixes = reviewer.requiredFixes ?? []
      const risks = fixes.map(finding => assessDependencyRisk(finding))
      if (fixes.length && risks.every(risk => risk !== null)) {
        const classification = risks.some(risk => risk.classification === 'blocking') ? 'blocking'
          : risks.some(risk => risk.classification === 'decision-required') ? 'decision-required' : 'nonblocking-warning'
        return [`${batchId}: dependency risk ${classification}; ${classification === 'nonblocking-warning'
          ? 'a warning was recorded as a mandatory fix; request a coherent Reviewer receipt, preserving findings and existing work.'
          : 'resolve the recorded exposure/policy decision before selecting a scoped repair; preserve completed Coder work and accepted hard gates.'} ${dependencyRiskDecisionOptions(classification === 'nonblocking-warning')}`]
      }
      return [`${batchId}: Reviewer needs-fix; send the recorded required fixes/checks to same Batch Coder repair within existing scopes, then Reviewer after the new Coder is ready. Preserve other accepted batches.`]
    }
    if (coder && ['cancelled', 'stale', 'interrupted'].includes(coder.status)) {
      return [`${batchId}: Coder ${coder.status}; preserve existing work and resolve cancellation or stale ownership through current runtime controls; do not auto-restart. Continue only after the current user decision and phase authority permit it.`]
    }
    if (coder && ['blocked', 'failed'].includes(coder.status)) {
      return [`${batchId}: Coder unfinished (${coder.status}); complete remaining authorized work/checks before Reviewer. Reuse completed files and command evidence; do not make Reviewer approval a prerequisite for unfinished Coder validation.`]
    }
    if (coder?.status === 'succeeded' && reviewer?.status !== 'succeeded') {
      return [`${batchId}: Coder ready; dispatch Reviewer with the accepted Coder result and command evidence. Correct a failed review receipt without repeating Coder work unless the review identifies real required fixes.`]
    }
    if (coder?.status === 'pending' || coder?.status === 'waiting_dependency') {
      const missing = (coder.dependsOn ?? []).filter(id => !tasks.some(task =>
        (task.taskId === id || `${task.batchId}::${task.workflowRole}` === id) && task.status === 'succeeded'))
      return [missing.length ? `${batchId}: Coder waiting; finish prerequisites ${missing.join(', ')} before dispatch. Do not probe downstream roles to discover recovery order.`
        : `${batchId}: Coder pending; dispatch this Coder before its Reviewer. Reuse existing files and rerun only checks needed for a current receipt.`]
    }
    return []
  })
  return [
    'Same-Batch next actions (derived from current authoritative receipts)',
    DEVELOPMENT_BATCH_COMPLETION_ORDER,
    state.pendingConfirmation || state.pendingRoute?.status === 'pending' || state.runStatus && state.runStatus !== 'active'
      ? `Execution remains ${state.runStatus ?? 'pending-confirmation'}; resolve the existing pending decision or recorded blocker through its current controls before dispatch. This guidance does not resume execution or authorize an action.` : '',
    'Do not request approvals already recorded. Ask through existing permission controls only for a concrete action not covered by the accepted authorization.',
    !tasks.length ? 'No current Batch receipts. A confirmed return to Stage 3 invalidates downstream receipts; prior narrative pass is historical. Follow the newly accepted DAG from a root Batch Coder, then its Reviewer; preserve existing files and revalidate them without rewriting completed functionality. Never dispatch a downstream Batch or Reviewer based only on old reports.' : '',
    ...directives.slice(0, 6),
    directives.length > 6 ? 'Additional Batch guidance omitted; inspect current task receipts before dispatching those batches.' : '',
  ].filter(Boolean).join('\n')
}

function shouldUseBrainstormingSkill(state: WorkflowSessionState): boolean {
  const mode = state.brainstormingMode ?? 'auto'
  if (mode === 'off') return false
  if (mode === 'on') return true

  const run = activeWorkflowRun(state)
  const primaryLabel = run.primaryLabel ?? state.labels?.[0]
  const effort = run.effort ?? state.effort
  return primaryLabel === 'new-product' || effort === 'heavy'
}

function effectiveSkillBindings(
  definition: WorkflowPhaseDefinition | null,
  state: WorkflowSessionState,
): Array<string | WorkflowSkillBinding> | undefined {
  const bindings = definition?.skillBindings
  if (!bindings?.length) return bindings
  if (shouldUseBrainstormingSkill(state)) return bindings

  return bindings.filter((binding) => {
    const id = typeof binding === 'string' ? binding : binding.id
    return id !== 'superpowers:brainstorming'
  })
}

function selectedWorkflowPackId(template: WorkflowTemplate): string {
  const packId = (template as WorkflowTemplate & { packId?: unknown }).packId
  return typeof packId === 'string' && packId.trim() ? packId.trim() : template.id
}
function nativeWorkflowSkillIds(
  catalog: WorkflowPhaseSkillCatalogEntry[],
  selectedWorkflowId: string | undefined,
): Set<string> {
  const ids = new Set<string>()
  for (const entry of catalog) {
    if (entry.source === 'bundled') continue
    if (entry.source === 'managed' && entry.packId !== selectedWorkflowId) continue
    ids.add(entry.name)
    if (entry.referenceId) ids.add(entry.referenceId)
    for (const alias of entry.aliases ?? []) ids.add(alias)
  }
  return ids
}

function withBundledBrainstormingFallback(
  resolutions: WorkflowSkillBindingResolution[],
  fallbackContent: string | null,
): WorkflowSkillBindingResolution[] {
  if (!fallbackContent) return resolutions

  return [
    ...resolutions.filter((resolution) => resolution.id !== BUNDLED_BRAINSTORMING_REFERENCE_ID),
    {
      id: BUNDLED_BRAINSTORMING_REFERENCE_ID,
      mode: 'fallback-contract',
      availability: 'fallback',
      fallbackContract: 'Bundled complete brainstorming SKILL.md is injected for this workflow run.',
    },
  ]
}

function activeWorkflowRun(state: WorkflowSessionState): WorkflowRun {
  const runs = Array.isArray(state.workflowRuns) ? state.workflowRuns : []
  const active = state.activeWorkflowRunId
    ? runs.find((run) => run.id === state.activeWorkflowRunId)
    : runs.find((run) => run.status === 'active')
  if (active) return active

  return {
    id: state.activeWorkflowRunId ?? `${state.sessionId}-run`,
    templateId: state.templateIdentity?.id ?? 'workflow',
    status: state.runStatus === 'paused' ? 'paused' : 'active',
    primaryLabel: state.labels?.[0],
    secondaryLabels: state.secondaryLabels,
    effort: state.effort,
    workspaceRoot: state.workspaceRoot,
    currentPhaseId: state.activePhaseId ?? undefined,
    artifacts: [],
    history: [],
    createdAt: state.createdAt,
    updatedAt: state.updatedAt,
  }
}

function updateActiveWorkflowRun(
  state: WorkflowSessionState,
  requestedAt: string,
  updates: Partial<WorkflowRun>,
): void {
  if (!Array.isArray(state.workflowRuns) || state.workflowRuns.length === 0) return
  const activeIndex = state.activeWorkflowRunId
    ? state.workflowRuns.findIndex((run) => run.id === state.activeWorkflowRunId)
    : state.workflowRuns.findIndex((run) => run.status === 'active')
  if (activeIndex < 0) return
  const current = state.workflowRuns[activeIndex]
  if (!current) return
  state.workflowRuns[activeIndex] = {
    ...current,
    ...updates,
    updatedAt: requestedAt,
    history: [
      ...current.history,
      {
        type: 'state-updated',
        at: requestedAt,
        summary: `Workflow run status updated to ${updates.status ?? current.status}.`,
        ...(updates.currentPhaseId ? { phaseId: updates.currentPhaseId } : {}),
      },
    ],
  }
}

function phaseIndex(state: WorkflowSessionState, phaseId: string): number {
  return state.phases.findIndex((phase) => phase.id === phaseId)
}

function nextPhaseId(state: WorkflowSessionState, phaseId: string): string | null {
  const index = phaseIndex(state, phaseId)
  if (index < 0) return null
  return state.phases[index + 1]?.id ?? null
}

function resetWorkflowTaskForRework(
  task: WorkflowTaskSnapshot,
  requestedAt: string,
) {
  const {
    agentId: _agentId,
    agentRunId: _agentRunId,
    toolUseId: _toolUseId,
    reason: _reason,
    startedAt: _startedAt,
    startedStateVersion: _startedStateVersion,
    lastHeartbeatAt: _lastHeartbeatAt,
    completedAt: _completedAt,
    completedStateVersion: _completedStateVersion,
    reviewStatus: _reviewStatus,
    requiredFixes: _requiredFixes,
    readyForNextBatch: _readyForNextBatch,
    outputArtifactRefs: _outputArtifactRefs,
    ...retained
  } = task
  return {
    ...retained,
    status: task.dependsOn?.length ? 'waiting_dependency' as const : 'pending' as const,
    updatedAt: requestedAt,
  }
}

function invalidateManagedWorkflowFromPhase(
  state: WorkflowSessionState,
  targetPhaseId: string,
  requestedAt: string,
  preserveAcceptedBatches = false,
): void {
  if (!PHASE_MODEL_PINNED_WORKFLOW_IDS.has(state.templateIdentity?.id ?? "")) return
  const targetIndex = phaseIndex(state, targetPhaseId)
  if (targetIndex < 0) return

  for (const phase of state.phases) {
    if (phase.index < targetIndex) continue
    phase.status = phase.id === targetPhaseId ? "running" : "created"
    phase.startedAt = phase.id === targetPhaseId ? requestedAt : undefined
    phase.completedAt = undefined
    phase.completion = undefined
    phase.artifactPointers = []
    phase.actualModel = undefined
    phase.fallbackReason = undefined
    delete phase.blockedReason
  }

  const contract = state.runtimeContract
  if (!contract) return
  const phaseStates = { ...contract.phaseStates }
  for (const phase of state.phases) {
    if (phase.index < targetIndex) continue
    const existing = phaseStates[phase.id]
    if (!existing) continue
    phaseStates[phase.id] = {
      ...existing,
      workStatus: phase.id === targetPhaseId ? "in-progress" : "not-started",
      eligibility: "ineligible",
      blockerReasons: ["Phase results were invalidated by a confirmed route to an earlier phase."],
      issues: existing.issues.map(issue => ({ ...issue, status: "stale", updatedAt: requestedAt })),
      artifactRequirements: existing.artifactRequirements.map(requirement => ({
        ...requirement,
        status: "pending",
        artifactIds: [],
        updatedAt: requestedAt,
      })),
      checks: existing.checks.map(check => ({ ...check, status: "stale", updatedAt: requestedAt })),
      taskSnapshots: phase.id === targetPhaseId
        ? resetPhaseTasksForRework(existing.taskSnapshots, requestedAt, preserveAcceptedBatches)
        : existing.taskSnapshots
          // A confirmed route to an earlier stage abandons the old implementation
          // plan. Its ledger remains historical, but cannot bind a new plan.
          .filter(task => !(state.templateIdentity?.id === "efficient-constrained-dev-debug-workflow-v5"
            && isDevelopmentBatchTaskSnapshot(task)))
          .map(task => ({ ...task, status: "stale", updatedAt: requestedAt })),
      evaluatedAt: requestedAt,
    }
  }
  const recalculated = recalculateWorkflowCompletionEligibility({
    ...state,
    runtimeContract: {
      ...contract,
      phaseStates,
      audit: [...contract.audit, {
        at: requestedAt,
        type: "workflow-phases-invalidated",
        phaseId: targetPhaseId,
        summary: "Invalidated target and downstream phase results after a confirmed backward route.",
      }],
    },
  }, undefined, requestedAt)
  state.runtimeContract = recalculated.runtimeContract
}

function resetPhaseTasksForRework(
  tasks: WorkflowTaskSnapshot[],
  requestedAt: string,
  preserveAcceptedBatches: boolean,
): WorkflowTaskSnapshot[] {
  const failedTasks = tasks.filter(task => isDevelopmentBatchTaskSnapshot(task)
    && (['failed', 'blocked', 'needs_fix', 'interrupted', 'cancelled'].includes(task.status)
      || task.reviewStatus === 'needs-fix'))
  // An explicit whole-phase revision still invalidates all old receipts. A
  // batch repair, however, must retain accepted prerequisites of that batch.
  if (!preserveAcceptedBatches || !failedTasks.length) {
    return tasks.map(task => resetWorkflowTaskForRework(task, requestedAt))
  }
  // Ledger IDs and dependency scheduler IDs are aliases of the same role task.
  const key = (task: WorkflowTaskSnapshot) => task.batchId && task.workflowRole
    ? `${task.batchId}::${task.workflowRole}` : task.taskId
  const aliases = new Map(tasks.map(task => [task.taskId, key(task)]))
  const dependencyKey = (id: string) => aliases.get(id) ?? id
  // An invalid/interrupted Reviewer does not invalidate accepted implementation.
  // Only an explicit needs-fix conclusion or a failed Coder requires code repair.
  const codeRepairBatches = new Set(failedTasks.filter(task => task.workflowRole !== 'reviewer'
    || task.status === 'needs_fix' || task.reviewStatus === 'needs-fix').map(task => task.batchId))
  const failedKeys = new Set(failedTasks.map(key))
  const affected = new Set(tasks.filter(task => codeRepairBatches.has(task.batchId) || failedKeys.has(key(task))).map(key))
  let changed = true
  while (changed) {
    changed = false
    for (const task of tasks) {
      if (!affected.has(key(task)) && task.dependsOn?.some(id => affected.has(dependencyKey(id)))) {
        affected.add(key(task))
        changed = true
      }
    }
  }
  const reset = tasks.map(task => affected.has(key(task)) ? resetWorkflowTaskForRework(task, requestedAt) : task)
  const statuses = new Map(reset.map(task => [key(task), task.status]))
  return reset.map(task => affected.has(key(task)) && task.status === 'waiting_dependency'
    && task.dependsOn?.every(id => statuses.get(dependencyKey(id)) === 'succeeded')
    ? { ...task, status: 'pending' as const } : task)
}

function stateNotification(state: WorkflowSessionState): WorkflowNotification {
  return {
    type: 'system_notification',
    subtype: 'workflow_state',
    // Desktop consumes WorkflowSessionSummary, not the richer persisted state.
    // Keep the live notification on the same public contract as REST refreshes.
    data: workflowSummaryFromState(state),
  }
}

function transitionNotification(transition: WorkflowTransitionRecord): WorkflowNotification {
  return {
    type: 'system_notification',
    subtype: 'workflow_transition',
    data: transition,
  }
}

function reportReadyNotification(state: WorkflowSessionState, reportPointer: WorkflowArtifactPointer): WorkflowNotification {
  return {
    type: 'system_notification',
    subtype: 'workflow_report_ready',
    data: {
      sessionId: state.sessionId,
      reportPointer,
      stateVersion: state.stateVersion,
    },
  }
}

function blockedNotification(
  state: WorkflowSessionState,
  phaseId: string,
  reason: string,
  details: {
    status?: WorkflowCompletionSubmissionStatus
    evidence?: CompletionSubmission['evidence']
  } = {},
): WorkflowNotification {
  return {
    type: 'system_notification',
    subtype: 'workflow_blocked',
    message: reason,
    data: {
      sessionId: state.sessionId,
      phaseId,
      reason,
      retryable: true,
      stateVersion: state.stateVersion,
      ...(details.status ? { status: details.status } : {}),
      ...(details.evidence ? { evidence: details.evidence } : {}),
    },
  }
}

function workflowError(
  code: string,
  message: string,
  statusCode = code === 'WORKFLOW_STATE_STALE'
    || code === 'WORKFLOW_PENDING_CONFLICT'
    || code === 'WORKFLOW_CONFIRMATION_SUPERSEDED'
    ? 409
    : 400,
): ApiError {
  return new ApiError(statusCode, message, code)
}

function requestAction(request: WorkflowTransitionRequest | WorkflowClientMessage): string {
  return (request as unknown as Record<string, unknown>).action as string
}

function requestStateVersion(request: WorkflowTransitionRequest | WorkflowClientMessage): number | undefined {
  const record = request as unknown as Record<string, unknown>
  if (typeof record.stateVersion === 'number') return record.stateVersion
  return undefined
}

function assertFreshStateVersion(
  state: WorkflowSessionState,
  expectedVersion: number | undefined,
): void {
  if (typeof expectedVersion !== 'number') return
  if (expectedVersion !== state.stateVersion) {
    throw workflowError('WORKFLOW_STATE_STALE', 'Workflow state version is stale.')
  }
}

function effectivePendingConfirmationId(state: WorkflowSessionState): string | null {
  const route = state.pendingRoute
  if (route?.status === 'pending') return route.routeId
  const confirmation = state.pendingConfirmation
  return confirmation?.status === 'pending' ? confirmation.confirmationId : null
}

function assertCurrentConfirmationId(
  state: WorkflowSessionState,
  request: WorkflowTransitionRequest | WorkflowClientMessage,
): void {
  const action = requestAction(request)
  if (action !== 'confirm' && action !== 'reject') return

  const pendingConfirmationId = effectivePendingConfirmationId(state)
  // Internal direct confirms have no pending card to consume. Once a pending
  // confirmation or route exists, the caller must present its exact identity.
  if (!pendingConfirmationId) return

  if (request.confirmationId !== pendingConfirmationId) {
    throw workflowError(
      'WORKFLOW_CONFIRMATION_SUPERSEDED',
      'Workflow confirmation has been superseded by a newer pending confirmation.',
    )
  }
}

function assertCompletableWorkflowState(state: WorkflowSessionState): void {
  if (!isWorkflowState(state)) {
    throw workflowError('WORKFLOW_TOOL_UNAVAILABLE', 'Workflow completion is available only in workflow sessions.')
  }
  if (!state.activePhaseId) {
    throw workflowError('WORKFLOW_COMPLETION_INVALID', 'Workflow has no active phase to complete.')
  }
  if (state.workflowStatus === 'completed' || state.workflowStatus === 'cancelled' || state.workflowStatus === 'failed') {
    throw workflowError('WORKFLOW_COMPLETION_INVALID', 'Workflow is not in a completable state.')
  }
}

function assertActivePhase(state: WorkflowSessionState, phaseId: string): WorkflowPhaseState {
  if (phaseId !== state.activePhaseId) {
    throw workflowError('WORKFLOW_PHASE_MISMATCH', 'Completion phase must match the active workflow phase.')
  }
  const phase = state.phases.find((candidate) => candidate.id === phaseId)
  if (!phase) {
    throw workflowError('WORKFLOW_PHASE_MISMATCH', 'Workflow phase is unavailable.')
  }
  return phase
}

const GENERIC_WORKFLOW_ROUTE_ACTION_RULES = new Set([
  'route-request',
  'route_request',
  'request_workflow_route',
  'workflow-route',
  'workflow_route',
  'workflow route',
])

const WORKFLOW_ROUTE_INTENT_ACTION_RULES: Record<WorkflowRouteIntent, ReadonlySet<string>> = {
  advance: new Set(['advance', 'advance_phase', 'advance phase']),
  rework_current_phase: new Set([
    'rework_current_phase',
    'rework current phase',
    'return_to_phase',
    'return to phase',
  ]),
  jump_to_phase: new Set(['jump_to_phase', 'jump to phase']),
  route_to_workflow: new Set(['route_to_workflow', 'route to workflow', 'workflow switch']),
  pause: new Set(['pause', 'pause_workflow', 'pause workflow']),
  resume: new Set(['resume', 'resume_workflow', 'resume workflow']),
  finish: new Set(['finish', 'finish_workflow', 'finish workflow']),
}

function normalizeWorkflowActionRule(action: string): string {
  return action.trim().toLowerCase()
}

function isRouteActionRule(action: string, intent: WorkflowRouteIntent): boolean {
  return GENERIC_WORKFLOW_ROUTE_ACTION_RULES.has(action)
    || WORKFLOW_ROUTE_INTENT_ACTION_RULES[intent].has(action)
}

function isAnyRouteActionRule(action: string): boolean {
  return GENERIC_WORKFLOW_ROUTE_ACTION_RULES.has(action)
    || Object.values(WORKFLOW_ROUTE_INTENT_ACTION_RULES).some((rules) => rules.has(action))
}

function isRouteAllowedForCurrentPhase(
  state: WorkflowSessionState,
  template: WorkflowTemplate,
  intent: WorkflowRouteIntent,
): void {
  const policy = getWorkflowPhaseActionPolicy(state, template)
  if (!policy) return

  const forbiddenRules = policy.forbiddenActions.map(normalizeWorkflowActionRule)
  if (forbiddenRules.some((action) => isRouteActionRule(action, intent))) {
    throw workflowError('WORKFLOW_ROUTE_FORBIDDEN', `Workflow route intent "${intent}" is forbidden for the active phase.`)
  }

  const allowedRules = policy.allowedActions.map(normalizeWorkflowActionRule)
  const hasRouteSpecificAllowList = allowedRules.some(isAnyRouteActionRule)
  if (hasRouteSpecificAllowList && !allowedRules.some((action) => isRouteActionRule(action, intent))) {
    throw workflowError('WORKFLOW_ROUTE_FORBIDDEN', `Workflow route intent "${intent}" is not allowed for the active phase.`)
  }
}

function routeTargetForRequest(
  state: WorkflowSessionState,
  current: WorkflowPhaseState,
  request: WorkflowRouteRequest,
): string | null {
  if (request.intent === 'advance') return nextPhaseId(state, current.id)
  if (request.intent === 'rework_current_phase') return current.id
  if (request.intent === 'jump_to_phase') {
    if (!request.targetPhaseId?.trim()) {
      throw workflowError('WORKFLOW_ROUTE_TARGET_REQUIRED', 'jump_to_phase requires targetPhaseId.')
    }
    return request.targetPhaseId
  }
  if (request.intent === 'finish') return null
  return request.targetPhaseId?.trim() || null
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

const EXECUTABLE_WORKFLOW_ROUTE_HANDOFF_FIELDS = new Set([
  'routeRequest',
  'routeDecision',
  'workflowRoute',
  'routeIntent',
  'targetPhaseId',
  'targetWorkflowId',
])

function executableWorkflowRouteHandoffField(handoff: Record<string, unknown>): string | null {
  return Object.keys(handoff).find((key) => EXECUTABLE_WORKFLOW_ROUTE_HANDOFF_FIELDS.has(key)) ?? null
}


function autoRecoveryRunScope(state: WorkflowSessionState): string {
  return state.activeWorkflowRunId ?? `${state.sessionId}:current`
}

function requiresImmediateHumanIntervention(submission: CompletionSubmission): boolean {
  return IMMEDIATE_HUMAN_INTERVENTION_PATTERN.test([
    submission.rationale,
    JSON.stringify(submission.handoff),
    JSON.stringify(submission.evidence),
  ].join(' '))
}

function blockerFingerprint(submission: CompletionSubmission): string {
  const normalized = [
    submission.status,
    submission.rationale,
    JSON.stringify(submission.evidence),
  ].join('\n')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/第\s*[一二三四五六七八九十百千万\d]+\s*次/gu, '第#次')
    .replace(/\b\d+\b/gu, '#')
    .replace(/\s+/gu, ' ')
    .trim()
  return createHash('sha256').update(normalized).digest('hex').slice(0, 16)
}

function autoRecoveryAttemptKey(
  state: WorkflowSessionState,
  phaseId: string,
  submission: CompletionSubmission,
): string {
  const phase = state.phases.find((candidate) => candidate.id === phaseId)
  // A return to a repair phase followed by a later re-entry is a new execution.
  // Keep the same blocker quiet once for that new execution instead of carrying
  // forward a prior visit's recovery budget for the whole workflow run.
  const executionStartedAt = phase?.startedAt ?? 'legacy-entry'
  return `${phaseId}:${executionStartedAt}:${blockerFingerprint(submission)}`
}

function startAutoRecoveryCredential(
  state: WorkflowSessionState,
  phaseId: string,
  submission: CompletionSubmission,
  requestedAt: string,
): boolean {
  if (
    (submission.status !== 'blocked' && submission.status !== 'unable')
    || requiresImmediateHumanIntervention(submission)
  ) return false

  const runScope = autoRecoveryRunScope(state)
  const attemptKey = autoRecoveryAttemptKey(state, phaseId, submission)
  const attempts = state.autoRecoveryAttempts?.[runScope]?.[attemptKey] ?? 0
  if (attempts >= 1) return false

  state.autoRecoveryAttempts = {
    ...state.autoRecoveryAttempts,
    [runScope]: {
      ...state.autoRecoveryAttempts?.[runScope],
      [attemptKey]: attempts + 1,
    },
  }
  state.autoRecovery = {
    phaseId,
    startedAt: requestedAt,
    credentialId: `workflow-recovery:${phaseId}:${requestedAt}:${attempts + 1}`,
    attempt: attempts + 1,
    source: submission.status === 'blocked'
      ? 'phase-completion-blocked'
      : 'phase-completion-unable',
  }
  return true
}

function hasAutoRecoveryCredential(
  state: WorkflowSessionState,
  phaseId: string,
  intent: WorkflowRouteIntent,
): boolean {
  const recovery = state.autoRecovery
  if (
    !recovery
    || recovery.phaseId !== phaseId
    || (intent !== 'rework_current_phase' && intent !== 'jump_to_phase')
  ) return false

  return true
}

function clearAutoRecovery(state: WorkflowSessionState, phaseId?: string): void {
  if (!state.autoRecovery || (phaseId && state.autoRecovery.phaseId !== phaseId)) return
  delete state.autoRecovery
}

function completionTransitionAuthority(state: WorkflowSessionState, phaseId: string): 'auto' | 'user-confirmation' {
  const authority = state.templateSnapshot?.phases.find((phase) => phase.id === phaseId)?.transitionAuthority
  return authority === 'auto' ? 'auto' : 'user-confirmation'
}

function assertNoRunningDevelopmentBatchAgents(state: WorkflowSessionState, phaseId: string): void {
  if (!isDevelopmentImplementationPhase(state)) return
  const running = state.runtimeContract?.phaseStates[phaseId]?.taskSnapshots.filter(task =>
    isDevelopmentBatchTaskSnapshot(task) && task.status === 'running' && (task.agentId || task.agentRunId)) ?? []
  if (!running.length) return
  throw workflowError('WORKFLOW_TASKS_STILL_RUNNING', [
    `The current phase still has running Agent tasks: ${running.map(task => task.taskId).join(', ')}.`,
    'A TaskOutput timeout is not a failed task. Wait for the same Agent with TaskOutput; do not submit the phase as blocked/unable or request rework while that attempt is running.',
    'If an attempt truly must be cancelled, stop that exact task first and wait for its terminal receipt before retrying the phase. Preserve accepted prerequisite receipts.',
  ].join('\n'))
}

function validateCompletionSubmission(
  state: WorkflowSessionState,
  submission: CompletionSubmission,
): WorkflowPhaseState {
  assertCompletableWorkflowState(state)
  if (!submission || typeof submission !== 'object') {
    throw workflowError('WORKFLOW_COMPLETION_INVALID', 'Completion submission must be an object.')
  }
  if (!isReadyCompletionStatus(submission.status)
    && submission.status !== 'blocked'
    && submission.status !== 'unable'
  ) {
    throw workflowError('WORKFLOW_STATUS_UNSUPPORTED', 'Workflow completion status is unsupported.')
  }
  if (typeof submission.phaseId !== 'string' || !submission.phaseId) {
    throw workflowError('WORKFLOW_COMPLETION_INVALID', 'Completion submission phaseId is required.')
  }
  if (typeof submission.stateVersion !== 'number') {
    throw workflowError('WORKFLOW_COMPLETION_INVALID', 'Completion submission stateVersion is required.')
  }
  assertFreshStateVersion(state, submission.stateVersion)
  const phase = assertActivePhase(state, submission.phaseId)
  if (!isReadyCompletionStatus(submission.status)) assertNoRunningDevelopmentBatchAgents(state, phase.id)
  if (isReadyCompletionStatus(submission.status) && isDevelopmentImplementationPhase(state)) {
    const phaseState = state.runtimeContract?.phaseStates[phase.id]
    const reasons = phaseState ? developmentBatchAgentBlockerReasons(state, phaseState) : [
      'Stage 4 Coder/Reviewer Agent completion state is unavailable.',
    ]
    if (reasons.length) {
      throw workflowError(
        'WORKFLOW_DEVELOPMENT_BATCH_AGENT_EVIDENCE_REQUIRED',
        [
          'The default development workflow Stage 4 cannot complete until every declared Batch has a real Coder Agent run followed by a real Reviewer Agent run.',
          ...reasons.map((reason) => '- ' + reason),
          'Continue the current phase, call Agent with workflow_role and the same complete workflow_parallel_plan, then retry completion. Do not ask the user to resolve this internal protocol issue.',
        ].join('\n'),
      )
    }
  }
  if (!isJsonObject(submission.handoff)) {
    throw workflowError('WORKFLOW_COMPLETION_INVALID', 'Completion submission handoff is required.')
  }
  if (isReadyCompletionStatus(submission.status) && phase.id === 'scope-plan'
    && (state.templateIdentity?.id ?? state.templateSnapshot?.id ?? state.template?.id) === DEVELOPMENT_WORKFLOW_TEMPLATE_ID) {
    const issues = developmentScopeFactsIssues(submission.handoff)
    if (issues.length) throw workflowError('WORKFLOW_DEVELOPMENT_SCOPE_FACTS_REQUIRED', [
      'Stage 2 needs named confirmed scope facts before requesting completion confirmation.',
      ...issues,
      'Copy the already-confirmed work-order facts into this same phase handoff, then submit again. Do not ask the user to repeat decisions.',
    ].join('\n'))
  }
  const routeField = executableWorkflowRouteHandoffField(submission.handoff)
  if (routeField) {
    throw workflowError(
      'WORKFLOW_ROUTE_REQUEST_REQUIRED',
      `Completion handoff cannot contain executable workflow routing field "${routeField}". Submit completion evidence without a route, then call request_workflow_route in the same assistant turn.`,
    )
  }
  if (typeof submission.rationale !== 'string' || submission.rationale.length === 0) {
    throw workflowError('WORKFLOW_COMPLETION_INVALID', 'Completion submission rationale is required.')
  }
  if (!Array.isArray(submission.evidence)) {
    throw workflowError('WORKFLOW_COMPLETION_INVALID', 'Completion submission evidence is required.')
  }
  return phase
}

function normalizeArtifacts(value: unknown[] | undefined): WorkflowArtifactPointer[] {
  if (!Array.isArray(value)) return []
  return value.filter((artifact): artifact is WorkflowArtifactPointer =>
    Boolean(artifact) && typeof artifact === 'object' && !Array.isArray(artifact),
  )
}

function formatPhaseActionPolicy(state: WorkflowSessionState, template: WorkflowTemplate | null): string {
  const policy = getWorkflowPhaseActionPolicy(state, template)
  if (!policy) return ''

  const sections = [
    'Phase action policy',
    policy.allowedActions.length
      ? `Allowed actions:\n${policy.allowedActions.map((action) => `- ${sanitizeWorkflowToolNameText(action)}`).join('\n')}`
      : '',
    policy.forbiddenActions.length
      ? `Forbidden actions:\n${policy.forbiddenActions.map((action) => `- ${sanitizeWorkflowToolNameText(action)}`).join('\n')}`
      : '',
    'Do not perform forbidden actions in this phase even if the user asks.',
  ].filter(Boolean)

  return sections.join('\n')
}

function formatPhasePrompt(definition: WorkflowPhaseDefinition | null | undefined): string {
  const prompt = definition?.phasePrompt
  if (!prompt) return ''

  const sections = [
    'Phase handoff protocol',
    `Objective:\n${prompt.objective}`,
    prompt.handoffInput.length
      ? `Handoff intake:\n${prompt.handoffInput.map((item) => `- ${item}`).join('\n')}`
      : '',
    prompt.executionRules.length
      ? `Execution rules:\n${prompt.executionRules.map((item) => `- ${item}`).join('\n')}`
      : '',
    [
      `Required output artifact: ${prompt.outputArtifact.name}`,
      prompt.outputArtifact.sections.length
        ? prompt.outputArtifact.sections.map((section) => `- ${section}`).join('\n')
        : '',
    ].filter(Boolean).join('\n'),
    prompt.completionRules.length
      ? `Completion and stop rules:\n${prompt.completionRules.map((item) => `- ${item}`).join('\n')}`
      : '',
  ].filter(Boolean)

  return sections.join('\n')
}

function workflowLanguagePolicy(userMessage: string, explicitLanguage?: 'zh' | 'en'): string {
  if (explicitLanguage === 'zh') {
    return '工作流语言策略：当前 UI 使用中文。所有用户可见回复、AskUserQuestion 的 prompt、choice label、阶段摘要和交接说明必须使用中文。仅代码标识符、JSON key、tool name、文件路径、原始命令输出和原始错误信息可保留原文。若草稿不是中文，请在发送前改写为中文。'
  }
  if (explicitLanguage === 'en') {
    return 'Workflow language policy: the current UI language is English. Write all user-visible replies, AskUserQuestion prompts and choices, phase summaries, and handoffs in English. Keep code identifiers, JSON keys, tool names, file paths, raw command output, and raw errors verbatim.'
  }
  const chinese = /[\u3400-\u9fff]/.test(userMessage)
  if (!chinese) {
    return "Workflow language policy: respond in the user's most recent primary language. Keep structured AskUserQuestion prompts, labels, and phase summaries in that language; preserve code identifiers, JSON keys, tool names, paths, commands, and raw errors verbatim."
  }
  return '工作流语言策略：当前用户主要使用中文。所有用户可见回复、AskUserQuestion 的 prompt、choice label、阶段摘要和交接说明必须使用中文。仅代码标识符、JSON key、tool name、文件路径、原始命令输出和原始错误信息可保留原文。若草稿不是中文，请在发送前改写为中文。'
}

function formatWorkflowQuestionPolicy(state: WorkflowSessionState): string {
  return [
    'Workflow-generated question policy',
    'Every workflow-generated question must use AskUserQuestion or the existing structured question UI.',
    usesDevelopmentQuestionBatches(state)
      ? 'Use the single Development question policy in the workflow runtime contract above.'
      : 'Ask one question at a time.',
    'Provide at least 3 options.',
    'Put the recommended option first and include "(Recommended)" in the label.',
    'Use plain-language descriptions.',
    'Plain assistant text is not an approval gate. Any confirmation, yes/no choice, "should I...", "do you want me to...", or "鎯宠瘯璇曞悧" workflow question must be emitted as AskUserQuestion or the structured question UI so the user gets clickable options.',
    'Do not put user-input requests, confirmation prompts, or clarification questions in normal assistant text. Normal assistant text may summarize progress or handoff results, but any sentence that expects the user to choose, confirm, answer, approve, reject, retry, continue, pause, stop, provide a path, or add a note must be represented as one structured AskUserQuestion.',
    'Allowed workflow question intents are confirm-workspace, confirm-scope, confirm-brainstorming, confirm-tech-stack, confirm-phase-transition, confirm-terminal-label, confirm-checkpoint-restore, confirm-handoff, clarify-requirement, choose-next-workflow, and record-user-note. Use the closest intent in the AskUserQuestion payload or option labels/descriptions when the current UI schema has no explicit intent field.',
    'Do not ask non-technical users to choose a tech stack; recommend one and ask them to confirm or request alternatives.',
    'When confirming a recommended tech stack, keep the option label as the stack name, but make each option description simple and user-facing. Explain what the choice means for the app, setup, and future changes in everyday words. Avoid specialist wording such as backend, rendering engine, database service, migrations, ORM, server-side, frontend stack, or deployment architecture unless the user used those words first.',
    'For optional visual brainstorming, browser display, local preview, or design sketch offers, do not promise to open anything unless a concrete preview/browser-opening control is available and the phase allows it. If confirmation is needed, ask one structured question with options such as "鐢熸垚绠€鐗堢晫闈㈣崏鍥?(Recommended)", "鍏堢敤鏂囧瓧纭鑼冨洿", and "璺宠繃瑙嗚鑽夊浘". If no preview tool is visible, provide a text or Mermaid sketch in the answer/handoff instead.',
    'If submit_phase_completion or request_workflow_route returns "No such tool available", stop that turn immediately. Do not turn the failure into prose or AskUserQuestion: the runtime will rebuild the workflow tool binding and replay the required protocol action.',
    'If an ordinary non-protocol tool is missing or returns "No such tool available", do not retry it and do not use screen/computer-control tools to operate Terminal, an editor, Finder, or another app as a substitute. Record the limitation or ask one structured question.',
    'If a file edit/write operation reports "File has not been read yet", do not retry the edit blindly. Read the exact target file first when a concrete read tool is available, then retry with the current file contents in mind and use any new error as correction feedback. If no concrete read tool is visible, do not guess paths; ask one structured question or record the limitation in the workflow handoff.',
    'If a workflow artifact is required but no concrete file-writing tool is visible, write the artifact content in the phase handoff/answer instead of attempting file creation.',
    'Do not offer fake permission choices such as "grant terminal access" or "authorize write tools" unless the application provides a concrete permission control in the UI. If tools are unavailable, explain where the user can change execution permissions or offer a manual/pause path.',
  ].join('\n')
}

function formatOutstandingWorkflowQuestion(state: WorkflowSessionState): string {
  const phaseId = state.activePhaseId
  const issues = phaseId ? state.runtimeContract?.phaseStates[phaseId]?.issues ?? [] : []
  const openIssue = issues.find((candidate) => (
    candidate.source === 'ask-user-question'
    && candidate.status === 'open'
    && (candidate.blocksCompletion || usesDevelopmentQuestionBatches(state))
  ))
  if (openIssue) {
    return [
      'Persisted workflow question recovery',
      'An unresolved AskUserQuestion is already awaiting the user. The desktop will restore the same card.',
      `Existing question: ${openIssue.question ?? openIssue.questionId ?? 'Workflow question'}`,
      'Do not create a replacement or duplicate question. Continue only after the existing card is answered or the runtime explicitly reports it stale.',
    ].join('\n')
  }

  const answeredIssue = issues.find((candidate) => (
    candidate.source === 'ask-user-question'
    && candidate.status === 'answered-pending-processing'
    && (candidate.blocksCompletion || usesDevelopmentQuestionBatches(state))
  ))
  if (!answeredIssue) return ''
  let answer = 'Recorded answer is available in persisted workflow state.'
  try {
    answer = JSON.stringify(answeredIssue.answer ?? {})
  } catch {}
  return [
    'Persisted workflow answer recovery',
    'A previous AskUserQuestion has already been answered and must be processed before another question is created.',
    `Answered question: ${answeredIssue.question ?? answeredIssue.questionId ?? 'Workflow question'}`,
    `Recorded answer: ${answer}`,
    'Apply this answer to current-phase work, update the relevant evidence or artifact, and do not repeat the question.',
  ].join('\n')
}

function formatCheckpointRestorePrompt(state: WorkflowSessionState): string {
  const restore = state.lastCheckpointRestore
  if (!restore || typeof restore !== 'object' || Array.isArray(restore)) return ''
  const details = restore as {
    checkpointId?: unknown
    checkpointLabel?: unknown
    restoredAt?: unknown
    restoredActivePhaseId?: unknown
    instruction?: unknown
    removedFiles?: unknown
  }
  return [
    'Workflow checkpoint rollback context',
    `Restored checkpoint: ${typeof details.checkpointId === 'string' ? details.checkpointId : 'unknown'}`,
    `Checkpoint label: ${typeof details.checkpointLabel === 'string' ? details.checkpointLabel : 'unknown'}`,
    `Restored at: ${typeof details.restoredAt === 'string' ? details.restoredAt : 'unknown'}`,
    `Restored phase: ${typeof details.restoredActivePhaseId === 'string' ? details.restoredActivePhaseId : state.activePhaseId ?? 'unknown'}`,
    Array.isArray(details.removedFiles) && details.removedFiles.length
      ? `Files removed by rollback:\n${details.removedFiles.map((item) => `- ${String(item)}`).join('\n')}`
      : 'Files removed by rollback: none recorded',
    typeof details.instruction === 'string'
      ? details.instruction
      : 'The workflow and files were rolled back to a checkpoint. Treat later generated context as superseded and continue from the restored phase.',
  ].join('\n')
}

function recommendationLabel(resolution: WorkflowPhaseSkillResolution): string {
  return resolution.resolvedSkill?.displayName
    ?? resolution.resolvedSkill?.name
    ?? resolution.reference.name
}

function formatResolutionDetails(resolution: WorkflowPhaseSkillResolution): string {
  const provenance = resolution.resolvedSkill?.source ?? resolution.reference.source
  const plugin = resolution.resolvedSkill?.pluginName ?? resolution.reference.pluginName
  const priority = resolution.reference.priority
  const details = [
    `status: ${resolution.status}`,
    provenance ? `source: ${provenance}` : '',
    plugin ? `plugin: ${plugin}` : '',
    priority ? `priority: ${priority}` : '',
  ].filter(Boolean)
  const diagnostic = resolution.diagnostic?.message
  return diagnostic ? `${details.join(', ')}; ${diagnostic}` : details.join(', ')
}

function formatRecommendedSkillsPromptBlock(snapshot: WorkflowPhaseSkillSnapshot | null): string {
  if (!snapshot || snapshot.resolutions.length === 0) return ''

  const available = snapshot.resolutions.filter((resolution) => resolution.status === 'available')
  const runtimeManagedBrainstorming = available.filter(isBrainstormingRecommendation)
  const nativeSkillTool = available.filter((resolution) => (
    !isBrainstormingRecommendation(resolution) && isNativeSkillToolRecommendation(resolution)
  ))
  const degraded = snapshot.resolutions.filter((resolution) => DEGRADED_RECOMMENDATION_STATUSES.has(resolution.status))
  const unavailable = snapshot.resolutions.filter((resolution) => UNAVAILABLE_RECOMMENDATION_STATUSES.has(resolution.status))

  const sections = [
    'Active phase recommended skills',
    'These are advisory recommendations for the current phase. They do not grant tool permissions, change model/effort settings, open shells, fork work, install hooks, or schedule SkillTool calls.',
    'A higher priority recommendation is attention metadata only, not a safety override or permission grant.',
    'Invoke recommended skills only when the current task matches the skill and normal SkillTool permission checks allow it.',
    'Do not invoke SkillTool automatically for recommended skills; the runtime schedules no SkillTool calls from recommendations.',
    runtimeManagedBrainstorming.length
      ? [
          'Runtime-managed brainstorming recommendation',
          'The workflow runtime injects the complete brainstorming contract when the mode is active; do not invoke SkillTool for superpowers:brainstorming and do not create a second or recursive brainstorming run.',
        ].join('\n')
      : '',
    nativeSkillTool.length
      ? [
          'Native skill execution',
          'Use SkillTool for these installed native skills when the current phase task directly matches the skill and SkillTool is available and allowed.',
          'If SkillTool is unavailable or denied, mark the skill as relevant-unavailable or use the documented fallback-contract without claiming native execution.',
          nativeSkillTool.map((resolution) => `- ${resolution.reference.name}`).join('\n'),
        ].join('\n')
      : '',
    'nested skill invocation must follow existing SkillTool depth guardrails and must not recurse beyond the active depth limits.',
    'Record bounded material skill audit evidence only when relevant using outcomes: used, relevant-skipped, or relevant-unavailable.',
    available.length
      ? `Available recommendations:\n${available.map((resolution) =>
        `- ${recommendationLabel(resolution)} (${formatResolutionDetails(resolution)})`
      ).join('\n')}`
      : '',
    degraded.length
      ? `Degraded recommendations:\n${degraded.map((resolution) =>
        `- ${recommendationLabel(resolution)} (${formatResolutionDetails(resolution)})`
      ).join('\n')}`
      : '',
    unavailable.length
      ? `Unavailable recommendations:\n${unavailable.map((resolution) =>
        `- ${recommendationLabel(resolution)} (${formatResolutionDetails(resolution)})`
      ).join('\n')}`
      : '',
  ].filter(Boolean)

  return sections.join('\n')
}

function isBrainstormingRecommendation(resolution: WorkflowPhaseSkillResolution): boolean {
  const names = [
    resolution.reference.name,
    resolution.reference.referenceId,
    resolution.resolvedSkill?.name,
  ]
  return names.some((name) => name === BUNDLED_BRAINSTORMING_REFERENCE_ID || name === 'brainstorming')
}
function isNativeSkillToolRecommendation(resolution: WorkflowPhaseSkillResolution): boolean {
  if (resolution.status !== 'available') return false
  const source = resolution.resolvedSkill?.source ?? resolution.reference.source
  return (
    source === 'superpowers' ||
    source === 'spec-kit-plus' ||
    source === 'codex' ||
    source === 'claude-code' ||
    source === 'workflow' ||
    source === 'user' ||
    source === 'project' ||
    source === 'plugin' ||
    source === 'bundled' ||
    source === 'mcp'
  )
}

function resolveProjectRecommendationsFromTemplate(
  references: WorkflowPhaseDefinition['skills'],
  resolutions: WorkflowPhaseSkillResolution[],
  checkedAt: string,
): WorkflowPhaseSkillResolution[] {
  return resolutions.map((resolution, index) => {
    const reference = references?.[index]
    if (
      resolution.status !== 'missing'
      || reference?.source !== 'project'
      || typeof reference.name !== 'string'
      || reference.name.length === 0
    ) {
      return resolution
    }

    return {
      reference: resolution.reference,
      status: 'available',
      checkedAt,
      resolvedSkill: {
        name: resolution.reference.name,
        source: 'project',
      },
    }
  })
}

function completionFromInput(
  phaseId: string,
  requestedAt: string,
  completion?: TransitionInput['completion'],
): WorkflowCompletionResult | null {
  if (!completion) return null
  return {
    phaseId,
    passed: completion.passed,
    checkedAt: requestedAt,
    criteriaType: completion.artifactPointers?.length ? 'artifact-required' : 'agent-reported',
    artifactPointers: normalizeArtifacts(completion.artifactPointers),
    ...(completion.blockedReason ? { blockedReason: completion.blockedReason } : {}),
  }
}

function transitionRecord(input: {
  request: WorkflowTransitionRequest | WorkflowClientMessage
  fromPhaseId: string | null
  toPhaseId: string | null
  authority: WorkflowTransitionRecord['authority']
  action: NonNullable<WorkflowTransitionRecord['action']>
  result: NonNullable<WorkflowTransitionRecord['result']>
  requestedAt: string
  stateVersion: number
}): WorkflowTransitionRecord {
  return {
    transitionId: input.request.transitionId || crypto.randomUUID(),
    requestId: input.request.transitionId,
    fromPhaseId: input.fromPhaseId,
    toPhaseId: input.toPhaseId,
    authority: input.authority,
    action: input.action,
    result: input.result,
    completionCheckId: null,
    createdAt: input.requestedAt,
    stateVersion: input.stateVersion,
    ...(input.toPhaseId && input.request.nextPhaseContextStrategy && input.request.nextPhaseContextStrategy !== 'inherit'
      ? { nextPhaseContextStrategy: input.request.nextPhaseContextStrategy }
      : {}),
  }
}

function hasTransition(state: WorkflowSessionState, transitionId: string | undefined): boolean {
  if (!transitionId) return false
  return state.transitionHistory.some((transition) =>
    transition.transitionId === transitionId || transition.requestId === transitionId,
  )
}

function existingTransition(
  state: WorkflowSessionState,
  transitionId: string | undefined,
): WorkflowTransitionRecord | null {
  if (!transitionId) return null
  return state.transitionHistory.find((transition) =>
    transition.transitionId === transitionId || transition.requestId === transitionId,
  ) ?? null
}

function finalReportPointer(state: WorkflowSessionState, requestedAt: string): WorkflowArtifactPointer {
  return {
    kind: 'final-report',
    sessionId: state.sessionId,
    artifactId: 'final',
    schemaVersion: state.schemaVersion,
    createdAt: requestedAt,
    label: 'Final workflow report',
  }
}

function artifactIndexValues(state: WorkflowSessionState): WorkflowArtifactPointer[] {
  if (Array.isArray(state.artifactIndex)) {
    return state.artifactIndex
  }
  if (state.artifactIndex && typeof state.artifactIndex === 'object') {
    return Object.values(state.artifactIndex)
  }
  return []
}

function applyNextPhaseContextStrategy(
  state: WorkflowSessionState,
  toPhaseId: string | null,
  strategy: WorkflowTransitionRequest['nextPhaseContextStrategy'] | undefined,
): void {
  const resolved = strategy ?? state.defaultPhaseContextStrategy
  if (toPhaseId && (resolved === 'clear' || resolved === 'capsule')) {
    state.nextPhaseContextStrategy = resolved
    return
  }
  delete state.nextPhaseContextStrategy
}
function appendArtifact(state: WorkflowSessionState, artifact: WorkflowArtifactPointer): void {
  if (Array.isArray(state.artifactIndex)) {
    if (!state.artifactIndex.some((pointer) => pointer.artifactId === artifact.artifactId)) {
      state.artifactIndex.push(artifact)
    }
    return
  }

  if (state.artifactIndex && typeof state.artifactIndex === 'object') {
    state.artifactIndex = {
      ...state.artifactIndex,
      [artifact.artifactId]: artifact,
    }
    return
  }

  state.artifactIndex = [artifact]
}

function updatePointerLifecycle(
  pointer: WorkflowArtifactPointer,
  lifecycleStatus: WorkflowArtifactLifecycleStatus,
): WorkflowArtifactPointer {
  return {
    ...pointer,
    lifecycleStatus,
  } as WorkflowArtifactPointer
}

function markArtifacts(
  state: WorkflowSessionState,
  phase: WorkflowPhaseState,
  artifactIds: string[],
  lifecycleStatus: WorkflowArtifactLifecycleStatus,
): WorkflowArtifactPointer[] {
  const ids = new Set(artifactIds)
  phase.artifactPointers = phase.artifactPointers.map((pointer) =>
    ids.has(pointer.artifactId) ? updatePointerLifecycle(pointer, lifecycleStatus) : pointer
  )

  if (Array.isArray(state.artifactIndex)) {
    state.artifactIndex = state.artifactIndex.map((pointer) =>
      ids.has(pointer.artifactId) ? updatePointerLifecycle(pointer, lifecycleStatus) : pointer
    )
  } else if (state.artifactIndex && typeof state.artifactIndex === 'object') {
    state.artifactIndex = Object.fromEntries(
      Object.entries(state.artifactIndex).map(([key, pointer]) => [
        key,
        ids.has(pointer.artifactId) ? updatePointerLifecycle(pointer, lifecycleStatus) : pointer,
      ]),
    )
  }

  return phase.artifactPointers.filter((pointer) => ids.has(pointer.artifactId))
}

function completionArtifact(input: {
  state: WorkflowSessionState
  phaseId: string
  requestedAt: string
  transitionId?: string
  submission: CompletionSubmission
  lifecycleStatus: WorkflowArtifactLifecycleStatus | WorkflowCompletionSubmissionStatus
}): WorkflowCompletionArtifactPointer {
  const suffix = input.transitionId || crypto.randomUUID()
  return {
    kind: 'phase-artifact',
    sessionId: input.state.sessionId,
    artifactId: `${input.phaseId}-${input.submission.status}-${suffix}`,
    schemaVersion: input.state.schemaVersion,
    createdAt: input.requestedAt,
    phaseId: input.phaseId,
    title: `${input.phaseId} phase completion`,
    lifecycleStatus: input.lifecycleStatus,
    submission: input.submission,
  }
}

function cloneArtifactForResult(artifact: WorkflowArtifactPointer): Record<string, unknown> {
  return JSON.parse(JSON.stringify(artifact)) as Record<string, unknown>
}

function withCompletionSubmission(
  pointer: WorkflowArtifactPointer,
  submission: CompletionSubmission,
): WorkflowArtifactPointer {
  const record = pointer as Record<string, unknown>
  if (
    (record.lifecycleStatus === 'blocked' || record.lifecycleStatus === 'unable') &&
    record.lifecycleStatus === submission.status &&
    !record.submission
  ) {
    return {
      ...pointer,
      submission,
    } as WorkflowArtifactPointer
  }
  return pointer
}

function persistCompletionSubmissionOnMatchingArtifacts(
  state: WorkflowSessionState,
  phase: WorkflowPhaseState,
  artifact: WorkflowArtifactPointer,
  submission: CompletionSubmission,
): void {
  phase.artifactPointers = phase.artifactPointers.map((pointer) => {
    const record = pointer as Record<string, unknown>
    if (pointer.artifactId === artifact.artifactId) return artifact
    if (record.lifecycleStatus === submission.status) {
      return { ...pointer, submission } as WorkflowArtifactPointer
    }
    return pointer
  })

  if (Array.isArray(state.artifactIndex)) {
    state.artifactIndex = state.artifactIndex.map((pointer) => {
      const record = pointer as Record<string, unknown>
      if (pointer.artifactId === artifact.artifactId) return artifact
      if (record.lifecycleStatus === submission.status) {
        return { ...pointer, submission } as WorkflowArtifactPointer
      }
      return pointer
    })
  } else if (state.artifactIndex && typeof state.artifactIndex === 'object') {
    state.artifactIndex = {
      ...state.artifactIndex,
      [artifact.artifactId]: artifact,
    }
  }
}

export type WorkflowRuntimeTemplateLoader = (state: WorkflowSessionState) => Promise<WorkflowTemplate | null>

export class WorkflowRuntimeService {
  constructor(
    private readonly loadSkillCatalog: () => Promise<WorkflowPhaseSkillCatalogEntry[]> = collectTemplateSkillCatalog,
    private readonly loadWorkflowTemplate: WorkflowRuntimeTemplateLoader = loadCurrentWorkflowTemplate,
  ) {}

  async updatePhaseProgress(input: {
    state: WorkflowSessionState
    phaseId: string
    stateVersion: number
    update: import('./workflowCompletionGate.js').WorkflowPhaseProgressUpdate
    requestedAt: string
  }): Promise<RuntimeResult> {
    const state = migrateWorkflowRuntimeContract(input.state, undefined, input.requestedAt)
    assertFreshStateVersion(state, input.stateVersion)
    if (state.activePhaseId !== input.phaseId) {
      throw workflowError('WORKFLOW_PHASE_MISMATCH', 'Phase progress can only update the active workflow phase.')
    }
    const template = await this.loadWorkflowTemplate(state) ?? state.templateSnapshot ?? null
    if (!template) return this.missingTemplateResult(state, input.requestedAt)
    const updated = applyWorkflowPhaseProgress(state, input.phaseId, input.update, input.requestedAt, template)
    const nextState = touchState(updated, input.requestedAt)
    return {
      state: nextState,
      notifications: [stateNotification(nextState)],
    }
  }

  async exitWorkflow(input: {
    state: WorkflowSessionState
    requestedAt: string
    transitionId?: string
  }): Promise<RuntimeResult> {
    if (!isWorkflowState(input.state)) {
      return { state: input.state, notifications: [] }
    }

    const existing = existingTransition(input.state, input.transitionId)
    if (existing) {
      return { state: input.state, notifications: [] }
    }

    const state = cloneState(input.state)
    const previousStatus = state.workflowStatus
    state.workflowStatus = 'cancelled'
    state.status = 'cancelled'
    state.runStatus = 'cancelled'
    state.pendingConfirmation = null
    updateActiveWorkflowRun(state, input.requestedAt, {
      status: 'cancelled',
      currentPhaseId: state.activePhaseId ?? undefined,
    })

    const nextState = touchState(state, input.requestedAt)
    const transition = transitionRecord({
      request: {
        phaseId: state.activePhaseId ?? '',
        action: 'cancelled' as WorkflowTransitionRequest['action'],
        transitionId: input.transitionId,
      },
      fromPhaseId: state.activePhaseId,
      toPhaseId: state.activePhaseId,
      authority: 'cancel',
      action: 'cancelled',
      result: 'noop',
      requestedAt: input.requestedAt,
      stateVersion: nextState.stateVersion,
    })
    transition.fromStatus = previousStatus
    transition.toStatus = 'cancelled'
    transition.decision = 'cancelled'
    nextState.transitionHistory.push(transition)

    return {
      state: nextState,
      notifications: [transitionNotification(transition), stateNotification(nextState)],
    }
  }

  async startPhase(input: StartPhaseInput): Promise<RuntimeResult> {
    if (!isWorkflowState(input.state)) {
      return { state: input.state, notifications: [] }
    }

    let state = cloneState(input.state)
    const template = await this.loadWorkflowTemplate(state)
    if (!template) return this.missingTemplateResult(state, input.requestedAt)
    state = markWorkflowPhaseStarted(
      migrateWorkflowRuntimeContract(state, template, input.requestedAt),
      state.activePhaseId ?? '',
      input.requestedAt,
    )
    const phase = activePhase(state)
    if (!phase) return { state: input.state, notifications: [] }

    const definition = phaseDefinition(template, phase.id)
    const requestedModel = definition?.requestedModel ?? phase.requestedModel
    phase.requestedModel = requestedModel || undefined
    phase.startedAt ||= input.requestedAt
    phase.skillProvenance = definition?.skillDeclarations ?? phase.skillProvenance ?? []
    await this.ensurePhaseSkillSnapshot(state, definition, input.requestedAt, template)

    const pinnedModel = pinnedActivePhaseModel(state, phase)
    let actualModel: string | null = pinnedModel?.modelId ?? null
    let providerId: string | null = pinnedModel?.providerId ?? null
    let fallbackReason: string | undefined = phase.fallbackReason

    if (!pinnedModel && requestedModel && await input.isRequestedModelAvailable(requestedModel)) {
      actualModel = requestedModel
      fallbackReason = undefined
    } else if (!pinnedModel) {
      const fallback = await input.resolveDefaultModel()
      providerId = fallback.providerId
      actualModel = fallback.modelId
      fallbackReason = requestedModel && actualModel
        ? `Requested model ${requestedModel} is unavailable; using main session default ${actualModel}.`
        : undefined
    }

    if (!actualModel) {
      const reason = requestedModel
        ? `Requested model ${requestedModel} is unavailable and no fallback model can be resolved.`
        : 'No workflow phase model can be resolved.'
      phase.status = 'failed'
      phase.actualModel = undefined
      phase.blockedReason = reason
      const blockedState = touchState({
        ...state,
        workflowStatus: 'failed',
        status: 'failed',
        runStatus: 'blocked',
        blockedReason: reason,
        pendingConfirmation: null,
        pendingRoute: null,
      }, input.requestedAt)
      updateActiveWorkflowRun(blockedState, input.requestedAt, {
        status: 'blocked',
        currentPhaseId: phase.id,
      })
      return {
        state: blockedState,
        notifications: [stateNotification(blockedState), blockedNotification(blockedState, phase.id, reason)],
      }
    }

    phase.status = 'running'
    phase.actualModel = actualModel
    phase.fallbackReason = fallbackReason
    delete phase.blockedReason
    delete state.blockedReason
    updateActiveWorkflowRun(state, input.requestedAt, {
      status: 'active',
      currentPhaseId: phase.id,
    })

    const runningState = touchState({
      ...state,
      workflowStatus: 'running',
      status: 'running',
      runStatus: 'active',
      activeModelResolution: {
        requestedModel: requestedModel ?? null,
        actualModel,
        providerId,
        source: fallbackReason ? 'main-session-default' : 'phase-request',
        fallbackApplied: Boolean(fallbackReason),
        fallbackReason: fallbackReason ?? null,
        resolvedAt: input.requestedAt,
      },
    }, input.requestedAt)

    return {
      state: runningState,
      notifications: [stateNotification(runningState)],
    }
  }

  async assemblePrompt(input: AssemblePromptInput): Promise<AssemblePromptResult> {
    if (!isWorkflowState(input.state)) {
      return { content: input.userMessage, skillProvenance: [] }
    }

    const phase = activePhase(input.state)
    if (!phase) {
      return { content: input.userMessage, skillProvenance: [] }
    }

    const template = await this.loadWorkflowTemplate(input.state)
    if (!template) {
      return {
        content: '当前 workflow 的 ZIP 模板不可用，无法继续执行。请先重新导入对应 workflow ZIP。',
        skillProvenance: [],
      }
    }

    const definition = phaseDefinition(template, phase.id)
    const requiredArtifacts = definition?.requiredArtifacts ?? []
    const criteria = definition?.completionCriteria
    const criteriaText = typeof criteria === 'string'
      ? criteria
      : Array.isArray(criteria)
        ? criteria.join('\n')
        : criteria && typeof criteria === 'object'
          ? JSON.stringify(criteria)
          : 'No completion criteria recorded.'
    const skillProvenance = phase.skillProvenance ?? definition?.skillDeclarations ?? []
    const actionPolicy = formatPhaseActionPolicy(input.state, template)
    const checkpointRestorePrompt = formatCheckpointRestorePrompt(input.state)
    const phasePrompt = formatPhasePrompt(definition)
    const recommendedSkills = formatRecommendedSkillsPromptBlock(activePhaseSkillSnapshot(input.state))
    const questionPolicy = formatWorkflowQuestionPolicy(input.state)
    const outstandingQuestion = formatOutstandingWorkflowQuestion(input.state)
    const languagePolicy = workflowLanguagePolicy(input.userMessage, input.state.workflowLanguage)
    const skillCatalog = await this.loadSkillCatalog()
    const workflowPackId = selectedWorkflowPackId(template)
    const workflowBindingContracts = await loadWorkflowBindingContracts(skillCatalog,
      effectiveSkillBindings(definition, input.state)?.map(binding => typeof binding === 'string' ? binding : binding.id) ?? [],
      workflowPackId, template.id)
    const resolvedSkillAvailability = definition
      ? resolveWorkflowSkillBindings(effectiveSkillBindings(definition, input.state), {
          installedSkillIds: nativeWorkflowSkillIds(skillCatalog, workflowPackId),
          allowFallbackContracts: template.source !== 'pack',
        })
      : []
    const brainstormingContract = definition && shouldUseBrainstormingSkill(input.state)
      ? await loadWorkflowBrainstormingContract(skillCatalog, workflowPackId, template.id)
      : null
    const skillAvailability = withBundledBrainstormingFallback(
      resolvedSkillAvailability.map(binding => binding.id.startsWith('workflow:')
        ? { ...binding, availability: workflowBindingContracts.some(contract => contract.id === binding.id) ? 'fallback' as const : 'disabled' as const,
            fallbackContract: 'The selected workflow pack method is injected inline below. Do not invoke its logical identity through SkillTool.' }
        : binding),
      brainstormingContract?.source === 'bundled' ? brainstormingContract.content : null,
    )
    const developmentBatchHandoff = developmentBatchHandoffPrompt(input.state)
    const taskReceipts = input.state.runtimeContract?.phaseStates[phase.id]?.taskSnapshots ?? []
    const currentTaskReceipts = taskReceipts.length ? [
      `Authoritative current task receipts (stateVersion ${input.state.stateVersion}). These override earlier conversation and old reports; never restore task success from narrative history.`,
      ...taskReceipts.slice(0, 48).map(task => `- ${task.taskId}: ${task.status}`
        + (task.reviewStatus ? `; review=${task.reviewStatus}` : '')
        + (task.status !== 'succeeded' && task.dependsOn?.length ? `; dependsOn=${task.dependsOn.join(', ')}` : '')),
      ...(taskReceipts.length > 48 ? [`${taskReceipts.length - 48} additional task receipts omitted; read current workflow state before dispatching those tasks.`] : []),
    ].join('\n') : ''
    const strictRuntimePrompt = definition
      ? buildWorkflowRuntimePrompt({
        template,
        run: activeWorkflowRun(input.state),
        phase: definition,
        sessionState: input.state,
        inheritedArtifacts: activeWorkflowRun(input.state).artifacts,
        projectContext: activeWorkflowRun(input.state).artifacts.find((artifact) => artifact.filename === 'project-context.md')?.content,
        skillAvailability,
        brainstormingContract,
        userMessage: '',
      })
      : ''
    // The canonical development contract already owns question rules, intake
    // and completion criteria. Keep specialized and user templates unchanged.
    const compactDevelopmentPrompt = template.id === DEVELOPMENT_WORKFLOW_TEMPLATE_ID && Boolean(definition)

    const lines = [
      'Workflow mode',
      `Active phase: ${phase.id}`,
      developmentExecutionCapabilityPrompt(input.state),
      compactDevelopmentPrompt ? currentTaskReceipts : '',
      compactDevelopmentPrompt && phase.id === DEVELOPMENT_IMPLEMENT_PHASE_ID ? developmentBatchNextActions(input.state, taskReceipts) : '',
      compactDevelopmentPrompt ? outstandingQuestion : '',
      compactDevelopmentPrompt
        ? 'Context lookup: the current phase contract below and authoritative task receipts define the allowed work. Artifact names are on-demand pointers, not a checklist to reread. Do not load the complete template.snapshot.json, all stages, old reports or full chat history as routine intake. Read a specific accepted artifact only when needed for the current decision; use bounded sections when diagnosing a genuine contract conflict. Preserve permission, approval and completion gates.'
        : '',
      strictRuntimePrompt,
      ...workflowBindingContracts.map(contract => `Runtime-injected workflow method: ${contract.id}\nThis is the complete selected-pack method, not a registered CLI SkillTool command. Follow it within current tool and phase permissions; do not call SkillTool with this identity.\n${contract.content}`),
      developmentBatchHandoff,
      compactDevelopmentPrompt ? '' : currentTaskReceipts,
      checkpointRestorePrompt,
      languagePolicy,
      compactDevelopmentPrompt
        ? 'Workflow protocol tool recovery: If submit_phase_completion or request_workflow_route returns "No such tool available", stop that turn immediately. Do not turn the failure into prose or AskUserQuestion: the runtime will rebuild the workflow tool binding and replay the required protocol action.'
        : questionPolicy,
      compactDevelopmentPrompt ? '' : outstandingQuestion,
      phasePrompt,
      actionPolicy,
      recommendedSkills,
      compactDevelopmentPrompt ? '' : requiredArtifacts.length
        ? `Required artifacts:\n${requiredArtifacts.map((artifact) => `- ${artifact.id}: ${artifact.description}`).join('\n')}`
        : 'Required artifacts: none',
      compactDevelopmentPrompt ? '' : `completion criteria: ${criteriaText}`,
      input.priorArtifactSummaries?.length
        ? `Prior artifacts:\n${input.priorArtifactSummaries.join('\n')}`
        : '',
      input.state.nextPhaseContextStrategy === 'capsule'
        ? contextCapsulePrompt(input.state)
        : input.state.nextPhaseContextStrategy === 'clear'
          ? 'Context boundary: use only accepted handoff materials and prior workflow artifacts for this phase. Do not rely on inherited transcript history unless the user provides it again.'
          : '',
      skillProvenance.length
        ? `Skill guidance:\n${skillProvenance.map((skill) => `- ${sanitizeWorkflowToolNameText(skill.guidance)}`).join('\n')}`
        : '',
      phase.requestedModel ? `Requested model: ${phase.requestedModel}` : '',
      phase.actualModel ? `Actual model: ${phase.actualModel}` : '',
      phase.fallbackReason ? `Model fallback: ${phase.fallbackReason}` : '',
      '',
      input.userMessage,
    ].filter(Boolean)

    return {
      content: lines.join('\n\n'),
      skillProvenance,
      scheduledToolCalls: [],
    }
  }

  async applyTransition(input: TransitionInput): Promise<RuntimeResult> {
    input = {
      ...input,
      state: migrateWorkflowRuntimeContract(input.state, undefined, input.requestedAt),
    }
    if (!isWorkflowState(input.state)) {
      return { state: input.state, notifications: [] }
    }
    const existing = existingTransition(input.state, input.request.transitionId)
    if (existing) {
      return { state: input.state, notifications: [stateNotification(input.state)] }
    }

    assertCurrentConfirmationId(input.state, input.request)
    assertFreshStateVersion(input.state, requestStateVersion(input.request))
    const state = cloneState(input.state)
    const template = await this.loadWorkflowTemplate(state)
    if (!template) return this.missingTemplateResult(state, input.requestedAt)

    const current = state.phases.find((phase) => phase.id === input.request.phaseId)
    if (!current) {
      return this.blockTransition(state, input, 'Workflow phase is unavailable.')
    }

    const action = requestAction(input.request)
    if (action === 'confirm') {
      return this.confirmTransition(state, input, current)
    }
    if (action === 'reject') {
      return this.rejectTransition(state, input, current)
    }
    if (action === 'manual_complete') {
      return this.manualCompleteTransition(state, input, current)
    }
    if (action === 'pause') {
      return this.pauseTransition(state, input, current)
    }
    if (action === 'resume') {
      return this.resumeTransition(state, input, current)
    }
    if (action === 'stop') {
      return this.stopTransition(state, input, current)
    }
    return this.retryTransition(state, input, current, template)
  }

  async submitPhaseCompletion(input: SubmitPhaseCompletionInput): Promise<SubmitPhaseCompletionResult> {
    input = {
      ...input,
      state: migrateWorkflowRuntimeContract(input.state, undefined, input.requestedAt),
    }
    return this.recordCompletionSubmission(input, {
      readyLifecycleStatus: 'pending',
      advanceReady: false,
      readyAuthority: 'user-confirmation',
      readyAction: 'confirmation-requested',
      requestAction: 'retry',
    })
  }

  async submitManualCompletion(input: SubmitPhaseCompletionInput): Promise<SubmitPhaseCompletionResult> {
    input = {
      ...input,
      state: migrateWorkflowRuntimeContract(input.state, undefined, input.requestedAt),
    }
    return this.recordCompletionSubmission(input, {
      readyLifecycleStatus: 'accepted',
      advanceReady: true,
      readyAuthority: 'user-confirmation',
      readyAction: 'confirmed',
      requestAction: 'manual_complete',
    })
  }

  async requestWorkflowRoute(input: RequestWorkflowRouteInput): Promise<RequestWorkflowRouteResult> {
    if (!isWorkflowState(input.state)) {
      throw workflowError('WORKFLOW_TOOL_UNAVAILABLE', 'Workflow routing is available only in workflow sessions.')
    }
    assertFreshStateVersion(input.state, input.request.stateVersion)
    if (!input.request.rationale?.trim()) {
      throw workflowError('WORKFLOW_ROUTE_INVALID', 'Workflow route rationale is required.')
    }
    if (!Array.isArray(input.request.evidence)) {
      throw workflowError('WORKFLOW_ROUTE_INVALID', 'Workflow route evidence must be an array.')
    }

    let state = cloneState(input.state)
    const template = await this.loadWorkflowTemplate(state)
    if (!template) {
      const missing = this.missingTemplateResult(state, input.requestedAt)
      return {
        ...missing,
        approvedTargetPhaseId: null,
        routeReason: 'Workflow template is unavailable.',
        requiresConfirmation: true,
      }
    }
    state = migrateWorkflowRuntimeContract(state, template, input.requestedAt)
    const phaseId = input.request.phaseId ?? state.activePhaseId
    if (!phaseId) throw workflowError('WORKFLOW_PHASE_MISMATCH', 'Workflow has no active phase to route from.')
    const current = assertActivePhase(state, phaseId)
    isRouteAllowedForCurrentPhase(state, template, input.request.intent)
    if (input.request.intent === 'rework_current_phase' || input.request.intent === 'jump_to_phase') {
      assertNoRunningDevelopmentBatchAgents(state, current.id)
    }

    if (input.request.intent === 'route_to_workflow') {
      if (!input.request.targetWorkflowId?.trim()) {
        throw workflowError('WORKFLOW_ROUTE_TARGET_WORKFLOW_REQUIRED', 'route_to_workflow requires targetWorkflowId.')
      }
      throw workflowError('WORKFLOW_ROUTE_UNSUPPORTED', 'Cross-workflow routing is not supported. Keep the current workflow active and select another workflow explicitly.')
    }
    if (input.request.intent === 'advance') {
      throw workflowError('WORKFLOW_ROUTE_LINEAR_ADVANCE_FORBIDDEN', 'Use submit_phase_completion for ordinary linear progression; request_workflow_route is only for non-linear routing.')
    }
    if (input.request.requireUserConfirmation === false) {
      throw workflowError('WORKFLOW_ROUTE_CONFIRMATION_REQUIRED', 'Workflow routes always require explicit user confirmation.')
    }
    const scopeAmendment = input.request.scopeAmendment !== undefined
      ? prepareScopeAmendment(state, input.request.scopeAmendment) : undefined
    if (scopeAmendment && (input.request.intent !== 'rework_current_phase' || input.request.targetPhaseId || input.request.targetWorkflowId || state.pendingConfirmation)) {
      throw workflowError('WORKFLOW_SCOPE_AMENDMENT_INVALID', 'Scope amendment requires current-phase rework with no other pending completion.')
    }

    const isControlRoute = input.request.intent === 'pause' || input.request.intent === 'resume'
    const hasPendingCompletion = Boolean(
      state.pendingConfirmation
      && state.pendingConfirmation.phaseId === current.id
      && state.pendingConfirmation.status === 'pending',
    )
    const isBlockedRecovery = Boolean(
      state.runStatus === 'blocked'
      && !state.pendingConfirmation
      && current.blockedReason,
    )
    if (!isControlRoute && !hasPendingCompletion && !isBlockedRecovery && !scopeAmendment) {
      const latestPhaseTransition = [...state.transitionHistory]
        .reverse()
        .find((transition) => transition.fromPhaseId === current.id)
      if (
        latestPhaseTransition?.action === 'retry'
        && latestPhaseTransition.authority === 'user-confirmation'
        && (latestPhaseTransition.result === 'accepted' || latestPhaseTransition.result === 'superseded')
      ) {
        throw workflowError(
          'WORKFLOW_ROUTE_COMPLETION_SUPERSEDED',
          'The blocked completion was superseded by a current-phase retry. Submit the current phase as blocked or unable again, then request the repair route without retrying the phase in between.',
        )
      }
      throw workflowError(
        'WORKFLOW_ROUTE_COMPLETION_REQUIRED',
        'Submit the current phase completion before requesting a workflow route.',
      )
    }
    if (!isControlRoute && isBlockedRecovery && !['rework_current_phase', 'jump_to_phase'].includes(input.request.intent)) {
      throw workflowError(
        'WORKFLOW_ROUTE_RECOVERY_INTENT_INVALID',
        `Workflow route intent "${input.request.intent}" is not available while the current phase is blocked.`,
      )
    }

    if (state.pendingRoute?.status === 'pending') {
      throw workflowError('WORKFLOW_PENDING_CONFLICT', 'Workflow already has a pending route.')
    }

    const targetPhaseId = routeTargetForRequest(state, current, input.request)
    if (targetPhaseId && !template.phases.some((phase) => phase.id === targetPhaseId)) {
      throw workflowError('WORKFLOW_ROUTE_TARGET_INVALID', `Workflow route target "${targetPhaseId}" does not exist in the current template.`)
    }

    // A repair may describe returning to validation as a jump even though the
    // submitted completion already targets the immediate next phase. Keep that
    // ordinary completion confirmation as the single source of truth instead
    // of creating a second pending route for the exact same destination.
    if (
      hasPendingCompletion
      && input.request.intent === 'jump_to_phase'
      && targetPhaseId === state.pendingConfirmation?.toPhaseId
    ) {
      return {
        state,
        notifications: [],
        approvedTargetPhaseId: targetPhaseId,
        routeReason: input.request.rationale.trim(),
        requiresConfirmation: true,
      }
    }

    if (!scopeAmendment && isBlockedRecovery && hasAutoRecoveryCredential(state, current.id, input.request.intent)) {
      return this.applyAutomaticRecoveryRoute(state, input, current, targetPhaseId)
    }

    const requiresConfirmation = true
    state.pendingRoute = {
      ...(scopeAmendment ? { scopeAmendment } : {}),
      routeId: input.transitionId ?? `workflow-route-${Date.now()}`,
      phaseId: current.id,
      fromPhaseId: current.id,
      targetPhaseId,
      intent: input.request.intent,
      rationale: input.request.rationale.trim(),
      evidence: input.request.evidence,
      createdAt: input.requestedAt,
      requiresConfirmation,
      approvedTargetPhaseId: targetPhaseId,
      status: 'pending',
      ...(!isControlRoute && isBlockedRecovery ? { origin: 'blocked-recovery' as const } : {}),
    }
    state.workflowStatus = 'pending-confirmation'
    state.status = 'pending-confirmation'
    state.runStatus = 'waiting_for_user'
    updateActiveWorkflowRun(state, input.requestedAt, {
      status: 'waiting_for_user',
      currentPhaseId: current.id,
    })
    const nextState = touchState(state, input.requestedAt)
    const transition = transitionRecord({
      request: {
        phaseId: current.id,
        action: 'route',
        transitionId: input.transitionId,
      } as WorkflowTransitionRequest,
      fromPhaseId: current.id,
      toPhaseId: targetPhaseId,
      authority: 'user-choice',
      action: 'route-requested',
      result: 'accepted',
      requestedAt: input.requestedAt,
      stateVersion: nextState.stateVersion,
    })
    nextState.transitionHistory.push(transition)

    return {
      state: nextState,
      notifications: [transitionNotification(transition), stateNotification(nextState)],
      approvedTargetPhaseId: targetPhaseId,
      routeReason: input.request.rationale.trim(),
      requiresConfirmation: true,
    }
  }

  private applyAutomaticRecoveryRoute(
    state: WorkflowSessionState,
    input: RequestWorkflowRouteInput,
    current: WorkflowPhaseState,
    targetPhaseId: string | null,
  ): RequestWorkflowRouteResult {
    if (input.request.intent === 'rework_current_phase') {
      // Automatic recovery must invalidate the same receipts as a confirmed
      // rework, otherwise dispatch still sees the old successful task attempt.
      invalidateManagedWorkflowFromPhase(state, current.id, input.requestedAt, true)
      current.status = 'running'
      current.completedAt = undefined
      delete current.blockedReason
      delete state.blockedReason
      state.activePhaseId = current.id
      state.workflowStatus = 'running'
      state.status = 'running'
      state.runStatus = 'active'
      state.pendingConfirmation = null
      state.pendingRoute = null
      updateActiveWorkflowRun(state, input.requestedAt, { status: 'active', currentPhaseId: current.id })
    } else {
      delete current.blockedReason
      delete state.blockedReason
      this.advanceToPhase(state, current, targetPhaseId, input.requestedAt, {
        routeRationale: input.request.rationale,
        routeEvidence: input.request.evidence,
      })
      state.pendingRoute = null
      applyNextPhaseContextStrategy(state, targetPhaseId, input.request.nextPhaseContextStrategy)
    }
    clearAutoRecovery(state, current.id)

    const nextState = touchState(state, input.requestedAt)
    const transition = transitionRecord({
      request: {
        phaseId: current.id,
        action: 'route',
        transitionId: input.transitionId,
      } as WorkflowTransitionRequest,
      fromPhaseId: current.id,
      toPhaseId: targetPhaseId,
      authority: 'recovery',
      action: 'route-recovery-auto-applied',
      result: 'accepted',
      requestedAt: input.requestedAt,
      stateVersion: nextState.stateVersion,
    })
    nextState.transitionHistory.push(transition)
    return {
      state: nextState,
      notifications: [transitionNotification(transition), stateNotification(nextState)],
      approvedTargetPhaseId: targetPhaseId,
      routeReason: input.request.rationale.trim(),
      requiresConfirmation: false,
    }
  }

  private async ensurePhaseSkillSnapshot(
    state: WorkflowSessionState,
    definition: WorkflowPhaseDefinition | null,
    snapshottedAt: string,
    template: WorkflowTemplate,
  ): Promise<void> {
    if (!definition?.skills?.length) return

    const snapshots = phaseSkillSnapshots(state)
    if (snapshots.some((snapshot) => snapshot.phaseId === definition.id)) return

    const catalog = await collectTemplateSkillCatalog()
    const result = await resolveWorkflowPhaseSkills({
      templateId: template.id,
      phaseId: definition.id,
      references: definition.skills,
      catalog,
      requiredPackId: template.source === 'pack' ? template.packId : undefined,
      checkedAt: snapshottedAt,
    })
    const resolutions = resolveProjectRecommendationsFromTemplate(definition.skills, result.resolutions, snapshottedAt)
    state.phaseSkillSnapshots = [
      ...snapshots,
      {
        phaseId: definition.id,
        references: resolutions.map((resolution) => resolution.reference),
        resolutions,
        snapshottedAt,
        ...(state.templateIdentity?.contentHash ? { templateContentHash: state.templateIdentity.contentHash } : {}),
        resolverVersion: WORKFLOW_PHASE_SKILL_RESOLVER_VERSION,
      },
    ]
  }

  private async recordCompletionSubmission(
    input: SubmitPhaseCompletionInput,
    options: RecordCompletionSubmissionOptions,
  ): Promise<SubmitPhaseCompletionResult> {
    input = {
      ...input,
      state: migrateWorkflowRuntimeContract(input.state, undefined, input.requestedAt),
    }
    if (!isWorkflowState(input.state)) {
      throw workflowError('WORKFLOW_TOOL_UNAVAILABLE', 'Workflow completion is available only in workflow sessions.')
    }

    if (hasTransition(input.state, input.transitionId)) {
      const artifact = artifactIndexValues(input.state).find((pointer) =>
        pointer.artifactId.includes(input.transitionId ?? '')
      ) ?? {}
      return {
        status: isReadyCompletionStatus(input.submission.status) && !options.advanceReady ? 'pending' : 'recorded',
        state: input.state,
        artifact: artifact as Record<string, unknown>,
        notifications: [],
      }
    }

    let preparedState = input.state
    if (isReadyCompletionStatus(input.submission.status) && isDevelopmentPlanPhase(input.state)) {
      const preparation = await prepareDevelopmentDeliveryPlanHandoff(input.state, input.requestedAt)
      if (!preparation.plan || preparation.issues.length) {
        throw workflowError(
          'WORKFLOW_DEVELOPMENT_DELIVERY_PLAN_INVALID',
          [
            'Stage 3 cannot complete because its Stage 4 handoff is not ready.',
            ...preparation.issues.map((issue) => `- ${issue}`),
            'Fix the exact active-run delivery-plan.md file, then retry Stage 3 completion. Do not advance to Stage 4 with an incomplete plan.',
          ].join('\n'),
        )
      }
      preparedState = preparation.state
    }

    validateCompletionSubmission(preparedState, input.submission)
    if (
      isReadyCompletionStatus(input.submission.status)
      && preparedState.pendingConfirmation?.status === 'pending'
    ) {
      throw workflowError('WORKFLOW_PENDING_CONFLICT', 'Workflow already has a pending completion.')
    }

    const state = cloneState(preparedState)
    const phase = validateCompletionSubmission(state, input.submission)
    const artifact = completionArtifact({
      state,
      phaseId: phase.id,
      requestedAt: input.requestedAt,
      transitionId: input.transitionId,
      submission: input.submission,
      lifecycleStatus: isReadyCompletionStatus(input.submission.status) ? options.readyLifecycleStatus : input.submission.status,
    })

    phase.artifactPointers = mergeArtifacts(phase.artifactPointers, [artifact])
    appendArtifact(state, artifact)
    persistCompletionSubmissionOnMatchingArtifacts(state, phase, artifact, input.submission)

    const toPhaseId = nextPhaseId(state, phase.id)
    if (isReadyCompletionStatus(input.submission.status)) {
      delete phase.blockedReason
      delete state.blockedReason
      clearAutoRecovery(state, phase.id)
      if (options.advanceReady) {
        this.advanceToPhase(state, phase, toPhaseId, input.requestedAt, input.submission.handoff)
        applyNextPhaseContextStrategy(state, toPhaseId, input.nextPhaseContextStrategy)
      } else {
        phase.status = 'pending-confirmation'
        state.workflowStatus = 'pending-confirmation'
        state.status = 'pending-confirmation'
        state.runStatus = 'waiting_for_user'
        updateActiveWorkflowRun(state, input.requestedAt, {
          status: 'waiting_for_user',
          currentPhaseId: phase.id,
        })
        state.pendingConfirmation = makePendingConfirmation(state, phase, toPhaseId, input.requestedAt, {
          submission: input.submission,
          artifactRefs: [artifact],
          confirmationId: input.transitionId,
          completionCheckId: input.transitionId,
        })
      }
    } else {
      phase.status = 'running'
      phase.blockedReason = input.submission.rationale
      state.blockedReason = input.submission.rationale
      state.workflowStatus = 'running'
      state.status = 'running'
      state.runStatus = 'blocked'
      state.pendingConfirmation = null
      if (!startAutoRecoveryCredential(state, phase.id, input.submission, input.requestedAt)) {
        clearAutoRecovery(state, phase.id)
      }
      updateActiveWorkflowRun(state, input.requestedAt, {
        status: 'blocked',
        currentPhaseId: phase.id,
      })
    }

    const nextState = touchState(state, input.requestedAt)
    const transition = transitionRecord({
      request: {
        phaseId: phase.id,
        action: options.requestAction,
        transitionId: input.transitionId,
        nextPhaseContextStrategy: input.nextPhaseContextStrategy,
      } as WorkflowTransitionRequest,
      fromPhaseId: phase.id,
      toPhaseId: isReadyCompletionStatus(input.submission.status) ? toPhaseId : phase.id,
      authority: isReadyCompletionStatus(input.submission.status) ? options.readyAuthority : 'completion-check',
      action: isReadyCompletionStatus(input.submission.status) ? options.readyAction : 'retry',
      result: isReadyCompletionStatus(input.submission.status) ? 'accepted' : input.submission.status,
      requestedAt: input.requestedAt,
      stateVersion: nextState.stateVersion,
    })
    if (isReadyCompletionStatus(input.submission.status) && options.advanceReady) {
      transition.artifactRefs = [artifact]
    }
    nextState.transitionHistory.push(transition)

    const notifications = [transitionNotification(transition), stateNotification(nextState)]
    if (!isReadyCompletionStatus(input.submission.status)) {
      notifications.push(blockedNotification(nextState, phase.id, input.submission.rationale, {
        status: input.submission.status,
        evidence: input.submission.evidence,
      }))
    } else if (nextState.finalReportRef) {
      notifications.push(reportReadyNotification(nextState, nextState.finalReportRef))
    }
    return {
      status: isReadyCompletionStatus(input.submission.status) && !options.advanceReady ? 'pending' : 'recorded',
      state: nextState,
      artifact: cloneArtifactForResult(artifact),
      notifications,
    }
  }

  private missingTemplateResult(stateInput: WorkflowSessionState, requestedAt: string): RuntimeResult {
    const state = cloneState(stateInput)
    const reason = 'Current workflow ZIP template is unavailable. Re-import the workflow ZIP with the same id before continuing.'
    state.sourceTemplateStatus = 'missing-template'
    state.workflowStatus = 'failed'
    state.status = 'failed'
    state.runStatus = 'blocked'
    state.blockedReason = reason
    state.updatedAt = requestedAt
    return {
      state,
      notifications: [blockedNotification(state, state.activePhaseId ?? 'workflow', reason)],
    }
  }

  private async retryTransition(
    state: WorkflowSessionState,
    input: TransitionInput,
    current: WorkflowPhaseState,
    template: WorkflowTemplate,
  ): Promise<RuntimeResult> {
    const pending = state.pendingConfirmation
    const retryingBlockedPhase = state.runStatus === 'blocked'
    // A Retry without a new completion payload means "redo this phase", never
    // "advance this phase". Auto-recovery can already have restored runStatus to
    // active before the user clicks Retry, so runStatus alone is not safe evidence
    // that the phase should take the normal nextPhaseId() path.
    if (!input.completion) {
      if (pending?.phaseId === current.id) {
        markArtifacts(
          state,
          current,
          pending.artifactRefs.map((artifact) => artifact.artifactId),
          'superseded',
        )
      }
      current.status = 'running'
      delete current.blockedReason
      delete state.blockedReason
      state.workflowStatus = 'running'
      state.status = 'running'
      state.runStatus = 'active'
      state.activePhaseId = current.id
      state.pendingConfirmation = null
      // Retry invalidates any route that was prepared for the prior attempt.
      state.pendingRoute = null
      clearAutoRecovery(state, current.id)
      updateActiveWorkflowRun(state, input.requestedAt, {
        status: 'active',
        currentPhaseId: current.id,
      })
      const nextState = touchState(state, input.requestedAt)
      const transition = transitionRecord({
        request: input.request,
        fromPhaseId: current.id,
        toPhaseId: current.id,
        authority: 'user-confirmation',
        action: 'retry',
        result: retryingBlockedPhase ? 'accepted' : 'superseded',
        requestedAt: input.requestedAt,
        stateVersion: nextState.stateVersion,
      })
      nextState.transitionHistory.push(transition)
      return {
        state: nextState,
        notifications: [transitionNotification(transition), stateNotification(nextState)],
      }
    }

    const completion = completionFromInput(current.id, input.requestedAt, input.completion)
    if (completion && !completion.passed) {
      const reason = completion.blockedReason || 'Workflow completion criteria did not pass.'
      current.status = 'failed'
      current.completion = completion
      current.blockedReason = reason
      state.workflowStatus = 'failed'
      state.status = 'failed'
      state.runStatus = 'blocked'
      state.blockedReason = reason
      // A failed completion makes every existing next-phase confirmation stale.
      // Leaving it in state would let the UI offer B5 while B4 is blocked.
      state.pendingConfirmation = null
      state.pendingRoute = null
      updateActiveWorkflowRun(state, input.requestedAt, {
        status: 'blocked',
        currentPhaseId: current.id,
      })
      const nextState = touchState(state, input.requestedAt)
      const transition = transitionRecord({
        request: input.request,
        fromPhaseId: current.id,
        toPhaseId: current.id,
        authority: 'auto',
        action: 'retry',
        result: 'blocked',
        requestedAt: input.requestedAt,
        stateVersion: nextState.stateVersion,
      })
      nextState.transitionHistory.push(transition)
      return {
        state: nextState,
        notifications: [transitionNotification(transition), stateNotification(nextState), blockedNotification(nextState, current.id, reason)],
      }
    }

    if (completion) {
      current.completion = completion
      current.artifactPointers = mergeArtifacts(current.artifactPointers, completion.artifactPointers)
      for (const artifact of completion.artifactPointers) {
        appendArtifact(state, artifact)
      }
      delete current.blockedReason
    }

    const toPhaseId = nextPhaseId(state, current.id)
    const definition = phaseDefinition(template, current.id)
    if (toPhaseId) {
      current.status = 'pending-confirmation'
      state.workflowStatus = 'pending-confirmation'
      state.status = 'pending-confirmation'
      state.runStatus = 'waiting_for_user'
      updateActiveWorkflowRun(state, input.requestedAt, {
        status: 'waiting_for_user',
        currentPhaseId: current.id,
      })
      state.pendingConfirmation = makePendingConfirmation(state, current, toPhaseId, input.requestedAt)
    } else {
      if (definition?.transitionAuthority === 'user-confirmation') {
        current.status = 'pending-confirmation'
        state.workflowStatus = 'pending-confirmation'
        state.status = 'pending-confirmation'
        state.runStatus = 'waiting_for_user'
        updateActiveWorkflowRun(state, input.requestedAt, {
          status: 'waiting_for_user',
          currentPhaseId: current.id,
        })
        state.pendingConfirmation = makePendingConfirmation(state, current, toPhaseId, input.requestedAt)
      } else {
        this.completeWorkflow(state, current, input.requestedAt)
      }
    }

    const nextState = touchState(state, input.requestedAt)
    const transition = transitionRecord({
      request: input.request,
      fromPhaseId: current.id,
      toPhaseId,
      authority: definition?.transitionAuthority === 'user-confirmation' ? 'user-confirmation' : 'auto',
      action: definition?.transitionAuthority === 'user-confirmation' ? 'confirmation-requested' : 'retry',
      result: 'accepted',
      requestedAt: input.requestedAt,
      stateVersion: nextState.stateVersion,
    })
    nextState.transitionHistory.push(transition)
    return {
      state: nextState,
      notifications: [transitionNotification(transition), stateNotification(nextState)],
    }
  }

  private async confirmTransition(
    state: WorkflowSessionState,
    input: TransitionInput,
    current: WorkflowPhaseState,
  ): Promise<RuntimeResult> {
    const pending = state.pendingConfirmation
    const route = state.pendingRoute?.phaseId === current.id && state.pendingRoute.status === 'pending'
      ? state.pendingRoute
      : null
    const isBlockedRecoveryRoute = route?.origin === 'blocked-recovery'
    if (
      (!pending || pending.phaseId !== current.id || pending.status !== 'pending')
      && !route
    ) {
      return this.blockTransition(state, input, 'Workflow confirmation is not pending.')
    }

    if (route?.scopeAmendment) {
      if (route.intent !== 'rework_current_phase') throw workflowError('WORKFLOW_SCOPE_AMENDMENT_INVALID', 'Invalid scope amendment route intent.')
      applyScopeAmendment(state, route.scopeAmendment, input.requestedAt)
      current.status = 'running'
      delete current.blockedReason
      delete state.blockedReason
      current.completedAt = undefined
      state.workflowStatus = 'running'; state.status = 'running'; state.runStatus = 'active'
      state.pendingRoute = null; state.pendingConfirmation = null
      updateActiveWorkflowRun(state, input.requestedAt, { status: 'active', currentPhaseId: current.id })
      const nextState = touchState(state, input.requestedAt)
      const transition = transitionRecord({ request: input.request, fromPhaseId: current.id, toPhaseId: current.id,
        authority: 'user-confirmation', action: 'route-confirmed', result: 'accepted', requestedAt: input.requestedAt, stateVersion: nextState.stateVersion })
      transition.scopeAmendment = route.scopeAmendment
      nextState.transitionHistory.push(transition)
      return { state: nextState, notifications: [transitionNotification(transition), stateNotification(nextState)] }
    }

    if (pending) pending.status = 'approved'
    const targetPhaseId = route?.approvedTargetPhaseId ?? pending?.toPhaseId ?? null
    const acceptedArtifacts = pending
      ? markArtifacts(
        state,
        current,
        pending.artifactRefs.map((artifact) => artifact.artifactId),
        route?.intent === 'rework_current_phase' ? 'superseded' : 'accepted',
      )
      : []
    if (route?.intent === 'pause' || route?.intent === 'resume') {
      route.status = 'approved'
      state.pendingRoute = null
      state.pendingConfirmation = null
      state.workflowStatus = 'running'
      state.status = 'running'
      if (route.intent === 'pause') {
        state.runStatus = 'paused'
        state.lastPausedAt = input.requestedAt
        updateActiveWorkflowRun(state, input.requestedAt, { status: 'paused', currentPhaseId: current.id })
      } else {
        state.runStatus = 'active'
        state.lastResumeAt = input.requestedAt
        updateActiveWorkflowRun(state, input.requestedAt, { status: 'active', currentPhaseId: current.id })
      }
      const nextState = touchState(state, input.requestedAt)
      const transition = transitionRecord({
        request: input.request,
        fromPhaseId: current.id,
        toPhaseId: current.id,
        authority: 'user-choice',
        action: 'route-confirmed',
        result: 'accepted',
        requestedAt: input.requestedAt,
        stateVersion: nextState.stateVersion,
      })
      nextState.transitionHistory.push(transition)
      return {
        state: nextState,
        notifications: [transitionNotification(transition), stateNotification(nextState)],
      }
    }
    if (route?.intent === 'rework_current_phase') {
      route.status = 'approved'
      invalidateManagedWorkflowFromPhase(state, current.id, input.requestedAt, true)
      current.status = 'running'
      current.completedAt = undefined
      delete current.blockedReason
      delete state.blockedReason
      state.activePhaseId = current.id
      state.workflowStatus = 'running'
      state.status = 'running'
      state.runStatus = 'active'
      state.pendingConfirmation = null
      state.pendingRoute = null
      updateActiveWorkflowRun(state, input.requestedAt, { status: 'active', currentPhaseId: current.id })
    } else {
      if (route) route.status = 'approved'
      if (isBlockedRecoveryRoute) delete current.blockedReason
      this.advanceToPhase(state, current, targetPhaseId, input.requestedAt, pending?.submission?.handoff ?? {
        routeRationale: route?.rationale ?? input.request.action,
        routeEvidence: route?.evidence ?? [],
      })
      state.pendingRoute = null
      applyNextPhaseContextStrategy(state, targetPhaseId, input.request.nextPhaseContextStrategy)
    }
    clearAutoRecovery(state)
    const nextState = touchState(state, input.requestedAt)
    const transition = transitionRecord({
      request: input.request,
      fromPhaseId: current.id,
      toPhaseId: targetPhaseId,
      authority: route ? 'user-choice' : 'user-confirmation',
      action: route ? (isBlockedRecoveryRoute ? 'route-recovery-confirmed' : 'route-confirmed') : 'confirmed',
      result: 'accepted',
      requestedAt: input.requestedAt,
      stateVersion: nextState.stateVersion,
    })
    transition.artifactRefs = acceptedArtifacts
    nextState.transitionHistory.push(transition)
    const notifications = [transitionNotification(transition), stateNotification(nextState)]
    if (nextState.finalReportRef) {
      notifications.push(reportReadyNotification(nextState, nextState.finalReportRef))
    }
    return { state: nextState, notifications }
  }

  private async pauseTransition(
    state: WorkflowSessionState,
    input: TransitionInput,
    current: WorkflowPhaseState,
  ): Promise<RuntimeResult> {
    state.runStatus = 'paused'
    state.lastPausedAt = input.requestedAt
    updateActiveWorkflowRun(state, input.requestedAt, {
      status: 'paused',
      currentPhaseId: current.id,
    })
    const nextState = touchState(state, input.requestedAt)
    const transition = transitionRecord({
      request: input.request,
      fromPhaseId: current.id,
      toPhaseId: current.id,
      authority: 'system',
      action: 'paused',
      result: 'noop',
      requestedAt: input.requestedAt,
      stateVersion: nextState.stateVersion,
    })
    transition.decision = 'paused'
    nextState.transitionHistory.push(transition)
    return {
      state: nextState,
      notifications: [transitionNotification(transition), stateNotification(nextState)],
    }
  }

  private async resumeTransition(
    state: WorkflowSessionState,
    input: TransitionInput,
    current: WorkflowPhaseState,
  ): Promise<RuntimeResult> {
    state.runStatus = 'active'
    state.workflowStatus = state.workflowStatus === 'created' ? 'running' : state.workflowStatus
    state.status = state.workflowStatus
    state.lastResumeAt = input.requestedAt
    updateActiveWorkflowRun(state, input.requestedAt, {
      status: 'active',
      currentPhaseId: current.id,
    })
    const nextState = touchState(state, input.requestedAt)
    const transition = transitionRecord({
      request: input.request,
      fromPhaseId: current.id,
      toPhaseId: current.id,
      authority: 'resume',
      action: 'resumed',
      result: 'noop',
      requestedAt: input.requestedAt,
      stateVersion: nextState.stateVersion,
    })
    transition.decision = 'resumed'
    nextState.transitionHistory.push(transition)
    return {
      state: nextState,
      notifications: [transitionNotification(transition), stateNotification(nextState)],
    }
  }

  private async stopTransition(
    state: WorkflowSessionState,
    input: TransitionInput,
    current: WorkflowPhaseState,
  ): Promise<RuntimeResult> {
    state.runStatus = 'stopped'
    state.stoppedAt = input.requestedAt
    updateActiveWorkflowRun(state, input.requestedAt, {
      status: 'stopped',
      currentPhaseId: current.id,
    })
    const nextState = touchState(state, input.requestedAt)
    const transition = transitionRecord({
      request: input.request,
      fromPhaseId: current.id,
      toPhaseId: current.id,
      authority: 'stop',
      action: 'stopped',
      result: 'noop',
      requestedAt: input.requestedAt,
      stateVersion: nextState.stateVersion,
    })
    transition.decision = 'stopped'
    nextState.transitionHistory.push(transition)
    return {
      state: nextState,
      notifications: [transitionNotification(transition), stateNotification(nextState)],
    }
  }

  private async rejectTransition(
    state: WorkflowSessionState,
    input: TransitionInput,
    current: WorkflowPhaseState,
  ): Promise<RuntimeResult> {
    const pending = state.pendingConfirmation
    if (pending?.phaseId === current.id) {
      pending.status = 'rejected'
      markArtifacts(
        state,
        current,
        pending.artifactRefs.map((artifact) => artifact.artifactId),
        'rejected',
      )
    }
    current.status = 'running'
    state.workflowStatus = 'running'
    state.status = 'running'
    state.runStatus = 'active'
    state.pendingConfirmation = null
    state.pendingRoute = null
    updateActiveWorkflowRun(state, input.requestedAt, {
      status: 'active',
      currentPhaseId: current.id,
    })
    const nextState = touchState(state, input.requestedAt)
    const transition = transitionRecord({
      request: input.request,
      fromPhaseId: current.id,
      toPhaseId: current.id,
      authority: 'user-confirmation',
      action: 'rejected',
      result: 'rejected',
      requestedAt: input.requestedAt,
      stateVersion: nextState.stateVersion,
    })
    nextState.transitionHistory.push(transition)
    return {
      state: nextState,
      notifications: [transitionNotification(transition), stateNotification(nextState)],
    }
  }

  private async manualCompleteTransition(
    state: WorkflowSessionState,
    input: TransitionInput,
    current: WorkflowPhaseState,
  ): Promise<RuntimeResult> {
    const completion = completionFromInput(current.id, input.requestedAt, input.completion)
    if (!completion?.passed) {
      const reason = completion?.blockedReason || 'Manual workflow completion did not pass.'
      current.status = 'running'
      current.blockedReason = reason
      state.runStatus = 'blocked'
      updateActiveWorkflowRun(state, input.requestedAt, {
        status: 'blocked',
        currentPhaseId: current.id,
      })
      const nextState = touchState(state, input.requestedAt)
      const transition = transitionRecord({
        request: input.request,
        fromPhaseId: current.id,
        toPhaseId: current.id,
        authority: 'user-confirmation',
        action: 'retry',
        result: 'blocked',
        requestedAt: input.requestedAt,
        stateVersion: nextState.stateVersion,
      })
      nextState.transitionHistory.push(transition)
      return {
        state: nextState,
        notifications: [transitionNotification(transition), stateNotification(nextState), blockedNotification(nextState, current.id, reason)],
      }
    }

    current.completion = completion
    const acceptedArtifacts = completion.artifactPointers.map((artifact) =>
      updatePointerLifecycle(artifact, 'accepted')
    )
    current.artifactPointers = mergeArtifacts(current.artifactPointers, acceptedArtifacts)
    for (const artifact of acceptedArtifacts) {
      appendArtifact(state, artifact)
    }
    delete current.blockedReason
    state.pendingConfirmation = null

    const toPhaseId = nextPhaseId(state, current.id)
    this.advanceToPhase(state, current, toPhaseId, input.requestedAt, {})
    applyNextPhaseContextStrategy(state, toPhaseId, input.request.nextPhaseContextStrategy)
    const nextState = touchState(state, input.requestedAt)
    const transition = transitionRecord({
      request: input.request,
      fromPhaseId: current.id,
      toPhaseId,
      authority: 'user-confirmation',
      action: 'confirmed',
      result: 'accepted',
      requestedAt: input.requestedAt,
      stateVersion: nextState.stateVersion,
    })
    transition.artifactRefs = acceptedArtifacts
    nextState.transitionHistory.push(transition)

    const notifications = [transitionNotification(transition), stateNotification(nextState)]
    if (nextState.finalReportRef) {
      notifications.push(reportReadyNotification(nextState, nextState.finalReportRef))
    }
    return { state: nextState, notifications }
  }

  private async blockTransition(
    state: WorkflowSessionState,
    input: TransitionInput,
    reason: string,
  ): Promise<RuntimeResult> {
    state.runStatus = 'blocked'
    updateActiveWorkflowRun(state, input.requestedAt, {
      status: 'blocked',
      currentPhaseId: input.request.phaseId,
    })
    const nextState = touchState(state, input.requestedAt)
    const transition = transitionRecord({
      request: input.request,
      fromPhaseId: input.request.phaseId,
      toPhaseId: input.request.phaseId,
      authority: 'auto',
      action: requestAction(input.request) === 'confirm' ? 'confirmed' : 'retry',
      result: 'blocked',
      requestedAt: input.requestedAt,
      stateVersion: nextState.stateVersion,
    })
    nextState.transitionHistory.push(transition)
    return {
      state: nextState,
      notifications: [transitionNotification(transition), blockedNotification(nextState, input.request.phaseId, reason)],
    }
  }

  private advanceToPhase(
    state: WorkflowSessionState,
    current: WorkflowPhaseState,
    toPhaseId: string | null,
    requestedAt: string,
    handoff: JsonObject = {},
  ): void {
    current.status = 'completed'
    current.completedAt ||= requestedAt
    state.pendingConfirmation = null
    if (!toPhaseId) {
      this.completeWorkflow(state, current, requestedAt)
      return
    }
    const currentIndex = phaseIndex(state, current.id)
    const targetIndex = phaseIndex(state, toPhaseId)
    // Capture historical task/evidence references before backward routing clears
    // their current validity. The capsule preserves history, not gate approval.
    if (workflowUsesContextCapsule(state)) {
      attachWorkflowContextCapsule(state, createWorkflowContextCapsule(state, {
        fromPhaseId: current.id,
        toPhaseId,
        createdAt: requestedAt,
        handoff,
      }))
    }
    if (targetIndex >= 0 && currentIndex >= 0 && targetIndex <= currentIndex) {
      invalidateManagedWorkflowFromPhase(state, toPhaseId, requestedAt)
    }
    const next = state.phases.find((phase) => phase.id === toPhaseId)
    if (next) {
      // A confirmed repair route may re-enter a phase that completed or blocked
      // earlier in this run. Keep the audit trail globally, but make the active
      // phase a fresh execution so stale completion data cannot affect its next
      // normal linear transition.
      next.status = 'running'
      next.startedAt = requestedAt
      next.completedAt = undefined
      next.completion = undefined
      next.artifactPointers = []
      next.actualModel = undefined
      next.fallbackReason = undefined
      delete next.blockedReason
    }
    state.activePhaseId = toPhaseId
    state.workflowStatus = 'running'
    state.status = 'running'
    state.runStatus = 'active'
    updateActiveWorkflowRun(state, requestedAt, {
      status: 'active',
      currentPhaseId: toPhaseId,
    })
  }

  private completeWorkflow(
    state: WorkflowSessionState,
    current: WorkflowPhaseState,
    requestedAt: string,
  ): void {
    current.status = 'completed'
    current.completedAt ||= requestedAt
    state.activePhaseId = null
    state.workflowStatus = 'completed'
    state.status = 'completed'
    state.runStatus = 'completed'
    state.pendingConfirmation = null
    const run = activeWorkflowRun(state)
    state.lastCompletedWorkflowRunId = run.id
    updateActiveWorkflowRun(state, requestedAt, {
      status: 'completed',
      currentPhaseId: current.id,
    })
    const pointer = finalReportPointer(state, requestedAt)
    state.finalReportRef = pointer
    state.finalReportPointer = pointer
  }
}

function mergeArtifacts(
  existing: WorkflowArtifactPointer[],
  incoming: WorkflowArtifactPointer[],
): WorkflowArtifactPointer[] {
  const byKey = new Map<string, WorkflowArtifactPointer>()
  for (const pointer of [...existing, ...incoming]) {
    byKey.set(pointer.artifactId, pointer)
  }
  return Array.from(byKey.values())
}

function makePendingConfirmation(
  state: WorkflowSessionState,
  current: WorkflowPhaseState,
  toPhaseId: string | null,
  requestedAt: string,
  options: {
    submission?: CompletionSubmission
    artifactRefs?: WorkflowArtifactPointer[]
    confirmationId?: string
    completionCheckId?: string
  } = {},
): WorkflowPendingConfirmation {
  return {
    confirmationId: options.confirmationId || crypto.randomUUID(),
    phaseId: current.id,
    fromPhaseId: current.id,
    toPhaseId,
    completionCheckId: options.completionCheckId || current.completion?.phaseId || current.id,
    artifactRefs: options.artifactRefs ?? current.artifactPointers,
    createdAt: requestedAt,
    status: 'pending',
    ...(options.submission ? { submission: options.submission } : {}),
  }
}
