import { afterEach, expect, it, vi } from 'vitest'
import { api } from './client'
import { previewWorkflowTemplateUpgrade, confirmWorkflowTemplateUpgrade } from './workflowTemplateUpgrade'
vi.mock('./client', () => ({ api: { get: vi.fn(), post: vi.fn() } }))
afterEach(() => vi.resetAllMocks())
it('only sends bound preview confirmation to the session upgrade endpoint', async () => {
  await previewWorkflowTemplateUpgrade('a/b')
  expect(api.get).toHaveBeenCalledWith('/api/sessions/a%2Fb/workflow/template-upgrade')
  await confirmWorkflowTemplateUpgrade('a/b', { stateVersion: 7, targetHash: 'target', confirmationId: 'confirmation', sourceHash: 'source' } as never)
  expect(api.post).toHaveBeenCalledWith('/api/sessions/a%2Fb/workflow/template-upgrade', { stateVersion: 7, targetHash: 'target', confirmationId: 'confirmation' })
})
