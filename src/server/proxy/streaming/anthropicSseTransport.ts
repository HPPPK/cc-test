/** Keep a retained SSE connection alive without inventing model activity.
 * Pings are protocol transport only: they contain no tokens, tools or progress.
 * The existing upstream deadline/error policy remains authoritative.
 */
export function withAnthropicSseTransport(
  source: ReadableStream<Uint8Array>,
  keepaliveIntervalMs = 15_000,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  let reader: ReadableStreamDefaultReader<Uint8Array>
  let finished = false
  let lastOutput = Date.now()
  let heartbeat: ReturnType<typeof setInterval>
  const finish = () => { finished = true; clearInterval(heartbeat) }
  return new ReadableStream({
    start(controller) {
      reader = source.getReader()
      heartbeat = setInterval(() => {
        if (!finished && Date.now() - lastOutput >= keepaliveIntervalMs) {
          controller.enqueue(encoder.encode('event: ping\ndata: {"type":"ping"}\n\n'))
          lastOutput = Date.now()
        }
      }, keepaliveIntervalMs)
      // The retained pump and heartbeat share the same EOF/error/cancel lifetime.
      void (async () => {
        try {
          while (!finished) {
            const { done, value } = await reader.read()
            if (finished) break
            if (done) { finish(); controller.close(); break }
            controller.enqueue(value)
            lastOutput = Date.now()
          }
        } catch (error) {
          if (!finished) { finish(); controller.error(error) }
        } finally { reader.releaseLock() }
      })()
    },
    async cancel(reason) { finish(); await reader.cancel(reason) },
  })
}
