import type { ServerMessage } from './events'

// Translate observations only. Never sends requests or schedules retries.
export function translateModelRequestProgress(
  message: { subtype?: string; phase?: string; observed_at?: number; attempt?: number; max_retries?: number; retry_delay_ms?: number },
  observedAt = Date.now(),
): ServerMessage[] | null {
  if (message.subtype === 'model_request' && message.phase === 'preparing' && Number.isFinite(message.observed_at)) {
    return [{ type: 'status', state: 'thinking', modelRequest: { phase: 'preparing', observedAt: message.observed_at! } }]
  }
  if (message.subtype === 'api_retry' && Number.isFinite(message.attempt) && Number.isFinite(message.max_retries) && Number.isFinite(message.retry_delay_ms)) {
    return [{ type: 'status', state: 'thinking', modelRequest: {
      phase: 'retrying', observedAt, attempt: message.attempt, maxRetries: message.max_retries, retryDelayMs: message.retry_delay_ms,
    } }]
  }
  return null
}
