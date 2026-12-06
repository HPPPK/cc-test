import { describe, expect, it } from 'bun:test'
import { SDKModelRequestMessageSchema } from './coreSchemas'

describe('SDK model request observation', () => {
  it('accepts preparation as a distinct typed system event', () => {
    const event = { type: 'system', subtype: 'model_request', phase: 'preparing', observed_at: 123, uuid: '00000000-0000-4000-8000-000000000001', session_id: 'test', messageKind: 'system_event' } as const
    expect(SDKModelRequestMessageSchema().parse(event)).toEqual(event)
  })
  it('does not pretend preparation proves network dispatch', () => {
    expect(SDKModelRequestMessageSchema().safeParse({ type: 'system', subtype: 'model_request', phase: 'sent', observed_at: 123 }).success).toBe(false)
  })
})
