import { expect, spyOn, test } from 'bun:test'
import { startAsyncAgent } from '../../tasks/LocalAgentTask/LocalAgentTask.js'
import { drainSdkEvents } from '../../utils/sdkEventQueue.js'
import { TaskOutputTool } from '../TaskOutputTool/TaskOutputTool.js'
import { resetWorkflowTaskSchedulers, runWithinWorkflowTaskSchedule, validateWorkflowTaskSchedule } from './workflowTaskScheduling.js'

test('queued Reviewer has one owner and can be awaited after the real Coder permit/start transition', async () => {
  const originalNow = Date.now.bind(Date)
  let offset = 0
  const clock = spyOn(Date, 'now').mockImplementation(() => originalNow() + offset)
  const id = 'review-queue-integration-' + crypto.randomUUID()
  const workflow = {
    mode: 'workflow', sessionId: id, activePhaseId: 'delegate-implement',
    template: { phases: [{ id: 'delegate-implement', subagentPolicy: { maxParallel: 2 } }] },
  }
  const plan = { taskId: 'B5', tasks: [{ id: 'B5', dependsOn: [], writeScopes: [], resourceClaims: [] }] }
  let state: any = { workflow, tasks: { [id]: {
    id, type: 'local_agent', status: 'pending', startTime: originalNow(),
    workflowTaskId: 'B5', description: 'Reviewer after Coder', progress: { tokenCount: 0, toolUseCount: 0 },
  } } }
  const context = {
    getAppState: () => state,
    setAppState: (updater: (previous: typeof state) => typeof state) => { state = updater(state) },
  }
  let releaseCoder!: () => void
  let releaseReview!: () => void
  let signalCoder!: () => void
  let signalReview!: () => void
  const coderHold = new Promise<void>(resolve => { releaseCoder = resolve })
  const reviewHold = new Promise<void>(resolve => { releaseReview = resolve })
  const coderStarted = new Promise<void>(resolve => { signalCoder = resolve })
  const reviewStarted = new Promise<void>(resolve => { signalReview = resolve })
  let reviews = 0
  const coder = runWithinWorkflowTaskSchedule(workflow, plan, async () => {
    signalCoder()
    await coderHold
    return { status: 'succeeded' as const }
  }, { role: 'coder' })
  await coderStarted
  const review = runWithinWorkflowTaskSchedule(workflow, plan, async () => {
    reviews++
    signalReview()
    await reviewHold
    state.tasks[id] = { ...state.tasks[id], status: 'completed', endTime: Date.now(), result: { content: [{ type: 'text', text: 'Actual independent review result' }] } }
    return { status: 'succeeded' as const }
  }, { role: 'reviewer', onStarted: () => startAsyncAgent(id, context.setAppState) })
  const input = { task_id: id, block: true, timeout: 1 }
  try {
    await TaskOutputTool.call(input, context as never, undefined as never, undefined as never)
    offset = 60_000
    await TaskOutputTool.call(input, context as never, undefined as never, undefined as never)
    expect(state.tasks[id].status).toBe('pending')
    expect(reviews).toBe(0)
    await expect(validateWorkflowTaskSchedule(workflow, plan, 'reviewer')).rejects.toThrow('already queued')
    offset = 120_001
    releaseCoder()
    await reviewStarted
    expect(state.tasks[id].status).toBe('running')
    const waiting = await TaskOutputTool.call(input, context as never, undefined as never, undefined as never)
    expect(waiting.data.retrieval_status).toBe('timeout')
    releaseReview()
    await Promise.all([coder, review])
    const completed = await TaskOutputTool.call(input, context as never, undefined as never, undefined as never)
    expect(completed.data).toMatchObject({ retrieval_status: 'success', task: { status: 'completed', output: 'Actual independent review result' } })
    expect(reviews).toBe(1)
  } finally {
    releaseCoder()
    releaseReview()
    await Promise.all([coder, review])
    clock.mockRestore()
    resetWorkflowTaskSchedulers()
    drainSdkEvents()
  }
}, 60_000)
