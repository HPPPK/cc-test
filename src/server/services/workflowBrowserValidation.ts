import { z } from 'zod/v4'
import { realpath, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Browser } from 'playwright'

export const workflowBrowserInput = z.strictObject({
  entry: z.string().default('index.html'),
  width: z.number().int().min(320).max(1920).default(390),
  height: z.number().int().min(480).max(1600).default(844),
  clockStart: z.iso.datetime({ offset: true }).optional(),
  timezoneId: z.string().min(1).max(100).optional(),
  actions: z.array(z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('click'), selector: z.string().min(1) }),
    z.strictObject({ type: z.literal('fill'), selector: z.string().min(1), value: z.string() }),
    z.strictObject({ type: z.literal('press'), selector: z.string().min(1), key: z.string().min(1) }),
    z.strictObject({ type: z.literal('reload') }),
    z.strictObject({ type: z.literal('advance_time'), milliseconds: z.number().int().min(0).max(3_600_000) }),
  ])).max(30).default([]),
})
export type WorkflowBrowserInput = z.infer<typeof workflowBrowserInput>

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
  const steps: Array<{ action: unknown; status: 'completed' | 'failed'; body?: string; error?: string }> = []
  try {
    options.signal?.throwIfAborted()
    const context = await browser.newContext({ viewport: { width: input.width, height: input.height }, serviceWorkers: 'block', timezoneId: input.timezoneId })
    await context.routeWebSocket('**/*', route => {
      if (blockedResources.length < 100) blockedResources.push(route.url())
      route.close()
    })
    await context.route('**/*', async route => {
      const url = route.request().url()
      if (url.startsWith('data:')) { await route.continue(); return }
      try {
        const target = await realpath(fileURLToPath(url))
        const relative = path.relative(root, target)
        if (!relative.startsWith('..') && !path.isAbsolute(relative) && !relative.split(path.sep).some(part => part.startsWith('.'))) {
          await route.continue(); return
        }
      } catch {}
      if (blockedResources.length < 100) blockedResources.push(url)
      await route.abort()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(5_000)
    page.on('pageerror', error => { if (pageErrors.length < 30) pageErrors.push(error.message) })
    if (input.clockStart) {
      const start = new Date(input.clockStart)
      // Install just before the requested instant, then pause before loading the
      // app. Real renderer/selector latency must not advance a boundary scenario.
      await page.clock.install({ time: new Date(start.getTime() - 1000) })
      await page.clock.pauseAt(start)
    } else if (input.actions.some(action => action.type === 'advance_time')) await page.clock.install()
    await page.goto(pathToFileURL(entry).href, { waitUntil: 'load', timeout: 15_000 })
    for (const action of input.actions) {
      options.signal?.throwIfAborted()
      try {
        if (action.type === 'click') await page.locator(action.selector).click()
        else if (action.type === 'fill') await page.locator(action.selector).fill(action.value)
        else if (action.type === 'press') await page.locator(action.selector).press(action.key)
        else if (action.type === 'reload') await page.reload({ waitUntil: 'load', timeout: 15_000 })
        else await page.clock.runFor(action.milliseconds)
        steps.push({ action, status: 'completed', body: (await page.locator('body').innerText()).slice(0, 2_000) })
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
    return { status: steps.some(step => step.status === 'failed') || pageErrors.length ? 'needs-work' : 'observed',
      entry, viewport: { width: input.width, height: input.height }, body, steps, screenshotPath, pageErrors, blockedResources, layout, clockTime,
      evidenceBoundary: 'isolated-local-html-interaction; observed actions are not automatic acceptance; advance_time is simulated, not real-device background testing' }
  } finally { options.signal?.removeEventListener('abort', abort); await browser.close() }
}
