import { expect, spyOn, test } from 'bun:test'
import { expertRuntimeSessionStore } from './expertRuntimeSessionStore.js'
import { WorkflowSessionStateService } from './workflowSessionStateService.js'
import { isPublicBrowserSessionAuthorized } from './publicBrowserAuthorization.js'
import type { ExpertSessionMetadata } from './expertPackRegistryService.js'

test('expert handoff requires both a live binding and an explicit usable browser policy', async () => {
  const identity = { expertId: 'research', expertName: 'Research', packId: 'research', packVersion: '1' }
  const metadata: ExpertSessionMetadata = {
    ...identity, mode: 'expert', status: 'active', materialRefs: [], startedAt: '2026-11-26T00:00:00Z', updatedAt: '2026-11-26T00:00:00Z',
    runtimeBinding: { ...identity, schemaVersion: 1, active: true, promptSnapshot: '', skills: [], hostTools: [], tools: [], permissions: [], activatedAt: '2026-11-26T00:00:00Z', researchBrowserPolicy: { sharePlaywrightSessionAcrossAgents: false, desktopHumanVerificationHandoff: true, managedPresentationDefault: 'assistable_background' } },
  }
  const expert = spyOn(expertRuntimeSessionStore, 'get').mockResolvedValue(metadata)
  const read = spyOn(WorkflowSessionStateService.prototype, 'readState').mockResolvedValue({ exists: false, state: null, recoveryStatus: 'state-missing', errorCode: null })
  try {
    expect(await isPublicBrowserSessionAuthorized('expert')).toBe(true)
    expect(read).not.toHaveBeenCalled()
    const policy = metadata.runtimeBinding!.researchBrowserPolicy!
    delete policy.managedPresentationDefault
    expect(await isPublicBrowserSessionAuthorized('expert')).toBe(false)
    policy.forceVisiblePlaywright = true
    expect(await isPublicBrowserSessionAuthorized('expert')).toBe(true)
    policy.desktopHumanVerificationHandoff = false
    expect(await isPublicBrowserSessionAuthorized('expert')).toBe(false)
    policy.desktopHumanVerificationHandoff = true
    metadata.status = 'exited'
    expect(await isPublicBrowserSessionAuthorized('expert')).toBe(false)
  } finally { expert.mockRestore(); read.mockRestore() }
})

test('host browser handoff admits an explicitly authorized workflow and denies old snapshots', async () => {
  const expert = spyOn(expertRuntimeSessionStore, 'get').mockResolvedValue(undefined)
  const state = { mode: 'workflow', activePhaseId: 'route-context', workflowStatus: 'running', templateSnapshot: { phases: [{ id: 'route-context', toolPolicy: { allowedTools: ['public_web_read'] } }] } }
  const read = spyOn(WorkflowSessionStateService.prototype, 'readState').mockResolvedValue({ exists: true, state } as never)
  try {
    expect(await isPublicBrowserSessionAuthorized('workflow')).toBe(true)
    state.templateSnapshot.phases[0]!.toolPolicy.allowedTools = ['Read']
    expect(await isPublicBrowserSessionAuthorized('workflow')).toBe(false)
  } finally { expert.mockRestore(); read.mockRestore() }
})
