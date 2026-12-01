import type { WorkflowSessionState, WorkflowPhaseDefinition } from './workflowTypes.js'
import { getUnsafePublicBrowserUrlReason } from '../../tools/PlaywrightTool/runtime.js'

export const PUBLIC_WEB_READ_CAPABILITY = 'public_web_read'
export const PUBLIC_WEB_TOOL_NAMES = ['Playwright', 'WebFetch'] as const
export const PUBLIC_WEB_DISCOVERY_FORBIDDEN_TOOLS = ['WebSearch'] as const

function publicWebDeclarations(phase: WorkflowPhaseDefinition | undefined): string[] {
  return [...(phase?.toolPolicy?.allowedTools ?? []), ...(phase?.runtimeContract?.allowedTools ?? []), ...(phase?.runtimeContract?.toolAccess?.allowed ?? []), ...(phase?.runtimeContract?.allowedActions ?? [])]
}

/** Package validation uses the same declaration as runtime exposure. */
export function assertPublicWebCapabilityConsistency(workflow: { phases?: unknown }): void {
  if (!Array.isArray(workflow.phases)) return
  for (const phase of workflow.phases) {
    const state = { mode: 'workflow', activePhaseId: phase.id, workflowStatus: 'running', templateSnapshot: { phases: [phase] } } as WorkflowSessionState
    const declarations = publicWebDeclarations(phase)
    if (!declarations.includes(PUBLIC_WEB_READ_CAPABILITY)) continue
    if (!resolveWorkflowPublicWebCapability(state).enabled) throw new Error(`Public web capability contradicts forbidden tools in phase ${phase.id}`)
    if (declarations.includes('WebSearch')) throw new Error(`Public web capability cannot declare WebSearch in phase ${phase.id}`)
    const rules = JSON.stringify(phase)
    if (/Do not[^"\\]*network actions|"network(?: actions)?"/i.test(rules)) throw new Error(`Public web capability contradicts network rules in phase ${phase.id}`)
  }
}

export type PublicWebCapability = {
  enabled: boolean
  tools: readonly string[]
  presentation: 'assistable_background'
  humanVerification: boolean
  scope: 'reference-identification' | 'product-discovery' | 'research'
}

/** The run's own snapshot is authoritative; upgrading an installed ZIP never changes old runs. */
export function resolveWorkflowPublicWebCapability(state: WorkflowSessionState | null | undefined): PublicWebCapability {
  const phase = state?.templateSnapshot?.phases?.find(candidate => candidate.id === state.activePhaseId)
  const declared = publicWebDeclarations(phase).includes(PUBLIC_WEB_READ_CAPABILITY)
  const forbidden = [
    ...(phase?.toolPolicy?.disallowedTools ?? []),
    ...(phase?.runtimeContract?.toolAccess?.forbidden ?? []),
  ]
  const enabled = Boolean(state?.mode === 'workflow' && state.activePhaseId && declared
    && !['completed', 'cancelled', 'failed'].includes(state.workflowStatus ?? '')
    && !forbidden.includes(PUBLIC_WEB_READ_CAPABILITY)
    && !PUBLIC_WEB_TOOL_NAMES.some(tool => forbidden.includes(tool)))
  return {
    enabled,
    tools: enabled ? PUBLIC_WEB_TOOL_NAMES : [],
    presentation: 'assistable_background',
    humanVerification: enabled,
    scope: state?.activePhaseId === 'route-context' ? 'reference-identification'
      : state?.activePhaseId === 'scope-plan' ? 'product-discovery' : 'research',
  }
}

export function workflowHasPublicWebRead(state: WorkflowSessionState | null | undefined): boolean {
  return resolveWorkflowPublicWebCapability(state).enabled
}

export function publicWebCapabilityPrompt(capability: PublicWebCapability): string | null {
  if (!capability.enabled) return null
  return [
    'Public web reading capability: Playwright discovers sources through public search pages and reads dynamic pages; WebFetch reads a known public URL. Do not use WebSearch or request a search API Key.',
    capability.scope === 'reference-identification'
      ? 'This phase checks reference identity and accessibility only; do not turn framing into detailed gameplay, UI design, implementation planning, or a full research report.'
      : 'Use bounded public research only for unanswered questions that affect the current phase; retain accessible evidence and explicit gaps.',
    'Ordinary public navigation, extraction, waits, scrolling and screenshots are pre-authorized. Prefer navigate to a public search URL for discovery. Arbitrary scripts, form submissions and other operations still use normal permissions.',
    'The managed browser runs in the background without stealing focus. CAPTCHA/login verification uses the dedicated host handoff and the same page; do not ask a normal question, reopen the page, solve the challenge, or continue to another source until the user completes or explicitly skips it.',
    'Distinguish a browser that cannot start, an opened page, readable content, an access-limited page, and no relevant evidence. A navigation success or candidate link is not proof that the referenced product was verified. Preserve URLs and the real access result; do not invent missing evidence.',
  ].join('\n')
}

const PUBLIC_READ_ACTIONS = new Set([
  'navigate', 'reload', 'go_back', 'go_forward', 'new_tab', 'list_tabs', 'switch_tab', 'close_tab',
  'wait', 'wait_for_selector', 'wait_for_url', 'wait_for_load_state', 'scroll', 'scroll_into_view',
  'extract', 'get_attribute', 'get_html', 'count', 'is_visible', 'is_enabled', 'is_checked', 'bounding_box', 'screenshot',
])

/** Does not override user deny rules or the authoritative workflow execution guard. */
export function publicWebPermissionAllowed(tool: string, input: unknown, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.CC_JIANGXIA_PUBLIC_WEB_READ !== '1' && env.CC_HAHA_PUBLIC_WEB_READ !== '1') return false
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false
  const request = input as Record<string, unknown>
  if (tool === 'WebFetch') return typeof request.url === 'string' && !getUnsafePublicBrowserUrlReason(request.url)
  if (tool !== 'Playwright' || !Array.isArray(request.actions) || !request.actions.length) return false
  return request.actions.every(action => {
    if (!action || typeof action !== 'object' || !PUBLIC_READ_ACTIONS.has(action.type)) return false
    return !['navigate', 'new_tab'].includes(action.type)
      || typeof action.url === 'string' && !getUnsafePublicBrowserUrlReason(action.url)
  })
}
