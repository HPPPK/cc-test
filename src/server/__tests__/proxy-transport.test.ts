import { expect, spyOn, test } from 'bun:test'
import { ProviderService } from '../services/providerService.js'
import { handleProxyRequest } from '../proxy/handler.js'

for (const apiFormat of ['openai_chat', 'openai_responses'] as const) {
  test(`${apiFormat} request keeps SSE transport live and cancels the original upstream without retry`, async () => {
    let cancelled: unknown
    let calls = 0
    const provider = spyOn(ProviderService.prototype, 'getProviderForProxy').mockResolvedValue({ baseUrl: 'https://fixture.invalid', apiKey: 'fixture-only', apiFormat })
    const upstream = new ReadableStream<Uint8Array>({ start(controller) {
      const event = apiFormat === 'openai_chat'
        ? 'data: {"id":"fixture","model":"fixture","choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":null}]}\n\n'
        : 'event: response.created\ndata: {"model":"fixture"}\n\n'
      controller.enqueue(new TextEncoder().encode(event))
    }, cancel(reason) { cancelled = reason } })
    const fixtureFetch = Object.assign(async () => { calls++; return new Response(upstream) }, { preconnect: globalThis.fetch.preconnect })
    const fetcher = spyOn(globalThis, 'fetch').mockImplementation(fixtureFetch)
    try {
      const url = new URL('http://localhost/proxy/v1/messages')
      const response = await handleProxyRequest(new Request(url, { method: 'POST', body: JSON.stringify({ model: 'fixture', stream: true, max_tokens: 128, messages: [{ role: 'user', content: 'fixture' }] }) }), url)
      expect(response.status).toBe(200)
      expect(response.headers.get('Content-Type')).toBe('text/event-stream')
      const reader = response.body!.getReader()
      expect(new TextDecoder().decode((await reader.read()).value)).toContain('message_start')
      expect(new TextDecoder().decode((await reader.read()).value)).toBe('event: ping\ndata: {"type":"ping"}\n\n')
      await reader.cancel('operator stopped original request')
      expect(cancelled).toBe('operator stopped original request')
      expect(calls).toBe(1)
    } finally { fetcher.mockRestore(); provider.mockRestore() }
  }, 25_000)
}
