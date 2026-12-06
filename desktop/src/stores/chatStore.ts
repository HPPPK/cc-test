import { resolveMessageKind, isHumanInputMessage, attachMessageKind } from '../../../src/utils/messageKind'
import { create } from 'zustand'
import { createWorkflowTransitionId, wsManager } from '../api/websocket'
import { sessionsApi } from '../api/sessions'
import { useTeamStore } from './teamStore'
import { useSettingsStore } from './settingsStore'
import { useSessionStore } from './sessionStore'
import { useCLITaskStore } from './cliTaskStore'
import { useSessionRuntimeStore } from './sessionRuntimeStore'
import { useTabStore } from './tabStore'
import { randomSpinnerVerb } from '../config/spinnerVerbs'
import { notifyDesktop } from '../lib/desktopNotifications'
import {
  initialSessionLifecycle,
  transitionSessionLifecycle,
  type SessionLifecycle,
  type LifecycleInput,
  type LifecycleWait,
} from '../lib/sessionLifecycle'
import { deriveSessionTitle, isPlaceholderSessionTitle } from '../lib/sessionTitle'
import { AGENT_LIFECYCLE_TYPES } from '../types/team'
import type { ComposerAttachment } from '../lib/composerAttachments'
import type { MessageEntry, WorkflowSessionSummary } from '../types/session'
import type { PermissionMode } from '../types/settings'
import type { RuntimeSelection } from '../types/runtime'
import type {
  ActiveGoalState,
  AgentTaskNotification,
  AttachmentRef,
  BackgroundAgentTask,
  BackgroundAgentTaskUsage,
  ChatState,
  ComputerUsePermissionRequest,
  ComputerUsePermissionResponse,
  GoalEventAction,
  MemoryEventFile,
  UIAttachment,
  UIMessage,
  ServerMessage,
  TokenUsage,
} from '../types/chat'

type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting'
type WorkflowTransitionCommand = {
  phaseId: string
  action: 'confirm' | 'reject' | 'retry' | 'manual_complete' | 'pause' | 'resume' | 'stop'
  transitionId?: string
  confirmationId?: string
  stateVersion?: number
  nextPhaseContextStrategy?: 'inherit' | 'clear' | 'capsule'
  handoff?: { summary: string; artifacts: unknown[] }
  rationale?: string
  evidence?: Array<{ kind: string; label: string; ref: string }>
}

export type ComposerDraftState = {
  input: string
  attachments: ComposerAttachment[]
}

export type ExpertBrowserResearchActivity = {
  status: 'researching' | 'awaiting_verification' | 'resumed' | 'completed' | 'access_limited'
  currentTarget?: string
  checkedTargets: string[]
  connectionKind?: 'managed' | 'cdp'
  updatedAt: string
}

function normalizeExpertBrowserResearchActivity(value: unknown): ExpertBrowserResearchActivity | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const status = record.status
  if (status !== 'researching' && status !== 'awaiting_verification' && status !== 'resumed' && status !== 'completed' && status !== 'access_limited') return null
  const checkedTargets = Array.isArray(record.checkedTargets)
    ? record.checkedTargets.filter((target): target is string => typeof target === 'string' && Boolean(target.trim())).slice(-3)
    : []
  return {
    status,
    ...(typeof record.currentTarget === 'string' && record.currentTarget.trim() ? { currentTarget: record.currentTarget } : {}),
    checkedTargets,
    ...(record.connectionKind === 'managed' || record.connectionKind === 'cdp' ? { connectionKind: record.connectionKind } : {}),
    updatedAt: typeof record.updatedAt === 'string' && record.updatedAt.trim() ? record.updatedAt : new Date().toISOString(),
  }
}

export type PerSessionState = {
  messages: UIMessage[]
  chatState: ChatState
  /** Global product lifecycle; never persisted to transcripts or user settings. */
  lifecycle?: SessionLifecycle
  lifecycleEpoch?: string
  connectionState: ConnectionState
  streamingText: string
  streamingToolInput: string
  activeToolUseId: string | null
  activeToolName: string | null
  activeThinkingId: string | null
  pendingPermission: {
    requestId: string
    toolName: string
    toolUseId?: string
    input: unknown
    description?: string
  } | null
  /** In-memory FIFO; pendingPermission is its displayed head for existing consumers. */
  pendingPermissions?: NonNullable<PerSessionState['pendingPermission']>[]
  permissionResponse?: {
    requestId: string
    toolUseId?: string
    status: 'submitting' | 'accepted' | 'rejected' | 'stale'
    message?: string
  }
  /**
   * Answers accepted by the server but not yet represented by a persisted
   * tool_result. This survives tab/window remounts so a closed question never
   * returns as a disabled but misleading input card.
   */
  answeredAskUserQuestions?: Record<string, {
    requestId: string
    status: 'submitting' | 'accepted'
    answers: Record<string, string>
  }>
  pendingComputerUsePermission: {
    requestId: string
    request: ComputerUsePermissionRequest
  } | null
  tokenUsage: TokenUsage
  elapsedSeconds: number
  modelRequest?: import('../types/chat').ModelRequestProgress | null
  statusVerb: string
  slashCommands: Array<{ name: string; description: string; argumentHint?: string }>
  agentTaskNotifications: Record<string, AgentTaskNotification>
  backgroundAgentTasks?: Record<string, BackgroundAgentTask>
  activeGoal?: ActiveGoalState | null
  expertBrowserActivity?: ExpertBrowserResearchActivity | null
  elapsedTimer: ReturnType<typeof setInterval> | null
  composerPrefill?: {
    text: string
    attachments?: UIAttachment[]
    nonce: number
  } | null
  composerDraft?: ComposerDraftState | null
  localStopNonce?: number | null
  undoableSubmittedMessage?: {
    id: string
    submittedAt: number
  } | null
  pendingWorkflowTransition?: WorkflowTransitionCommand | null
  workflowTransitionError?: string | null
  workflowTransitionErrorScope?: Pick<WorkflowTransitionCommand, 'phaseId' | 'stateVersion' | 'confirmationId'> | null
  workflowTransitionResetKey?: number
  workflowTransitionSyncing?: boolean
}

const WORKFLOW_TRANSITION_RESPONSE_TIMEOUT_MS = 15_000
const workflowTransitionTimeouts = new Map<string, ReturnType<typeof setTimeout>>()

function clearWorkflowTransitionTimeout(sessionId: string): void {
  const timeout = workflowTransitionTimeouts.get(sessionId)
  if (timeout) clearTimeout(timeout)
  workflowTransitionTimeouts.delete(sessionId)
}

function scheduleWorkflowTransitionTimeout(sessionId: string, transitionId: string): void {
  clearWorkflowTransitionTimeout(sessionId)
  const timeout = setTimeout(() => {
    workflowTransitionTimeouts.delete(sessionId)
    const pending = useChatStore.getState().sessions[sessionId]?.pendingWorkflowTransition
    if (pending?.transitionId !== transitionId) return

    useChatStore.setState((state) => ({
      sessions: updateSessionIn(state.sessions, sessionId, (session) => ({
        pendingWorkflowTransition: null,
        workflowTransitionError: '阶段操作未收到服务端结果，已解除等待状态。请先检查当前阶段状态，再重试、调整结果、暂停或退出工作流。',
        workflowTransitionErrorScope: {
          phaseId: pending.phaseId,
          ...(typeof pending.stateVersion === 'number' ? { stateVersion: pending.stateVersion } : {}),
        ...(pending.confirmationId ? { confirmationId: pending.confirmationId } : {}),
        },
        workflowTransitionResetKey: (session.workflowTransitionResetKey ?? 0) + 1,
      })),
    }))

    void refreshWorkflowSessionAfterTransitionTimeout(sessionId)
  }, WORKFLOW_TRANSITION_RESPONSE_TIMEOUT_MS)
  workflowTransitionTimeouts.set(sessionId, timeout)
}

function releaseUnavailableWorkflowTransition(
  sessionId: string,
  transition: WorkflowTransitionCommand,
): void {
  const pending = useChatStore.getState().sessions[sessionId]?.pendingWorkflowTransition
  if (pending?.transitionId !== transition.transitionId) return

  useChatStore.setState((state) => ({
    sessions: updateSessionIn(state.sessions, sessionId, (session) => ({
      pendingWorkflowTransition: null,
      workflowTransitionError: '工作流连接暂不可用，阶段操作尚未提交。连接恢复后请基于当前阶段状态重试。',
      workflowTransitionErrorScope: {
        phaseId: transition.phaseId,
        ...(typeof transition.stateVersion === 'number' ? { stateVersion: transition.stateVersion } : {}),
        ...(transition.confirmationId ? { confirmationId: transition.confirmationId } : {}),
      },
      workflowTransitionResetKey: (session.workflowTransitionResetKey ?? 0) + 1,
    })),
  }))
}

function isWorkflowRefreshAtLeastAsNew(
  current: WorkflowSessionSummary,
  incoming: WorkflowSessionSummary,
): boolean {
  if (
    typeof current.stateVersion === 'number'
    && typeof incoming.stateVersion === 'number'
  ) {
    return incoming.stateVersion >= current.stateVersion
  }

  const currentUpdatedAt = current.statePointer.updatedAt ?? current.statePointer.createdAt
  const incomingUpdatedAt = incoming.statePointer.updatedAt ?? incoming.statePointer.createdAt
  return incomingUpdatedAt >= currentUpdatedAt
}

function transitionMatchesCurrentWorkflowSummary(
  sessionId: string,
  transition: WorkflowTransitionCommand,
): boolean {
  const workflow = useSessionStore.getState().sessions.find((session) => session.id === sessionId)?.workflow
  if (!workflow) return true
  if (workflow.activePhaseId !== transition.phaseId || workflow.stateVersion !== transition.stateVersion) {
    return false
  }

  if (transition.action === 'confirm' || transition.action === 'reject') {
    return Boolean(
      transition.confirmationId
      && workflow.pendingConfirmationId === transition.confirmationId
      && (workflow.pendingConfirmation || workflow.status === 'pending-confirmation' || workflow.pendingRoute?.status === 'pending'),
    )
  }

  return true
}

function rejectStaleWorkflowTransitionBeforeSend(
  sessionId: string,
  transition: WorkflowTransitionCommand,
): void {
  clearWorkflowTransitionTimeout(sessionId)
  useChatStore.setState((state) => ({
    sessions: updateSessionIn(state.sessions, sessionId, (session) => ({
      pendingWorkflowTransition: null,
      workflowTransitionError: '工作流状态已更新，正在同步最新阶段信息。',
      workflowTransitionSyncing: true,
      workflowTransitionErrorScope: {
        phaseId: transition.phaseId,
        ...(typeof transition.stateVersion === 'number' ? { stateVersion: transition.stateVersion } : {}),
        ...(transition.confirmationId ? { confirmationId: transition.confirmationId } : {}),
      },
      workflowTransitionResetKey: (session.workflowTransitionResetKey ?? 0) + 1,
    })),
  }))
  void refreshWorkflowSessionAfterTransitionTimeout(sessionId)
}

async function refreshWorkflowSessionAfterTransitionTimeout(sessionId: string): Promise<void> {
  try {
    const { sessions } = await sessionsApi.list({ limit: 200 })
    const refreshed = sessions.find((session) => session.id === sessionId)
    if (!refreshed) return

    useSessionStore.setState((state) => ({
      sessions: state.sessions.map((session) => {
        if (session.id !== sessionId) return session
        if (
          session.workflow
          && refreshed.workflow
          && !isWorkflowRefreshAtLeastAsNew(session.workflow, refreshed.workflow)
        ) {
          return session
        }
        return { ...session, ...refreshed }
      }),
    }))
  } catch {
    // The local unlock above is the primary recovery path. Refresh is best-effort
    // so a transient API outage must not leave the confirmation controls locked.
  } finally {
    useChatStore.setState((state) => ({
      sessions: updateSessionIn(state.sessions, sessionId, () => ({
        workflowTransitionSyncing: false,
      })),
    }))
  }
}
const DEFAULT_SESSION_STATE: PerSessionState = {
  messages: [],
  chatState: 'idle',
  connectionState: 'disconnected',
  streamingText: '',
  streamingToolInput: '',
  activeToolUseId: null,
  activeToolName: null,
  activeThinkingId: null,
  pendingPermission: null,
  pendingPermissions: [],
  answeredAskUserQuestions: {},
  pendingComputerUsePermission: null,
  tokenUsage: { input_tokens: 0, output_tokens: 0 },
  elapsedSeconds: 0,
  modelRequest: null,
  statusVerb: '',
  slashCommands: [],
  agentTaskNotifications: {},
  backgroundAgentTasks: {},
  activeGoal: null,
  expertBrowserActivity: null,
  elapsedTimer: null,
  composerPrefill: null,
  composerDraft: null,
  localStopNonce: null,
  undoableSubmittedMessage: null,
  pendingWorkflowTransition: null,
  workflowTransitionError: null,
  workflowTransitionErrorScope: null,
  workflowTransitionResetKey: 0,
}

function createDefaultSessionState(): PerSessionState {
  return { ...DEFAULT_SESSION_STATE, messages: [], tokenUsage: { input_tokens: 0, output_tokens: 0 } }
}

type ChatStore = {
  sessions: Record<string, PerSessionState>

  getSession: (sessionId: string) => PerSessionState
  connectToSession: (sessionId: string, options?: { prewarm?: boolean }) => void
  disconnectSession: (sessionId: string) => void
  sendMessage: (
    sessionId: string,
    content: string,
    attachments?: AttachmentRef[],
    options?: { displayContent?: string; displayAttachments?: AttachmentRef[]; suppressSessionTitle?: boolean },
  ) => void
  guideQueuedMessage: (sessionId: string, messageId: string) => void
  deleteQueuedMessage: (sessionId: string, messageId: string) => void
  respondToPermission: (
    sessionId: string,
    requestId: string,
    allowed: boolean,
    options?: {
      rule?: string
      updatedInput?: Record<string, unknown>
    },
  ) => void
  respondToComputerUsePermission: (
    sessionId: string,
    requestId: string,
    response: ComputerUsePermissionResponse,
  ) => void
  sendWorkflowTransition: (
    sessionId: string,
    command: WorkflowTransitionCommand,
  ) => void
  setSessionRuntime: (
    sessionId: string,
    selection: RuntimeSelection,
    options?: { force?: boolean; previousSelection?: RuntimeSelection | null },
  ) => void
  setSessionPermissionMode: (sessionId: string, mode: PermissionMode) => void
  stopGeneration: (sessionId: string) => void
  loadHistory: (sessionId: string) => Promise<void>
  reloadHistory: (sessionId: string) => Promise<void>
  settleSessionIdle: (sessionId: string) => void
  queueComposerPrefill: (
    sessionId: string,
    prefill: { text: string; attachments?: UIAttachment[] },
  ) => void
  setComposerDraft: (sessionId: string, draft: ComposerDraftState) => void
  clearComposerDraft: (sessionId: string) => void
  clearMessages: (sessionId: string) => void
  handleServerMessage: (sessionId: string, msg: ServerMessage) => void
}

const TASK_TOOL_NAMES = new Set(['TaskCreate', 'TaskUpdate', 'TaskGet', 'TaskList', 'TodoWrite'])
const TERMINAL_WORKFLOW_STATUSES = new Set<WorkflowSessionSummary['status']>([
  'completed',
  'failed',
  'cancelled',
])
const pendingTaskToolUseIdsBySession = new Map<string, Set<string>>()
const pendingToolParentUseIdsBySession = new Map<string, Map<string, string>>()
type QueuedOutboundUserMessage = {
  id: string
  content: string
  attachments?: AttachmentRef[]
}
const queuedOutboundUserMessagesBySession = new Map<string, QueuedOutboundUserMessage[]>()
const pendingRuntimeRollbacksBySession = new Map<string, {
  previousSelection: RuntimeSelection | null
}>()

function rememberRuntimeRollback(
  sessionId: string,
  previousSelection: RuntimeSelection | null | undefined,
): void {
  pendingRuntimeRollbacksBySession.set(sessionId, {
    previousSelection: previousSelection ?? null,
  })
}

function clearRuntimeRollback(sessionId: string): void {
  pendingRuntimeRollbacksBySession.delete(sessionId)
}

function restoreRuntimeSelectionAfterFailure(sessionId: string): void {
  const rollback = pendingRuntimeRollbacksBySession.get(sessionId)
  if (!rollback) return
  pendingRuntimeRollbacksBySession.delete(sessionId)

  const runtimeStore = useSessionRuntimeStore.getState()
  if (rollback.previousSelection) {
    runtimeStore.setSelection(sessionId, rollback.previousSelection)
  } else {
    runtimeStore.clearSelection(sessionId)
  }
}

function addPendingTaskToolUseId(sessionId: string, toolUseId: string): void {
  const ids = pendingTaskToolUseIdsBySession.get(sessionId) ?? new Set<string>()
  ids.add(toolUseId)
  pendingTaskToolUseIdsBySession.set(sessionId, ids)
}

function consumePendingTaskToolUseId(sessionId: string, toolUseId: string): boolean {
  const ids = pendingTaskToolUseIdsBySession.get(sessionId)
  if (!ids?.has(toolUseId)) return false
  ids.delete(toolUseId)
  if (ids.size === 0) pendingTaskToolUseIdsBySession.delete(sessionId)
  return true
}

function clearPendingTaskToolUseIds(sessionId: string): void {
  pendingTaskToolUseIdsBySession.delete(sessionId)
}

function rememberPendingToolParentUseId(
  sessionId: string,
  toolUseId: string | null | undefined,
  parentToolUseId: string | undefined,
): void {
  if (!toolUseId || !parentToolUseId) return
  const parentUseIds = pendingToolParentUseIdsBySession.get(sessionId) ?? new Map<string, string>()
  parentUseIds.set(toolUseId, parentToolUseId)
  pendingToolParentUseIdsBySession.set(sessionId, parentUseIds)
}

function getPendingToolParentUseId(sessionId: string, toolUseId: string): string | undefined {
  return pendingToolParentUseIdsBySession.get(sessionId)?.get(toolUseId)
}

function consumePendingToolParentUseId(sessionId: string, toolUseId: string): string | undefined {
  const parentUseIds = pendingToolParentUseIdsBySession.get(sessionId)
  if (!parentUseIds) return undefined
  const parentToolUseId = parentUseIds.get(toolUseId)
  parentUseIds.delete(toolUseId)
  if (parentUseIds.size === 0) pendingToolParentUseIdsBySession.delete(sessionId)
  return parentToolUseId
}

function clearPendingToolParentUseIds(sessionId: string): void {
  pendingToolParentUseIdsBySession.delete(sessionId)
}

function enqueueQueuedOutboundUserMessage(
  sessionId: string,
  message: QueuedOutboundUserMessage,
): void {
  const queue = queuedOutboundUserMessagesBySession.get(sessionId) ?? []
  queue.push(message)
  queuedOutboundUserMessagesBySession.set(sessionId, queue)
}

function peekQueuedOutboundUserMessage(sessionId: string): QueuedOutboundUserMessage | undefined {
  return queuedOutboundUserMessagesBySession.get(sessionId)?.[0]
}

function shiftQueuedOutboundUserMessage(sessionId: string): QueuedOutboundUserMessage | undefined {
  const queue = queuedOutboundUserMessagesBySession.get(sessionId)
  if (!queue || queue.length === 0) return undefined
  const [message] = queue.splice(0, 1)
  if (queue.length === 0) {
    queuedOutboundUserMessagesBySession.delete(sessionId)
  }
  return message
}

function promoteQueuedOutboundUserMessage(sessionId: string, messageId: string): boolean {
  const queue = queuedOutboundUserMessagesBySession.get(sessionId)
  if (!queue || queue.length < 2) return false
  const index = queue.findIndex((message) => message.id === messageId)
  if (index <= 0) return false
  const [message] = queue.splice(index, 1)
  queue.unshift(message!)
  return true
}

function removeQueuedOutboundUserMessage(sessionId: string, messageId: string): boolean {
  const queue = queuedOutboundUserMessagesBySession.get(sessionId)
  if (!queue || queue.length === 0) return false
  const index = queue.findIndex((message) => message.id === messageId)
  if (index < 0) return false
  queue.splice(index, 1)
  if (queue.length === 0) {
    queuedOutboundUserMessagesBySession.delete(sessionId)
  }
  return true
}

function clearQueuedOutboundUserMessages(sessionId: string): void {
  queuedOutboundUserMessagesBySession.delete(sessionId)
}

function isSessionBusyForUserQueue(session: PerSessionState): boolean {
  return session.chatState !== 'idle'
}

function markQueuedUserMessageSubmitted(
  message: UIMessage,
  queuedMessageId: string,
): UIMessage {
  if (message.type !== 'user_text' || message.id !== queuedMessageId) return message
  const { pending: _pending, queued: _queued, ...submitted } = message
  return submitted
}

function promoteQueuedUserMessage(messages: UIMessage[], messageId: string): UIMessage[] {
  const currentIndex = messages.findIndex(
    (message) => message.type === 'user_text' && message.id === messageId && message.queued,
  )
  const firstQueuedIndex = messages.findIndex(
    (message) => message.type === 'user_text' && message.queued,
  )
  if (currentIndex < 0 || firstQueuedIndex < 0 || currentIndex === firstQueuedIndex) return messages

  const promotedMessage = messages[currentIndex]!
  const withoutPromoted = messages.filter((_, index) => index !== currentIndex)
  const insertionIndex = withoutPromoted.findIndex(
    (message) => message.type === 'user_text' && message.queued,
  )
  if (insertionIndex < 0) return withoutPromoted.concat(promotedMessage)
  return [
    ...withoutPromoted.slice(0, insertionIndex),
    promotedMessage,
    ...withoutPromoted.slice(insertionIndex),
  ]
}

const AGENT_COMPLETION_NOTIFICATION_PREVIEW_CHARS = 160

function isLocallyStopped(session: PerSessionState | undefined): boolean {
  return session?.localStopNonce != null
}

function hasPendingDelta(sessionId: string): boolean {
  return Boolean(pendingDeltaBySession.get(sessionId)?.length)
}

function getImmediateStopRestoreCandidate(
  sessionId: string,
  session: PerSessionState,
): Extract<UIMessage, { type: 'user_text' }> | null {
  const undoable = session.undoableSubmittedMessage
  if (!undoable || Date.now() - undoable.submittedAt > 5000) return null
  if (session.chatState !== 'thinking') return null
  if (hasPendingDelta(sessionId)) return null
  if (session.streamingText.trim() || session.streamingToolInput.trim()) return null
  if (session.activeToolUseId || session.activeToolName || session.activeThinkingId) return null
  if (session.pendingPermission || session.pendingComputerUsePermission) return null

  const last = session.messages[session.messages.length - 1]
  return last?.type === 'user_text' && last.id === undoable.id && !last.pending ? last : null
}

function isWorkflowSummary(value: unknown): value is WorkflowSessionSummary {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return (
    record.mode === 'workflow' &&
    typeof record.templateId === 'string' &&
    (typeof record.activePhaseId === 'string' || record.activePhaseId === null) &&
    typeof record.activePhaseIndex === 'number' &&
    typeof record.phaseCount === 'number' &&
    typeof record.pendingConfirmation === 'boolean'
  )
}

function isTerminalWorkflowSummary(value: WorkflowSessionSummary): boolean {
  return TERMINAL_WORKFLOW_STATUSES.has(value.status)
}

function canSettleChatFromTerminalWorkflow(
  sessionId: string,
  session: PerSessionState,
): boolean {
  const pendingText = `${session.streamingText}${pendingDeltaBySession.get(sessionId) ?? ''}`
  return (
    !pendingText.trim() &&
    !session.streamingToolInput.trim() &&
    !session.activeToolUseId &&
    !session.activeToolName &&
    !session.pendingPermission &&
    !session.pendingComputerUsePermission
  )
}

let msgCounter = 0
const nextId = () => `msg-${++msgCounter}-${Date.now()}`

// Streaming throttle for content_delta. Buffers must be per-session because
// multiple desktop tabs can stream at the same time.
const pendingDeltaBySession = new Map<string, string>()
const flushTimerBySession = new Map<string, ReturnType<typeof setTimeout>>()

function consumePendingDelta(sessionId: string): string {
  const flushTimer = flushTimerBySession.get(sessionId)
  if (flushTimer) {
    clearTimeout(flushTimer)
    flushTimerBySession.delete(sessionId)
  }
  const text = pendingDeltaBySession.get(sessionId) ?? ''
  pendingDeltaBySession.delete(sessionId)
  return text
}

function appendPendingDelta(sessionId: string, text: string): void {
  pendingDeltaBySession.set(
    sessionId,
    `${pendingDeltaBySession.get(sessionId) ?? ''}${text}`,
  )
}

function clearPendingDelta(sessionId: string): void {
  flushAuxiliaryDelta(sessionId, true)
  const flushTimer = flushTimerBySession.get(sessionId)
  if (flushTimer) {
    clearTimeout(flushTimer)
    flushTimerBySession.delete(sessionId)
  }
  pendingDeltaBySession.delete(sessionId)
}

// Tool JSON and thinking have the same high-frequency transport as visible text.
// Keep the first update immediate, then merge trailing fragments per session.
type AuxiliaryDelta = { kind: 'toolInput' | 'thinking'; text: string; timer: ReturnType<typeof setTimeout>; apply: (text: string) => void }
const auxiliaryDeltaBySession = new Map<string, AuxiliaryDelta>()
const historyResyncNeeded = new Set<string>()
const historyResyncInFlight = new Set<string>()
const historyResyncAgain = new Set<string>()

function flushAuxiliaryDelta(sessionId: string, discard = false): void {
  const pending = auxiliaryDeltaBySession.get(sessionId)
  if (!pending) return
  clearTimeout(pending.timer)
  auxiliaryDeltaBySession.delete(sessionId)
  if (!discard && pending.text) pending.apply(pending.text)
}

function queueAuxiliaryDelta(sessionId: string, kind: AuxiliaryDelta['kind'], text: string, apply: (text: string) => void): void {
  const existing = auxiliaryDeltaBySession.get(sessionId)
  if (existing?.kind === kind) { existing.text += text; return }
  flushAuxiliaryDelta(sessionId)
  apply(text)
  const pending: AuxiliaryDelta = {
    kind, text: '', apply,
    timer: setTimeout(() => flushAuxiliaryDelta(sessionId), 50),
  }
  auxiliaryDeltaBySession.set(sessionId, pending)
}

type InternalProcessDisposition = 'undecided' | 'process' | 'visible'

type LiveTextClassifier = {
  disposition: InternalProcessDisposition
  pending: string
}

const INTERNAL_PROCESS_PREFIX = /^(?:let me|i(?:'ll| will| need to| should| have to| am going to)|we(?:'ll| will| need to| should| have to)|first(?:,?\s+i(?:'ll| will| need to))|next(?:,?\s+i(?:'ll| will| need to))|to\s+(?:investigate|verify|complete))\b/i
const INTERNAL_PROCESS_SIGNAL = /\b(?:audit(?:\s*id)?|browser|playwright|subagents?|agents?|task|research|markdown|ledger|runtime|server|session|write|read|check|review|validate|dispatch)\b|<invoke\s+name=/i
const INTERNAL_PROCESS_ASK_USER_QUESTION_NARRATION = /(?:\b(?:must|should|need(?:s)?\s+to|have\s+to)\s+(?:ask|use|call).{0,96}\bAskUserQuestion\b|\bAskUserQuestion\b.{0,96}\b(?:must|required|approval|confirm(?:ation)?)\b)/i
const USER_FACING_CHINESE_PARAGRAPH = /\r?\n\s*\r?\n(?=(?:#{1,6}\s*)?[\u3400-\u9fff])/
const liveTextClassifierBySession = new Map<string, LiveTextClassifier>()

function startsWithUserFacingChinese(value: string): boolean {
  return /^(?:\s|#{1,6}\s|[-*>]\s)*[\u3400-\u9fff]/.test(value)
}

function isInternalProcessNarration(value: string): boolean {
  const normalized = value.trimStart()
  return INTERNAL_PROCESS_PREFIX.test(normalized) && INTERNAL_PROCESS_SIGNAL.test(normalized)
}

function embeddedEnglishParagraphStart(value: string): number | undefined {
  const match = /\r?\n\s*\r?\n(?=\s*[A-Za-z])/.exec(value)
  return match?.index
}

function embeddedInternalProcessNarrationStart(value: string): number | undefined {
  // A leading Chinese product answer can contain an English internal monologue
  // after a blank line. Only inspect segments that actually begin after that
  // separator: treating the beginning of the whole message as a boundary would
  // incorrectly hide the visible Chinese paragraph too.
  const boundary = /\r?\n\s*\r?\n/g
  for (const match of value.matchAll(boundary)) {
    const start = (match.index ?? 0) + match[0].length
    const candidate = value.slice(start)
    if (isInternalProcessNarration(candidate) || INTERNAL_PROCESS_ASK_USER_QUESTION_NARRATION.test(candidate)) {
      return start
    }
  }
  return undefined
}

function resolveInternalProcessDisposition(value: string): InternalProcessDisposition {
  if (startsWithUserFacingChinese(value)) return 'visible'
  const normalized = value.trimStart()
  if (!INTERNAL_PROCESS_PREFIX.test(normalized)) return 'visible'
  if (isInternalProcessNarration(normalized)) return 'process'
  if (value.length >= 120 || USER_FACING_CHINESE_PARAGRAPH.test(value)) return 'visible'
  return 'undecided'
}

function appendThinkingMessage(messages: UIMessage[], content: string, timestamp: number): UIMessage[] {
  if (!content.trim()) return messages
  const last = messages[messages.length - 1]
  if (last?.type === 'thinking') {
    return [...messages.slice(0, -1), { ...last, content: last.content + content }]
  }
  return [...messages, { id: nextId(), type: 'thinking', content, timestamp }]
}

function getLiveTextClassifier(sessionId: string): LiveTextClassifier {
  const existing = liveTextClassifierBySession.get(sessionId)
  if (existing) return existing
  const created: LiveTextClassifier = { disposition: 'undecided', pending: '' }
  liveTextClassifierBySession.set(sessionId, created)
  return created
}

function appendLiveStreamText(
  sessionId: string,
  session: PerSessionState,
  content: string,
  timestamp: number,
): Pick<PerSessionState, 'messages' | 'streamingText'> {
  if (!content) return { messages: session.messages, streamingText: session.streamingText }

  const classifier = getLiveTextClassifier(sessionId)
  let messages = session.messages
  let streamingText = session.streamingText
  let remaining = content

  if (classifier.disposition === 'undecided') {
    classifier.pending += remaining
    const disposition = resolveInternalProcessDisposition(classifier.pending)
    if (disposition === 'undecided') return { messages, streamingText }
    classifier.disposition = disposition
    remaining = classifier.pending
    classifier.pending = ''
  }

  if (classifier.disposition === 'process') {
    const boundary = USER_FACING_CHINESE_PARAGRAPH.exec(remaining)
    if (!boundary || boundary.index === undefined) {
      return { messages: appendThinkingMessage(messages, remaining, timestamp), streamingText }
    }
    messages = appendThinkingMessage(messages, remaining.slice(0, boundary.index), timestamp)
    classifier.disposition = 'visible'
    remaining = remaining.slice(boundary.index + boundary[0].length)
  }

  if (classifier.pending) {
    classifier.pending += remaining
    const deferredNarration = classifier.pending.trimStart()
    if (INTERNAL_PROCESS_ASK_USER_QUESTION_NARRATION.test(deferredNarration)) {
      classifier.pending = ''
      classifier.disposition = 'process'
    }
    return { messages, streamingText }
  }

  const embeddedProcessStart = embeddedInternalProcessNarrationStart(remaining)
  if (embeddedProcessStart !== undefined) {
    const visible = remaining.slice(0, embeddedProcessStart).trimEnd()
    const internalNarration = remaining.slice(embeddedProcessStart).trimStart()
    classifier.disposition = 'process'
    return {
      // Tool-control narration is neither an answer nor useful user-facing
      // thinking. Drop it rather than exposing implementation instructions.
      messages: INTERNAL_PROCESS_ASK_USER_QUESTION_NARRATION.test(internalNarration)
        ? messages
        : appendThinkingMessage(messages, internalNarration, timestamp),
      streamingText: streamingText + visible,
    }
  }

  const deferredEnglishParagraphStart = embeddedEnglishParagraphStart(remaining)
  if (deferredEnglishParagraphStart !== undefined) {
    classifier.pending = remaining.slice(deferredEnglishParagraphStart)
    return {
      messages,
      streamingText: streamingText + remaining.slice(0, deferredEnglishParagraphStart).trimEnd(),
    }
  }

  return { messages, streamingText: streamingText + remaining }
}

function flushLiveStreamText(
  sessionId: string,
  session: Pick<PerSessionState, 'messages' | 'streamingText'>,
): Pick<PerSessionState, 'messages' | 'streamingText'> {
  const classifier = liveTextClassifierBySession.get(sessionId)
  if (!classifier?.pending) return session
  const pending = classifier.pending
  classifier.pending = ''
  classifier.disposition = 'visible'
  if (INTERNAL_PROCESS_ASK_USER_QUESTION_NARRATION.test(pending.trimStart())) {
    return session
  }
  return { messages: session.messages, streamingText: session.streamingText + pending }
}

function clearLiveTextClassifier(sessionId: string): void {
  liveTextClassifierBySession.delete(sessionId)
}

function appendAssistantTextMessage(
  messages: UIMessage[],
  content: string,
  timestamp: number,
  model?: string,
): UIMessage[] {
  if (!content.trim()) return messages

  const last = messages[messages.length - 1]
  if (last?.type === 'assistant_text') {
    const merged: UIMessage = {
      ...last,
      content: last.content + content,
      ...(model ?? last.model ? { model: model ?? last.model } : {}),
    }
    return [...messages.slice(0, -1), merged]
  }

  return [
    ...messages,
    {
      id: nextId(),
      type: 'assistant_text',
      content,
      timestamp,
      ...(model ? { model } : {}),
    },
  ]
}

function upsertBackgroundTaskMessage(
  messages: UIMessage[],
  task: BackgroundAgentTask,
  timestamp: number,
): UIMessage[] {
  const isSameTaskMessage = (message: UIMessage) =>
    message.type === 'background_task' &&
    (message.task.taskId === task.taskId ||
      (task.toolUseId && message.task.toolUseId === task.toolUseId))

  if (isAgentBackgroundTask(task)) {
    return messages.filter((message) => !isSameTaskMessage(message))
  }

  const existingIndex = messages.findIndex((message) =>
    isSameTaskMessage(message))
  if (existingIndex === -1) {
    return [...messages, {
      id: `background-task-${task.taskId}`,
      type: 'background_task',
      task,
      timestamp,
    }]
  }

  return messages.map((message, index) =>
    index === existingIndex && message.type === 'background_task'
      ? { ...message, task: { ...message.task, ...task }, timestamp: message.timestamp || timestamp }
      : message)
}

function mergeBackgroundTaskMessages(
  messages: UIMessage[],
  tasks: Record<string, BackgroundAgentTask>,
): UIMessage[] {
  const merged = Object.values(tasks).reduce(
    (current, task) => upsertBackgroundTaskMessage(current, task, task.updatedAt),
    messages,
  )
  return [...merged].sort((a, b) => a.timestamp - b.timestamp)
}

function isAgentBackgroundTask(task: Pick<BackgroundAgentTask, 'taskType' | 'summary' | 'workflowTaskId'>): boolean {
  if (task.workflowTaskId) return false
  if (task.taskType === 'local_agent' || task.taskType === 'remote_agent') {
    return true
  }
  return /^Agent (?:(?:"[^"]+" )?(completed|was stopped)|(?:"[^"]+" )?failed(?::|$))/.test(
    task.summary ?? '',
  )
}

function mergeRestoredTerminalGoalEvents(
  messages: UIMessage[],
  restoredMessages: UIMessage[],
): UIMessage[] {
  const existingKeys = new Set(messages
    .filter((message): message is Extract<UIMessage, { type: 'goal_event' }> =>
      message.type === 'goal_event')
    .map((message) => `${message.action}:${message.message ?? ''}:${message.objective ?? ''}`))

  const missingTerminalEvents = restoredMessages.filter((
    message,
  ): message is Extract<UIMessage, { type: 'goal_event' }> =>
    message.type === 'goal_event' &&
    (message.action === 'completed' || message.action === 'cleared') &&
    !existingKeys.has(`${message.action}:${message.message ?? ''}:${message.objective ?? ''}`))

  return missingTerminalEvents.length > 0
    ? [...messages, ...missingTerminalEvents]
    : messages
}

function isNestedToolActivity(
  message: UIMessage,
): message is Extract<UIMessage, { type: 'tool_use' | 'tool_result' }> {
  return (message.type === 'tool_use' || message.type === 'tool_result') && !!message.parentToolUseId
}

function nestedToolActivityKey(
  message: Extract<UIMessage, { type: 'tool_use' | 'tool_result' }>,
): string {
  return `${message.type}:${message.toolUseId}:${message.parentToolUseId}`
}

/**
 * A live parent Agent result can arrive before its persisted child-tool
 * transcript is replayed. Preserve the live stream, then add only the missing
 * nested activities so the Agent card shows what the subagent actually did.
 */
function mergeRestoredNestedToolActivities(
  messages: UIMessage[],
  restoredMessages: UIMessage[],
): UIMessage[] {
  const existingKeys = new Set(messages
    .filter(isNestedToolActivity)
    .map(nestedToolActivityKey))
  const missingNestedActivities = restoredMessages
    .filter(isNestedToolActivity)
    .filter((message) => !existingKeys.has(nestedToolActivityKey(message)))

  return missingNestedActivities.length > 0
    ? [...messages, ...missingNestedActivities].sort((a, b) => a.timestamp - b.timestamp)
    : messages
}

/**
 * Supplement a partially restored timeline without replacing live messages or
 * touching stream state. Tool identity is stable across socket and HTTP paths.
 */
function mergeRestoredConversationMessages(messages: UIMessage[], restoredMessages: UIMessage[], requestedMessages: readonly UIMessage[]): UIMessage[] {
  const existingIds = new Set(messages.map(message => message.id))
  const toolKey = (message: UIMessage) => message.type === 'tool_use' || message.type === 'tool_result'
    ? `${message.type}:${message.toolUseId}:${message.parentToolUseId ?? ''}` : null
  const textKey = (message: UIMessage) => (
    message.type === 'user_text' || message.type === 'assistant_text' || message.type === 'thinking' || message.type === 'system'
  ) ? JSON.stringify([message.type, message.content, message.type === 'user_text' ? message.attachments : undefined]) : null
  const existingTools = new Set(messages.map(toolKey).filter(key => key !== null))
  // Transcript timestamps describe creation, UI timestamps completion. Match
  // occurrences against the immutable request-start snapshot, including a live
  // bubble that grows during the read, without consuming newer user turns.
  const currentById = new Map(messages.map(message => [message.id, message]))
  // Several persisted replies can share one live bubble. Consume their text
  // from that bubble in order, including growth of a request-start message.
  // A new message created during the request is not eligible for this match.
  const assistantRemainders = requestedMessages.filter(message => message.type === 'assistant_text').map(message => {
    const current = currentById.get(message.id)
    return current?.type === 'assistant_text' ? current.content : message.content
  })
  const textCounts = new Map<string, number>()
  for (const message of requestedMessages) {
    const key = textKey(message)
    if (key && message.type !== 'assistant_text') textCounts.set(key, (textCounts.get(key) ?? 0) + 1)
  }
  const missing: UIMessage[] = []
  for (const message of restoredMessages) {
    const tool = toolKey(message)
    const text = textKey(message)
    if (tool) {
      if (!existingTools.has(tool)) missing.push(message)
      existingTools.add(tool)
    } else if (text) {
      if (message.type === 'assistant_text') {
        const covered = assistantRemainders.findIndex(content => content.startsWith(message.content))
        if (covered >= 0) {
          assistantRemainders[covered] = assistantRemainders[covered]!.slice(message.content.length)
          continue
        }
      }
      const remaining = textCounts.get(text) ?? 0
      if (remaining > 0) textCounts.set(text, remaining - 1)
      else if (!existingIds.has(message.id)) missing.push(message)
    }
  }
  return missing.length ? [...messages, ...missing].sort((a, b) => a.timestamp - b.timestamp) : messages
}

/** A persisted answered question replaces only its stale live question pair. */
function mergeRestoredAnsweredAskUserQuestions(
  messages: UIMessage[],
  restoredMessages: UIMessage[],
): UIMessage[] {
  const completedQuestionUseIds = new Set<string>()
  for (const message of restoredMessages) {
    if (
      message.type !== 'tool_use'
      || message.parentToolUseId
      || message.toolName !== 'AskUserQuestion'
      || !message.toolUseId
    ) continue
    const hasPersistedResult = restoredMessages.some((candidate) =>
      candidate.type === 'tool_result'
      && !candidate.parentToolUseId
      && candidate.toolUseId === message.toolUseId)
    if (hasPersistedResult) completedQuestionUseIds.add(message.toolUseId)
  }
  if (completedQuestionUseIds.size === 0) return messages

  const isCompletedQuestionPart = (message: UIMessage) =>
    (message.type === 'tool_use' || message.type === 'tool_result')
    && !message.parentToolUseId
    && completedQuestionUseIds.has(message.toolUseId)

  const authoritativeHistoryParts = restoredMessages.filter(isCompletedQuestionPart)
  return [
    ...messages.filter((message) => !isCompletedQuestionPart(message)),
    ...authoritativeHistoryParts,
  ].sort((a, b) => a.timestamp - b.timestamp)
}

function normalizeMemoryEventFiles(data: unknown): MemoryEventFile[] {
  if (!data || typeof data !== 'object') return []
  const writtenPaths = (data as { writtenPaths?: unknown }).writtenPaths
  if (!Array.isArray(writtenPaths)) return []
  return writtenPaths
    .filter((path): path is string => typeof path === 'string' && path.trim().length > 0)
    .map((path) => ({ path, action: 'saved' as const }))
}

function normalizeMemoryTeamCount(data: unknown): number | undefined {
  if (!data || typeof data !== 'object') return undefined
  const teamCount = (data as { teamCount?: unknown }).teamCount
  return typeof teamCount === 'number' && Number.isFinite(teamCount)
    ? teamCount
    : undefined
}

function normalizeNotificationPreview(content: string): string {
  return content
    .replace(/```[\s\S]*?```/g, ' code block ')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[*_~>#-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

type PendingPermission = NonNullable<PerSessionState['pendingPermission']>

// Legacy in-memory sessions/test fixtures may only have the displayed head.
// No transcript or localStorage persistence shape is changed.
function getPendingPermissions(session: PerSessionState): PendingPermission[] {
  const requests = session.pendingPermissions ?? []
  const head = session.pendingPermission
  return head && !requests.some(request => request.requestId === head.requestId)
    ? [head, ...requests]
    : requests
}

function pendingPermissionsPatch(requests: PendingPermission[]): Pick<PerSessionState, 'pendingPermission' | 'pendingPermissions'> {
  return { pendingPermissions: requests, pendingPermission: requests[0] ?? null }
}

function enqueuePendingPermission(session: PerSessionState, request: PendingPermission) {
  const requests = getPendingPermissions(session)
  return pendingPermissionsPatch(requests.some(item => item.requestId === request.requestId)
    ? requests.map(item => item.requestId === request.requestId ? request : item)
    : [...requests, request])
}

/** Helper: immutably update a specific session within the sessions record */
function updateSessionIn(
  sessions: Record<string, PerSessionState>,
  sessionId: string,
  updater: (s: PerSessionState) => Partial<PerSessionState>,
): Record<string, PerSessionState> {
  const session = sessions[sessionId]
  if (!session) return sessions
  const patch = updater(session)
  if (patch.messages) patch.messages = patch.messages.map(message => message.messageKind ? message : attachMessageKind(message))
  return { ...sessions, [sessionId]: { ...session, ...patch } }
}

type SlashCommandState = PerSessionState['slashCommands'][number]

function normalizeSlashCommand(command: unknown): SlashCommandState | null {
  if (!command || typeof command !== 'object') return null
  const candidate = command as { name?: unknown; description?: unknown; argumentHint?: unknown }
  if (typeof candidate.name !== 'string' || !candidate.name) return null
  return {
    name: candidate.name,
    description: typeof candidate.description === 'string' ? candidate.description : '',
    ...(typeof candidate.argumentHint === 'string' && candidate.argumentHint
      ? { argumentHint: candidate.argumentHint }
      : {}),
  }
}

function normalizeSlashCommandList(commands: ReadonlyArray<unknown>): SlashCommandState[] {
  return commands
    .map(normalizeSlashCommand)
    .filter((command): command is SlashCommandState => command !== null)
}

function mergeSlashCommandUpdates(
  current: ReadonlyArray<SlashCommandState>,
  incoming: ReadonlyArray<SlashCommandState>,
): SlashCommandState[] {
  const merged = new Map<string, SlashCommandState>()
  for (const command of current) {
    if (command.name) merged.set(command.name, command)
  }
  for (const command of incoming) {
    if (command.name) merged.set(command.name, command)
  }
  return [...merged.values()]
}

function workflowLanguageForSession(sessionId: string): { workflowLanguage?: 'zh' | 'en' } {
  const session = useSessionStore.getState().sessions.find((candidate) => candidate.id === sessionId)
  if (session?.workflow?.mode !== 'workflow') return {}
  return { workflowLanguage: useSettingsStore.getState().locale === 'zh' ? 'zh' : 'en' }
}

async function fetchAndMapSessionHistory(sessionId: string) {
  const { messages, taskNotifications } = await sessionsApi.getMessages(sessionId)
  const uiMessages = mapHistoryMessagesToUiMessages(messages)
  const restoredNotifications = {
    ...reconstructAgentNotifications(messages),
    ...agentNotificationRecordFromList(taskNotifications ?? []),
  }
  return {
    rawMessages: messages,
    uiMessages,
    activeGoal: deriveActiveGoalFromMessages(uiMessages),
    restoredNotifications,
    restoredBackgroundTasks: backgroundTaskRecordFromNotifications(Object.values(restoredNotifications)),
    lastTodos: extractLastTodoWriteFromHistory(messages),
    hasMessagesAfterTaskCompletion: hasUserMessagesAfterTaskCompletion(messages),
  }
}

function isWorkflowTransitionError(code: string): boolean {
  return code === 'CLI_NOT_RUNNING' || code.startsWith('WORKFLOW_')
}

// Older Sidecars reported strict visual quality-gate outcomes as transport
// errors. They are recoverable delivery states, not failures of the chat.
const LEGACY_STRICT_VISUAL_PROTOCOL_CODES = new Set([
  'STRICT_VISUAL_ASK_USER_QUESTION_REQUIRED',
  'STRICT_VISUAL_ASK_USER_QUESTION_RECOVERY_UNAVAILABLE',
  'STRICT_VISUAL_REFERENCE_RESEARCH_REQUIRED',
  'STRICT_VISUAL_REFERENCE_RESEARCH_RECOVERY_UNAVAILABLE',
  'STRICT_VISUAL_IMAGE_GENERATION_REQUIRED',
  'STRICT_VISUAL_IMAGE_GENERATION_RECOVERY_UNAVAILABLE',
  'STRICT_VISUAL_IMAGE_GENERATION_REVIEW_REQUIRED',
  'STRICT_VISUAL_IMAGE_GENERATION_REVIEW_RECOVERY_UNAVAILABLE',
  'STRICT_VISUAL_RENDER_QA_REQUIRED',
  'STRICT_VISUAL_RENDER_QA_RECOVERY_UNAVAILABLE',
  'STRICT_VISUAL_REVIEW_REQUIRED',
  'STRICT_VISUAL_REVIEW_RECOVERY_UNAVAILABLE',
])

function isLegacyStrictVisualProtocolError(code: string | undefined): boolean {
  return typeof code === 'string' && LEGACY_STRICT_VISUAL_PROTOCOL_CODES.has(code)
}

function legacyStrictVisualProtocolNotice(code: string): string {
  if (code.includes('IMAGE_GENERATION_REVIEW')) {
    return '图片已经保留，但上一版本未完成自动像素复核；它不会被标记为已验收。你可以继续让我重新检查或重新生成。'
  }
  if (code.includes('IMAGE_GENERATION')) {
    return '上一版本没有得到可验收的生成图片；你可以继续让我重试生成，或调整设计要求。'
  }
  if (code.includes('RENDER_QA') || code.includes('REVIEW')) {
    return '页面草稿已保留，但上一版本未完成自动视觉校验；它不会被标记为已验收。你可以继续让我修订或重新检查。'
  }
  if (code.includes('REFERENCE_RESEARCH')) {
    return '上一版本未完成参考网站的视觉整理；你可以继续提供参考，或让我改用内置参考来源。'
  }
  return '上一版本未完成必要的选择步骤；请继续告诉我你的选择，我会从当前进度继续。'
}

export const useChatStore = create<ChatStore>((set, get) => {
  const recoveryNotificationTimers = new Map<string, ReturnType<typeof setTimeout>>()
  const reconcileLifecycle = (sessionId: string, signal: LifecycleInput['signal'], before?: PerSessionState, expertSettled = false): void => {
    const session = get().sessions[sessionId]
    if (!session) return
    const metadata = useSessionStore.getState().sessions.find(item => item.id === sessionId)
    const workflow = metadata?.workflow
    const waits: LifecycleWait[] = getPendingPermissions(session).map(request => {
      const input = request.input && typeof request.input === 'object' ? request.input as Record<string, unknown> : {}
      const first = Array.isArray(input.questions) ? input.questions[0] as Record<string, unknown> | undefined : undefined
      const question = first?.question ?? first?.prompt
      const browserVerification = request.toolName === 'Playwright' && input.kind === 'expert-playwright-verification'
      return {
        key: `permission:${request.requestId}`,
        body: request.toolName === 'AskUserQuestion'
          ? `需要你回答问题。${typeof question === 'string' ? question.slice(0, 160) : ''}`
          : browserVerification
            ? '搜索已暂停。请回到会话点击“打开验证浏览器”完成验证或登录；软件每 3 秒检查一次，确认完成后继续。'
            : `${request.toolName || '工具'} 请求执行，正在等待允许。`,
      }
    })
    if (session.pendingComputerUsePermission) waits.push({
      key: `computer-use:${session.pendingComputerUsePermission.requestId}`,
      body: session.pendingComputerUsePermission.request.reason || 'Computer Use 正在等待允许。',
    })
    const input: LifecycleInput = { signal, chatState: session.chatState, workflow, waits }
    const previous = session.lifecycle ?? before?.lifecycle ?? initialSessionLifecycle(before?.chatState ?? session.chatState)
    if (metadata?.expert?.mode === 'expert') {
      // Internal results/idle are not the end of an Expert task. Only the
      // server's completed continuation check can authorize that notification.
      if (!expertSettled && waits.length === 0 && (signal === 'settled' || signal === 'snapshot')) return
      // Late child acknowledgements must not reopen an already ended task.
      // An explicit user submission still starts the next run via 'start'.
      if (previous.status === 'ended' && signal === 'progress') return
    }
    let result = transitionSessionLifecycle(previous, input)
    const notices = result.notice ? [result.notice] : []
    // Reconnect snapshots can replay several outstanding requests at once.
    while (result.notice?.attention) {
      result = transitionSessionLifecycle(result.lifecycle, input)
      if (result.notice) notices.push(result.notice)
    }
    const epoch = session.lifecycleEpoch ?? nextId()
    if (result.lifecycle !== session.lifecycle || !session.lifecycleEpoch) {
      set(state => ({ sessions: updateSessionIn(state.sessions, sessionId, () => ({ lifecycle: result.lifecycle, lifecycleEpoch: epoch })) }))
    }
    const title = metadata?.title?.trim()
      || useTabStore.getState().tabs?.find(tab => tab.sessionId === sessionId)?.title?.trim()
      || 'Claude Code Jiangxia'
    for (const notice of notices) {
      let lastUserIndex = -1
      for (let index = session.messages.length - 1; index >= 0; index -= 1) {
        if (session.messages[index]?.type === 'user_text') {
          lastUserIndex = index
          break
        }
      }
      const lastReply = [...session.messages.slice(lastUserIndex + 1)]
        .reverse()
        .find(message => message.type === 'assistant_text')
      const preview = !notice.attention && result.lifecycle.endReason === 'completed' && lastReply?.type === 'assistant_text'
        ? normalizeNotificationPreview(lastReply.content).slice(0, AGENT_COMPLETION_NOTIFICATION_PREVIEW_CHARS)
        : ''
      void Promise.resolve(notifyDesktop({
        dedupeKey: `session-lifecycle:${sessionId}:${notice.attention ? notice.key : `${epoch}:${notice.key}`}`,
        title,
        body: preview ? `${notice.body} ${preview}` : notice.body,
        ...(notice.attention ? { requestAttention: true } : {}),
        target: { type: 'session', sessionId },
      })).then(sent => {
        // Denied/disabled native delivery must not consume an outstanding request.
        if (sent !== false || !notice.attention) return
        set(state => ({ sessions: updateSessionIn(state.sessions, sessionId, current => {
          const lifecycle = current.lifecycle
          if (!lifecycle || current.lifecycleEpoch !== epoch || lifecycle.run !== result.lifecycle.run) return {}
          return { lifecycle: { ...lifecycle, announcedWaits: lifecycle.announcedWaits.filter(key => key !== notice.key) } }
        }) }))
      })
    }
    if (signal === 'workflow' || signal === 'reset' || signal === 'stopped') {
      const timer = recoveryNotificationTimers.get(sessionId)
      if (timer) clearTimeout(timer)
      recoveryNotificationTimers.delete(sessionId)
      const expiresAt = Date.parse(workflow?.autoRecovery?.expiresAt ?? '')
      if (signal === 'workflow' && result.lifecycle.status === 'running' && Number.isFinite(expiresAt) && expiresAt > Date.now()) {
        recoveryNotificationTimers.set(sessionId, setTimeout(() => {
          recoveryNotificationTimers.delete(sessionId)
          reconcileLifecycle(sessionId, 'workflow')
        }, Math.min(expiresAt - Date.now(), 2147483647)))
      }
    }
  }

  const ensureRuntimeElapsedClock = (sessionId: string) => {
    const session = get().sessions[sessionId]
    if (!session || session.elapsedTimer || isLocallyStopped(session)) return
    const timer = setInterval(() => {
      set((state) => ({ sessions: updateSessionIn(state.sessions, sessionId, current => ({ elapsedSeconds: current.elapsedSeconds + 1 })) }))
    }, 1000)
    set((state) => ({ sessions: updateSessionIn(state.sessions, sessionId, () => ({ elapsedTimer: timer, elapsedSeconds: 0 })) }))
  }

  const submitNextQueuedMessage = (sessionId: string): boolean => {
    const queued = peekQueuedOutboundUserMessage(sessionId)
    const session = get().sessions[sessionId]
    if (!queued || !session || session.chatState !== 'idle') return false

    const submitted = shiftQueuedOutboundUserMessage(sessionId)
    if (!submitted) return false

    if (session.elapsedTimer) clearInterval(session.elapsedTimer)
    const timer = setInterval(() => {
      set((st) => ({ sessions: updateSessionIn(st.sessions, sessionId, (sess) => ({ elapsedSeconds: sess.elapsedSeconds + 1 })) }))
    }, 1000)

    set((state) => ({
      sessions: updateSessionIn(state.sessions, sessionId, (sess) => ({
        messages: sess.messages.map((message) => markQueuedUserMessageSubmitted(message, submitted.id)),
        chatState: 'thinking',
        localStopNonce: null,
        undoableSubmittedMessage: { id: submitted.id, submittedAt: Date.now() },
        elapsedSeconds: 0,
        statusVerb: randomSpinnerVerb(),
        elapsedTimer: timer,
      })),
    }))

    reconcileLifecycle(sessionId, 'start')
    wsManager.send(sessionId, {
      type: 'user_message',
      content: submitted.content,
      attachments: submitted.attachments,
      ...workflowLanguageForSession(sessionId),
    })
    return true
  }

  // A reconnect may have missed tool results or the final message. Read the
  // persisted transcript once the turn is idle; never replace a live/new turn
  // with a late history response. A racing response is retried at the next idle.
  const restoreDisconnectedHistory = async (sessionId: string): Promise<void> => {
    if (!historyResyncNeeded.has(sessionId)) return
    if (historyResyncInFlight.has(sessionId)) { historyResyncAgain.add(sessionId); return }
    const before = get().sessions[sessionId]
    if (!before || before.chatState !== 'idle' || before.connectionState !== 'connected') return
    historyResyncInFlight.add(sessionId)
    try {
      const history = await fetchAndMapSessionHistory(sessionId)
      const now = get().sessions[sessionId]
      if (!now || now.chatState !== 'idle' || now.connectionState !== 'connected'
        || now.messages !== before.messages || now.streamingText !== before.streamingText
        || now.pendingPermission !== before.pendingPermission || now.localStopNonce !== before.localStopNonce) return
      // An empty/eventually consistent response must not erase visible messages.
      if (history.uiMessages.length === 0 && before.messages.length > 0) return
      clearPendingDelta(sessionId)
      if (now.elapsedTimer) clearInterval(now.elapsedTimer)
      set((state) => ({ sessions: updateSessionIn(state.sessions, sessionId, () => ({
        messages: mergeBackgroundTaskMessages(history.uiMessages, history.restoredBackgroundTasks),
        activeGoal: history.activeGoal,
        agentTaskNotifications: history.restoredNotifications,
        backgroundAgentTasks: history.restoredBackgroundTasks,
        streamingText: '', streamingToolInput: '', activeThinkingId: null,
        activeToolUseId: null, activeToolName: null, elapsedTimer: null, statusVerb: '', modelRequest: null,
      })) }))
      historyResyncNeeded.delete(sessionId)
    } catch {
      // Leave the marker for the next reconnect/idle; a read failure must not
      // clear messages, stop research, or synthesize a successful completion.
    } finally {
      historyResyncInFlight.delete(sessionId)
      if (historyResyncAgain.delete(sessionId)) void restoreDisconnectedHistory(sessionId)
    }
  }

  const settleSessionIdle = (sessionId: string): void => {
    const session = get().sessions[sessionId]
    if (!session) return
    if (session.elapsedTimer) clearInterval(session.elapsedTimer)
    clearPendingDelta(sessionId)

    set((state) => ({
      sessions: updateSessionIn(state.sessions, sessionId, () => ({
        chatState: 'idle',
        activeThinkingId: null,
        activeToolUseId: null,
        activeToolName: null,
        streamingText: '',
        streamingToolInput: '',
        pendingPermission: null,
        pendingPermissions: [],
        pendingComputerUsePermission: null,
        elapsedTimer: null,
        statusVerb: '', modelRequest: null,
        localStopNonce: null,
        undoableSubmittedMessage: null,
      })),
    }))
    useTabStore.getState().updateTabStatus(sessionId, 'idle')
    reconcileLifecycle(sessionId, 'settled', session)
  }

  return {
  sessions: {},

  getSession: (sessionId) => get().sessions[sessionId] ?? createDefaultSessionState(),

  connectToSession: (sessionId, options) => {
    void useCLITaskStore.getState().fetchSessionTasks(sessionId)

    const existing = get().sessions[sessionId]
    if (existing && wsManager.isConnected(sessionId)) return
    if (existing) historyResyncNeeded.add(sessionId)

    set((s) => ({
      sessions: existing
        ? updateSessionIn(s.sessions, sessionId, (session) => ({ ...session, connectionState: 'connecting' }))
        : {
            ...s.sessions,
            [sessionId]: {
              ...createDefaultSessionState(),
              connectionState: 'connecting',
            },
          },
    }))

    wsManager.clearHandlers(sessionId)
    wsManager.clearConnectionStateHandlers(sessionId)
    wsManager.onConnectionState(sessionId, (connectionState) => {
      set((s) => ({
        sessions: updateSessionIn(s.sessions, sessionId, (session) => ({ ...session, connectionState })),
      }))
    })
    wsManager.connect(sessionId)
    let startupMessagesSent = false
    wsManager.onMessage(sessionId, (msg) => {
      if (msg.type === 'connected') {
        if (startupMessagesSent) historyResyncNeeded.add(sessionId)
        set((s) => ({ sessions: updateSessionIn(s.sessions, sessionId, () => ({ connectionState: 'connected' })) }))

        // A saved runtime selection must reach the server before any CLI starts.
        // Do not prewarm this session: the asynchronous server handlers can start
        // a default CLI and then terminate it while applying the saved selection.
        // The first user message starts the CLI with this stored selection instead.
        if (!startupMessagesSent) {
          startupMessagesSent = true
          const runtimeSelection = useSessionRuntimeStore.getState().selections[sessionId]
          if (runtimeSelection) {
            rememberRuntimeRollback(sessionId, null)
            wsManager.send(sessionId, { type: 'set_runtime_config', ...runtimeSelection })
          }
          const shouldPrewarm =
            options?.prewarm !== false &&
            !runtimeSelection &&
            !sessionId.startsWith('__') &&
            !useTeamStore.getState().getMemberBySessionId(sessionId)
          if (shouldPrewarm) {
            wsManager.send(sessionId, { type: 'prewarm_session' })
          }
        }
      }
      get().handleServerMessage(sessionId, msg)
    })

    if (!existing) get().loadHistory(sessionId)
    sessionsApi.getSlashCommands(sessionId)
      .then(({ commands }) => {
        if (get().sessions[sessionId]) {
          set((s) => ({ sessions: updateSessionIn(s.sessions, sessionId, () => ({ slashCommands: commands })) }))
        }
      })
      .catch(() => {
        if (get().sessions[sessionId]) {
          set((s) => ({ sessions: updateSessionIn(s.sessions, sessionId, () => ({ slashCommands: [] })) }))
        }
      })
  },

  disconnectSession: (sessionId) => {
    flushAuxiliaryDelta(sessionId, true)
    historyResyncNeeded.delete(sessionId)
    historyResyncAgain.delete(sessionId)
    const session = get().sessions[sessionId]
    if (session?.elapsedTimer) clearInterval(session.elapsedTimer)
    if (pendingDeltaBySession.has(sessionId)) {
      const text = consumePendingDelta(sessionId)
      set((s) => ({ sessions: updateSessionIn(s.sessions, sessionId, (sess) => ({ streamingText: sess.streamingText + text })) }))
    }
    clearPendingTaskToolUseIds(sessionId)
    clearPendingToolParentUseIds(sessionId)
    clearQueuedOutboundUserMessages(sessionId)
    const recoveryTimer = recoveryNotificationTimers.get(sessionId)
    if (recoveryTimer) clearTimeout(recoveryTimer)
    recoveryNotificationTimers.delete(sessionId)
    wsManager.disconnect(sessionId)
    set((s) => {
      const { [sessionId]: _, ...rest } = s.sessions
      return { sessions: rest }
    })
  },

  sendMessage: (sessionId, content, attachments, options) => {
    const userFacingContent =
      options?.displayContent?.trim() || content.trim()
    const modelFacingContent = buildModelContent(content, attachments)
    const existingSession = get().sessions[sessionId] ?? createDefaultSessionState()
    const isMemberSession = !!useTeamStore.getState().getMemberBySessionId(sessionId)
    const shouldQueueLocally =
      !isMemberSession && isSessionBusyForUserQueue(existingSession)
    const visibleAttachments = options?.displayAttachments ?? attachments
    const uiAttachments: UIAttachment[] | undefined =
      visibleAttachments && visibleAttachments.length > 0
        ? visibleAttachments.map((a) => ({
            type: a.type,
            name: a.name || a.path || a.mimeType || a.type,
            path: a.path,
            data: a.data,
            mimeType: a.mimeType,
            lineStart: a.lineStart,
            lineEnd: a.lineEnd,
            note: a.note,
            quote: a.quote,
          }))
        : undefined

    const taskStore = useCLITaskStore.getState()
    const sessionTasks = taskStore.sessionId === sessionId ? taskStore.tasks : []
    const allTasksDone = sessionTasks.length > 0 && sessionTasks.every((t) => t.status === 'completed')
    const completedTaskSummary = allTasksDone
      ? sessionTasks.map((t) => ({ id: t.id, subject: t.subject, status: t.status, activeForm: t.activeForm }))
      : []

    if (!isMemberSession && allTasksDone) {
      void taskStore.resetCompletedTasks(sessionId)
    }

    if (!isMemberSession && !options?.suppressSessionTitle) {
      updateOptimisticSessionTitle(sessionId, userFacingContent)
    }

    let queuedOutboundMessage: QueuedOutboundUserMessage | null = null

    set((s) => {
      const session = s.sessions[sessionId] ?? createDefaultSessionState()
      const bufferedDelta = shouldQueueLocally ? '' : consumePendingDelta(sessionId)
      const pendingAssistantText = `${session.streamingText}${bufferedDelta}`

      const newMessages = !shouldQueueLocally && pendingAssistantText.trim()
        ? appendAssistantTextMessage(session.messages, pendingAssistantText, Date.now())
        : [...session.messages]
      if (!shouldQueueLocally && !isMemberSession && allTasksDone) {
        newMessages.push({
          id: nextId(),
          type: 'task_summary',
          tasks: completedTaskSummary,
          timestamp: Date.now(),
        })
      }
      const submittedMessage: Extract<UIMessage, { type: 'user_text' }> = {
        id: nextId(),
        type: 'user_text',
        content: userFacingContent,
        ...(userFacingContent !== modelFacingContent ? { modelContent: modelFacingContent } : {}),
        attachments: isMemberSession ? undefined : uiAttachments,
        timestamp: Date.now(),
        ...(isMemberSession || shouldQueueLocally ? { pending: true } : {}),
        ...(shouldQueueLocally ? { queued: true } : {}),
      }
      newMessages.push(submittedMessage)

      if (shouldQueueLocally) {
        queuedOutboundMessage = {
          id: submittedMessage.id,
          content,
          attachments,
        }
        return {
          sessions: {
            ...s.sessions,
            [sessionId]: {
              ...session,
              messages: newMessages,
              connectionState: session.connectionState,
            },
          },
        }
      }

      if (!isMemberSession && session.elapsedTimer) clearInterval(session.elapsedTimer)

      const timer = !isMemberSession
        ? setInterval(() => {
            set((st) => ({ sessions: updateSessionIn(st.sessions, sessionId, (sess) => ({ elapsedSeconds: sess.elapsedSeconds + 1 })) }))
          }, 1000)
        : null

      return {
        sessions: {
          ...s.sessions,
          [sessionId]: {
            ...session,
            messages: newMessages,
            chatState: 'thinking',
            localStopNonce: null,
            undoableSubmittedMessage: isMemberSession
              ? null
              : { id: submittedMessage.id, submittedAt: submittedMessage.timestamp },
            elapsedSeconds: 0,
            streamingText: '',
            statusVerb: isMemberSession ? '' : randomSpinnerVerb(),
            elapsedTimer: timer,
            connectionState: isMemberSession ? 'connected' : session.connectionState,
          },
        },
      }
    })

    if (queuedOutboundMessage) {
      enqueueQueuedOutboundUserMessage(sessionId, queuedOutboundMessage)
      return
    }

    reconcileLifecycle(sessionId, 'start')
    if (isMemberSession) {
      void useTeamStore.getState().sendMessageToMember(sessionId, userFacingContent)
        .catch((err) => {
          set((s) => ({
            sessions: updateSessionIn(s.sessions, sessionId, (session) => ({
              chatState: 'idle',
              messages: [
                ...session.messages,
                {
                  id: nextId(),
                  type: 'error',
                  message: err instanceof Error ? err.message : String(err),
                  code: 'TEAM_MEMBER_MESSAGE_FAILED',
                  timestamp: Date.now(),
                },
              ],
            })),
          }))
          reconcileLifecycle(sessionId, 'failed')
        })
      return
    }

    wsManager.send(sessionId, {
      type: 'user_message',
      content,
      attachments,
      ...workflowLanguageForSession(sessionId),
    })
  },

  guideQueuedMessage: (sessionId, messageId) => {
    promoteQueuedOutboundUserMessage(sessionId, messageId)
    set((state) => ({
      sessions: updateSessionIn(state.sessions, sessionId, (session) => ({
        messages: promoteQueuedUserMessage(session.messages, messageId),
      })),
    }))
    const session = get().sessions[sessionId]
    if (session?.chatState === 'idle' && !isLocallyStopped(session)) {
      submitNextQueuedMessage(sessionId)
    }
  },

  deleteQueuedMessage: (sessionId, messageId) => {
    const removedQueuedOutbound = removeQueuedOutboundUserMessage(sessionId, messageId)
    set((state) => ({
      sessions: updateSessionIn(state.sessions, sessionId, (session) => ({
        messages: session.messages.filter(
          (message) => !(message.type === 'user_text' && message.id === messageId && message.queued),
        ),
      })),
    }))
    const session = get().sessions[sessionId]
    if (removedQueuedOutbound && session?.chatState === 'idle') {
      submitNextQueuedMessage(sessionId)
    }
  },

  respondToPermission: (sessionId, requestId, allowed, options) => {
    const session = get().sessions[sessionId]
    const pendingPermission = session && getPendingPermissions(session).find(request => request.requestId === requestId)
    const submittedAnswers = options?.updatedInput?.answers
    const answers = submittedAnswers && typeof submittedAnswers === 'object' && !Array.isArray(submittedAnswers)
      ? Object.entries(submittedAnswers).reduce<Record<string, string>>((current, [key, value]) => {
          if (typeof value === 'string' && value.trim()) current[key] = value
          return current
        }, {})
      : {}
    const answeredToolUseId = allowed
      && pendingPermission?.toolName === 'AskUserQuestion'
      && pendingPermission.toolUseId
      && Object.keys(answers).length > 0
      ? pendingPermission.toolUseId
      : null

    wsManager.send(sessionId, {
      type: 'permission_response',
      requestId,
      allowed,
      ...(options?.rule ? { rule: options.rule } : {}),
      ...(options?.updatedInput ? { updatedInput: options.updatedInput } : {}),
    })
    set((s) => ({
      sessions: updateSessionIn(s.sessions, sessionId, (session) => ({
        ...session,
        permissionResponse: { requestId, status: 'submitting' },
        chatState: 'permission_pending',
        ...(answeredToolUseId ? {
          answeredAskUserQuestions: {
            ...session.answeredAskUserQuestions,
            [answeredToolUseId]: { requestId, status: 'submitting', answers },
          },
        } : {}),
      })),
    }))
  },

  respondToComputerUsePermission: (sessionId, requestId, response) => {
    wsManager.send(sessionId, {
      type: 'computer_use_permission_response',
      requestId,
      response,
    })
    set((s) => ({
      sessions: updateSessionIn(s.sessions, sessionId, (session) => ({
        pendingComputerUsePermission: null,
        chatState: session.pendingPermission ? 'permission_pending' : response.userConsented === false ? 'idle' : 'tool_executing',
      })),
    }))
  },

  sendWorkflowTransition: (sessionId, command) => {
    const stateVersion = command.stateVersion
    if (typeof stateVersion !== 'number' || !Number.isInteger(stateVersion) || stateVersion < 0) {
      set((state) => ({
        sessions: updateSessionIn(state.sessions, sessionId, (session) => ({
          pendingWorkflowTransition: null,
          workflowTransitionError: '正在同步工作流最新状态，暂时无法提交阶段操作。请稍候后重试。',
          workflowTransitionErrorScope: null,
          workflowTransitionResetKey: (session.workflowTransitionResetKey ?? 0) + 1,
        })),
      }))
      void refreshWorkflowSessionAfterTransitionTimeout(sessionId)
      return
    }

    if (!transitionMatchesCurrentWorkflowSummary(sessionId, command)) {
      rejectStaleWorkflowTransitionBeforeSend(sessionId, command)
      return
    }

    const pendingTransition = get().sessions[sessionId]?.pendingWorkflowTransition
    if (
      pendingTransition
      && pendingTransition.phaseId === command.phaseId
      && pendingTransition.stateVersion === stateVersion
      && (
        (pendingTransition.action !== 'confirm' && pendingTransition.action !== 'reject')
        || pendingTransition.confirmationId === command.confirmationId
      )
    ) return
    if (pendingTransition) clearWorkflowTransitionTimeout(sessionId)

    const transition = {
      ...command,
      transitionId: createWorkflowTransitionId(command.phaseId, stateVersion, command.action, command.confirmationId),
      stateVersion,
    }
    set((state) => ({
      sessions: updateSessionIn(state.sessions, sessionId, () => ({
        pendingWorkflowTransition: transition,
        workflowTransitionError: null,
        workflowTransitionErrorScope: null,
      workflowTransitionSyncing: false,
      })),
    }))
    void wsManager.sendWorkflowTransition(sessionId, {
      type: 'workflow_transition',
      ...transition,
    }).then((result) => {
      if (result !== 'sent') {
        releaseUnavailableWorkflowTransition(sessionId, transition)
        return
      }

      const pending = get().sessions[sessionId]?.pendingWorkflowTransition
      if (pending?.transitionId === transition.transitionId) {
        scheduleWorkflowTransitionTimeout(sessionId, transition.transitionId)
      }
    }).catch(() => {
      releaseUnavailableWorkflowTransition(sessionId, transition)
    })
  },

  setSessionRuntime: (sessionId, selection, options) => {
    rememberRuntimeRollback(sessionId, options?.previousSelection ?? null)
    wsManager.send(sessionId, {
      type: 'set_runtime_config',
      ...selection,
      ...(options?.force ? { force: true } : {}),
    })
  },

  setSessionPermissionMode: (sessionId, mode) => {
    if (!get().sessions[sessionId]) return
    wsManager.send(sessionId, { type: 'set_permission_mode', mode })
  },

  stopGeneration: (sessionId) => {
    const beforeStop = get().sessions[sessionId]
    flushAuxiliaryDelta(sessionId)
    wsManager.send(sessionId, { type: 'stop_generation' })
    if (pendingDeltaBySession.has(sessionId)) {
      const text = consumePendingDelta(sessionId)
      set((s) => ({ sessions: updateSessionIn(s.sessions, sessionId, (sess) => ({ streamingText: sess.streamingText + text })) }))
    }
    set((s) => {
      const session = s.sessions[sessionId]
      if (!session) return s
      if (session.elapsedTimer) clearInterval(session.elapsedTimer)
      const restoreCandidate = getImmediateStopRestoreCandidate(sessionId, session)
      return {
        sessions: {
          ...s.sessions,
          [sessionId]: {
            ...session,
            messages: restoreCandidate
              ? session.messages.slice(0, -1)
              : session.messages,
            chatState: 'idle',
            pendingPermission: null,
            pendingPermissions: [],
            pendingComputerUsePermission: null,
            streamingText: restoreCandidate ? '' : session.streamingText,
            streamingToolInput: '',
            activeToolUseId: null,
            activeToolName: null,
            activeThinkingId: null,
            statusVerb: '', modelRequest: null,
            elapsedTimer: null,
            localStopNonce: Date.now(),
            undoableSubmittedMessage: null,
            composerPrefill: restoreCandidate
              ? {
                  text: restoreCandidate.content,
                  attachments: restoreCandidate.attachments,
                  nonce: Date.now(),
                }
              : null,
          },
        },
      }
    })
    useTabStore.getState().updateTabStatus(sessionId, 'idle')
    reconcileLifecycle(sessionId, 'stopped', beforeStop)
  },

  loadHistory: async (sessionId) => {
    const requestedMessages = get().sessions[sessionId]?.messages ?? []
    try {
      const {
        uiMessages,
        activeGoal,
        restoredNotifications,
        restoredBackgroundTasks,
        lastTodos,
        hasMessagesAfterTaskCompletion,
      } = await fetchAndMapSessionHistory(sessionId)
      set((state) => {
        const session = state.sessions[sessionId]
        if (!session) return state
        if (session.messages.length > 0) {
          return { sessions: updateSessionIn(state.sessions, sessionId, (s) => ({
            activeGoal: activeGoal ?? s.activeGoal ?? null,
            agentTaskNotifications: { ...s.agentTaskNotifications, ...restoredNotifications },
            backgroundAgentTasks: mergeBackgroundAgentTaskRecords(
              s.backgroundAgentTasks ?? {},
              restoredBackgroundTasks,
            ),
            messages: mergeRestoredAnsweredAskUserQuestions(
              mergeRestoredNestedToolActivities(
                mergeRestoredTerminalGoalEvents(
                  mergeRestoredConversationMessages(mergeBackgroundTaskMessages(s.messages, restoredBackgroundTasks), uiMessages, requestedMessages),
                  uiMessages,
                ),
                uiMessages,
              ),
              uiMessages,
            ),
          })) }
        }
        return { sessions: updateSessionIn(state.sessions, sessionId, (s) => ({
          messages: mergeBackgroundTaskMessages(uiMessages, restoredBackgroundTasks),
          activeGoal,
          agentTaskNotifications: { ...s.agentTaskNotifications, ...restoredNotifications },
          backgroundAgentTasks: mergeBackgroundAgentTaskRecords(
            s.backgroundAgentTasks ?? {},
            restoredBackgroundTasks,
          ),
        })) }
      })
      if (lastTodos && lastTodos.length > 0) {
        const taskStore = useCLITaskStore.getState()
        if (taskStore.sessionId === sessionId && taskStore.tasks.length === 0) taskStore.setTasksFromTodos(lastTodos, sessionId)
      } else {
        useCLITaskStore.getState().setTasksFromTodos([], sessionId)
      }
      if (hasMessagesAfterTaskCompletion) {
        useCLITaskStore.getState().markCompletedAndDismissed(sessionId)
      }
    } catch {
      // Session may not have messages yet
    }
  },

  reloadHistory: async (sessionId) => {
    try {
      const {
        uiMessages,
        activeGoal,
        restoredNotifications,
        restoredBackgroundTasks,
        lastTodos,
        hasMessagesAfterTaskCompletion,
      } = await fetchAndMapSessionHistory(sessionId)

      set((state) => {
        const session = state.sessions[sessionId]
        if (!session) return state
        if (session.elapsedTimer) clearInterval(session.elapsedTimer)
        return {
          sessions: updateSessionIn(state.sessions, sessionId, () => ({
            messages: mergeBackgroundTaskMessages(uiMessages, restoredBackgroundTasks),
            activeGoal,
            agentTaskNotifications: restoredNotifications,
            backgroundAgentTasks: restoredBackgroundTasks,
            chatState: 'idle',
            activeThinkingId: null,
            activeToolUseId: null,
            activeToolName: null,
            streamingText: '',
            streamingToolInput: '',
            pendingPermission: null,
            pendingPermissions: [],
            pendingComputerUsePermission: null,
            elapsedTimer: null,
            statusVerb: '', modelRequest: null,
          })),
        }
      })

      if (lastTodos && lastTodos.length > 0) {
        useCLITaskStore.getState().setTasksFromTodos(lastTodos, sessionId)
      } else {
        useCLITaskStore.getState().setTasksFromTodos([], sessionId)
      }
      if (hasMessagesAfterTaskCompletion) {
        useCLITaskStore.getState().markCompletedAndDismissed(sessionId)
      }
    } catch {
      // Session may not have messages yet
    }
  },

  settleSessionIdle,

  queueComposerPrefill: (sessionId, prefill) => {
    set((state) => ({
      sessions: updateSessionIn(state.sessions, sessionId, () => ({
        composerPrefill: {
          text: prefill.text,
          attachments: prefill.attachments,
          nonce: Date.now(),
        },
      })),
    }))
  },

  setComposerDraft: (sessionId, draft) => {
    set((state) => {
      const session = state.sessions[sessionId] ?? createDefaultSessionState()
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...session,
            composerDraft: draft,
          },
        },
      }
    })
  },

  clearComposerDraft: (sessionId) => {
    set((state) => ({
      sessions: updateSessionIn(state.sessions, sessionId, () => ({
        composerDraft: null,
      })),
    }))
  },

  clearMessages: (sessionId) => {
    clearPendingDelta(sessionId)
    historyResyncNeeded.delete(sessionId)
    clearPendingTaskToolUseIds(sessionId)
    clearPendingToolParentUseIds(sessionId)
    clearQueuedOutboundUserMessages(sessionId)
    set((s) => ({ sessions: updateSessionIn(s.sessions, sessionId, () => ({ messages: [], activeGoal: null, streamingText: '', chatState: 'idle', ...pendingPermissionsPatch([]), pendingComputerUsePermission: null, localStopNonce: null, undoableSubmittedMessage: null })) }))
    reconcileLifecycle(sessionId, 'reset')
  },

  handleServerMessage: (sessionId, msg) => {
    const beforeMessage = get().sessions[sessionId]
    const update = (updater: (session: PerSessionState) => Partial<PerSessionState>) => {
      set((s) => ({ sessions: updateSessionIn(s.sessions, sessionId, (session) => {
        const patch = updater(session)
        // Real output and terminal events finish the observed request wait.
        if (['content_start', 'content_delta', 'thinking', 'tool_result', 'permission_request', 'computer_use_permission_request', 'message_complete', 'error', 'stopped'].includes(msg.type)) {
          patch.modelRequest = null
        }
        const next = { ...session, ...patch }
        // Stream/status events from other tools must not mask a real user wait.
        return next.pendingPermission || next.pendingComputerUsePermission
          ? { ...patch, chatState: 'permission_pending' }
          : patch
      }) }))
    }

    const auxiliaryKind = msg.type === 'thinking' ? 'thinking'
      : msg.type === 'content_delta' && msg.toolInput !== undefined && msg.text === undefined ? 'toolInput' : null
    if (auxiliaryDeltaBySession.get(sessionId)?.kind !== auxiliaryKind) flushAuxiliaryDelta(sessionId)

    switch (msg.type) {
      case 'connected':
        // The server follows connected with the authoritative pending-request replay.
        // Discard only transient old requests, never answers or transcript content.
        update(() => ({ ...pendingPermissionsPatch([]), pendingComputerUsePermission: null }))
        break

      case 'status':
        if (isLocallyStopped(get().sessions[sessionId]) && msg.state !== 'idle') {
          useTabStore.getState().updateTabStatus(sessionId, 'idle')
          break
        }
        if (['thinking', 'streaming', 'tool_executing'].includes(msg.state)) ensureRuntimeElapsedClock(sessionId)
        update((session) => {
          const afterDelta = appendLiveStreamText(sessionId, session, consumePendingDelta(sessionId), Date.now())
          const settled = msg.state === 'idle'
            ? flushLiveStreamText(sessionId, afterDelta)
            : afterDelta
          const pendingText = settled.streamingText
          const hasPendingStreamText =
            session.chatState === 'streaming' && pendingText.trim().length > 0
          // Background task progress can arrive while the assistant is still
          // streaming one markdown reply. Keep that turn intact so we do not
          // split formatting markers (for example backticks/strong markers)
          // across separate bubbles.
          const preserveStreamingTurn = hasPendingStreamText && msg.state !== 'idle'
          const shouldFlush = hasPendingStreamText && msg.state === 'idle'
          return {
            chatState: preserveStreamingTurn ? 'streaming' : msg.state,
            modelRequest: msg.state === 'thinking' ? msg.modelRequest ?? null : null,
            statusVerb: msg.state === 'idle'
              ? ''
              : msg.verb && msg.verb !== 'Thinking'
                ? msg.verb
                : '',
            ...(msg.tokens ? { tokenUsage: { ...session.tokenUsage, output_tokens: msg.tokens } } : {}),
            ...(msg.state === 'idle' || msg.modelRequest ? { activeThinkingId: null } : {}),
            ...(shouldFlush ? {
              messages: appendAssistantTextMessage(settled.messages, pendingText, Date.now()),
              streamingText: '',
            } : {
              ...(settled.messages !== session.messages ? { messages: settled.messages } : {}),
              ...(pendingText !== session.streamingText ? { streamingText: pendingText } : {}),
            }),
          }
        })
        const effectiveState = get().sessions[sessionId]?.chatState ?? msg.state
        if (effectiveState === 'idle') clearLiveTextClassifier(sessionId)
        if (effectiveState === 'idle') {
          clearRuntimeRollback(sessionId)
          const session = get().sessions[sessionId]
          if (session?.elapsedTimer) {
            clearInterval(session.elapsedTimer)
            update(() => ({ elapsedTimer: null, localStopNonce: null, undoableSubmittedMessage: null }))
          } else {
            update(() => ({ localStopNonce: null, undoableSubmittedMessage: null }))
          }
        }
        // Sync tab status
        useTabStore.getState().updateTabStatus(sessionId, effectiveState === 'idle' ? 'idle' : 'running')
        if (msg.state === 'idle') reconcileLifecycle(sessionId, 'settled', beforeMessage)
        if (effectiveState === 'idle') {
          submitNextQueuedMessage(sessionId)
          void restoreDisconnectedHistory(sessionId)
        }
        break

      case 'content_start': {
        if (isLocallyStopped(get().sessions[sessionId])) break
        const session = get().sessions[sessionId]
        if (!session) break
        ensureRuntimeElapsedClock(sessionId)
        const afterDelta = appendLiveStreamText(sessionId, session, consumePendingDelta(sessionId), Date.now())
        const settled = msg.blockType === 'text'
          ? afterDelta
          : flushLiveStreamText(sessionId, afterDelta)
        if (msg.blockType !== 'text' && settled.streamingText.trim()) {
          update(() => ({
            messages: appendAssistantTextMessage(settled.messages, settled.streamingText, Date.now()),
            streamingText: '',
          }))
        } else if (settled.messages !== session.messages || settled.streamingText !== session.streamingText) {
          update(() => settled)
        }
        if (msg.blockType !== 'text') clearLiveTextClassifier(sessionId)
        if (msg.blockType === 'text') {
          update((s) => ({
            ...(settled.streamingText !== s.streamingText ? { streamingText: settled.streamingText } : {}),
            ...(settled.messages !== s.messages ? { messages: settled.messages } : {}),
            chatState: 'streaming',
            activeThinkingId: null,
            undoableSubmittedMessage: null,
          }))
        } else if (msg.blockType === 'tool_use') {
          rememberPendingToolParentUseId(sessionId, msg.toolUseId, msg.parentToolUseId)
          update(() => ({
            activeToolUseId: msg.toolUseId ?? null,
            activeToolName: msg.toolName ?? null,
            streamingToolInput: '',
            chatState: 'tool_executing',
            activeThinkingId: null,
            undoableSubmittedMessage: null,
          }))
        }
        break
      }

      case 'content_delta':
        if (isLocallyStopped(get().sessions[sessionId])) break
        if (msg.text !== undefined) {
          if (!get().sessions[sessionId]) break
          if (get().sessions[sessionId]?.undoableSubmittedMessage) update(() => ({ undoableSubmittedMessage: null }))
          appendPendingDelta(sessionId, msg.text)
          if (!flushTimerBySession.has(sessionId)) {
            const timer = setTimeout(() => {
              const text = pendingDeltaBySession.get(sessionId) ?? ''
              pendingDeltaBySession.delete(sessionId)
              flushTimerBySession.delete(sessionId)
              update((s) => appendLiveStreamText(sessionId, s, text, Date.now()))
            }, 50)
            flushTimerBySession.set(sessionId, timer)
          }
        }
        if (msg.toolInput !== undefined && get().sessions[sessionId]) {
          queueAuxiliaryDelta(sessionId, 'toolInput', msg.toolInput, (text) => {
            if (!isLocallyStopped(get().sessions[sessionId])) update((s) => ({ streamingToolInput: s.streamingToolInput + text }))
          })
        }
        break

      case 'thinking':
        if (isLocallyStopped(get().sessions[sessionId])) break
        if (!get().sessions[sessionId]) break
        ensureRuntimeElapsedClock(sessionId)
        queueAuxiliaryDelta(sessionId, 'thinking', msg.text, (text) => {
          if (isLocallyStopped(get().sessions[sessionId])) return
          update((s) => {
            const afterDelta = appendLiveStreamText(sessionId, s, consumePendingDelta(sessionId), Date.now())
            const settled = flushLiveStreamText(sessionId, afterDelta)
            const base = settled.streamingText.trim()
              ? appendAssistantTextMessage(settled.messages, settled.streamingText, Date.now())
              : settled.messages
            const last = base[base.length - 1]
            if (last && last.type === 'thinking') {
              const updated = [...base]
              updated[updated.length - 1] = { ...last, content: last.content + text }
              return { messages: updated, chatState: 'thinking', activeThinkingId: last.id, streamingText: '' }
            }
            const id = nextId()
            return {
              messages: [...base, { id, type: 'thinking', content: text, timestamp: Date.now() }],
              chatState: 'thinking',
              activeThinkingId: id,
              streamingText: '',
              undoableSubmittedMessage: null,
            }
          })
          clearLiveTextClassifier(sessionId)
        })
        break

      case 'tool_use_complete': {
        if (isLocallyStopped(get().sessions[sessionId])) break
        const session = get().sessions[sessionId]
        const toolName = msg.toolName || session?.activeToolName || 'unknown'
        const toolUseId = msg.toolUseId || session?.activeToolUseId || ''
        const parentToolUseId = msg.parentToolUseId ?? getPendingToolParentUseId(sessionId, toolUseId)
        rememberPendingToolParentUseId(sessionId, toolUseId, parentToolUseId)
        update((s) => {
          const isReplayedAskUserQuestion = toolName === 'AskUserQuestion'
            && !parentToolUseId
            && toolUseId.length > 0
          const alreadyVisible = isReplayedAskUserQuestion && s.messages.some((message) => (
            message.type === 'tool_use'
            && !message.parentToolUseId
            && message.toolName === 'AskUserQuestion'
            && message.toolUseId === toolUseId
          ))
          return {
            messages: alreadyVisible
              ? s.messages
              : [...s.messages, {
                  id: nextId(), type: 'tool_use', toolName,
                  toolUseId,
                  input: msg.input, timestamp: Date.now(), parentToolUseId,
                }],
            activeToolUseId: null, activeToolName: null, activeThinkingId: null, streamingToolInput: '',
            undoableSubmittedMessage: null,
          }
        })
        if (toolName === 'TodoWrite' && Array.isArray((msg.input as any)?.todos)) {
          useCLITaskStore.getState().setTasksFromTodos((msg.input as any).todos, sessionId)
        } else if (TASK_TOOL_NAMES.has(toolName)) {
          const useId = msg.toolUseId || session?.activeToolUseId
          if (useId) addPendingTaskToolUseId(sessionId, useId)
        }
        break
      }

      case 'tool_result': {
        if (isLocallyStopped(get().sessions[sessionId])) break
        const sessionBeforeResult = get().sessions[sessionId]
        const completedToolUse = [...(sessionBeforeResult?.messages ?? [])]
          .reverse()
          .find((message): message is Extract<UIMessage, { type: 'tool_use' }> =>
            message.type === 'tool_use' && message.toolUseId === msg.toolUseId)
        const shouldReconcileNestedAgentActivity = completedToolUse?.toolName === 'Agent'
        const pendingParentToolUseId = consumePendingToolParentUseId(sessionId, msg.toolUseId)
        const parentToolUseId = msg.parentToolUseId ?? pendingParentToolUseId
        update((s) => ({
          ...pendingPermissionsPatch(getPendingPermissions(s).filter(request => request.toolUseId !== msg.toolUseId)),
          messages: [...s.messages, {
            id: nextId(), type: 'tool_result', toolUseId: msg.toolUseId,
            content: msg.content, isError: msg.isError, timestamp: Date.now(), parentToolUseId,
          }],
          chatState: 'thinking', activeThinkingId: null, undoableSubmittedMessage: null,
        }))
        if (consumePendingTaskToolUseId(sessionId, msg.toolUseId)) {
          useCLITaskStore.getState().refreshTasks(sessionId)
        }
        if (shouldReconcileNestedAgentActivity) {
          setTimeout(() => {
            if (get().sessions[sessionId]) void get().loadHistory(sessionId)
          }, 125)
        }
        break
      }

      case 'permission_response_ack': {
        update((session) => {
          const requests = getPendingPermissions(session)
          const pendingRequest = requests.find(request => request.requestId === msg.requestId)
          const pendingMatches = Boolean(pendingRequest)
          const acknowledgedAnswerEntry = Object.entries(session.answeredAskUserQuestions ?? {})
            .find(([, answer]) => answer.requestId === msg.requestId)
          const permissionResponse = {
            requestId: msg.requestId,
            ...(pendingRequest?.toolUseId
              ? { toolUseId: pendingRequest.toolUseId }
              : {}),
            ...(acknowledgedAnswerEntry ? { toolUseId: acknowledgedAnswerEntry[0] } : {}),
            status: msg.status,
            ...(msg.message ? { message: msg.message } : {}),
          } as const
          const answeredAskUserQuestions = acknowledgedAnswerEntry
            ? (() => {
                const [toolUseId, answer] = acknowledgedAnswerEntry
                if (msg.status === 'accepted') {
                  return {
                    ...session.answeredAskUserQuestions,
                    [toolUseId]: { ...answer, status: 'accepted' as const },
                  }
                }
                const next = { ...session.answeredAskUserQuestions }
                delete next[toolUseId]
                return next
              })()
            : undefined
          if (msg.status === 'rejected') {
            return {
              permissionResponse,
              chatState: pendingMatches ? 'permission_pending' : session.chatState,
              ...(answeredAskUserQuestions ? { answeredAskUserQuestions } : {}),
            }
          }
          return {
            permissionResponse,
            ...pendingPermissionsPatch(requests.filter(request => request.requestId !== msg.requestId)),
            chatState: pendingMatches || acknowledgedAnswerEntry
              ? msg.status === 'accepted' ? 'tool_executing' : 'idle'
              : session.chatState,
            ...(answeredAskUserQuestions ? { answeredAskUserQuestions } : {}),
          }
        })
        break
      }

      case 'permission_request': {
        if (isLocallyStopped(get().sessions[sessionId])) break
        const current = get().sessions[sessionId]
        // Replayed/late frames must not revive an acknowledged or completed call.
        if (current && (
          (current.permissionResponse?.requestId === msg.requestId
            && ['accepted', 'stale'].includes(current.permissionResponse.status))
          || (msg.toolUseId && current.answeredAskUserQuestions?.[msg.toolUseId]?.status === 'accepted')
          || (msg.toolUseId && current.messages.some(message => message.type === 'tool_result' && message.toolUseId === msg.toolUseId))
        )) break
        const input = msg.input && typeof msg.input === 'object' && !Array.isArray(msg.input)
          ? msg.input as Record<string, unknown>
          : null
        const isExpertBrowserVerification = msg.toolName === 'Playwright'
          && input?.kind === 'expert-playwright-verification'
        if (isExpertBrowserVerification && current && getPendingPermissions(current).some(item => item.requestId === msg.requestId)) break
        update((s) => ({
          ...enqueuePendingPermission(s, {
            requestId: msg.requestId,
            toolName: msg.toolName,
            toolUseId: msg.toolUseId,
            input: msg.input,
            description: msg.description,
          }),
          chatState: 'permission_pending',
          activeThinkingId: null,
          undoableSubmittedMessage: null,
          messages: (() => {
            if (msg.toolName === 'AskUserQuestion' && msg.toolUseId) {
              const hasQuestionCard = s.messages.some((message) => (
                message.type === 'tool_use'
                && !message.parentToolUseId
                && message.toolName === 'AskUserQuestion'
                && message.toolUseId === msg.toolUseId
              ))
              // Permission replay is the durable part of a workflow question.
              // If its earlier tool_use_complete was missed during reconnect,
              // rebuild the exact card from this authoritative request.
              return hasQuestionCard
                ? s.messages
                : [...s.messages, {
                    id: nextId(),
                    type: 'tool_use',
                    toolName: 'AskUserQuestion',
                    toolUseId: msg.toolUseId,
                    input: msg.input,
                    timestamp: Date.now(),
                  }]
            }
            if (isExpertBrowserVerification || s.messages.some(message => message.type === 'permission_request' && message.requestId === msg.requestId)) return s.messages
            return [...s.messages, {
              id: nextId(),
              type: 'permission_request',
              requestId: msg.requestId,
              toolName: msg.toolName,
              toolUseId: msg.toolUseId,
              input: msg.input,
              description: msg.description,
              timestamp: Date.now(),
            }]
          })(),
        }))
        break
      }

      case 'computer_use_permission_request':
        if (isLocallyStopped(get().sessions[sessionId])) break
        update(() => ({
          pendingComputerUsePermission: {
            requestId: msg.requestId,
            request: msg.request,
          },
          chatState: 'permission_pending',
          activeThinkingId: null,
          undoableSubmittedMessage: null,
        }))
        break

      case 'message_complete': {
        const session = get().sessions[sessionId]
        if (!session) break
        const afterDelta = appendLiveStreamText(sessionId, session, consumePendingDelta(sessionId), Date.now())
        const settled = flushLiveStreamText(sessionId, afterDelta)
        clearLiveTextClassifier(sessionId)
        update(() => ({
          messages: settled.streamingText.trim()
            ? appendAssistantTextMessage(settled.messages, settled.streamingText, Date.now())
            : settled.messages,
          streamingText: '',
        }))
        if (session.elapsedTimer) clearInterval(session.elapsedTimer)
        update(() => ({
          tokenUsage: msg.usage,
          chatState: 'idle',
          activeThinkingId: null,
          elapsedTimer: null,
          localStopNonce: null,
          undoableSubmittedMessage: null,
        }))
        useTabStore.getState().updateTabStatus(sessionId, 'idle')
        reconcileLifecycle(sessionId, 'settled', beforeMessage)
        submitNextQueuedMessage(sessionId)
        void restoreDisconnectedHistory(sessionId)
        break
      }

      case 'error':
        if (isLegacyStrictVisualProtocolError(msg.code)) {
          update((s) => {
            const pendingText = `${s.streamingText}${consumePendingDelta(sessionId)}`
            const messages = pendingText.trim()
              ? appendAssistantTextMessage(s.messages, pendingText, Date.now())
              : s.messages
            return {
              messages: [...messages, {
                id: nextId(),
                type: 'system',
                content: legacyStrictVisualProtocolNotice(msg.code!),
                timestamp: Date.now(),
              }],
              chatState: 'idle',
              activeThinkingId: null,
              streamingText: '',
              pendingPermission: null,
              pendingPermissions: [],
              pendingComputerUsePermission: null,
              localStopNonce: null,
              undoableSubmittedMessage: null,
            }
          })
          useTabStore.getState().updateTabStatus(sessionId, 'idle')
          break
        }
        if (msg.code === 'CLI_RESTART_FAILED') {
          restoreRuntimeSelectionAfterFailure(sessionId)
        }
        const pendingWorkflowTransition = get().sessions[sessionId]?.pendingWorkflowTransition
        if (isWorkflowTransitionError(msg.code) && pendingWorkflowTransition) {
          clearWorkflowTransitionTimeout(sessionId)
          update((session) => ({
            pendingWorkflowTransition: null,
            workflowTransitionError: msg.code === 'WORKFLOW_STATE_STALE'
              ? '工作流状态已更新，正在同步最新阶段信息。'
              : `阶段操作未完成：${msg.message}`,
            workflowTransitionErrorScope: {
              phaseId: pendingWorkflowTransition.phaseId,
              ...(typeof pendingWorkflowTransition.stateVersion === 'number'
                ? { stateVersion: pendingWorkflowTransition.stateVersion }
                : {}),
              ...(pendingWorkflowTransition.confirmationId ? { confirmationId: pendingWorkflowTransition.confirmationId } : {}),
            },
            workflowTransitionSyncing: msg.code === 'WORKFLOW_STATE_STALE',
            workflowTransitionResetKey: (session.workflowTransitionResetKey ?? 0) + 1,
          }))

          if (msg.code === 'WORKFLOW_STATE_STALE') {
            void refreshWorkflowSessionAfterTransitionTimeout(sessionId)
          }
        }
        update((s) => {
          const pendingText = `${s.streamingText}${consumePendingDelta(sessionId)}`
          let newMessages = s.messages
          if (pendingText.trim()) {
            newMessages = appendAssistantTextMessage(newMessages, pendingText, Date.now())
          }
          newMessages = [...newMessages, { id: nextId(), type: 'error', message: msg.message, code: msg.code, timestamp: Date.now() }]
          return {
            messages: newMessages,
            chatState: 'idle',
            activeThinkingId: null,
            streamingText: '',
            pendingPermission: null,
            pendingPermissions: [],
            pendingComputerUsePermission: null,
            localStopNonce: null,
            undoableSubmittedMessage: null,
          }
        })
        useTabStore.getState().updateTabStatus(sessionId, 'error')
        {
          const session = get().sessions[sessionId]
          if (session?.elapsedTimer) {
            clearInterval(session.elapsedTimer)
            update(() => ({ elapsedTimer: null }))
          }
        }
        break

      case 'team_created':
        useTeamStore.getState().handleTeamCreated(msg.teamName)
        break
      case 'team_update':
        useTeamStore.getState().handleTeamUpdate(msg.teamName, msg.members)
        break
      case 'team_deleted':
        useTeamStore.getState().handleTeamDeleted(msg.teamName)
        break
      case 'task_update':
        break
      case 'session_title_updated':
        useSessionStore.getState().updateSessionTitle(msg.sessionId, msg.title)
        useTabStore.getState().updateTabTitle(msg.sessionId, msg.title)
        break
      case 'system_notification':
        if (msg.subtype === 'session_state') {
          const snapshot = msg.data as { state?: ChatState; reconnected?: boolean }
          if (snapshot.reconnected) historyResyncNeeded.add(sessionId)
          if (snapshot.state && ['idle', 'thinking', 'tool_executing', 'streaming', 'permission_pending'].includes(snapshot.state)) {
            get().handleServerMessage(sessionId, { type: 'status', state: snapshot.state })
          }
          break
        }
        if (msg.subtype === 'expert_browser_activity') {
          const activity = normalizeExpertBrowserResearchActivity(msg.data)
          if (activity) update(() => ({ expertBrowserActivity: activity }))
        }
        if (msg.subtype === 'expert_browser_activity_cleared') {
          update(() => ({ expertBrowserActivity: null }))
        }
        if (msg.subtype === 'workflow_state' && isWorkflowSummary(msg.data)) {
          const workflow = msg.data
          const pendingTransition = get().sessions[sessionId]?.pendingWorkflowTransition
          const resolvesPendingTransition = !pendingTransition || (
            typeof workflow.stateVersion === 'number'
            && (
              workflow.stateVersion !== pendingTransition.stateVersion
              || (
                (pendingTransition.action === 'confirm' || pendingTransition.action === 'reject')
                && workflow.pendingConfirmationId !== pendingTransition.confirmationId
              )
            )
          )
          if (resolvesPendingTransition) clearWorkflowTransitionTimeout(sessionId)
          useSessionStore.setState((state) => ({
            sessions: state.sessions.map((item) =>
              item.id === sessionId
                ? { ...item, workflow, modifiedAt: new Date().toISOString() }
                : item,
            ),
          }))
          if (resolvesPendingTransition) {
            update((session) => ({
              pendingWorkflowTransition: null,
              workflowTransitionError: null,
              workflowTransitionErrorScope: null,
              workflowTransitionSyncing: false,
              workflowTransitionResetKey: (session.workflowTransitionResetKey ?? 0) + 1,
            }))
          }
          const session = get().sessions[sessionId]
          if (
            session &&
            session.chatState !== 'idle' &&
            isTerminalWorkflowSummary(workflow) &&
            canSettleChatFromTerminalWorkflow(sessionId, session)
          ) {
            settleSessionIdle(sessionId)
          }
        }
        if (msg.subtype === 'slash_commands' && Array.isArray(msg.data)) {
          const incomingCommands = normalizeSlashCommandList(msg.data)
          update((session) => ({
            slashCommands: mergeSlashCommandUpdates(session.slashCommands, incomingCommands),
          }))
          void sessionsApi.getSlashCommands(sessionId)
            .then(({ commands }) => {
              if (!get().sessions[sessionId]) return
              set((s) => ({
                sessions: updateSessionIn(s.sessions, sessionId, () => ({
                  slashCommands: normalizeSlashCommandList(commands),
                })),
              }))
            })
            .catch(() => {
              // Keep the last known local + CLI union when the authoritative refresh is unavailable.
            })
        }
        if (msg.subtype === 'session_cleared') {
          const session = get().sessions[sessionId]
          if (session?.elapsedTimer) clearInterval(session.elapsedTimer)
          update(() => ({
            messages: [],
            streamingText: '',
            streamingToolInput: '',
            activeToolUseId: null,
            activeToolName: null,
            activeThinkingId: null,
            pendingPermission: null,
            pendingPermissions: [],
            pendingComputerUsePermission: null,
            chatState: 'idle',
            elapsedTimer: null,
            elapsedSeconds: 0,
            statusVerb: '', modelRequest: null,
            tokenUsage: { input_tokens: 0, output_tokens: 0 },
            slashCommands: [],
            activeGoal: null,
            expertBrowserActivity: null,
            backgroundAgentTasks: {},
            agentTaskNotifications: {},
          }))
          clearPendingDelta(sessionId)
          clearPendingTaskToolUseIds(sessionId)
          clearPendingToolParentUseIds(sessionId)
          clearQueuedOutboundUserMessages(sessionId)
          useCLITaskStore.getState().clearTasks(sessionId)
          useSessionStore.getState().updateSessionTitle(sessionId, 'New Session')
          useTabStore.getState().updateTabTitle(sessionId, 'New Session')
          useTabStore.getState().updateTabStatus(sessionId, 'idle')
        }
        if (
          msg.subtype === 'compact_boundary'
          || msg.subtype === 'workflow_welcome'
          || msg.subtype === 'strict_visual_incomplete'
        ) {
          update((session) => ({
            messages: [
              ...session.messages,
              {
                id: nextId(),
                type: 'system',
                content: typeof msg.message === 'string' && msg.message.trim()
                  ? msg.message
                  : msg.subtype === 'workflow_welcome'
                    ? 'Workflow is ready. Tell me what you want to do to start the first phase.'
                    : msg.subtype === 'strict_visual_incomplete'
                      ? 'Visual review remains incomplete.'
                      : '上下文已整理',
                timestamp: Date.now(),
              },
            ],
          }))
        }
        if (msg.subtype === 'memory_saved') {
          const files = normalizeMemoryEventFiles(msg.data)
          if (files.length > 0) {
            update((session) => ({
              messages: [
                ...session.messages,
                {
                  id: nextId(),
                  type: 'memory_event',
                  event: 'saved',
                  files,
                  message: msg.message,
                  teamCount: normalizeMemoryTeamCount(msg.data),
                  timestamp: Date.now(),
                },
              ],
            }))
          }
        }
        if (msg.subtype === 'goal_event') {
          const goalEvent = normalizeGoalEventData(msg.data, msg.message)
          if (goalEvent) {
            update((session) => ({
              activeGoal: applyGoalEventToActiveGoal(session.activeGoal ?? null, goalEvent, Date.now()),
              messages: [
                ...session.messages,
                {
                  id: nextId(),
                  type: 'goal_event',
                  ...goalEvent,
                  timestamp: Date.now(),
                },
              ],
            }))
          }
        }
        if ((msg.subtype === 'task_started' || msg.subtype === 'task_progress') && msg.data && typeof msg.data === 'object') {
          const taskEvent = normalizeBackgroundAgentTaskEvent(msg.data, msg.subtype)
          if (taskEvent) {
            const now = Date.now()
            update((session) => {
              const backgroundAgentTasks = upsertBackgroundAgentTask(
                session.backgroundAgentTasks ?? {},
                taskEvent,
                now,
                msg.subtype === 'task_started',
              )
              const task = backgroundAgentTasks[taskEvent.taskId]
              return {
                backgroundAgentTasks,
                ...(task ? { messages: upsertBackgroundTaskMessage(session.messages, task, now) } : {}),
              }
            })
          }
        }
        if (msg.subtype === 'task_notification' && msg.data && typeof msg.data === 'object') {
          const data = msg.data as Record<string, unknown>
          const taskEvent = normalizeBackgroundAgentTaskEvent(data, 'task_notification')
          const toolUseId =
            typeof data.tool_use_id === 'string' && data.tool_use_id.trim()
              ? data.tool_use_id
              : null
          const taskResult = readNonEmptyString(data, 'result')
          const taskStatus = data.status
          if (taskEvent) {
            const now = Date.now()
            update((session) => {
              const backgroundAgentTasks = upsertBackgroundAgentTask(
                session.backgroundAgentTasks ?? {},
                taskEvent,
                now,
              )
              const task = backgroundAgentTasks[taskEvent.taskId]
              return {
                backgroundAgentTasks,
                ...(task ? { messages: upsertBackgroundTaskMessage(session.messages, task, now) } : {}),
                agentTaskNotifications: {
                  ...session.agentTaskNotifications,
                  ...(toolUseId &&
                  (taskStatus === 'completed' ||
                    taskStatus === 'failed' ||
                    taskStatus === 'stopped')
                    ? {
                        [toolUseId]: {
                          taskId: taskEvent.taskId,
                          toolUseId,
                          status: taskStatus,
                          summary: taskEvent.summary,
                          result: taskResult,
                          outputFile: taskEvent.outputFile,
                          usage: taskEvent.usage,
                          worktreePath: taskEvent.worktreePath,
                          worktreeBranch: taskEvent.worktreeBranch,
                        },
                      }
                    : {}),
                },
              }
            })
          }
        }
        break
      case 'pong':
        break
    }
    if (!isLocallyStopped(beforeMessage)) {
      if (msg.type === 'permission_request' || msg.type === 'computer_use_permission_request') {
        reconcileLifecycle(sessionId, 'wait', beforeMessage)
      } else if (msg.type === 'system_notification' && msg.subtype === 'expert_execution_settled') {
        reconcileLifecycle(sessionId, 'settled', beforeMessage, true)
      } else if (msg.type === 'system_notification' && msg.subtype === 'workflow_state' && isWorkflowSummary(msg.data)) {
        reconcileLifecycle(sessionId, 'workflow', beforeMessage)
      } else if (msg.type === 'system_notification' && msg.subtype === 'session_cleared') {
        reconcileLifecycle(sessionId, 'reset', beforeMessage)
      } else if (msg.type === 'error' && !isLegacyStrictVisualProtocolError(msg.code)
        && !(isWorkflowTransitionError(msg.code) && beforeMessage?.pendingWorkflowTransition)) {
        reconcileLifecycle(sessionId, 'failed', beforeMessage)
      } else if ((msg.type === 'status' && msg.state !== 'idle') || msg.type === 'content_start'
        || (msg.type === 'thinking' && beforeMessage?.lifecycle?.status !== 'running')
        || msg.type === 'tool_result' || msg.type === 'permission_response_ack') {
        reconcileLifecycle(sessionId, 'progress', beforeMessage)
      }
    }
  },
  }
})

useChatStore.subscribe((state) => {
  for (const sessionId of queuedOutboundUserMessagesBySession.keys()) {
    if (!state.sessions[sessionId]) {
      clearQueuedOutboundUserMessages(sessionId)
    }
  }
})

function updateOptimisticSessionTitle(sessionId: string, content: string): void {
  const title = deriveSessionTitle(content)
  if (!title) return

  const session = useSessionStore.getState().sessions.find((item) => item.id === sessionId)
  if (!session || session.messageCount > 0 || !isPlaceholderSessionTitle(session.title)) return

  useSessionStore.getState().updateSessionTitle(sessionId, title)
  useTabStore.getState().updateTabTitle(sessionId, title)
}

// ─── History mapping helpers (unchanged from original) ─────────

type AssistantHistoryBlock = { type: string; text?: string; thinking?: string; name?: string; id?: string; input?: unknown }
type UserHistoryBlock = { type: string; text?: string; tool_use_id?: string; content?: unknown; is_error?: boolean; source?: { data?: string }; mimeType?: string; media_type?: string; name?: string }

const TASK_NOTIFICATION_RE = /^<task-notification>\s*[\s\S]*<\/task-notification>$/i
const GOAL_EVENT_ACTIONS = new Set<GoalEventAction>([
  'created',
  'replaced',
  'status',
  'paused',
  'resumed',
  'completed',
  'cleared',
  'message',
])

/**
 * Check if text is a teammate-message (internal agent-to-agent communication).
 * Uses full open+close tag match to avoid false positives on user text
 * that merely mentions the tag name (e.g., pasting code or discussing the protocol).
 */
function isTeammateMessage(text: string): boolean {
  return text.includes('<teammate-message') && text.includes('</teammate-message>')
}

function extractHistoryTextBlocks(content: unknown): string[] {
  if (typeof content === 'string') return [content]
  if (!Array.isArray(content)) return []

  return content
    .flatMap((block) => {
      if (!block || typeof block !== 'object') return []
      const record = block as Record<string, unknown>
      return record.type === 'text' && typeof record.text === 'string'
        ? [record.text]
        : []
    })
    .map((text) => text.trim())
    .filter(Boolean)
}

function isTaskNotificationContent(content: unknown): boolean {
  const textBlocks = extractHistoryTextBlocks(content)
  return textBlocks.length > 0 && textBlocks.every((text) => extractTaskNotificationXml(text) !== null)
}

function extractTaskNotificationXml(text: string): string | null {
  const trimmed = text.trim()
  if (TASK_NOTIFICATION_RE.test(trimmed)) return trimmed
  return trimmed.match(/<task-notification>\s*[\s\S]*?<\/task-notification>/i)?.[0] ?? null
}

function decodeXmlText(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

function readXmlTag(xml: string, tag: string): string | undefined {
  const match = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i'))
  return match?.[1] ? decodeXmlText(match[1].trim()) : undefined
}

function readNonEmptyString(record: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return undefined
}

function normalizeBackgroundTaskUsage(value: unknown): BackgroundAgentTaskUsage | undefined {
  if (!value || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  const usage: BackgroundAgentTaskUsage = {}
  const totalTokens = record.total_tokens ?? record.totalTokens
  const toolUses = record.tool_uses ?? record.toolUses
  const durationMs = record.duration_ms ?? record.durationMs
  if (typeof totalTokens === 'number') usage.totalTokens = totalTokens
  if (typeof toolUses === 'number') usage.toolUses = toolUses
  if (typeof durationMs === 'number') usage.durationMs = durationMs
  return Object.keys(usage).length > 0 ? usage : undefined
}

function readStringArray(record: Record<string, unknown>, ...keys: string[]): string[] | undefined {
  for (const key of keys) {
    const value = record[key]
    if (Array.isArray(value)) {
      const items = value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim())
      if (items.length > 0) return items
    }
  }
  return undefined
}

function normalizeBackgroundAgentTaskEvent(
  data: unknown,
  subtype: string,
): Partial<BackgroundAgentTask> & Pick<BackgroundAgentTask, 'taskId' | 'status'> | null {
  if (!data || typeof data !== 'object') return null
  const record = data as Record<string, unknown>
  const taskId = readNonEmptyString(record, 'task_id', 'taskId')
  const toolUseId = readNonEmptyString(record, 'tool_use_id', 'toolUseId')
  const id = taskId ?? toolUseId
  if (!id) return null

  const rawStatus = readNonEmptyString(record, 'status')
  const status = rawStatus === 'queued' || rawStatus === 'running' || rawStatus === 'blocked' || rawStatus === 'completed' || rawStatus === 'failed' || rawStatus === 'stopped'
    ? rawStatus
    : rawStatus === 'killed'
      ? 'stopped'
      : subtype === 'task_notification'
        ? 'completed'
        : 'running'

  return {
    taskId: id,
    toolUseId,
    status,
    description: readNonEmptyString(record, 'description', 'message', 'title'),
    taskType: readNonEmptyString(record, 'task_type', 'taskType'),
    workflowName: readNonEmptyString(record, 'workflow_name', 'workflowName'),
    prompt: readNonEmptyString(record, 'prompt'),
    summary: readNonEmptyString(record, 'summary'),
    lastToolName: readNonEmptyString(record, 'last_tool_name', 'lastToolName'),
    outputFile: readNonEmptyString(record, 'output_file', 'outputFile'),
    usage: normalizeBackgroundTaskUsage(record.usage),
    workflowTaskId: readNonEmptyString(record, 'workflow_task_id', 'workflowTaskId'),
    executionMode: readNonEmptyString(record, 'execution_mode', 'executionMode') === 'write' ? 'write' : readNonEmptyString(record, 'execution_mode', 'executionMode') === 'read' ? 'read' : undefined,
    writeScopes: readStringArray(record, 'write_scopes', 'writeScopes'),
    blockedReason: readNonEmptyString(record, 'blocked_reason', 'blockedReason'),
    worktreeIsolation: typeof record.worktree_isolation === 'boolean'
      ? record.worktree_isolation
      : typeof record.worktreeIsolation === 'boolean'
        ? record.worktreeIsolation
        : undefined,
    worktreePath: readNonEmptyString(record, 'worktree_path', 'worktreePath'),
    worktreeBranch: readNonEmptyString(record, 'worktree_branch', 'worktreeBranch'),
  }
}

function upsertBackgroundAgentTask(
  current: Record<string, BackgroundAgentTask>,
  event: Partial<BackgroundAgentTask> & Pick<BackgroundAgentTask, 'taskId' | 'status'>,
  now: number,
  started = false,
): Record<string, BackgroundAgentTask> {
  const existingKey = current[event.taskId]
    ? event.taskId
    : event.toolUseId
      ? Object.keys(current).find((key) =>
        key === event.toolUseId || current[key]?.toolUseId === event.toolUseId)
      : undefined
  const existing = existingKey ? current[existingKey] : undefined
  const terminal = existing && ['completed', 'failed', 'stopped', 'blocked'].includes(existing.status)
  const restart = Boolean(terminal && started && event.toolUseId && event.toolUseId !== existing?.toolUseId)
  // A late progress frame cannot resurrect a terminal attempt. A new task_started
  // with a new owning call is an explicit attempt, not that stale progress.
  if (terminal && !restart && ['queued', 'running'].includes(event.status)) return current
  const next = { ...current }
  if (existingKey && existingKey !== event.taskId) {
    delete next[existingKey]
  }
  const status = existing?.status === 'blocked' && event.status === 'failed'
    ? 'blocked'
    : event.status
  return {
    ...next,
    [event.taskId]: {
      taskId: event.taskId,
      toolUseId: event.toolUseId ?? existing?.toolUseId,
      status,
      description: event.description ?? existing?.description,
      taskType: event.taskType ?? existing?.taskType,
      workflowName: event.workflowName ?? existing?.workflowName,
      prompt: event.prompt ?? existing?.prompt,
      summary: event.summary ?? existing?.summary,
      lastToolName: event.lastToolName ?? existing?.lastToolName,
      outputFile: event.outputFile ?? existing?.outputFile,
      usage: event.usage ?? (restart ? undefined : existing?.usage),
      workflowTaskId: event.workflowTaskId ?? existing?.workflowTaskId,
      executionMode: event.executionMode ?? existing?.executionMode,
      writeScopes: event.writeScopes ?? existing?.writeScopes,
      blockedReason: event.blockedReason ?? existing?.blockedReason,
      worktreeIsolation: event.worktreeIsolation ?? existing?.worktreeIsolation,
      worktreePath: event.worktreePath ?? existing?.worktreePath,
      worktreeBranch: event.worktreeBranch ?? existing?.worktreeBranch,
      startedAt: restart ? now : existing?.startedAt ?? now,
      updatedAt: now,
    },
  }
}

function normalizeGoalEventData(
  data: unknown,
  fallbackMessage?: string,
): Omit<Extract<UIMessage, { type: 'goal_event' }>, 'id' | 'type' | 'timestamp'> | null {
  if (!data || typeof data !== 'object') {
    const message = typeof fallbackMessage === 'string' ? fallbackMessage.trim() : ''
    return message ? { action: 'message', message } : null
  }

  const record = data as Record<string, unknown>
  const action = typeof record.action === 'string' && GOAL_EVENT_ACTIONS.has(record.action as GoalEventAction)
    ? record.action as GoalEventAction
    : 'message'
  const read = (key: string) =>
    typeof record[key] === 'string' && record[key].trim()
      ? record[key].trim()
      : undefined
  return {
    action,
    status: read('status'),
    objective: read('objective'),
    budget: read('budget'),
    elapsed: read('elapsed'),
    continuations: read('continuations'),
    message: read('message') ?? (typeof fallbackMessage === 'string' ? fallbackMessage.trim() : undefined),
  }
}

function applyGoalEventToActiveGoal(
  current: ActiveGoalState | null,
  event: Omit<Extract<UIMessage, { type: 'goal_event' }>, 'id' | 'type' | 'timestamp'>,
  updatedAt: number,
): ActiveGoalState | null {
  if (event.action === 'cleared') return null
  if (
    event.action === 'message' &&
    event.message &&
    /no (active )?goal/i.test(event.message)
  ) {
    return current
  }
  if (event.action === 'message') return current
  const baseGoal = event.action === 'created' || event.action === 'replaced' ? null : current

  return {
    action: event.action,
    status: event.status ?? (event.action === 'completed' ? 'complete' : baseGoal?.status),
    objective: event.objective ?? baseGoal?.objective,
    budget: event.budget ?? baseGoal?.budget,
    elapsed: event.elapsed ?? baseGoal?.elapsed,
    continuations: event.continuations ?? baseGoal?.continuations,
    message: event.message ?? baseGoal?.message,
    updatedAt,
  }
}

function deriveActiveGoalFromMessages(messages: UIMessage[]): ActiveGoalState | null {
  return messages.reduce<ActiveGoalState | null>((activeGoal, message) => {
    if (message.type !== 'goal_event') return activeGoal
    return applyGoalEventToActiveGoal(activeGoal, message, message.timestamp)
  }, null)
}

function extractLocalCommandText(content: unknown): string | null {
  if (typeof content !== 'string') return null
  return content.trim() || null
}

function parseGoalCommandFromLocalCommand(content: unknown): { name: string; args: string } | null {
  const text = extractLocalCommandText(content)
  if (!text) return null
  const commandName = readXmlTag(text, 'command-name')
  if (!commandName) return null
  return {
    name: commandName.replace(/^\//, ''),
    args: readXmlTag(text, 'command-args') ?? '',
  }
}

function formatVisibleLocalCommand(command: { name: string; args: string }): string {
  const normalizedName = command.name.replace(/^\//, '')
  const args = command.args.trim()
  return `/${normalizedName}${args ? ` ${args}` : ''}`
}

function extractLocalCommandOutputText(content: unknown): string | null {
  const text = extractLocalCommandText(content)
  if (!text) return null
  return readXmlTag(text, 'local-command-stdout') ?? readXmlTag(text, 'local-command-stderr') ?? null
}

function parseGoalEventFromLocalCommandOutput(
  output: string,
  command: { name: string; args: string } | null,
): Omit<Extract<UIMessage, { type: 'goal_event' }>, 'id' | 'type' | 'timestamp'> | null {
  if (command && command.name !== 'goal') return null
  const trimmed = output.trim()
  if (!trimmed) return null

  if (trimmed === 'Goal cleared.' || trimmed.startsWith('Goal cleared:')) return { action: 'cleared', message: trimmed }
  if (trimmed === 'Goal marked complete.') return { action: 'completed', message: trimmed }
  if (trimmed === 'No active goal.') return { action: 'message', message: trimmed }
  if (trimmed.startsWith('Goal set:')) {
    const objective = trimmed.slice('Goal set:'.length).trim()
    return {
      action: 'created',
      status: 'active',
      objective: objective || undefined,
      message: trimmed,
    }
  }

  return command?.name === 'goal' ? { action: 'message', message: trimmed } : null
}

function extractTaskNotification(content: unknown): AgentTaskNotification | null {
  const xml = extractHistoryTextBlocks(content)
    .map((text) => extractTaskNotificationXml(text))
    .find((value): value is string => value !== null)
  if (!xml) return null

  const toolUseId = readXmlTag(xml, 'tool-use-id')
  const status = readXmlTag(xml, 'status')
  if (
    !toolUseId ||
    (status !== 'completed' && status !== 'failed' && status !== 'stopped')
  ) {
    return null
  }

  const taskId = readXmlTag(xml, 'task-id') || toolUseId
  const summary = readXmlTag(xml, 'summary')
  const result = readXmlTag(xml, 'result')
  const outputFile = readXmlTag(xml, 'output-file')
  return {
    taskId,
    toolUseId,
    status,
    ...(summary ? { summary } : {}),
    ...(result ? { result } : {}),
    ...(outputFile ? { outputFile } : {}),
  }
}

function agentNotificationRecordFromList(
  notifications: AgentTaskNotification[],
): Record<string, AgentTaskNotification> {
  return Object.fromEntries(
    notifications.map((notification) => [notification.toolUseId, notification]),
  )
}

function backgroundTaskRecordFromNotifications(
  notifications: AgentTaskNotification[],
): Record<string, BackgroundAgentTask> {
  return notifications.reduce<Record<string, BackgroundAgentTask>>((tasks, notification) => {
    const parsedTimestamp = notification.timestamp ? new Date(notification.timestamp).getTime() : NaN
    const now = Number.isFinite(parsedTimestamp) ? parsedTimestamp : Date.now()
    return upsertBackgroundAgentTask(tasks, {
      taskId: notification.taskId,
      toolUseId: notification.toolUseId,
      status: notification.status,
      summary: notification.summary,
      outputFile: notification.outputFile,
      usage: notification.usage,
    }, now)
  }, {})
}

function mergeBackgroundAgentTaskRecords(
  current: Record<string, BackgroundAgentTask>,
  restored: Record<string, BackgroundAgentTask>,
): Record<string, BackgroundAgentTask> {
  return Object.values(restored).reduce(
    (tasks, task) => upsertBackgroundAgentTask(tasks, task, task.updatedAt),
    current,
  )
}

const TEAMMATE_CONTENT_REGEX = /<teammate-message\s+teammate_id="([^"]+)"[^>]*>\n?([\s\S]*?)\n?<\/teammate-message>/g

function extractVisibleTeammateMessageContents(text: string): string[] {
  const contents: string[] = []

  for (const match of text.matchAll(TEAMMATE_CONTENT_REGEX)) {
    const content = match[2]?.trim()
    if (!content) continue

    if (content.startsWith('{') && content.endsWith('}')) {
      try {
        const parsed = JSON.parse(content) as Record<string, unknown>
        if (typeof parsed.type === 'string' && AGENT_LIFECYCLE_TYPES.has(parsed.type)) {
          continue
        }
      } catch {
        // Keep non-JSON payloads that happen to look like JSON.
      }
    }

    contents.push(content)
  }

  return contents
}

type AssistantHistoryTextSegment =
  | { type: 'thinking'; content: string }
  | { type: 'visible'; content: string }

function splitInternalProcessHistoryText(content: string): AssistantHistoryTextSegment[] {
  const embeddedProcessStart = embeddedInternalProcessNarrationStart(content)
  if (embeddedProcessStart !== undefined && embeddedProcessStart > 0) {
    const visible = content.slice(0, embeddedProcessStart).trimEnd()
    const internalNarration = content.slice(embeddedProcessStart).trimStart()
    if (INTERNAL_PROCESS_ASK_USER_QUESTION_NARRATION.test(internalNarration)) {
      return visible ? [{ type: 'visible', content: visible }] : []
    }
    return [
      { type: 'visible', content: visible },
      { type: 'thinking', content: internalNarration },
    ].filter((segment): segment is AssistantHistoryTextSegment => Boolean(segment.content.trim()))
  }

  if (!isInternalProcessNarration(content)) return [{ type: 'visible', content }]
  const boundary = USER_FACING_CHINESE_PARAGRAPH.exec(content)
  if (!boundary || boundary.index === undefined) return [{ type: 'thinking', content }]
  return [
    { type: 'thinking', content: content.slice(0, boundary.index) },
    { type: 'visible', content: content.slice(boundary.index + boundary[0].length) },
  ].filter((segment): segment is AssistantHistoryTextSegment => Boolean(segment.content.trim()))
}

function appendAssistantHistoryVisibleText(
  messages: UIMessage[],
  content: string,
  timestamp: number,
  model?: string,
  id?: string,
): void {
  const last = messages[messages.length - 1]
  if (last?.type === 'assistant_text') {
    last.content += content
    if (model && !last.model) last.model = model
    return
  }

  messages.push({
    id: id ?? nextId(),
    type: 'assistant_text',
    content,
    timestamp,
    ...(model ? { model } : {}),
  })
}

function pushAssistantHistoryText(
  messages: UIMessage[],
  content: string,
  timestamp: number,
  model?: string,
  id?: string,
): void {
  if (!content.trim()) return

  for (const [index, segment] of splitInternalProcessHistoryText(content).entries()) {
    if (!segment.content.trim()) continue
    const segmentId = index === 0 ? id : undefined
    if (segment.type === 'thinking') {
      messages.push({ id: segmentId ?? nextId(), type: 'thinking', content: segment.content, timestamp })
    } else {
      appendAssistantHistoryVisibleText(messages, segment.content, timestamp, model, segmentId)
    }
  }
}

type HistoryMappingOptions = {
  includeTeammateMessages?: boolean
}

const WORKFLOW_PROMPT_TAIL_SECTION_HEADINGS = [
  'Workflow model provenance',
  'Workflow-only tools',
]

const INTERNAL_EXPERT_RUNTIME_PROMPT_RE = /^<(expert-(?:research-[a-z0-9-]*(?:recovery|auto-continue)|post-review-evidence-absorption))>[\s\S]*<\/\1>$/i

const WORKFLOW_PROMPT_GENERATED_SECTION_PREFIXES = [
  'Workflow mode',
  'Active phase:',
  'Phase instructions:',
  'Workflow runtime contract',
  'Workflow-generated question policy',
  'Phase prompt',
  'Phase action policy',
  'Recommended phase skills',
  'Required artifacts:',
  'completion criteria:',
  'Prior artifacts:',
  'Context boundary:',
  'Skill guidance:',
  'Requested model:',
  'Actual model:',
  'Model fallback:',
]

function isWorkflowAutoContinuePrompt(text: string): boolean {
  return /^Continue automatically with the newly confirmed workflow phase:/i.test(text.trim())
}

function isGeneratedWorkflowPromptSection(section: string): boolean {
  const trimmed = section.trimStart()
  return WORKFLOW_PROMPT_GENERATED_SECTION_PREFIXES.some((prefix) => trimmed.startsWith(prefix))
}

function stripWorkflowInternalPrompt(content: string): string | null {
  const normalized = content.replace(/\r\n/g, '\n')
  if (!normalized.startsWith('Workflow mode\n\n') || !normalized.includes('\n\nActive phase:')) {
    return content
  }

  let visibleRegion = normalized
  for (const heading of WORKFLOW_PROMPT_TAIL_SECTION_HEADINGS) {
    const marker = `\n\n${heading}\n`
    const index = visibleRegion.indexOf(marker)
    if (index >= 0) visibleRegion = visibleRegion.slice(0, index)
  }

  const sections = visibleRegion.split(/\n{2,}/)
  let lastGeneratedIndex = -1
  sections.forEach((section, index) => {
    if (isGeneratedWorkflowPromptSection(section)) lastGeneratedIndex = index
  })

  const visible = sections.slice(lastGeneratedIndex + 1).join('\n\n').trim()
  if (!visible || isWorkflowAutoContinuePrompt(visible)) return null
  return visible
}

function stripReferenceContextPrompt(content: string): string | null {
  const normalized = content.replace(/\r\n/g, '\n').trim()
  const isWorkspaceReferencePrompt = normalized.startsWith('Referenced workspace context:\n')
    && normalized.includes('\nLocation: ')
  const isChatReferencePrompt = normalized.startsWith('Referenced chat context:\n')
    && (normalized.includes('\nAssistant message:') || normalized.includes('\nUser message:'))

  if (isWorkspaceReferencePrompt || isChatReferencePrompt) return null
  return content
}

function isInternalExpertRuntimePromptText(content: string): boolean {
  return INTERNAL_EXPERT_RUNTIME_PROMPT_RE.test(content.replace(/\r\n/g, '\n').trim())
}

function isInternalExpertRuntimePromptContent(content: unknown): boolean {
  const textBlocks = extractHistoryTextBlocks(content)
  return textBlocks.length > 0 && textBlocks.every(isInternalExpertRuntimePromptText)
}

function isInternalLoadedSkillPromptText(content: string): boolean {
  const normalized = content.replace(/\r\n/g, '\n').trim()
  return /^Base directory for this skill:\s*[^\n]+\n\s*\n---\s*\n\s*#\s+.+?<HARD-GATE>/is.test(normalized)
}

function isInternalLoadedSkillPromptContent(content: unknown): boolean {
  const textBlocks = extractHistoryTextBlocks(content)
  return textBlocks.length > 0 && textBlocks.every(isInternalLoadedSkillPromptText)
}

function isInternalAgentHistoryUserContent(content: unknown): boolean {
  const textBlocks = extractHistoryTextBlocks(content)
  return textBlocks.length > 0 && textBlocks.every((text) => (
    isTeammateMessage(text)
    || extractTaskNotificationXml(text) !== null
    || isInternalLoadedSkillPromptText(text)
  ))
}

function isExpertInternalHistoryDescendant(
  message: MessageEntry,
  messagesById: Map<string, MessageEntry>,
  cache: Map<string, boolean>,
): boolean {
  const cached = cache.get(message.id)
  if (cached !== undefined) return cached

  let parentUuid = message.parentUuid
  const visited = new Set<string>()
  let result = false

  while (parentUuid && !visited.has(parentUuid)) {
    visited.add(parentUuid)
    const cachedParent = cache.get(parentUuid)
    if (cachedParent !== undefined) {
      result = cachedParent
      break
    }

    const parent = messagesById.get(parentUuid)
    if (!parent) break
    if (parent.type === 'user') {
      if (parent.messageKind === 'user_input') break
      if (isInternalExpertRuntimePromptContent(parent.content) || isInternalLoadedSkillPromptContent(parent.content)) {
        result = true
        break
      }
      if (!isInternalAgentHistoryUserContent(parent.content)) break
    } else if (parent.type !== 'tool_result') {
      parentUuid = parent.parentUuid
      continue
    }
    parentUuid = parent.parentUuid
  }

  cache.set(message.id, result)
  return result
}

function stripInternalUserPrompt(content: string): string | null {
  if (isInternalExpertRuntimePromptText(content) || isInternalLoadedSkillPromptText(content)) return null
  const visibleContent = stripWorkflowInternalPrompt(content)
  if (visibleContent === null) return null
  return stripReferenceContextPrompt(visibleContent)
}

function buildModelContent(content: string, attachments?: AttachmentRef[]): string {
  const paths = attachments
    ?.map((attachment) => attachment.path)
    .filter((path): path is string => typeof path === 'string' && path.length > 0) ?? []
  const trimmed = content.trim()
  if (paths.length === 0) return trimmed
  const prefix = paths.map((path) => `@"${path}"`).join(' ')
  return `${prefix} ${trimmed || 'Please analyze the attached files.'}`.trim()
}

function getReferenceName(referencePath: string): string {
  const normalized = referencePath.replace(/\\/g, '/').replace(/\/+$/, '')
  const name = normalized.split('/').filter(Boolean).pop()
  return name || referencePath
}

function extractLeadingFileReferences(text: string): {
  content: string
  attachments?: UIAttachment[]
  modelContent?: string
} {
  const attachments: UIAttachment[] = []
  let remaining = text

  while (true) {
    const match = remaining.match(/^@"([^"]+)"\s*/)
    if (!match?.[1]) break

    attachments.push({
      type: 'file',
      name: getReferenceName(match[1]),
      path: match[1],
    })
    remaining = remaining.slice(match[0].length)
  }

  if (attachments.length === 0) {
    return { content: text }
  }

  return {
    content: remaining.trimStart(),
    attachments,
    modelContent: text,
  }
}

/**
 * Reconstruct agentTaskNotifications from history.
 *
 * During a live session, background agents report completion via system_notification
 * events (task_notification). These are NOT persisted in JSONL history. On reload,
 * we reconstruct them by correlating Agent tool_use names with <teammate-message>
 * teammate_ids found in subsequent user messages.
 */
export function reconstructAgentNotifications(messages: MessageEntry[]): Record<string, AgentTaskNotification> {
  const taskNotifications = messages
    .filter((message) => message.type === 'user' && message.messageKind !== 'user_input')
    .map((message) => extractTaskNotification(message.content))
    .filter((notification): notification is AgentTaskNotification => notification !== null)

  // Step 1: Collect Agent tool_use blocks → map agent name to toolUseId
  const agentNameToToolUseId = new Map<string, string>()

  for (const msg of messages) {
    if ((msg.type === 'assistant' || msg.type === 'tool_use') && Array.isArray(msg.content)) {
      for (const block of msg.content as AssistantHistoryBlock[]) {
        if (block.type === 'tool_use' && block.name === 'Agent' && block.id) {
          const input = block.input as Record<string, unknown> | undefined
          const name = input?.name as string | undefined
          // Keep first toolUseId per name (consistent with first-wins for teammateContent)
          if (name && !agentNameToToolUseId.has(name)) agentNameToToolUseId.set(name, block.id)
        }
      }
    }
  }

  if (agentNameToToolUseId.size === 0) {
    return agentNotificationRecordFromList(taskNotifications)
  }

  // Step 2: Extract <teammate-message> content by teammate_id
  // Skip lifecycle messages (shutdown_approved, idle_notification, etc.)
  // which overwrite actual review content if stored later in history
  const teammateContent = new Map<string, string>()
  for (const msg of messages) {
    if (msg.type !== 'user' || msg.messageKind === 'user_input') continue
    const text = typeof msg.content === 'string'
      ? msg.content
      : Array.isArray(msg.content)
        ? (msg.content as Array<{ type?: string; text?: string }>).filter((b) => b.type === 'text' && b.text).map((b) => b.text).join('\n')
        : ''
    if (!text.includes('<teammate-message')) continue
    for (const match of text.matchAll(TEAMMATE_CONTENT_REGEX)) {
      if (match[1] && match[2]) {
        const content = match[2].trim()
        // Skip lifecycle JSON messages (shutdown, idle, terminated notifications)
        if (content.startsWith('{') && content.endsWith('}')) {
          try {
            const parsed = JSON.parse(content) as Record<string, unknown>
            if (typeof parsed.type === 'string' && AGENT_LIFECYCLE_TYPES.has(parsed.type)) continue
          } catch { /* not JSON, keep it */ }
        }
        // Only store the first meaningful content per teammate (avoid overwrite by later lifecycle msgs)
        if (!teammateContent.has(match[1])) {
          teammateContent.set(match[1], content)
        }
      }
    }
  }

  // Step 3: Correlate and build notifications
  const notifications: Record<string, AgentTaskNotification> = {}
  for (const [name, toolUseId] of agentNameToToolUseId) {
    const content = teammateContent.get(name)
    if (content) {
      notifications[toolUseId] = {
        taskId: toolUseId,
        toolUseId,
        status: 'completed',
        summary: content,
      }
    }
  }

  for (const notification of taskNotifications) {
    notifications[notification.toolUseId] = notification
  }

  return notifications
}

export function mapHistoryMessagesToUiMessages(
  messages: MessageEntry[],
  options?: HistoryMappingOptions,
): UIMessage[] {
  const includeTeammateMessages = options?.includeTeammateMessages === true
  const uiMessages: UIMessage[] = []
  const messagesById = new Map(messages.map((message) => [message.id, message]))
  const internalExpertTurnCache = new Map<string, boolean>()
  let suppressTaskNotificationResponse = false
  let pendingGoalCommand: { name: string; args: string } | null = null

  for (const msg of messages) {
    const kind = resolveMessageKind(msg)
    if (kind === 'context_summary') {
      const last = uiMessages[uiMessages.length - 1]
      if (last?.type !== 'system' || last.content !== '上下文已整理') {
        uiMessages.push({ id: msg.id, type: 'system', content: '上下文已整理', timestamp: new Date(msg.timestamp).getTime() })
      }
      continue
    }
    if (kind === 'internal_notification') continue
    const explicitHuman = msg.messageKind === 'user_input'
    const suppressExpertAssistantProse = (
      (msg.type === 'assistant' || msg.type === 'tool_use')
      && isExpertInternalHistoryDescendant(msg, messagesById, internalExpertTurnCache)
    )

    if (msg.type === 'user' && !explicitHuman && isTaskNotificationContent(msg.content)) {
      suppressTaskNotificationResponse = true
      continue
    }
    if (msg.type === 'user') {
      suppressTaskNotificationResponse = false
    } else if (suppressTaskNotificationResponse) {
      continue
    }

    const timestamp = new Date(msg.timestamp).getTime()
    if (msg.type === 'system' && typeof msg.content === 'string') {
      const localCommand = parseGoalCommandFromLocalCommand(msg.content)
      if (localCommand) {
        pendingGoalCommand = localCommand
        if (localCommand.name === 'goal') {
          uiMessages.push({
            id: msg.id || nextId(),
            type: 'user_text',
            content: formatVisibleLocalCommand(localCommand),
            timestamp,
          })
        }
        continue
      }

      const localCommandOutput = extractLocalCommandOutputText(msg.content)
      if (localCommandOutput) {
        const goalEvent = parseGoalEventFromLocalCommandOutput(localCommandOutput, pendingGoalCommand)
        pendingGoalCommand = null
        if (goalEvent) {
          uiMessages.push({
            id: msg.id || nextId(),
            type: 'goal_event',
            ...goalEvent,
            timestamp,
          })
        }
        continue
      }
    }
    if (msg.type === 'user' && typeof msg.content === 'string') {
      if (!explicitHuman && isTeammateMessage(msg.content)) {
        if (!includeTeammateMessages) continue
        const teammateContents = extractVisibleTeammateMessageContents(msg.content)
        if (teammateContents.length === 0) continue
        uiMessages.push({
          id: msg.id || nextId(),
          type: 'user_text',
          content: teammateContents.join('\n\n'),
          timestamp,
        })
        continue
      }
      const visibleContent = explicitHuman ? msg.content : stripInternalUserPrompt(msg.content)
      if (visibleContent === null) continue
      const parsed = extractLeadingFileReferences(visibleContent)
      uiMessages.push({
        id: msg.id || nextId(),
        type: 'user_text',
        content: parsed.content,
        ...(parsed.modelContent ? { modelContent: parsed.modelContent } : {}),
        ...(parsed.attachments ? { attachments: parsed.attachments } : {}),
        timestamp,
      })
      continue
    }
    if (msg.type === 'assistant' && typeof msg.content === 'string') {
      if (suppressExpertAssistantProse || !msg.content.trim()) continue
      pushAssistantHistoryText(uiMessages, msg.content, timestamp, msg.model, msg.id || nextId())
      continue
    }
    if ((msg.type === 'assistant' || msg.type === 'tool_use') && Array.isArray(msg.content)) {
      for (const block of msg.content as AssistantHistoryBlock[]) {
        if (block.type === 'thinking' && block.thinking) {
          if (!suppressExpertAssistantProse) uiMessages.push({ id: nextId(), type: 'thinking', content: block.thinking, timestamp })
        } else if (block.type === 'text' && block.text) {
          if (!suppressExpertAssistantProse) pushAssistantHistoryText(uiMessages, block.text, timestamp, msg.model)
        } else if (block.type === 'tool_use') {
          const isInternalSkillOrTask = block.name === 'Skill' || TASK_RELATED_TOOL_NAMES.has(block.name ?? '')
          if (!isInternalSkillOrTask || !suppressExpertAssistantProse) {
            uiMessages.push({ id: nextId(), type: 'tool_use', toolName: block.name ?? 'unknown', toolUseId: block.id ?? '', input: block.input, timestamp, parentToolUseId: msg.parentToolUseId })
          }
        }
      }
      continue
    }
    if ((msg.type === 'user' || msg.type === 'tool_result') && Array.isArray(msg.content)) {
      const textParts: string[] = []
      const attachments: UIAttachment[] = []
      for (const block of msg.content as UserHistoryBlock[]) {
        if (block.type === 'text' && block.text && isTeammateMessage(block.text)) {
          if (!includeTeammateMessages) continue
          textParts.push(...extractVisibleTeammateMessageContents(block.text))
        } else if (block.type === 'text' && block.text) {
          const visibleText = msg.type === 'user' ? stripInternalUserPrompt(block.text) : block.text
          if (visibleText !== null) textParts.push(visibleText)
        }
        else if (block.type === 'image') attachments.push({ type: 'image', name: block.name || 'image', data: block.source?.data, mimeType: block.mimeType || block.media_type })
        else if (block.type === 'file') attachments.push({ type: 'file', name: block.name || 'file' })
        else if (block.type === 'tool_result') uiMessages.push({ id: nextId(), type: 'tool_result', toolUseId: block.tool_use_id ?? '', content: block.content, isError: !!block.is_error, timestamp, parentToolUseId: msg.parentToolUseId })
      }
      if (textParts.length > 0 || attachments.length > 0) {
        const parsed = extractLeadingFileReferences(textParts.join('\n'))
        const allAttachments = [...(parsed.attachments ?? []), ...attachments]
        uiMessages.push({
          id: msg.id || nextId(),
          type: 'user_text',
          content: parsed.content,
          ...(parsed.modelContent ? { modelContent: parsed.modelContent } : {}),
          attachments: allAttachments.length > 0 ? allAttachments : undefined,
          timestamp,
        })
      }
    }
    if (msg.type === 'system' && msg.content && typeof msg.content === 'object') {
      const subtype = (msg.content as { subtype?: unknown }).subtype
      if (subtype === 'memory_saved') {
        const files = normalizeMemoryEventFiles(msg.content)
        if (files.length > 0) {
          uiMessages.push({
            id: msg.id || nextId(),
            type: 'memory_event',
            event: 'saved',
            files,
            message: typeof (msg.content as { message?: unknown }).message === 'string'
              ? (msg.content as { message: string }).message
              : undefined,
            teamCount: normalizeMemoryTeamCount(msg.content),
            timestamp,
          })
        }
      }
    }
  }
  return uiMessages.map(message => message.messageKind ? message : attachMessageKind(message))
}

function extractLastTodoWriteFromHistory(messages: MessageEntry[]): Array<{ content: string; status: string; activeForm?: string }> | null {
  let foundIndex = -1
  let todos: Array<{ content: string; status: string; activeForm?: string }> | null = null
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]!
    if ((msg.type === 'assistant' || msg.type === 'tool_use') && Array.isArray(msg.content)) {
      const blocks = msg.content as AssistantHistoryBlock[]
      for (let j = blocks.length - 1; j >= 0; j--) {
        const block = blocks[j]!
        if (block.type === 'tool_use' && block.name === 'TodoWrite') {
          const input = block.input as { todos?: unknown } | undefined
          if (input && Array.isArray(input.todos)) {
            todos = input.todos as Array<{ content: string; status: string; activeForm?: string }>
            foundIndex = i
            break
          }
        }
      }
      if (todos) break
    }
  }
  if (!todos) return null
  const allDone = todos.every((t) => t.status === 'completed')
  if (allDone) {
    for (let i = foundIndex + 1; i < messages.length; i++) {
      if (isHumanInputMessage(messages[i]!) && messages[i]!.content) return null
    }
  }
  return todos
}

const TASK_RELATED_TOOL_NAMES = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskGet', 'TaskList'])

function hasUserMessagesAfterTaskCompletion(messages: MessageEntry[]): boolean {
  let lastTaskIndex = -1
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]!
    if ((msg.type === 'assistant' || msg.type === 'tool_use') && Array.isArray(msg.content)) {
      const blocks = msg.content as AssistantHistoryBlock[]
      if (blocks.some((b) => b.type === 'tool_use' && TASK_RELATED_TOOL_NAMES.has(b.name ?? ''))) { lastTaskIndex = i; break }
    }
  }
  if (lastTaskIndex < 0) return false
  for (let i = lastTaskIndex + 1; i < messages.length; i++) { if (isHumanInputMessage(messages[i]!)) return true }
  return false
}
