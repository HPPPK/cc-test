import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'
import type { ServerWebSocket } from 'bun'
import { __resetWebSocketHandlerStateForTests, handleWebSocket, sendToSession, translateCliMessage, type WebSocketData } from '../ws/handler'
import { conversationService } from '../services/conversationService'
import { computerUseApprovalService } from '../services/computerUseApprovalService'
import { expertHumanVerificationService } from '../services/expertHumanVerificationService'
import { getSessionChatState, setSessionChatState } from '../api/conversations'

afterEach(() => {
  __resetWebSocketHandlerStateForTests()
  mock.restore()
})

describe('desktop model request translation', () => {
  it('drops late preparation and retry events after an actual stop request', async () => {
    const sessionId = `request-stopped-${crypto.randomUUID()}`
    spyOn(conversationService, 'hasSession').mockReturnValue(false)
    const ws = { data: { sessionId, channel: 'client' }, send: mock(() => 1) } as unknown as ServerWebSocket<WebSocketData>
    await handleWebSocket.message(ws, JSON.stringify({ type: 'stop_generation' }))
    expect(getSessionChatState(sessionId)).toBe('idle')
    for (const event of [
      { type: 'system', subtype: 'model_request', phase: 'preparing', observed_at: 100 },
      { type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 10, retry_delay_ms: 500 },
    ]) {
      expect(translateCliMessage(event, sessionId)).toEqual([])
    }
    expect(getSessionChatState(sessionId)).toBe('idle')
  })

  it.each(['cli', 'computer-use', 'verification'] as const)('keeps an actual %s permission ahead of a model request in server session status', boundary => {
    const sessionId = `request-permission-${crypto.randomUUID()}`
    spyOn(conversationService, 'getPendingPermissionRequests').mockReturnValue(boundary === 'cli' ? [{ requestId: 'other', toolName: 'Write', input: {} }] : [])
    spyOn(computerUseApprovalService, 'hasPendingRequest').mockReturnValue(boundary === 'computer-use')
    spyOn(expertHumanVerificationService, 'getPendingRequest').mockReturnValue(boundary === 'verification' ? { requestId: 'verify' } as never : null)
    setSessionChatState(sessionId, 'permission_pending')
    const messages = translateCliMessage({ type: 'system', subtype: 'model_request', phase: 'preparing', observed_at: 100 }, sessionId)
    for (const message of messages) sendToSession(sessionId, message)
    expect(getSessionChatState(sessionId)).toBe('permission_pending')
  })

  it('forwards preparation on both initial and resumed request iterations', () => {
    for (const observed_at of [100, 200]) {
      expect(translateCliMessage({ type: 'system', subtype: 'model_request', phase: 'preparing', observed_at }, 'request-session')).toContainEqual(expect.objectContaining({
        type: 'status', state: 'thinking', modelRequest: { phase: 'preparing', observedAt: observed_at },
      }))
    }
  })
  it('does not swallow an existing SDK retry notification', () => {
    expect(translateCliMessage({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 10, retry_delay_ms: 500, error_status: null }, 'request-session')).toContainEqual(expect.objectContaining({
      type: 'status', state: 'thinking', modelRequest: expect.objectContaining({ phase: 'retrying', attempt: 1, retryDelayMs: 500 }),
    }))
  })
})
