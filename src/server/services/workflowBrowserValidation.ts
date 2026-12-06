import { z } from 'zod/v4'
import { realpath, mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Browser, Dialog, Page } from 'playwright'
import { workflowPreviewContentType } from './workflowPreviewContentType.js'
import { installWorkflowStorage, workflowStorageConfig, type WorkflowStorageEvidence } from './workflowBrowserStorage.js'

export const workflowBrowserInput = z.strictObject({
  entry: z.string().default('index.html'),
  width: z.number().int().min(320).max(1920).default(390),
  height: z.number().int().min(480).max(1600).default(844),
  clockStart: z.iso.datetime({ offset: true }).optional(),
  timezoneId: z.string().min(1).max(100).optional(),
  inspectSelectors: z.array(z.string().min(1).max(512)).max(8).optional(),
  storage: workflowStorageConfig.optional(),
  actions: z.array(z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('click'), selector: z.string().min(1), dialogResponse: z.enum(['accept', 'dismiss']).optional(), observeNewTab: z.boolean().optional() }),
    z.strictObject({ type: z.literal('select'), selector: z.string().min(1), value: z.string() }),
    z.strictObject({ type: z.literal('fill'), selector: z.string().min(1), value: z.string(),
      repeatCount: z.number().int().min(0).max(100_000).optional()
        .describe('For repeated boundary-test text, send one short value and the exact repetition count instead of generating a long literal.')
    }).refine(action => action.repeatCount === undefined || action.value.length * action.repeatCount <= 100_000,
      'Expanded repeated fill must not exceed 100000 UTF-16 characters'),
    z.strictObject({ type: z.literal('press'), selector: z.string().min(1), key: z.string().min(1) }),
    z.strictObject({ type: z.literal('reload') }),
    z.strictObject({ type: z.literal('storage_fault'), mode: z.enum(['none', 'read', 'write']) }),
    z.strictObject({ type: z.literal('advance_time'), milliseconds: z.number().int().min(0).max(3_600_000) }),
  ])).max(30).default([]),
})
export type WorkflowBrowserInput = z.infer<typeof workflowBrowserInput>

// Fixed, bounded DOM observations. Selectors are data, never executable scripts.
async function inspectControls(page: Page, selectors: string[] | undefined) {
  if (!selectors) return undefined
  return page.evaluate(selectors => selectors.map(selector => {
    try {
      const node = document.querySelector(selector)
      if (!node) return { selector, found: false }
      const value = node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement ? node.value : undefined
      return { selector, found: true, tag: node.tagName.toLowerCase(), text: (node.textContent ?? '').slice(0, 256),
        ...(value === undefined ? {} : { value: value.slice(0, 256), valueLength: value.length, codePointLength: Array.from(value).length, valueTruncated: value.length > 256 }),
        ...(node instanceof HTMLInputElement ? { checked: node.checked } : {}),
        ...(node instanceof HTMLAnchorElement ? { href: node.href.slice(0, 2048), target: node.target, rel: node.rel } : {}),
      }
    } catch { return { selector, found: false, error: 'Invalid selector' } }
  }), selectors)
}

type DialogReceipt = { type: string; message: string; response: 'accept' | 'dismiss' }
type NewTabReceipt = { requestedUrl?: string; observedUrl: string; originalPagePreserved: boolean; syntheticResponse: boolean; contentNotFetched: true }

export async function resolveWorkflowBrowserEntry(workDir: string, entry: string): Promise<string> {
  if (path.isAbsolute(entry) || entry.includes(':') || entry.replace(/\\/g, '/').split('/').some(part => part.startsWith('.')) || !/\.html?$/i.test(entry)) {
    throw new Error('WORKFLOW_BROWSER_ENTRY_INVALID: use a workspace-relative HTML entry, not a URL or private path')
  }
  const root = await realpath(workDir)
  const target = await realpath(path.resolve(root, entry))
  const relative = path.relative(root, target)
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('WORKFLOW_BROWSER_ENTRY_INVALID: entry escapes the workspace')
  return target
}

/** Isolated local HTML interaction evidence. No public-web/private-network access. */
export async function validateWorkflowInBrowser(options: { workDir: string; input: WorkflowBrowserInput; signal?: AbortSignal; launchBrowser: () => Promise<Browser> }) {
  options.signal?.throwIfAborted()
  const input = workflowBrowserInput.parse(options.input)
  const entry = await resolveWorkflowBrowserEntry(options.workDir, input.entry)
  const root = await realpath(options.workDir)
  // A routed, synthetic origin supports ES modules and localStorage without a
  // listening server or access to any loopback/public service.
  const origin = `http://workflow-${crypto.randomUUID()}.invalid`
  const entryUrl = origin + '/' + path.relative(root, entry).split(path.sep).map(encodeURIComponent).join('/')
  let cache = root
  for (const segment of ['.workflow', 'validation']) {
    const candidate = path.join(cache, segment)
    const resolved = await realpath(candidate).catch(async error => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      await mkdir(candidate); return realpath(candidate)
    })
    if (path.relative(root, resolved).startsWith('..') || path.isAbsolute(path.relative(root, resolved))) {
      throw new Error('WORKFLOW_BROWSER_CACHE_INVALID: validation cache escapes the workspace')
    }
    cache = resolved
  }
  const realFolder = path.join(cache, crypto.randomUUID())
  await mkdir(realFolder)
  options.signal?.throwIfAborted()
  const browser = await options.launchBrowser()
  const abort = () => { void browser.close().catch(() => {}) }
  options.signal?.addEventListener('abort', abort, { once: true })
  const blockedResources: string[] = []; const pageErrors: string[] = []
  const consoleErrors: string[] = []; const resourceErrors: string[] = []
  const steps: Array<{ action: unknown; status: 'completed' | 'failed'; body?: string; error?: string; inspection?: Awaited<ReturnType<typeof inspectControls>>; storage?: WorkflowStorageEvidence; dialogs?: DialogReceipt[]; newTab?: NewTabReceipt }> = []
  try {
    options.signal?.throwIfAborted()
    const context = await browser.newContext({ viewport: { width: input.width, height: input.height }, serviceWorkers: 'block', timezoneId: input.timezoneId })
    const storage = input.storage || input.actions.some(action => action.type === 'storage_fault')
      ? await installWorkflowStorage(context, origin, input.storage ?? workflowStorageConfig.parse({})) : undefined
    let page: Page
    let observingNewTab = false
    const syntheticNavigations = new Set<string>()
    await context.routeWebSocket('**/*', route => {
      if (blockedResources.length < 100) blockedResources.push(route.url())
      route.close()
    })
    await context.route('**/*', async route => {
      const url = route.request().url()
      if (url.startsWith('data:')) { await route.continue(); return }
      try {
        const parsed = new URL(url)
        const request = route.request()
        // An explicitly requested new-tab check proves navigation only. Never
        // contact the target or use this synthetic response as research evidence.
        if (observingNewTab && request.isNavigationRequest() && ['http:', 'https:'].includes(parsed.protocol) && request.method() === 'GET') {
          // Chromium may route a popup's initial document before its Frame is
          // available. Existing main-frame navigations do have a Frame.
          let isNewDocument = false
          try { const frame = request.frame(); isNewDocument = frame.page() !== page && frame === frame.page().mainFrame() }
          catch { isNewDocument = true }
          if (isNewDocument) {
            syntheticNavigations.add(url)
            await route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Isolated navigation observation</title><p>Synthetic response. Target content was not fetched.</p>' })
            return
          }
        }
        if (parsed.origin !== origin || !['GET', 'HEAD'].includes(route.request().method())) {
          throw new Error('Outside validation origin')
        }
        const pathname = decodeURIComponent(parsed.pathname)
        const target = await realpath(path.resolve(root, '.' + pathname))
        const relative = path.relative(root, target)
        if (!relative.startsWith('..') && !path.isAbsolute(relative) && !relative.split(path.sep).some(part => part.startsWith('.'))) {
          await route.fulfill({
            status: 200,
            contentType: workflowPreviewContentType(target),
            body: route.request().method() === 'HEAD' ? Buffer.alloc(0) : await readFile(target),
          })
          return
        }
      } catch {}
      if (blockedResources.length < 100) blockedResources.push(url)
      await route.abort()
    })
    page = await context.newPage()
    page.setDefaultTimeout(5_000)
    page.on('pageerror', error => { if (pageErrors.length < 30) pageErrors.push(error.message) })
    page.on('console', message => { if (message.type() === 'error' && consoleErrors.length < 30) consoleErrors.push(message.text()) })
    page.on('requestfailed', request => { if (resourceErrors.length < 30) resourceErrors.push(`${request.url()}: ${request.failure()?.errorText ?? 'request failed'}`) })
    if (input.clockStart) {
      const start = new Date(input.clockStart)
      // Install just before the requested instant, then pause before loading the
      // app. Real renderer/selector latency must not advance a boundary scenario.
      await page.clock.install({ time: new Date(start.getTime() - 1000) })
      await page.clock.pauseAt(start)
    } else if (input.actions.some(action => action.type === 'advance_time')) await page.clock.install()
    await page.goto(entryUrl, { waitUntil: 'load', timeout: 15_000 })
    for (const action of input.actions) {
      options.signal?.throwIfAborted()
      try {
        const dialogs: DialogReceipt[] = []
        let newTab: NewTabReceipt | undefined
        if (action.type === 'click') {
          const handler = async (dialog: Dialog) => {
            dialogs.push({ type: dialog.type(), message: dialog.message().slice(0, 512), response: action.dialogResponse! })
            if (action.dialogResponse === 'accept') await dialog.accept()
            else await dialog.dismiss()
          }
          if (action.dialogResponse) page.on('dialog', handler)
          const originalUrl = action.observeNewTab ? page.url() : undefined
          observingNewTab = Boolean(action.observeNewTab)
          // Reuse the existing operation timeout; no extra retry/wait policy.
          const popupPromise = action.observeNewTab ? context.waitForEvent('page', { timeout: 5_000 }).then(popup => ({ popup }), error => ({ error })) : undefined
          try {
            await page.locator(action.selector).click()
            if (popupPromise) {
              const result = await popupPromise
              if ('error' in result) throw result.error
              const popup = result.popup
              try {
                await popup.waitForLoadState('domcontentloaded', { timeout: 5_000 })
                newTab = { requestedUrl: syntheticNavigations.has(popup.url()) ? popup.url() : undefined, observedUrl: popup.url(), originalPagePreserved: page.url() === originalUrl, syntheticResponse: syntheticNavigations.has(popup.url()), contentNotFetched: true }
              } finally { await popup.close() }
            }
          } finally {
            observingNewTab = false
            if (action.dialogResponse) page.removeListener('dialog', handler)
          }
        }
        else if (action.type === 'select') await page.locator(action.selector).selectOption(action.value)
        else if (action.type === 'fill') await page.locator(action.selector).fill(action.repeatCount === undefined ? action.value : action.value.repeat(action.repeatCount))
        else if (action.type === 'press') await page.locator(action.selector).press(action.key)
        else if (action.type === 'reload') await page.reload({ waitUntil: 'load', timeout: 15_000 })
        else if (action.type === 'storage_fault') await storage!.setFault(page, action.mode)
        else await page.clock.runFor(action.milliseconds)
        steps.push({ action, status: 'completed', body: (await page.locator('body').innerText()).slice(0, 2_000),
          ...(input.inspectSelectors ? { inspection: await inspectControls(page, input.inspectSelectors) } : {}),
          ...(storage ? { storage: await storage.observe(page) } : {}),
          ...(dialogs.length ? { dialogs } : {}), ...(newTab ? { newTab } : {}) })
      } catch (error) {
        steps.push({ action, status: 'failed', error: error instanceof Error ? error.message : String(error) }); break
      }
    }
    const screenshotPath = path.join(realFolder, 'page.png')
    await page.screenshot({ path: screenshotPath, fullPage: true, timeout: 10_000 })
    const body = (await page.locator('body').innerText()).slice(0, 20_000)
    const observation = await page.evaluate(() => ({
      viewportWidth: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth,
      clockTime: new Date().toISOString(),
    }))
    const { clockTime, ...layout } = observation
    return { status: steps.some(step => step.status === 'failed') || pageErrors.length || consoleErrors.length || resourceErrors.length || blockedResources.length ? 'needs-work' : 'observed',
      entry, viewport: { width: input.width, height: input.height }, body, steps, screenshotPath, pageErrors, consoleErrors, resourceErrors, blockedResources, layout, clockTime,
      ...(input.inspectSelectors ? { inspection: await inspectControls(page, input.inspectSelectors) } : {}),
      ...(storage ? { storage: await storage.observe(page) } : {}),
      evidenceBoundary: 'isolated-local-html-interaction; observed actions are not automatic acceptance; advance_time is simulated, not real-device background testing' }
  } finally { options.signal?.removeEventListener('abort', abort); await browser.close() }
}
