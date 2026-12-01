import { api } from './client'
import type { WorkflowSessionStateResponse } from '../types/session'

export type WorkflowTemplateUpgradePreview = {
  sessionId: string
  stateVersion: number
  currentVersion: string
  targetVersion: string
  sourceHash: string
  targetHash: string
  confirmationId: string
  eligible: boolean
  alreadyCurrent: boolean
  changes: string[]
  blockers: string[]
}
const url = (id: string) => `/api/sessions/${encodeURIComponent(id)}/workflow/template-upgrade`
export const previewWorkflowTemplateUpgrade = (id: string) => api.get<WorkflowTemplateUpgradePreview>(url(id))
export const confirmWorkflowTemplateUpgrade = (id: string, preview: WorkflowTemplateUpgradePreview) => api.post<WorkflowSessionStateResponse>(url(id), {
  stateVersion: preview.stateVersion, targetHash: preview.targetHash, confirmationId: preview.confirmationId,
})
