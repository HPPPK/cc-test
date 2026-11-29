import { expect, test } from 'bun:test'
import { mkdtemp, writeFile, rm, realpath, symlink, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { resolveWorkflowBrowserEntry, validateWorkflowInBrowser, workflowBrowserInput } from './workflowBrowserValidation.js'
import type { Browser } from 'playwright'
import { runWorkflowBrowserWithNode } from './prototypePreviewNodeBridge.js'
import { resolvePlaywrightExecutablePath } from '../../tools/PlaywrightTool/runtime.js'

test('local validation rejects URLs, parent paths and hidden files before browser launch', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'workflow-entry-'))
  try {
    await writeFile(path.join(root, 'index.html'), 'fixture')
    expect(await resolveWorkflowBrowserEntry(root, 'index.html')).toBe(path.join(await realpath(root), 'index.html'))
    for (const entry of ['../outside.html', 'http://127.0.0.1:8000/', 'file:///private.html', '.workflow/private.html', 'x.js', 'C:/private.html']) {
      await expect(resolveWorkflowBrowserEntry(root, entry)).rejects.toThrow('WORKFLOW_BROWSER_ENTRY_INVALID')
    }
    expect(workflowBrowserInput.safeParse({ actions: [{ type: 'evaluate', script: 'arbitrary' }] }).success).toBe(false)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('validates action receipts, network boundaries and browser cleanup through the renderer boundary', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'workflow-renderer-'))
  const calls: string[] = []; let text = 'empty'; let closed = false; let routeHandler: any; let wsHandler: any; let errorHandler: any
  const page = {
    setDefaultTimeout: (timeout: number) => calls.push('timeout:' + timeout),
    on: (_event: string, handler: unknown) => { errorHandler = handler },
    clock: { install: async () => { calls.push('clock') }, runFor: async () => { text = 'clock advanced' } },
    goto: async () => { calls.push('goto') }, reload: async () => { calls.push('reload') },
    screenshot: async () => { calls.push('screenshot') },
    evaluate: async () => ({ viewportWidth: 390, documentWidth: 390, bodyWidth: 390, horizontalOverflow: false, clockTime: '2026-11-27T16:00:01.000Z' }),
    locator: (selector: string) => ({
      innerText: async () => text,
      fill: async (value: string) => { text = value },
      click: async () => { if (selector === '#missing') throw new Error('Missing selector'); calls.push('click') },
      press: async (key: string) => { calls.push(key) },
    }),
  }
  const browser = { newContext: async () => ({
    route: async (_pattern: string, handler: unknown) => { routeHandler = handler },
    routeWebSocket: async (_pattern: string, handler: unknown) => { wsHandler = handler },
    newPage: async () => page,
  }), close: async () => { closed = true } } as unknown as Browser
  try {
    await writeFile(path.join(root, 'index.html'), '<h1>fixture</h1>')
    const receipt = await validateWorkflowInBrowser({ workDir: root, launchBrowser: async () => browser,
      input: workflowBrowserInput.parse({ actions: [
        { type: 'fill', selector: '#title', value: 'book' }, { type: 'click', selector: '#add' },
        { type: 'press', selector: '#title', key: 'Tab' }, { type: 'reload' }, { type: 'advance_time', milliseconds: 1000 },
      ] }) })
    expect(receipt.status).toBe('observed'); expect(receipt.steps[0]?.body).toBe('book')
    expect(receipt.body).toBe('clock advanced'); expect(closed).toBe(true)
    expect(receipt.layout).toMatchObject({ viewportWidth: 390, horizontalOverflow: false })
    expect(calls).toContain('reload'); expect(calls).toContain('Tab')
    const decisions: string[] = []
    for (const url of ['data:image/png;base64,x', new URL('file:///' + path.join(root, 'index.html').replace(/\\/g, '/')).href, 'http://127.0.0.1:8000', 'file:///outside.html']) {
      await routeHandler({ request: () => ({ url: () => url }), continue: async () => { decisions.push('allow') }, abort: async () => { decisions.push('deny') } })
    }
    expect(decisions).toEqual(['allow', 'allow', 'deny', 'deny'])
    wsHandler({ url: () => 'ws://127.0.0.1', close: () => { decisions.push('ws-deny') } })
    expect(decisions.at(-1)).toBe('ws-deny')
    closed = false
    page.goto = async () => { errorHandler(new Error('Page runtime failure')) }
    const failed = await validateWorkflowInBrowser({ workDir: root, launchBrowser: async () => browser,
      input: workflowBrowserInput.parse({ actions: [{ type: 'click', selector: '#missing' }] }) })
    expect(failed.status).toBe('needs-work'); expect(failed.pageErrors).toEqual(['Page runtime failure'])
    expect(failed.steps[0]?.error).toBe('Missing selector'); expect(closed).toBe(true)
    const abort = new AbortController(); abort.abort()
    await expect(validateWorkflowInBrowser({ workDir: root, launchBrowser: async () => browser, input: workflowBrowserInput.parse({}), signal: abort.signal })).rejects.toThrow()
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('refuses symlinked validation cache before creating anything outside the workspace', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'workflow-cache-'))
  const outside = await mkdtemp(path.join(tmpdir(), 'workflow-outside-'))
  try {
    await writeFile(path.join(root, 'index.html'), '<h1>fixture</h1>')
    await symlink(outside, path.join(root, '.workflow'), process.platform === 'win32' ? 'junction' : 'dir')
    await expect(validateWorkflowInBrowser({ workDir: root, input: workflowBrowserInput.parse({}), launchBrowser: async () => { throw new Error('must not launch') } })).rejects.toThrow('WORKFLOW_BROWSER_CACHE_INVALID')
    expect(await readdir(outside)).toEqual([])
  } finally { await rm(root, { recursive: true, force: true }); await rm(outside, { recursive: true, force: true }) }
})

const browserExecutable = resolvePlaywrightExecutablePath(undefined, path.resolve('desktop/src-tauri/binaries/browser-runtime'))
test.skipIf(!browserExecutable)('portable browser runner performs local interaction, reload and controlled-time checks (requires managed Chromium)', async () => {
  const previousExecutable = process.env.CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE
  process.env.CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE = browserExecutable!
  const root = await mkdtemp(path.join(tmpdir(), 'workflow-browser-'))
  try {
    await writeFile(path.join(root, 'index.html'), `<input id="title"><button id="add">Add</button><p id="value"></p><p id="clock">0</p><p id="day"></p><script>
      value.textContent=localStorage.getItem('title')||'empty';
      add.onclick=()=>{localStorage.setItem('title',title.value);value.textContent=title.value};
      setInterval(()=>{clock.textContent=String(Number(clock.textContent)+1);day.textContent=String(new Date().getDate())},1000);
      fetch('http://127.0.0.1:1/private').catch(()=>{});
    </script>`)
    const result = await runWorkflowBrowserWithNode({ workDir: root, input: workflowBrowserInput.parse({ clockStart: '2026-11-27T23:59:59+08:00', timezoneId: 'Asia/Shanghai', actions: [
      { type: 'fill', selector: '#title', value: '阅读测试' }, { type: 'click', selector: '#add' },
      { type: 'reload' }, { type: 'advance_time', milliseconds: 2000 },
      { type: 'click', selector: '#missing' },
    ] }) })
    expect(result.body).toContain('阅读测试')
    expect(result.steps[2]?.body).toContain('阅读测试')
    expect(result.steps[3]?.body).toContain('2')
    expect(result.steps[3]?.body).toContain('28')
    expect(result.clockTime).toBe('2026-11-27T16:00:01.000Z')
    expect(result.layout).toMatchObject({ viewportWidth: 390, horizontalOverflow: false })
    expect(result.steps[4]?.status).toBe('failed')
    expect(result.status).toBe('needs-work')
    expect(result.blockedResources).toContain('http://127.0.0.1:1/private')
    expect(result.screenshotPath).toContain(path.join(root, '.workflow', 'validation'))
  } finally {
    if (previousExecutable === undefined) delete process.env.CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE
    else process.env.CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE = previousExecutable
    await rm(root, { recursive: true, force: true })
  }
}, 60_000)
