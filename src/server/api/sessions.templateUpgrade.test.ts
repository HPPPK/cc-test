import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { handleSessionsApi } from './sessions.js'
import { sessionService } from '../services/sessionService.js'
import { WorkflowTemplateUpgradeService } from '../services/workflowTemplateUpgradeService.js'
import { WorkflowSessionCreateService } from '../services/workflowSessionCreateService.js'
import { conversationService } from '../services/conversationService.js'
import legacyState from '../services/__fixtures__/workflow-sessions/state-with-unknown-fields.json'

const spies: Array<{ mockRestore(): void }> = []
afterEach(() => { for (const spy of spies.splice(0)) spy.mockRestore() })
describe('workflow template upgrade route', () => {
  test('preview is read-only and requires a workflow session', async () => {
    spies.push(spyOn(sessionService, 'getWorkflowSessionMetadata').mockResolvedValue({ workflow: { mode: 'workflow' } } as never))
    const preview = spyOn(WorkflowTemplateUpgradeService.prototype, 'preview').mockResolvedValue({ eligible: false, blockers: ['请先暂停工作流'] } as never)
    spies.push(preview)
    const url = new URL('http://localhost/api/sessions/old/workflow/template-upgrade')
    const response = await handleSessionsApi(new Request(url), url, url.pathname.split('/').filter(Boolean))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ eligible: false, blockers: ['请先暂停工作流'] })
    expect(preview).toHaveBeenCalledWith('old')
  })
  test('rejects incomplete confirmation and surfaces a stale preview as recoverable conflict', async () => {
    spies.push(spyOn(sessionService, 'getWorkflowSessionMetadata').mockResolvedValue({ workflow: { mode: 'workflow' } } as never))
    const confirm = spyOn(WorkflowTemplateUpgradeService.prototype, 'confirm').mockRejectedValue(new Error('请重新预览并确认'))
    spies.push(confirm)
    const url = new URL('http://localhost/api/sessions/old/workflow/template-upgrade')
    const request = (body: unknown) => handleSessionsApi(new Request(url, { method: 'POST', body: JSON.stringify(body) }), url, url.pathname.split('/').filter(Boolean))
    expect((await request({})).status).toBe(400)
    expect(confirm).not.toHaveBeenCalled()
    const response = await request({ stateVersion: 7, confirmationId: 'receipt', targetHash: 'target' })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ message: '请重新预览并确认' })
  })
  test('confirmed and replayed upgrades publish the committed summary after metadata saves', async () => {
    const state = { ...legacyState, template: legacyState.templateSnapshot, phases: [], phaseRuns: [], sessionId: 'old', runStatus: 'paused' }
    spies.push(spyOn(sessionService, 'getWorkflowSessionMetadata').mockResolvedValue({ workflow: { mode: 'workflow', statePointer: {} } } as never))
    spies.push(spyOn(sessionService, 'getSession').mockResolvedValue({ workDir: 'fixture' } as never))
    const append = spyOn(WorkflowSessionCreateService.prototype, 'appendWorkflowMetadata').mockResolvedValue(undefined as never)
    spies.push(append)
    const stop = spyOn(conversationService, 'stopSessionAndWait').mockResolvedValue(undefined as never)
    const start = spyOn(conversationService, 'startSession')
    spies.push(stop, start)
    const confirm = spyOn(WorkflowTemplateUpgradeService.prototype, 'confirm').mockResolvedValue({ state, changed: false } as never)
    const preview = spyOn(WorkflowTemplateUpgradeService.prototype, 'preview').mockResolvedValue({ blockers: [] } as never)
    spies.push(confirm, preview)
    const url = new URL('http://localhost/api/sessions/old/workflow/template-upgrade')
    const response = await handleSessionsApi(new Request(url, { method: 'POST', body: JSON.stringify({ stateVersion: 7, confirmationId: 'receipt', targetHash: 'target' }) }), url, url.pathname.split('/').filter(Boolean))
    expect(JSON.stringify(await response.json())).toContain('"changed":false')
    expect(response.status).toBe(200)
    expect(append).toHaveBeenCalledTimes(1)
    expect(stop).toHaveBeenCalledWith('old')
    expect(start).not.toHaveBeenCalled()
    state.runStatus = 'running'
    const resumedResponse = await handleSessionsApi(new Request(url, { method: 'POST', body: JSON.stringify({ stateVersion: 7, confirmationId: 'receipt', targetHash: 'target' }) }), url, url.pathname.split('/').filter(Boolean))
    expect(resumedResponse.status).toBe(200)
    expect(stop).toHaveBeenCalledTimes(1)
    state.runStatus = 'paused'
    preview.mockResolvedValue({ blockers: ['仍有待处理问答'] } as never)
    const pendingReplay = await handleSessionsApi(new Request(url, { method: 'POST', body: JSON.stringify({ stateVersion: 7, confirmationId: 'receipt', targetHash: 'target' }) }), url, url.pathname.split('/').filter(Boolean))
    expect(pendingReplay.status).toBe(200)
    expect(stop).toHaveBeenCalledTimes(1)
  })
})
