import type { WorkflowSessionState } from './workflowTypes.js'

// Match the existing capability aliases only for the editor being considered.
// Exact MultiEdit/NotebookEdit bans do not implicitly ban the separate Edit tool.
function explicitlyForbidsEdit(value: string): boolean {
  const raw = value.trim()
  if (raw === 'Edit') return true
  if (['Write', 'MultiEdit', 'NotebookEdit'].includes(raw)) return false
  const normalized = raw.toLowerCase()
  if (normalized.includes('read') || normalized.includes('inspect') || normalized.includes('question')
    || normalized === 'agent' || normalized.includes('subagent')
    || ['bash', 'powershell', 'test', 'build', 'lint'].includes(normalized)
    || normalized.includes('preview') || normalized.includes('terminal') || normalized.includes('command')) return false
  return ['write', 'edit', 'apply_patch'].includes(normalized)
    || normalized.includes('edit') || normalized.includes('repair') || normalized.includes('change')
}

/** Tool visibility and runtime guidance share this narrow declared capability.
 * Path, execution state and preservation of the work-order body remain runtime checks.
 */
export function hasDevelopmentFinalWorkOrderEditCapability(state: WorkflowSessionState | null | undefined): boolean {
  if (!state || state.mode !== 'workflow' || state.activePhaseId !== 'finish-memory'
    || ['completed', 'cancelled', 'failed'].includes(state.workflowStatus ?? '')
    || (state.templateIdentity?.id ?? state.templateSnapshot?.id ?? state.template?.id) !== 'efficient-constrained-dev-debug-workflow-v5') return false
  const phase = state.templateSnapshot?.phases?.find(item => item.id === state.activePhaseId)
  if (!phase) return false
  const policy = phase.toolPolicy
  const runtime = phase.runtimeContract
  const allowedTools = [...(policy?.allowedTools ?? []), ...(runtime?.allowedTools ?? []), ...(runtime?.toolAccess?.allowed ?? [])]
  const allowedActions = runtime?.allowedActions ?? []
  if (![...allowedTools, ...allowedActions].some(value => value.trim().toLowerCase() === 'workflow_artifact_write')) return false
  const forbidden = [...(policy?.disallowedTools ?? []), ...(policy?.forbidden ?? []), ...(runtime?.disallowedTools ?? []), ...(runtime?.toolAccess?.forbidden ?? [])]
  if (forbidden.some(explicitlyForbidsEdit)) return false
  // Structured tool contracts suppress legacy prose inference in workflowToolPolicy.
  // Preserve that same precedence rather than treating a source-code ban as an artifact ban.
  if (![...allowedTools, ...forbidden].some(value => value.trim())) {
    const actions = [...(phase.actionPolicy?.forbiddenActions ?? []), ...(runtime?.forbiddenActions ?? [])]
    if (actions.some(value => {
      const normalized = value.toLowerCase()
      return /(?:create|edit|delete|write).*(?:implementation|source|code|file)/.test(normalized)
        || normalized.includes('implementation coding') || normalized.includes('production edit')
        || normalized.includes('source edit') || normalized.includes('apply_patch') || normalized.includes('apply patch')
    })) return false
  }
  return true
}
