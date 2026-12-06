import { expect, test } from 'bun:test'
import { withAnthropicSseTransport } from './anthropicSseTransport.js'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

test('silent translated output carries transport pings without fabricated model progress', async () => {
  let source: ReadableStreamDefaultController<Uint8Array> | undefined
  const upstream = new ReadableStream<Uint8Array>({ start(controller) { source = controller } })
  const reader = withAnthropicSseTransport(upstream, 5).getReader()
  expect(decoder.decode((await reader.read()).value)).toBe('event: ping\ndata: {"type":"ping"}\n\n')
  const content = 'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"actual"}}\n\n'
  source!.enqueue(encoder.encode(content))
  expect(decoder.decode((await reader.read()).value)).toBe(content)
  source!.close()
  expect((await reader.read()).done).toBe(true)
})

test('transport cancellation reaches its source once and clears the heartbeat', async () => {
  let reason: unknown
  const upstream = new ReadableStream<Uint8Array>({ cancel(value) { reason = value } })
  const reader = withAnthropicSseTransport(upstream, 5).getReader()
  await reader.read()
  await reader.cancel('user stopped')
  expect(reason).toBe('user stopped')
  expect((await reader.read()).done).toBe(true)
  await Bun.sleep(15)
})

test('source errors propagate as errors, never successful completion or retry', async () => {
  const upstream = new ReadableStream<Uint8Array>({ start(controller) { controller.error(new Error('upstream disconnected')) } })
  const reader = withAnthropicSseTransport(upstream, 5).getReader()
  await expect(reader.read()).rejects.toThrow('upstream disconnected')
  await Bun.sleep(15)
})
