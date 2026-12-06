import { expect, test } from 'bun:test'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { startWorkflowStaticPreview } from './workflowStaticPreview.js'
import { resolvePlaywrightExecutablePath } from '../../tools/PlaywrightTool/runtime.js'

test('serves a plain HTML project on an owned loopback port and stops it', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'workflow-static-'))
  let preview: Awaited<ReturnType<typeof startWorkflowStaticPreview>> | undefined
  try {
    await writeFile(path.join(root, 'index.html'), '<h1>阅读清单</h1>')
    await writeFile(path.join(root, 'app.js'), 'console.log("ready!")')
    await writeFile(path.join(root, 'app.mjs'), 'export const ready = true')
    await mkdir(path.join(root, '.workflow'))
    await writeFile(path.join(root, '.workflow', 'private.txt'), 'not public')
    preview = await startWorkflowStaticPreview(root)
    expect(preview.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/)
    expect(await (await fetch(preview.url)).text()).toContain('阅读清单')
    expect((await fetch(preview.url + 'app.js')).headers.get('content-type')).toContain('javascript')
    expect((await fetch(preview.url + 'app.mjs')).headers.get('content-type')).toContain('javascript')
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

const browserExecutable = resolvePlaywrightExecutablePath(undefined, path.resolve('desktop/src-tauri/binaries/browser-runtime'))

test.skipIf(!browserExecutable)('managed static preview executes real ES modules and local imports in Chromium', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'workflow-static-modules-'))
  let preview: Awaited<ReturnType<typeof startWorkflowStaticPreview>> | undefined
  try {
    await writeFile(path.join(root, 'index.html'), '<link rel="stylesheet" href="/style.css"><button id="run">Run</button><p id="result">waiting</p><script type="module" src="/APP.MJS"></script>')
    await writeFile(path.join(root, 'APP.MJS'), 'import { message } from "./message.mjs"; document.querySelector("#run").onclick = () => document.querySelector("#result").textContent = message')
    await writeFile(path.join(root, 'message.mjs'), 'export const message = "module ready"')
    await writeFile(path.join(root, 'style.css'), 'button { color: rgb(1, 2, 3) }')
    preview = await startWorkflowStaticPreview(root)
    const executablePath = browserExecutable!
    const script = `const {chromium}=require(${JSON.stringify(path.resolve('desktop/src-tauri/binaries/browser-runtime/playwright/node_modules/playwright'))});
      (async()=>{const browser=await chromium.launch({headless:true,executablePath:${JSON.stringify(executablePath)}});
      try{const page=await browser.newPage();const errors=[];page.on('console',m=>{if(m.type()==='error'&&!m.text().includes('404'))errors.push(m.text())});
      await page.goto(${JSON.stringify(preview.url)},{waitUntil:'networkidle'});await page.locator('#run').click();
      const text=await page.locator('#result').innerText();const color=await page.locator('#run').evaluate(e=>getComputedStyle(e).color);
      if(text!=='module ready'||color!=='rgb(1, 2, 3)'||errors.length)throw new Error(JSON.stringify({text,color,errors}));
      }finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1})`
    const proc = Bun.spawn([process.env.CLAUDE_BUNDLED_NODE_EXECUTABLE || Bun.which('node')!, '--eval', script], { stdout: 'pipe', stderr: 'pipe', windowsHide: true })
    const [exitCode, stderr] = await Promise.all([proc.exited, new Response(proc.stderr).text()])
    expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: '' })
  } finally { await preview?.close(); await rm(root, { recursive: true, force: true }) }
}, 30_000)
