import { expect, test } from 'bun:test'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { startWorkflowStaticPreview } from './workflowStaticPreview.js'

test('serves a plain HTML project on an owned loopback port and stops it', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'workflow-static-'))
  let preview: Awaited<ReturnType<typeof startWorkflowStaticPreview>> | undefined
  try {
    await writeFile(path.join(root, 'index.html'), '<h1>阅读清单</h1>')
    await writeFile(path.join(root, 'app.js'), 'console.log("ready!")')
    await mkdir(path.join(root, '.workflow'))
    await writeFile(path.join(root, '.workflow', 'private.txt'), 'not public')
    preview = await startWorkflowStaticPreview(root)
    expect(preview.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/)
    expect(await (await fetch(preview.url)).text()).toContain('阅读清单')
    expect((await fetch(preview.url + 'app.js')).headers.get('content-type')).toContain('javascript')
    expect((await fetch(preview.url + '.workflow/private.txt')).status).toBe(403)
    expect((await fetch(preview.url + '%2e%2e%2fprivate')).status).toBe(403)
    expect((await fetch(preview.url + 'missing')).status).toBe(404)
    expect((await fetch(preview.url, { method: 'POST' })).status).toBe(405)
    expect((await fetch(preview.url, { method: 'HEAD' })).status).toBe(200)
    const url = preview.url
    await preview.close(); preview = undefined
    await expect(fetch(url)).rejects.toThrow()
  } finally { await preview?.close(); await rm(root, { recursive: true, force: true }) }
})
