import { expect, test } from 'bun:test'
import { mkdtemp, writeFile, mkdir, rm, realpath, symlink, readdir } from 'node:fs/promises'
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

test('compact repeated fill generates exact Unicode boundary input inside the browser runner', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'workflow-repeat-'))
  let filled = ''
  const page = {
    setDefaultTimeout() {}, on() {}, goto: async () => {}, screenshot: async () => {},
    locator: () => ({ fill: async (value: string) => { filled = value }, innerText: async () => 'fixture' }),
    evaluate: async () => ({ viewportWidth: 390, documentWidth: 390, bodyWidth: 390, horizontalOverflow: false, clockTime: '2026-12-06T00:00:00Z' }),
  }
  const browser = { newContext: async () => ({ route: async () => {}, routeWebSocket: async () => {}, newPage: async () => page }), close: async () => {} } as unknown as Browser
  try {
    await writeFile(path.join(root, 'index.html'), '<input id="title">')
    const input = workflowBrowserInput.parse({ actions: [{ type: 'fill', selector: '#title', value: '😀', repeatCount: 61 }] })
    const result = await validateWorkflowInBrowser({ workDir: root, launchBrowser: async () => browser, input })
    expect(filled).toBe('😀'.repeat(61))
    expect(Array.from(filled)).toHaveLength(61)
    expect(result.steps[0]?.action).toEqual({ type: 'fill', selector: '#title', value: '😀', repeatCount: 61 })
    expect(JSON.stringify(result.steps[0]?.action).length).toBeLessThan(100)
    expect(workflowBrowserInput.parse({ actions: [{ type: 'fill', selector: '#title', value: 'old literal' }] }).actions[0]).toEqual({ type: 'fill', selector: '#title', value: 'old literal' })
    for (const repeatCount of [-1, 1.5, 100_001]) expect(workflowBrowserInput.safeParse({ actions: [{ type: 'fill', selector: '#title', value: '😀', repeatCount }] }).success).toBe(false)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('validates action receipts, network boundaries and browser cleanup through the renderer boundary', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'workflow-renderer-'))
  const calls: string[] = []; let text = 'empty'; let closed = false; let routeHandler: any; let wsHandler: any; let errorHandler: any
  const handlers: Record<string, (...args: any[]) => void> = {}
  const page = {
    setDefaultTimeout: (timeout: number) => calls.push('timeout:' + timeout),
    on: (event: string, handler: any) => { handlers[event] = handler; if (event === 'pageerror') errorHandler = handler },
    clock: { install: async () => { calls.push('clock') }, runFor: async () => { text = 'clock advanced' } },
    goto: async (url: string) => { calls.push(url) }, reload: async () => { calls.push('reload') },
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
    const entryUrl = calls.find(value => value.startsWith('http://workflow-'))!
    for (const url of ['data:image/png;base64,x', entryUrl, 'http://127.0.0.1:8000', 'file:///outside.html', new URL('/.workflow/private.html', entryUrl).href]) {
      await routeHandler({ request: () => ({ url: () => url, method: () => 'GET' }), continue: async () => { decisions.push('allow') }, fulfill: async () => { decisions.push('allow') }, abort: async () => { decisions.push('deny') } })
    }
    expect(decisions).toEqual(['allow', 'allow', 'deny', 'deny', 'deny'])
    wsHandler({ url: () => 'ws://127.0.0.1', close: () => { decisions.push('ws-deny') } })
    expect(decisions.at(-1)).toBe('ws-deny')
    closed = false
    page.goto = async () => { errorHandler(new Error('Page runtime failure')) }
    const failed = await validateWorkflowInBrowser({ workDir: root, launchBrowser: async () => browser,
      input: workflowBrowserInput.parse({ actions: [{ type: 'click', selector: '#missing' }] }) })
    expect(failed.status).toBe('needs-work'); expect(failed.pageErrors).toEqual(['Page runtime failure'])
    expect(failed.steps[0]?.error).toBe('Missing selector'); expect(closed).toBe(true)
    page.goto = async () => {
      handlers.console!({ type: () => 'error', text: () => 'CSS failed' })
      handlers.console!({ type: () => 'log', text: () => 'not an error' })
      handlers.requestfailed!({ url: () => 'http://workspace.invalid/app.js', failure: () => ({ errorText: 'net::ERR_FAILED' }) })
    }
    const diagnostic = await validateWorkflowInBrowser({ workDir: root, launchBrowser: async () => browser, input: workflowBrowserInput.parse({}) })
    expect(diagnostic.status).toBe('needs-work')
    expect(diagnostic.consoleErrors).toEqual(['CSS failed'])
    expect(diagnostic.resourceErrors).toEqual(['http://workspace.invalid/app.js: net::ERR_FAILED'])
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

test('bounded control receipts use declared responses and clean up listeners on failure', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'workflow-control-receipts-'))
  const handlers = new Map<string, (dialog: any) => Promise<void>>()
  let currentUrl = '', selected = '', response = '', popupClosed = false
  let routeHandler: any
  const popup = { url: () => 'https://example.org/book', waitForLoadState: async () => {}, close: async () => { popupClosed = true } }
  const page = {
    setDefaultTimeout() {}, on: (event: string, handler: any) => handlers.set(event, handler), removeListener: (event: string) => handlers.delete(event),
    goto: async (url: string) => { currentUrl = url }, url: () => currentUrl, screenshot: async () => {},
    evaluate: async () => ({ viewportWidth: 390, documentWidth: 390, bodyWidth: 390, horizontalOverflow: false, clockTime: '2026-12-06T00:00:00Z' }),
    locator: (selector: string) => ({ innerText: async () => 'fixture', selectOption: async (value: string) => { selected = value }, click: async () => {
      if (selector === '#failure') throw new Error('click failed')
      if (selector === '#dialog') await handlers.get('dialog')?.({ type: () => 'confirm', message: () => 'Delete?', accept: async () => { response = 'accept' }, dismiss: async () => { response = 'dismiss' } })
      if (selector === '#popup') await routeHandler({ request: () => ({ url: popup.url, method: () => 'GET', isNavigationRequest: () => true, frame: () => { throw new Error('initial popup has no frame yet') } }), fulfill: async () => {}, abort: async () => { throw new Error('expected synthetic document') } })
    } }),
  }
  const context = { route: async (_: string, handler: any) => { routeHandler = handler }, routeWebSocket: async () => {}, newPage: async () => page, waitForEvent: async () => popup }
  const browser = { newContext: async () => context, close: async () => {} } as unknown as Browser
  try {
    await writeFile(path.join(root, 'index.html'), 'fixture')
    const result = await validateWorkflowInBrowser({ workDir: root, launchBrowser: async () => browser, input: workflowBrowserInput.parse({ actions: [
      { type: 'select', selector: '#filter', value: 'read' },
      { type: 'click', selector: '#dialog', dialogResponse: 'dismiss' },
      { type: 'click', selector: '#dialog', dialogResponse: 'accept' },
      { type: 'click', selector: '#popup', observeNewTab: true },
    ] }) })
    expect(selected).toBe('read'); expect(response).toBe('accept'); expect(handlers.has('dialog')).toBe(false)
    expect(result.steps[1]?.dialogs?.[0]).toMatchObject({ response: 'dismiss', message: 'Delete?' })
    expect(result.steps[3]?.newTab).toMatchObject({ syntheticResponse: true, contentNotFetched: true, originalPagePreserved: true })
    expect(popupClosed).toBe(true)
    const failed = await validateWorkflowInBrowser({ workDir: root, launchBrowser: async () => browser, input: workflowBrowserInput.parse({ actions: [{ type: 'click', selector: '#failure', dialogResponse: 'accept' }] }) })
    expect(failed.steps[0]?.error).toBe('click failed'); expect(handlers.has('dialog')).toBe(false)
    context.waitForEvent = async () => { throw new Error('no new page observed') }
    const absent = await validateWorkflowInBrowser({ workDir: root, launchBrowser: async () => browser, input: workflowBrowserInput.parse({ actions: [{ type: 'click', selector: '#nothing', observeNewTab: true }] }) })
    expect(absent.steps[0]?.error).toBe('no new page observed')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('fixed DOM inspection bounds values and observes only requested controls', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'workflow-inspection-'))
  class Input { tagName = 'INPUT'; textContent = ''; value = '😀'.repeat(150); checked = true }
  class Textarea { tagName = 'TEXTAREA'; textContent = ''; value = 'note' }
  class Select { tagName = 'SELECT'; textContent = 'Read'; value = 'read' }
  class Anchor { tagName = 'A'; textContent = 'Source'; href = 'https://example.org/book'; target = '_blank'; rel = 'noopener' }
  const nodes: Record<string, unknown> = { '#input': new Input(), '#note': new Textarea(), '#filter': new Select(), '#link': new Anchor() }
  const globals = globalThis as any
  const replacements: Record<string, unknown> = { HTMLInputElement: Input, HTMLTextAreaElement: Textarea, HTMLSelectElement: Select, HTMLAnchorElement: Anchor,
    document: { querySelector: (selector: string) => { if (selector === '[') throw new Error('invalid'); return nodes[selector] ?? null } } }
  const page = { setDefaultTimeout() {}, on() {}, goto: async () => {}, screenshot: async () => {}, locator: () => ({ innerText: async () => 'fixture' }),
    evaluate: async (fn: (arg: unknown) => unknown, arg: unknown) => {
      if (!arg) return { viewportWidth: 390, documentWidth: 390, bodyWidth: 390, horizontalOverflow: false, clockTime: '2026-12-06T00:00:00Z' }
      const previous = Object.fromEntries(Object.keys(replacements).map(key => [key, Object.getOwnPropertyDescriptor(globals, key)]))
      try { for (const [key, value] of Object.entries(replacements)) Object.defineProperty(globals, key, { configurable: true, value }); return fn(arg) }
      finally { for (const key of Object.keys(replacements)) { if (previous[key]) Object.defineProperty(globals, key, previous[key]!); else delete globals[key] } }
    },
  }
  const browser = { newContext: async () => ({ route: async () => {}, routeWebSocket: async () => {}, newPage: async () => page }), close: async () => {} } as unknown as Browser
  try {
    await writeFile(path.join(root, 'index.html'), 'fixture')
    const result = await validateWorkflowInBrowser({ workDir: root, launchBrowser: async () => browser, input: workflowBrowserInput.parse({ inspectSelectors: ['#input', '#note', '#filter', '#link', '#missing', '['] }) })
    expect(result.inspection?.[0]).toMatchObject({ valueLength: 300, codePointLength: 150, valueTruncated: true, checked: true })
    expect(result.inspection?.[0]).toMatchObject({ value: '😀'.repeat(128) })
    expect(result.inspection?.[1]).toMatchObject({ value: 'note', valueTruncated: false })
    expect(result.inspection?.[2]).toMatchObject({ value: 'read' })
    expect(result.inspection?.[3]).toMatchObject({ href: 'https://example.org/book', target: '_blank' })
    expect(result.inspection?.[4]).toEqual({ selector: '#missing', found: false })
    expect(result.inspection?.[5]).toEqual({ selector: '[', found: false, error: 'Invalid selector' })
  } finally { await rm(root, { recursive: true, force: true }) }
})

const browserExecutable = resolvePlaywrightExecutablePath(undefined, path.resolve('desktop/src-tauri/binaries/browser-runtime'))

test.skipIf(!browserExecutable)('portable browser seeds 100 records compactly and proves storage failure, recovery and reload', async () => {
  const previous = process.env.CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE
  process.env.CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE = browserExecutable!
  const root = await mkdtemp(path.join(tmpdir(), 'workflow-storage-browser-'))
  try {
    await writeFile(path.join(root, 'index.html'), `<input id="title"><button id="load">Load</button><button id="save">Save</button><p id="result"></p><script>
      let rows=[]; const result=document.querySelector('#result');
      function load(){try{rows=JSON.parse(localStorage.getItem('list')||'[]');result.textContent='loaded '+rows.length+' '+(rows[0]?.title||'')}catch(e){result.textContent='read-failed'}}
      document.querySelector('#load').onclick=load;
      document.querySelector('#save').onclick=()=>{const next=rows.map((row,i)=>i===0?{...row,title:document.querySelector('#title').value}:row);try{localStorage.setItem('list',JSON.stringify(next));rows=next;result.textContent='saved '+rows.length+' '+rows[0].title}catch(e){result.textContent='write-failed'}};load();
    </script>`)
    const result = await runWorkflowBrowserWithNode({ workDir: root, input: workflowBrowserInput.parse({
      storage: { seed: [{ key: 'list', format: 'json-array', count: 100, itemJson: '{"id":"row-{{index}}","title":"文章{{index}}"}' }] },
      actions: [
        { type: 'storage_fault', mode: 'write' }, { type: 'fill', selector: '#title', value: '恢复后保存' }, { type: 'click', selector: '#save' },
        { type: 'storage_fault', mode: 'none' }, { type: 'click', selector: '#save' }, { type: 'reload' },
        { type: 'storage_fault', mode: 'read' }, { type: 'reload' }, { type: 'storage_fault', mode: 'none' }, { type: 'click', selector: '#load' },
      ],
    }) })
    expect(result.status).toBe('observed')
    expect(result.steps[0]?.storage?.values[0]?.arrayLength).toBe(100)
    expect(result.steps[2]?.body).toContain('write-failed')
    expect(result.steps[2]?.storage?.writeFailures).toBe(1)
    expect(result.steps[2]?.storage?.values[0]?.sha256).toBe(result.steps[0]?.storage?.values[0]?.sha256)
    expect(result.steps[4]?.body).toContain('saved 100 恢复后保存')
    expect(result.steps[5]?.body).toContain('loaded 100 恢复后保存')
    expect(result.steps[7]?.body).toContain('read-failed')
    expect(result.steps[7]?.storage?.readFailures).toBe(1)
    expect(result.body).toContain('loaded 100 恢复后保存')
    expect(result.storage?.faultMode).toBe('none')
    expect(result.pageErrors).toEqual([])
    expect(result.blockedResources).toEqual([])
    const implicit = await runWorkflowBrowserWithNode({ workDir: root, input: workflowBrowserInput.parse({ actions: [{ type: 'storage_fault', mode: 'none' }] }) })
    expect(implicit.storage?.values).toEqual([])
    expect(implicit.storage?.faultMode).toBe('none')
  } finally {
    if (previous === undefined) delete process.env.CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE
    else process.env.CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE = previous
    await rm(root, { recursive: true, force: true })
  }
}, 60_000)

test.skipIf(!browserExecutable)('portable browser proves native selection, dialog decisions and isolated new-tab navigation', async () => {
  const previous = process.env.CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE
  process.env.CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE = browserExecutable!
  const root = await mkdtemp(path.join(tmpdir(), 'workflow-controls-'))
  try {
    await writeFile(path.join(root, 'index.html'), `<select id="filter"><option value="all">All</option><option value="read">Read</option></select>
      <input id="title"><p id="row">Saved row</p><button id="delete">Delete</button>
      <a id="source" href="https://example.org/book" target="_blank" rel="noopener">Source</a>
      <script>document.querySelector('#delete').onclick=()=>{if(confirm('Delete saved row?'))document.querySelector('#row')?.remove()}</script>`)
    const result = await runWorkflowBrowserWithNode({ workDir: root, input: workflowBrowserInput.parse({
      inspectSelectors: ['#filter', '#title', '#source', '#missing'], actions: [
        { type: 'select', selector: '#filter', value: 'read' },
        { type: 'fill', selector: '#title', value: '😀', repeatCount: 61 },
        { type: 'click', selector: '#delete', dialogResponse: 'dismiss' },
        { type: 'click', selector: '#delete', dialogResponse: 'accept' },
        { type: 'click', selector: '#source', observeNewTab: true },
      ],
    }) })
    expect(result.steps.filter(step => step.status === 'failed')).toEqual([])
    expect({ errors: result.pageErrors, resources: result.resourceErrors, blocked: result.blockedResources, console: result.consoleErrors }).toEqual({ errors: [], resources: [], blocked: [], console: [] })
    expect(result.status).toBe('observed')
    expect(result.steps[0]?.inspection?.[0]).toMatchObject({ selector: '#filter', value: 'read' })
    expect(result.inspection?.[1]).toMatchObject({ valueLength: 122, codePointLength: 61 })
    expect(result.inspection?.[2]).toMatchObject({ href: 'https://example.org/book', target: '_blank', rel: 'noopener' })
    expect(result.inspection?.[3]).toEqual({ selector: '#missing', found: false })
    expect(result.steps[2]?.dialogs).toEqual([{ type: 'confirm', message: 'Delete saved row?', response: 'dismiss' }])
    expect(result.steps[2]?.body).toContain('Saved row')
    expect(result.steps[3]?.dialogs?.[0]?.response).toBe('accept')
    expect(result.steps[3]?.body).not.toContain('Saved row')
    expect(result.steps[4]?.newTab).toMatchObject({ requestedUrl: 'https://example.org/book', observedUrl: 'https://example.org/book', originalPagePreserved: true, syntheticResponse: true, contentNotFetched: true })
    expect(result.blockedResources).toEqual([])
    expect(result.resourceErrors).toEqual([])
    const defaults = await runWorkflowBrowserWithNode({ workDir: root, input: workflowBrowserInput.parse({ actions: [{ type: 'click', selector: '#delete' }] }) })
    expect(defaults.body).toContain('Saved row')
    expect(defaults).not.toHaveProperty('inspection')
    expect(workflowBrowserInput.safeParse({ inspectSelectors: Array(9).fill('input') }).success).toBe(false)
    expect(workflowBrowserInput.safeParse({ actions: [{ type: 'select', selector: '#filter', script: 'arbitrary' }] }).success).toBe(false)
    const invalidSelector = await runWorkflowBrowserWithNode({ workDir: root, input: workflowBrowserInput.parse({ inspectSelectors: ['['] }) })
    expect(invalidSelector.inspection).toEqual([{ selector: '[', found: false, error: 'Invalid selector' }])
    const noDialog = await runWorkflowBrowserWithNode({ workDir: root, input: workflowBrowserInput.parse({ actions: [
      { type: 'click', selector: '#title', dialogResponse: 'accept' },
      { type: 'click', selector: '#delete' },
    ] }) })
    expect(noDialog.body).toContain('Saved row')
    expect(noDialog.steps[0]).not.toHaveProperty('dialogs')
    // No explicit new-tab observation means public navigation remains denied.
    const denied = await runWorkflowBrowserWithNode({ workDir: root, input: workflowBrowserInput.parse({ actions: [{ type: 'click', selector: '#source' }] }) })
    expect(denied.blockedResources).toContain('https://example.org/book')
  } finally {
    if (previous === undefined) delete process.env.CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE
    else process.env.CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE = previous
    await rm(root, { recursive: true, force: true })
  }
}, 60_000)

test.skipIf(!browserExecutable)('portable Node/Chromium expands compact emoji input exactly and reports actual DOM counts', async () => {
  const previous = process.env.CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE
  process.env.CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE = browserExecutable!
  const root = await mkdtemp(path.join(tmpdir(), 'workflow-repeat-browser-'))
  try {
    await writeFile(path.join(root, 'index.html'), '<input id="title"><p id="count"></p><script>title.oninput=()=>{count.textContent=Array.from(title.value).length+" codepoints / "+title.value.length+" UTF16"}</script>')
    const result = await runWorkflowBrowserWithNode({ workDir: root, input: workflowBrowserInput.parse({ actions: [
      { type: 'fill', selector: '#title', value: '😀', repeatCount: 61 },
      { type: 'fill', selector: '#title', value: '中文', repeatCount: 30 },
      { type: 'fill', selector: '#title', value: '😀', repeatCount: 0 },
    ] }) })
    expect(result.status).toBe('observed')
    expect(result.steps[0]?.body).toBe('61 codepoints / 122 UTF16')
    expect(result.steps[1]?.body).toBe('60 codepoints / 60 UTF16')
    expect(result.steps[2]?.body).toBe('0 codepoints / 0 UTF16')
    expect(result.pageErrors).toEqual([])
    expect(workflowBrowserInput.safeParse({ actions: [{ type: 'fill', selector: '#title', value: '😀', repeatCount: 100_000 }] }).success).toBe(false)
  } finally {
    if (previous === undefined) delete process.env.CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE
    else process.env.CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE = previous
    await rm(root, { recursive: true, force: true })
  }
}, 60_000)

test.skipIf(!browserExecutable)('portable runner loads workspace ES modules and styles without opening network access', async () => {
  const previous = process.env.CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE
  process.env.CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE = browserExecutable!
  const root = await mkdtemp(path.join(tmpdir(), 'workflow-modules-'))
  try {
    await mkdir(path.join(root, 'dist', 'assets'), { recursive: true })
    await writeFile(path.join(root, 'dist', 'index.html'), '<link rel="stylesheet" href="./assets/app.css"><main id="app">Not mounted</main><script type="module" src="./assets/app.js"></script>')
    await writeFile(path.join(root, 'dist', 'assets', 'app.css'), 'body { margin: 0 } #app { width: 390px }')
    await writeFile(path.join(root, 'dist', 'assets', 'app.js'), 'app.innerHTML=`<button id="add">Add</button><p id="value">Ready</p>`; add.onclick=()=>{value.textContent="Added"}')
    const result = await runWorkflowBrowserWithNode({ workDir: root, input: workflowBrowserInput.parse({ entry: 'dist/index.html', actions: [{ type: 'click', selector: '#add' }] }) })
    expect(result.status).toBe('observed')
    expect(result.body).toContain('Added')
    expect(result.layout.horizontalOverflow).toBe(false)
    expect(result.pageErrors).toEqual([])
    await writeFile(path.join(root, 'dist', 'assets', 'app.js'), 'console.error("mount failed"); fetch("http://127.0.0.1:1/private").catch(()=>{}); fetch("https://example.com/private").catch(()=>{})')
    const failed = await runWorkflowBrowserWithNode({ workDir: root, input: workflowBrowserInput.parse({ entry: 'dist/index.html' }) })
    expect(failed.status).toBe('needs-work')
    expect(failed.consoleErrors).toContain('mount failed')
    expect(failed.blockedResources).toContain('http://127.0.0.1:1/private')
    expect(failed.blockedResources).toContain('https://example.com/private')
  } finally {
    if (previous === undefined) delete process.env.CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE
    else process.env.CC_JIANGXIA_VISUAL_QA_BROWSER_EXECUTABLE = previous
    await rm(root, { recursive: true, force: true })
  }
}, 60_000)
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
