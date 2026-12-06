import { expect, test } from 'bun:test'
import { getIsInteractive, setIsInteractive } from '../bootstrap/state.js'
import { drainSdkEvents, emitTaskTerminatedSdk, shouldEmitQueuedTaskTerminalSdk, subscribeSdkEvents } from './sdkEventQueue.js'

test('pushes terminal events while the parent model has not yielded and cleans up the output sink', () => {
  const interactive = getIsInteractive()
  setIsInteractive(false)
  drainSdkEvents()
  const delivered: unknown[] = []
  emitTaskTerminatedSdk('queued-before-sink', 'completed')
  const unsubscribe = subscribeSdkEvents(() => { delivered.push(...drainSdkEvents()) })
  try {
    expect(delivered).toHaveLength(1)
    emitTaskTerminatedSdk('parent-still-waiting', 'completed', { result: 'done independently' })
    expect(delivered).toHaveLength(2)
    expect(delivered[1]).toMatchObject({ task_id: 'parent-still-waiting', result: 'done independently' })
    expect(drainSdkEvents()).toEqual([])
    unsubscribe()
    emitTaskTerminatedSdk('after-sink-closed', 'failed')
    expect(delivered).toHaveLength(2)
    expect(drainSdkEvents()).toHaveLength(1)
    const broken = subscribeSdkEvents(() => { throw new Error('closed sink') })
    emitTaskTerminatedSdk('fallback-after-closed-sink', 'completed')
    expect(drainSdkEvents()).toHaveLength(1)
    broken()
  } finally {
    unsubscribe()
    drainSdkEvents()
    setIsInteractive(interactive)
  }
})

test('dequeue preserves legacy terminal receipts and suppresses already published or statusless events', () => {
  expect(shouldEmitQueuedTaskTerminalSdk({}, true)).toBe(true)
  expect(shouldEmitQueuedTaskTerminalSdk({ taskTerminalSdkEmitted: false }, true)).toBe(true)
  expect(shouldEmitQueuedTaskTerminalSdk({ taskTerminalSdkEmitted: true }, true)).toBe(false)
  expect(shouldEmitQueuedTaskTerminalSdk({}, false)).toBe(false)
  expect(shouldEmitQueuedTaskTerminalSdk({ taskTerminalSdkEmitted: true }, false)).toBe(false)
})

test('terminal SDK receipts carry retrieved results and preserve legacy receipt shape', () => {
  const interactive = getIsInteractive()
  setIsInteractive(false)
  drainSdkEvents()
  try {
    emitTaskTerminatedSdk('legacy', 'stopped')
    emitTaskTerminatedSdk('retrieved', 'completed', {
      toolUseId: 'owner', result: 'Actual worker evidence',
      usage: { total_tokens: 12, tool_uses: 2, duration_ms: 100 },
    })
    const [legacy, retrieved] = drainSdkEvents()
    expect(legacy).not.toHaveProperty('result')
    expect(legacy).toMatchObject({ task_id: 'legacy', status: 'stopped' })
    expect(retrieved).toMatchObject({ task_id: 'retrieved', tool_use_id: 'owner',
      status: 'completed', result: 'Actual worker evidence',
      usage: { total_tokens: 12, tool_uses: 2, duration_ms: 100 } })
    expect(drainSdkEvents()).toEqual([])
    setIsInteractive(true)
    emitTaskTerminatedSdk('interactive', 'failed', { result: 'TUI-only result' })
    expect(drainSdkEvents()).toEqual([])
  } finally {
    drainSdkEvents()
    setIsInteractive(interactive)
  }
})
