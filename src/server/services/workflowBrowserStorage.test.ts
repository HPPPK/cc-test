import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import type { Browser, BrowserContext, Page } from 'playwright'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { installWorkflowStorage, workflowStorageConfig } from './workflowBrowserStorage.js'
import { validateWorkflowInBrowser, workflowBrowserInput } from './workflowBrowserValidation.js'

test('storage fixtures reject invalid or excessive data before browser execution', () => {
  for (const storage of [
    { seed: [{ key: 'list', format: 'json-array', count: 1001, itemJson: '{}' }] },
    { seed: [{ key: 'list', format: 'json-array', count: 0, itemJson: '{bad' }] },
    { seed: [{ key: 'list', format: 'text', value: 'a' }, { key: 'list', format: 'text', value: 'b' }] },
    { seed: Array.from({ length: 4 }, (_, i) => ({ key: String(i), format: 'json-array', count: 100, itemJson: JSON.stringify('中'.repeat(1500)) })) },
    { observeKeys: ['1', '2', '3', '4', '5'] },
    { seed: [{ key: '1', format: 'text', value: '' }], observeKeys: ['2', '3', '4', '5'] },
    { seed: [{ key: 'list', format: 'text', value: '[]', script: 'arbitrary' }] },
    { seed: [{ key: 'list', format: 'json-array', count: 2, itemJson: '{}', containerJson: '{"items":[]}' }] },
    { seed: [{ key: 'list', format: 'json-array', count: 2, itemJson: '{}', containerJson: '{bad {{items}}' }] },
  ]) expect(workflowStorageConfig.safeParse(storage).success).toBe(false)
  expect(workflowStorageConfig.parse({}).initialFault).toBe('none')
  expect(workflowStorageConfig.safeParse({ seed: [{ key: 'list', format: 'json-array', count: 0, itemJson: 'null' }] }).success).toBe(true)
  expect(workflowStorageConfig.safeParse({ seed: [{ key: 'list', format: 'json-array', count: 101, itemJson: '{"id":"legacy-{{index}}"}' }] }).success).toBe(true)
})

test('temporary storage setup, faults, hashes and reload recovery share one isolated controller', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'workflow-storage-wiring-'))
  const globalObject = globalThis as any
  class FakeStorage {
    values = new Map<string, string>()
    getItem(key: string) { return this.values.get(key) ?? null }
    setItem(key: string, value: string) { this.values.set(key, String(value)) }
  }
  const local = new FakeStorage(), session = new FakeStorage()
  const replacements: Record<string, unknown> = { window: globalObject, Storage: FakeStorage, localStorage: local, sessionStorage: session, location: { origin: 'http://fixture.invalid' } }
  const previous = Object.fromEntries(Object.keys(replacements).map(key => [key, Object.getOwnPropertyDescriptor(globalObject, key)]))
  let init: (arg: any) => void, initArgs: any
  const context = { addInitScript: async (fn: any, args: any) => { init = fn; initArgs = args } } as unknown as BrowserContext
  const page = { evaluate: async (fn: any, arg: any) => fn(arg) } as unknown as Page
  try {
    for (const [key, value] of Object.entries(replacements)) Object.defineProperty(globalObject, key, { configurable: true, value })
    const harness = await installWorkflowStorage(context, 'http://fixture.invalid', workflowStorageConfig.parse({ seed: [{ key: 'list', format: 'json-array', count: 100, itemJson: '{"id":"row-{{index}}","title":"文章{{index}}"}' }] }))
    init!(initArgs)
    expect(JSON.parse(local.getItem('list')!)[99].id).toBe('row-99')
    const original = await harness.observe(page)
    expect(original.values[0]).toMatchObject({ key: 'list', arrayLength: 100, hashScope: 'full' })
    await harness.setFault(page, 'write')
    expect(() => local.setItem('list', '[]')).toThrow('injected localStorage write failure')
    const failed = await harness.observe(page)
    expect(failed.writeFailures).toBe(1)
    expect(failed.values[0]?.sha256).toBe(original.values[0]?.sha256)
    await harness.setFault(page, 'none')
    local.setItem('list', '["recovered"]')
    init!(initArgs)
    expect(local.getItem('list')).toBe('["recovered"]')
    expect((await harness.observe(page)).faultMode).toBe('none')
    await harness.setFault(page, 'read')
    expect(() => local.getItem('list')).toThrow('injected localStorage read failure')
    expect((await harness.observe(page)).readFailures).toBe(1)
    await harness.setFault(page, 'none')
    expect((await harness.observe(page)).values[0]?.sha256).toBe(createHash('sha256').update('["recovered"]').digest('hex'))
    local.setItem('list', 'x'.repeat(1_000_001))
    expect((await harness.observe(page)).values[0]).toMatchObject({ rawLength: 1_000_001, hashScope: 'prefix', truncated: true })
    const next = await installWorkflowStorage(context, 'http://fixture.invalid', workflowStorageConfig.parse({ seed: [{ key: 'other', format: 'text', value: '{bad' }], observeKeys: ['missing'], initialFault: 'read' }))
    globalObject.location.origin = 'https://outside.invalid'
    init!(initArgs)
    expect(local.values.has('other')).toBe(false)
    await expect(next.setFault(page, 'none')).rejects.toThrow('WORKFLOW_BROWSER_STORAGE_SETUP_UNAVAILABLE')
    await expect(next.observe(page)).rejects.toThrow('WORKFLOW_BROWSER_STORAGE_SETUP_UNAVAILABLE')
    globalObject.location.origin = 'http://fixture.invalid'
    init!(initArgs)
    expect(() => local.getItem('other')).toThrow('injected localStorage read failure')
    const corrupt = await next.observe(page)
    expect(corrupt.values[0]).toMatchObject({ key: 'other', rawLength: 4, hashScope: 'full' })
    expect(corrupt.values[1]).toMatchObject({ key: 'missing', present: false, sha256: null })
    await next.setFault(page, 'none')
    const wrapped = await installWorkflowStorage(context, 'http://fixture.invalid', workflowStorageConfig.parse({ seed: [{ key: 'versioned', format: 'json-array', count: 101, itemJson: '{"id":"row-{{index}}"}', containerJson: '{"version":1,"entries":{{items}}}' }] }))
    init!(initArgs)
    const versioned = JSON.parse(local.getItem('versioned')!)
    expect(versioned.version).toBe(1)
    expect(versioned.entries[100].id).toBe('row-100')
    expect((await wrapped.observe(page)).values[0]).not.toHaveProperty('arrayLength')
    await writeFile(path.join(root, 'index.html'), 'fixture')
    const renderer = {
      setDefaultTimeout() {}, on() {}, screenshot: async () => {},
      goto: async (url: string) => { globalObject.location.origin = new URL(url).origin; init!(initArgs) },
      locator: () => ({ innerText: async () => 'fixture' }),
      evaluate: async (fn: any, arg: any) => arg ? fn(arg) : ({ viewportWidth: 390, documentWidth: 390, bodyWidth: 390, horizontalOverflow: false, clockTime: '2026-12-06T00:00:00Z' }),
    }
    const rendererContext = { ...context, route: async () => {}, routeWebSocket: async () => {}, newPage: async () => renderer }
    const browser = { newContext: async () => rendererContext, close: async () => {} } as unknown as Browser
    for (const storage of [{ observeKeys: [] }, undefined]) {
      const result = await validateWorkflowInBrowser({ workDir: root, launchBrowser: async () => browser, input: workflowBrowserInput.parse({ storage, actions: [{ type: 'storage_fault', mode: 'write' }, { type: 'storage_fault', mode: 'none' }] }) })
      expect(result.status).toBe('observed')
      expect(result.steps[0]?.storage?.faultMode).toBe('write')
      expect(result.storage?.faultMode).toBe('none')
      expect(result.storage?.values).toEqual([])
    }
  } finally {
    for (const key of Object.getOwnPropertyNames(globalObject)) if (key.startsWith('__workflowStorage_')) delete globalObject[key]
    for (const key of Object.keys(replacements)) { if (previous[key]) Object.defineProperty(globalObject, key, previous[key]!); else delete globalObject[key] }
    await rm(root, { recursive: true, force: true })
  }
})
