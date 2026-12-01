import { expect, test } from 'bun:test'
import { getIsInteractive, setIsInteractive } from '../bootstrap/state.js'
import { drainSdkEvents, emitTaskTerminatedSdk } from './sdkEventQueue.js'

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
