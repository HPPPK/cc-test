import '../toolFixtures.test.js'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import type { AppState } from '../../state/AppState.js'
import { IDLE_SPECULATION_STATE } from '../../state/AppStateStore.js'
import { createTaskStateBase } from '../../Task.js'
import { getEmptyToolPermissionContext, type ToolUseContext } from '../../Tool.js'
import type { LocalAgentTaskState } from '../../tasks/LocalAgentTask/LocalAgentTask.js'
import { getCommandQueue, resetCommandQueue } from '../../utils/messageQueueManager.js'
import { createAssistantMessage } from '../../utils/messages.js'
import { runAsyncAgentLifecycle } from './agentToolUtils.js'
import { WorkflowWaitBudget } from '../../utils/task/workflowWaitBudget.js'
import { drainSdkEvents } from '../../utils/sdkEventQueue.js'
import { getIsInteractive, setIsInteractive } from '../../bootstrap/state.js'

afterEach(resetCommandQueue)
let interactive = getIsInteractive()
beforeEach(() => { interactive = getIsInteractive(); setIsInteractive(false); drainSdkEvents() })
afterEach(() => { setIsInteractive(interactive); drainSdkEvents() })

function fixture() {
  const taskId = 'workflow-receipt-test'
  const abortController = new AbortController()
  const task = {
    ...createTaskStateBase(taskId, 'local_agent', 'Review', 'toolu_review'),
    type: 'local_agent', status: 'running', agentId: taskId, prompt: 'Review',
    agentType: 'general-purpose', abortController, retrieved: false,
    lastReportedToolCount: 0, lastReportedTokenCount: 0, isBackgrounded: true,
    pendingMessages: [], retain: false, diskLoaded: false,
  } as LocalAgentTaskState
  let state = { tasks: { [taskId]: task }, toolPermissionContext: getEmptyToolPermissionContext(),
    speculation: IDLE_SPECULATION_STATE } as unknown as AppState
  const options: Parameters<typeof runAsyncAgentLifecycle>[0] = {
    taskId, abortController,
    async *makeStream() { yield createAssistantMessage({ content: 'Review completed.' }) },
    metadata: { prompt: 'Review', resolvedAgentModel: 'fixture', isBuiltInAgent: true,
      startTime: Date.now(), agentType: 'general-purpose', isAsync: true },
    description: 'Review',
    toolUseContext: { options: { tools: [] }, toolUseId: 'toolu_review', getAppState: () => state } as unknown as ToolUseContext,
    rootSetAppState: update => { state = update(state) }, agentIdForCleanup: taskId,
    enableSummarization: false, getWorktreeResult: async () => ({}),
  }
  return { options, task: () => state.tasks[taskId] as LocalAgentTaskState | undefined }
}

test('persists a workflow terminal receipt before local completion and parent notification', async () => {
  const f = fixture()
  let persisted = false
  const result = await runAsyncAgentLifecycle({ ...f.options, beforeTerminal: async outcome => {
    expect(outcome.status).toBe('succeeded')
    expect(f.task()?.status).toBe('running')
    expect(getCommandQueue()).toHaveLength(0)
    persisted = true
  } })
  expect(persisted).toBe(true)
  expect(result.status).toBe('succeeded')
  expect(f.task()?.status).toBe('completed')
  expect(JSON.stringify(getCommandQueue())).toContain('<status>completed</status>')
})

test('receipt failure settles the local task as failed and never notifies success', async () => {
  const f = fixture()
  const result = await runAsyncAgentLifecycle({ ...f.options, beforeTerminal: async () => {
    throw new Error('WORKFLOW_TASK_RECEIPT_UNAVAILABLE: storage unavailable')
  } })
  expect(result.status).toBe('failed')
  expect(f.task()?.status).toBe('failed')
  const queue = JSON.stringify(getCommandQueue())
  expect(queue).toContain('<status>failed</status>')
  expect(queue).toContain('WORKFLOW_TASK_RECEIPT_UNAVAILABLE')
  expect(queue).not.toContain('<status>completed</status>')
})

test('actual child stream deltas prevent false unchanged-wait diagnosis before any completed message', async () => {
  const f = fixture()
  let now = 0
  const wait = new WorkflowWaitBudget(() => 'live-stream-fixture', () => now)
  let observed = 0
  const outcome = await runAsyncAgentLifecycle({ ...f.options,
    async *makeStream(_cache, onQueryProgress) {
      for (const delta of [
        { type: 'input_json_delta', partial_json: '{"actions":[' },
        { type: 'thinking_delta', thinking: 'checking field boundaries' },
        { type: 'text_delta', text: 'Browser checks finished' },
      ]) {
        onQueryProgress?.({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta } } as never)
        const progress = f.task()?.progress as { streamedCharacters?: number }
        expect(progress.streamedCharacters).toBeGreaterThan(observed)
        observed = progress.streamedCharacters!
        expect(f.task()?.status).toBe('running')
        expect(progress).toMatchObject({ toolUseCount: 0, tokenCount: 0 })
        expect(wait.observe('worker', 1, JSON.stringify(progress), true)).toBe(false)
        now += 120_001
      }
      yield createAssistantMessage({ content: 'Review completed.' })
    },
  })
  expect(outcome.status).toBe('succeeded')
  // No timer, fake heartbeat or fabricated token/tool count is needed.
  expect(observed).toBeGreaterThan(0)
})

test('stream activity is honest, ignores metadata and cannot reopen a terminal attempt', async () => {
  const f = fixture()
  drainSdkEvents()
  let late: ((message: any) => void) | undefined
  const outcome = await runAsyncAgentLifecycle({ ...f.options,
    async *makeStream(_cache, progress) {
      late = progress
      progress?.({ type: 'stream_event', event: { type: 'message_start' } } as never)
      progress?.({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: '' } } } as never)
      expect(f.task()?.progress?.streamedCharacters).toBeUndefined()
      progress?.({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: '{"value":' } } } as never)
      expect(drainSdkEvents()).toContainEqual(expect.objectContaining({ subtype: 'task_progress',
        summary: expect.stringContaining('尚未执行'), usage: expect.objectContaining({ total_tokens: 0, tool_uses: 0 }) }))
      yield createAssistantMessage({ content: 'Done.' })
    },
  })
  expect(outcome.status).toBe('succeeded')
  const before = JSON.stringify(f.task())
  drainSdkEvents()
  late?.({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'late' } } })
  expect(JSON.stringify(f.task())).toBe(before)
  expect(drainSdkEvents()).toEqual([])
})
