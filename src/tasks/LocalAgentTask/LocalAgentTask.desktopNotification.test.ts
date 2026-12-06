import { afterEach, expect, test } from 'bun:test'
import { getIsInteractive, getSessionId, setIsInteractive } from '../../bootstrap/state.js'
import { getDefaultAppState } from '../../state/AppStateStore.js'
import { enqueueAgentNotification } from './LocalAgentTask.js'
import { getCommandQueue, pruneObsoleteTaskNotifications, resetCommandQueue } from '../../utils/messageQueueManager.js'
import { readTaskNotificationBoundary } from '../../utils/taskNotificationBoundary.js'
import { drainSdkEvents } from '../../utils/sdkEventQueue.js'

const previousServer = process.env.CC_JIANGXIA_DESKTOP_SERVER_URL
const previousSession = process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID
const originalFetch = globalThis.fetch
const previousInteractive = getIsInteractive()
afterEach(() => {
  drainSdkEvents()
  setIsInteractive(previousInteractive)
  globalThis.fetch = originalFetch
  if (previousServer === undefined) delete process.env.CC_JIANGXIA_DESKTOP_SERVER_URL
  else process.env.CC_JIANGXIA_DESKTOP_SERVER_URL = previousServer
  if (previousSession === undefined) delete process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID
  else process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID = previousSession
  resetCommandQueue()
})

test('publishes the desktop terminal receipt before the model consumes its queued notification', async () => {
  setIsInteractive(false)
  drainSdkEvents()
  delete process.env.CC_JIANGXIA_DESKTOP_SERVER_URL
  let state = { ...getDefaultAppState(), tasks: { finished: { id: 'finished', type: 'local_agent', startTime: 100, notified: false } } } as any
  const input = { taskId: 'finished', toolUseId: 'launch-call', description: 'finished checks', status: 'completed' as const,
    finalMessage: 'Verified browser evidence', usage: { totalTokens: 20, toolUses: 3, durationMs: 50 },
    setAppState: (update: any) => { state = update(state) } }
  enqueueAgentNotification(input)
  expect(drainSdkEvents()).toEqual([expect.objectContaining({ subtype: 'task_notification', task_id: 'finished',
    tool_use_id: 'launch-call', status: 'completed', result: 'Verified browser evidence',
    usage: { total_tokens: 20, tool_uses: 3, duration_ms: 50 } })])
  expect(getCommandQueue()).toHaveLength(1)
  expect(getCommandQueue()[0]).toMatchObject({ taskTerminalSdkEmitted: true, taskNotificationId: 'finished' })
  expect(getCommandQueue()[0]!.value).toContain('<result>Verified browser evidence</result>')
  enqueueAgentNotification(input)
  expect(drainSdkEvents()).toEqual([])
  expect(getCommandQueue()).toHaveLength(1)
})

for (const status of ['failed', 'killed'] as const) test(`publishes ${status} once without losing the model notification`, () => {
  setIsInteractive(false)
  drainSdkEvents()
  delete process.env.CC_JIANGXIA_DESKTOP_SERVER_URL
  let state = { ...getDefaultAppState(), tasks: { terminal: { id: 'terminal', type: 'local_agent', startTime: 100, notified: false } } } as any
  enqueueAgentNotification({ taskId: 'terminal', description: 'terminal checks', status, error: 'fixture failure',
    setAppState: update => { state = update(state) } })
  expect(drainSdkEvents()).toEqual([expect.objectContaining({ task_id: 'terminal', status: status === 'killed' ? 'stopped' : 'failed' })])
  expect(getCommandQueue()).toHaveLength(1)
  expect(getCommandQueue()[0]).toMatchObject({ taskTerminalSdkEmitted: true })
})

test('keeps interactive task notification delivery without an SDK receipt', () => {
  setIsInteractive(true)
  drainSdkEvents()
  delete process.env.CC_JIANGXIA_DESKTOP_SERVER_URL
  let state = { ...getDefaultAppState(), tasks: { tui: { id: 'tui', type: 'local_agent', startTime: 100, notified: false } } } as any
  enqueueAgentNotification({ taskId: 'tui', description: 'TUI result', status: 'completed', finalMessage: 'kept',
    setAppState: update => { state = update(state) } })
  expect(drainSdkEvents()).toEqual([])
  expect(getCommandQueue()).toHaveLength(1)
  expect(getCommandQueue()[0]).toMatchObject({ taskTerminalSdkEmitted: false })
})

test('real local terminal producer enriches a default AppState notice from Desktop and scope reset supersedes it', async () => {
  process.env.CC_JIANGXIA_DESKTOP_SERVER_URL = 'http://127.0.0.1:54321'
  process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID = getSessionId()
  const slot = { runId: 'run-current', phaseId: 'delegate-implement', batchId: 'B1', workflowRole: 'coder',
    agentRunId: 'local-producer', attempt: 2, status: 'blocked' }
  const workflow = { mode: 'workflow', sessionId: getSessionId(), activeWorkflowRunId: 'run-current', activePhaseId: 'delegate-implement',
    runtimeContract: { phaseStates: { 'delegate-implement': { taskSnapshots: [slot] } } } }
  globalThis.fetch = Object.assign(async () => Response.json({ state: workflow }), { preconnect: originalFetch.preconnect })
  let state = { ...getDefaultAppState(), tasks: { 'local-producer': { id: 'local-producer', type: 'local_agent', startTime: 100, notified: false } } } as any
  enqueueAgentNotification({ taskId: 'local-producer', description: 'actual finished task', status: 'completed',
    finalMessage: 'actual blocked result', setAppState: update => { state = update(state) } })
  expect(state.tasks['local-producer'].notified).toBe(true)
  expect(Object.hasOwn(state, 'workflow')).toBe(false)
  for (let i = 0; i < 20 && !getCommandQueue().length; i++) await Bun.sleep(1)
  expect(getCommandQueue()).toHaveLength(1)
  slot.agentRunId = undefined as any
  slot.status = 'pending'
  pruneObsoleteTaskNotifications(await readTaskNotificationBoundary(state))
  expect(getCommandQueue()).toHaveLength(0)
  expect(state.tasks['local-producer'].startTime).toBe(100)
})
