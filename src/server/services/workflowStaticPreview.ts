import { createServer } from 'node:http'
import { readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
}

/** Plain projects need no model-generated shell, Python installation or fixed port. */
export async function startWorkflowStaticPreview(workspace: string): Promise<{ url: string; port: number; close: () => Promise<void> }> {
  const root = await realpath(workspace)
  const server = createServer(async (request, response) => {
    try {
      if (!['GET', 'HEAD'].includes(request.method ?? '')) { response.writeHead(405).end(); return }
      const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://127.0.0.1').pathname)
      if (pathname.includes('\\') || pathname.split('/').some(part => part.startsWith('.'))) { response.writeHead(403).end(); return }
      const target = await realpath(path.join(root, pathname === '/' ? 'index.html' : pathname))
      const relative = path.relative(root, target)
      if (relative.startsWith('..') || path.isAbsolute(relative)) { response.writeHead(403).end(); return }
      if (!(await stat(target)).isFile()) { response.writeHead(404).end(); return }
      response.writeHead(200, { 'content-type': MIME[path.extname(target).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store' })
      response.end(request.method === 'HEAD' ? undefined : await readFile(target))
    } catch (error) {
      response.writeHead(error instanceof URIError ? 400 : 404).end()
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve() })
  })
  const address = server.address()
  if (!address || typeof address === 'string') { server.close(); throw new Error('Local preview did not bind a TCP port') }
  return { port: address.port, url: `http://127.0.0.1:${address.port}/`, close: () => new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve())
    server.closeAllConnections()
  }) }
}
