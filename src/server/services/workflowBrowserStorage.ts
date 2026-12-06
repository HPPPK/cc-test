import { z } from 'zod/v4'
import { createHash } from 'node:crypto'
import type { BrowserContext, Page } from 'playwright'

const storageMode = z.enum(['none', 'read', 'write'])
export type WorkflowStorageMode = z.infer<typeof storageMode>
type RawStorageObservation = {
  faultMode: WorkflowStorageMode
  scope: string
  readAttempts: number
  writeAttempts: number
  readFailures: number
  writeFailures: number
  values: Array<{ key: string; present: boolean; rawLength: number; raw: string | null }>
}
type StorageController = { setFault: (mode: WorkflowStorageMode) => void; inspect: (keys: string[]) => RawStorageObservation }
const seed = z.discriminatedUnion('format', [
  z.strictObject({ key: z.string().min(1).max(100), format: z.literal('text'), value: z.string().max(100_000) }),
  z.strictObject({ key: z.string().min(1).max(100), format: z.literal('json-array'), count: z.number().int().min(0).max(1000), itemJson: z.string().min(1).max(4096), containerJson: z.string().min(1).max(4096).optional() }),
])

function expandSeeds(seeds: z.infer<typeof seed>[]) {
  let bytes = 0
  return seeds.map(item => {
    let value: string
    if (item.format === 'text') value = item.value
    else {
      const makeItem = (index: number) => JSON.parse(item.itemJson.replaceAll('{{index}}', String(index)))
      makeItem(0) // Validate even an empty array fixture.
      value = JSON.stringify(Array.from({ length: item.count }, (_, index) => makeItem(index)))
      if (item.containerJson !== undefined) {
        if (item.containerJson.split('{{items}}').length !== 2) throw new Error('containerJson must contain exactly one unquoted {{items}} placeholder')
        value = JSON.stringify(JSON.parse(item.containerJson.replace('{{items}}', value)))
      }
    }
    bytes += Buffer.byteLength(value, 'utf8')
    if (bytes > 1_000_000) throw new Error('Expanded storage fixtures exceed 1000000 bytes')
    return { key: item.key, value }
  })
}

export const workflowStorageConfig = z.strictObject({
  seed: z.array(seed).max(4).default([]),
  observeKeys: z.array(z.string().min(1).max(100)).max(4).default([]),
  initialFault: storageMode.default('none'),
}).superRefine((input, context) => {
  if (new Set(input.seed.map(item => item.key)).size !== input.seed.length) context.addIssue({ code: 'custom', message: 'Storage fixture keys must be unique' })
  if (new Set([...input.seed.map(item => item.key), ...input.observeKeys]).size > 4) context.addIssue({ code: 'custom', message: 'Observe at most 4 distinct storage keys including seeds' })
  try { expandSeeds(input.seed) } catch (error) { context.addIssue({ code: 'custom', message: `Invalid storage fixture: ${error instanceof Error ? error.message : String(error)}` }) }
})

export const WORKFLOW_BROWSER_STORAGE_GUIDANCE = 'When WorkflowBrowser is declared for a validation phase, capacity and storage-failure scenarios can use optional storage.seed for at most 4 keys: format=text with value, or format=json-array with count (0..1000; total expanded fixture data at most 1000000 bytes) and itemJson. Optional containerJson wraps the array in a JSON object using exactly one unquoted {{items}} placeholder (for example a versioned entries object). The runner expands {{index}} from 0 in itemJson; do not spell out 100 records. Fixtures are seeded once in the fresh temporary validation origin and survive reload within this call. storage.observeKeys records bounded stored-value lengths, array counts and SHA-256 hashes (hashScope says full or prefix), not an invented save receipt. Read result.storage in each step and the final result. storage.initialFault=read or write injects a simulated localStorage exception before app startup; storage_fault actions with mode=read/write/none change or clear it, including across reload. Use the app own retry button after clearing a fault. Counters describe the current document and exclude harness observations. This is temporary environment simulation, not a real disk-quota test or user-profile mutation. The 30-action limit and isolation between calls remain unchanged.'

/** Fixed storage instrumentation, confined to the random validation origin. */
export async function installWorkflowStorage(context: BrowserContext, origin: string, config: z.infer<typeof workflowStorageConfig>) {
  const seeds = expandSeeds(config.seed)
  const keys = [...new Set([...seeds.map(item => item.key), ...config.observeKeys])]
  const stateKey = '__workflowStorage_' + crypto.randomUUID().replaceAll('-', '')
  await context.addInitScript(({ origin, seeds, stateKey, initialFault }) => {
    if (location.origin !== origin) return
    const target = localStorage
    const get = Storage.prototype.getItem, set = Storage.prototype.setItem
    if (!sessionStorage.getItem(stateKey + '_seeded')) {
      for (const item of seeds) set.call(target, item.key, item.value)
      sessionStorage.setItem(stateKey + '_seeded', '1')
    }
    const state = {
      faultMode: (sessionStorage.getItem(stateKey + '_fault') ?? initialFault) as WorkflowStorageMode,
      readAttempts: 0, writeAttempts: 0, readFailures: 0, writeFailures: 0,
      setFault(mode: WorkflowStorageMode) { state.faultMode = mode; sessionStorage.setItem(stateKey + '_fault', mode) },
      inspect(keys: string[]) {
        return { faultMode: state.faultMode, scope: 'current-document', readAttempts: state.readAttempts, writeAttempts: state.writeAttempts, readFailures: state.readFailures, writeFailures: state.writeFailures,
          values: keys.map(key => { const raw = get.call(target, key); return { key, present: raw !== null, rawLength: raw?.length ?? 0, raw: raw?.slice(0, 1_000_000) ?? null } }) }
      },
    }
    Storage.prototype.getItem = function(key) {
      if (this === target) {
        state.readAttempts++
        if (state.faultMode === 'read') { state.readFailures++; throw new DOMException('Workflow browser injected localStorage read failure', 'SecurityError') }
      }
      return get.call(this, key)
    }
    Storage.prototype.setItem = function(key, value) {
      if (this === target) {
        state.writeAttempts++
        if (state.faultMode === 'write') { state.writeFailures++; throw new DOMException('Workflow browser injected localStorage write failure', 'QuotaExceededError') }
      }
      return set.call(this, key, value)
    }
    Object.defineProperty(window, stateKey, { configurable: true, value: state })
  }, { origin, seeds, stateKey, initialFault: config.initialFault })
  return {
    async setFault(page: Page, mode: WorkflowStorageMode) {
      await page.evaluate(({ stateKey, mode }) => {
        const state = (window as unknown as Record<string, StorageController>)[stateKey]
        if (!state) throw new Error('WORKFLOW_BROWSER_STORAGE_SETUP_UNAVAILABLE')
        state.setFault(mode)
      }, { stateKey, mode })
    },
    async observe(page: Page) {
      const observation = await page.evaluate(({ stateKey, keys }) => {
        const state = (window as unknown as Record<string, StorageController>)[stateKey]
        if (!state) throw new Error('WORKFLOW_BROWSER_STORAGE_SETUP_UNAVAILABLE')
        return state.inspect(keys)
      }, { stateKey, keys })
      return { ...observation, values: observation.values.map(({ raw, ...item }) => {
        const truncated = item.rawLength > 1_000_000
        let arrayLength: number | undefined
        if (raw !== null && !truncated) { try { const value = JSON.parse(raw); if (Array.isArray(value)) arrayLength = value.length } catch {} }
        return { ...item, sha256: raw === null ? null : createHash('sha256').update(raw).digest('hex'), hashScope: truncated ? 'prefix' : 'full', truncated, ...(arrayLength === undefined ? {} : { arrayLength }) }
      }) }
    },
  }
}

export type WorkflowStorageEvidence = Awaited<ReturnType<Awaited<ReturnType<typeof installWorkflowStorage>>['observe']>>
