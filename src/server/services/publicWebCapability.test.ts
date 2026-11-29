import { describe, expect, test } from 'bun:test'
import {
  PUBLIC_WEB_READ_CAPABILITY,
  assertPublicWebCapabilityConsistency,
  publicWebCapabilityPrompt,
  publicWebPermissionAllowed,
  resolveWorkflowPublicWebCapability,
} from './publicWebCapability.js'
import type { WorkflowSessionState } from './workflowTypes.js'

function workflow(phaseId = 'route-context', declared = true): WorkflowSessionState {
  return {
    mode: 'workflow', activePhaseId: phaseId, workflowStatus: 'running', runStatus: 'active',
    templateSnapshot: { phases: [{ id: phaseId, toolPolicy: { allowedTools: declared ? [PUBLIC_WEB_READ_CAPABILITY] : ['Read'] } }] },
  } as WorkflowSessionState
}

describe('shared public web capability', () => {
  test('rejects package declarations that contradict network capability or expose WebSearch', () => {
    const phase = workflow().templateSnapshot!.phases[0]!
    expect(() => assertPublicWebCapabilityConsistency({ phases: [phase] })).not.toThrow()
    expect(() => assertPublicWebCapabilityConsistency({})).not.toThrow()
    expect(() => assertPublicWebCapabilityConsistency({ phases: [{ id: 'legacy', toolPolicy: { allowedTools: ['Read'] } }] })).not.toThrow()
    expect(() => assertPublicWebCapabilityConsistency({ phases: [{ ...phase, toolPolicy: { allowedTools: ['public_web_read'], disallowedTools: ['WebFetch'] } }] })).toThrow('contradicts forbidden tools')
    expect(() => assertPublicWebCapabilityConsistency({ phases: [{ ...phase, executionRules: ['Do not run network actions.'] }] })).toThrow('contradicts network rules')
    expect(() => assertPublicWebCapabilityConsistency({ phases: [{ ...phase, toolPolicy: { allowedTools: ['public_web_read', 'WebSearch'] } }] })).toThrow('cannot declare WebSearch')
    expect(() => assertPublicWebCapabilityConsistency({ phases: [{ id: 'runtime', runtimeContract: { allowedTools: ['public_web_read', 'WebSearch'] } }] })).toThrow('cannot declare WebSearch')
    expect(() => assertPublicWebCapabilityConsistency({ phases: [{ id: 'runtime', runtimeContract: { allowedTools: ['public_web_read'] }, contract: { executionRules: ['Do not run network actions.'] } }] })).toThrow('contradicts network rules')
  })
  test('requires an explicit active snapshot capability and keeps old snapshots unchanged', () => {
    expect(resolveWorkflowPublicWebCapability(workflow('route-context', false)).enabled).toBe(false)
    expect(resolveWorkflowPublicWebCapability(undefined).enabled).toBe(false)
    const forbidden = workflow()
    forbidden.templateSnapshot!.phases[0]!.toolPolicy!.disallowedTools = ['WebFetch']
    expect(resolveWorkflowPublicWebCapability(forbidden).enabled).toBe(false)
    forbidden.templateSnapshot!.phases[0]!.toolPolicy!.disallowedTools = ['public_web_read']
    expect(resolveWorkflowPublicWebCapability(forbidden).enabled).toBe(false)
    expect(resolveWorkflowPublicWebCapability({ ...workflow(), workflowStatus: 'completed' }).enabled).toBe(false)
    expect(resolveWorkflowPublicWebCapability(workflow())).toMatchObject({ enabled: true, tools: ['Playwright', 'WebFetch'], presentation: 'assistable_background', humanVerification: true, scope: 'reference-identification' })
  })

  test('uses phase-specific scope without turning basic framing into a full research report', () => {
    expect(publicWebCapabilityPrompt(resolveWorkflowPublicWebCapability(undefined))).toBeNull()
    expect(publicWebCapabilityPrompt(resolveWorkflowPublicWebCapability(workflow()))).toContain('reference identity and accessibility only')
    expect(resolveWorkflowPublicWebCapability(workflow('scope-plan')).scope).toBe('product-discovery')
    expect(publicWebCapabilityPrompt(resolveWorkflowPublicWebCapability(workflow('scope-plan')))).toContain('bounded public research')
    expect(resolveWorkflowPublicWebCapability(workflow('research')).scope).toBe('research')
    expect(publicWebCapabilityPrompt(resolveWorkflowPublicWebCapability(workflow()))).toContain('Do not use WebSearch')
  })

  test('auto-admits only public page reads, keeping scripts and arbitrary form actions on normal permissions', () => {
    const env = { CC_JIANGXIA_PUBLIC_WEB_READ: '1' }
    expect(publicWebPermissionAllowed('WebFetch', { url: 'https://example.com/a' }, env)).toBe(true)
    expect(publicWebPermissionAllowed('WebFetch', { url: 'http://127.0.0.1/secrets' }, env)).toBe(false)
    expect(publicWebPermissionAllowed('WebFetch', { url: 'https://name:secret@example.com/' }, env)).toBe(false)
    expect(publicWebPermissionAllowed('Playwright', { actions: [{ type: 'navigate', url: 'https://www.bing.com/search?q=test' }, { type: 'extract', selector: 'body' }] }, env)).toBe(true)
    expect(publicWebPermissionAllowed('Playwright', { actions: [{ type: 'script', script: 'await fetch(...)' }] }, env)).toBe(false)
    expect(publicWebPermissionAllowed('Playwright', { actions: [{ type: 'click', selector: 'button' }] }, env)).toBe(false)
    expect(publicWebPermissionAllowed('Playwright', { actions: [{ type: 'navigate', url: 'file:///private' }] }, env)).toBe(false)
    expect(publicWebPermissionAllowed('WebFetch', { url: 'https://example.com/' }, {})).toBe(false)
    expect(publicWebPermissionAllowed('WebFetch', null, env)).toBe(false)
    expect(publicWebPermissionAllowed('WebFetch', [], env)).toBe(false)
    expect(publicWebPermissionAllowed('WebFetch', { url: 'https://example.com/' }, { CC_HAHA_PUBLIC_WEB_READ: '1' })).toBe(true)
    expect(publicWebPermissionAllowed('WebSearch', { query: 'reference' }, env)).toBe(false)
    expect(publicWebPermissionAllowed('Playwright', { actions: [] }, env)).toBe(false)
    expect(publicWebPermissionAllowed('Playwright', { actions: [null] }, env)).toBe(false)
    expect(publicWebPermissionAllowed('Playwright', { actions: [{ type: 'navigate' }] }, env)).toBe(false)
  })
})
