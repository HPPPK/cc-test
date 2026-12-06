import { describe, expect, it } from 'bun:test'
import { translateModelRequestProgress } from './modelRequestProgress'

describe('model request lifecycle', () => {
  it('exposes preparation without claiming an HTTP request was sent', () => {
    expect(translateModelRequestProgress({ subtype: 'model_request', phase: 'preparing', observed_at: 123 })).toEqual([{
      type: 'status', state: 'thinking', modelRequest: { phase: 'preparing', observedAt: 123 },
    }])
  })
  it('reports only the SDK retry already observed', () => {
    expect(translateModelRequestProgress({ subtype: 'api_retry', attempt: 1, max_retries: 10, retry_delay_ms: 500 }, 456)).toEqual([{
      type: 'status', state: 'thinking', modelRequest: { phase: 'retrying', observedAt: 456, attempt: 1, maxRetries: 10, retryDelayMs: 500 },
    }])
  })
  it('ignores unrelated and malformed events', () => {
    expect(translateModelRequestProgress({ subtype: 'init' })).toBeNull()
    expect(translateModelRequestProgress({ subtype: 'model_request', phase: 'sent' })).toBeNull()
  })
})
