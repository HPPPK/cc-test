import { hasActiveExpertRuntime } from './expertRuntimeBindingService.js'
import { expertRuntimeSessionStore } from './expertRuntimeSessionStore.js'
import { WorkflowSessionStateService } from './workflowSessionStateService.js'
import { workflowHasPublicWebRead } from './publicWebCapability.js'

export async function isPublicBrowserSessionAuthorized(sessionId: string): Promise<boolean> {
  const expert = await expertRuntimeSessionStore.get(sessionId)
  const policy = expert?.runtimeBinding?.researchBrowserPolicy
  if (hasActiveExpertRuntime(expert) && policy?.desktopHumanVerificationHandoff === true
    && (policy.forceVisiblePlaywright === true || policy.managedPresentationDefault !== undefined)) return true
  const workflow = await new WorkflowSessionStateService().readState(sessionId)
  return workflowHasPublicWebRead(workflow.state)
}
