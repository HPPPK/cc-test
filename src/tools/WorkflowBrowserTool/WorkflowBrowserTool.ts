import { buildTool } from '../../Tool.js'
import { getCwd } from '../../utils/cwd.js'
import { getDesktopWorkflowContext, resolveWorkflowRuntimeState } from '../../services/tools/workflowRuntimeStateBridge.js'
import { developmentToolCallViolation, isDevelopmentManagedWorkflowId } from '../../server/services/developmentToolExecutionPolicy.js'
import { workflowHasLocalBrowser } from '../../server/services/workflowToolPolicy.js'
import { workflowBrowserInput } from '../../server/services/workflowBrowserValidation.js'
import { runWorkflowBrowserWithNode } from '../../server/services/prototypePreviewNodeBridge.js'
import type { ToolUseContext } from '../../Tool.js'
import { WORKFLOW_BROWSER_TOOL_NAME } from './constants.js'
import { WORKFLOW_BROWSER_STORAGE_GUIDANCE } from '../../server/services/workflowBrowserStorage.js'

async function requireBinding(context: ToolUseContext) {
  const resolution = await resolveWorkflowRuntimeState((context.getAppState() as { workflow?: unknown }).workflow, { signal: context.abortController.signal })
  if (resolution.source === 'desktop-unavailable') throw new Error('WORKFLOW_STATE_UNAVAILABLE: ' + resolution.reason)
  const state = resolution.state
  if (!state || !isDevelopmentManagedWorkflowId(state.templateIdentity?.id)
    || !['delegate-implement', 'scenario-review', 'local-preview'].includes(state.activePhaseId ?? '')
    || !workflowHasLocalBrowser(state)) {
    throw new Error('WORKFLOW_BROWSER_BINDING_REQUIRED: this phase must declare WorkflowBrowser; old workflow snapshots require an explicit upgrade')
  }
  const violation = developmentToolCallViolation('WorkflowBrowser', {}, state, context.workflowWorkerContract, undefined, Boolean(context.agentId))
  if (violation) throw new Error(violation)
  return state
}

export const WorkflowBrowserTool = buildTool({
  name: WORKFLOW_BROWSER_TOOL_NAME,
  searchHint: 'Test workspace HTML with isolated local browser interactions',
  alwaysLoad: true,
  maxResultSizeChars: 100_000,
  get inputSchema() { return workflowBrowserInput },
  isEnabled() { return Boolean(getDesktopWorkflowContext()) },
  isConcurrencySafe() { return false },
  isReadOnly() { return true },
  async checkPermissions(input) { return { behavior: 'allow' as const, updatedInput: input } },
  userFacingName() { return '本地页面验证' },
  async description() { return 'Observe local HTML behavior in isolated managed Chromium' },
  async prompt() { return WORKFLOW_BROWSER_STORAGE_GUIDANCE + '\n' + 'For declared development workflow validation only. Use workspace-relative HTML entry (default index.html), viewport and at most 30 click/fill/select/press/reload/advance_time/storage_fault actions. Native dropdowns use select with selector and option value. For native confirm/alert, declare click.dialogResponse=accept or dismiss; receipts record actual dialogs, and unspecified clicks retain default dismissal. Optional inspectSelectors (at most 8 CSS selectors) reports bounded actual values, Unicode counts and link attributes after each step. For an intentional new-tab navigation check, use click.observeNewTab=true: the runner intercepts its document with a synthetic placeholder, records requested/observed URL and original-page preservation, and closes that tab. This is navigation evidence, not source content: contentNotFetched=true, no target network request is sent. Workspace assets are served through an intercepted isolated HTTP origin, so built HTML with CSS and ES modules can load without a listening server. For repeated boundary-test text, use fill with a short value and repeatCount (for example value=😀, repeatCount=61); the runner constructs the exact input. Never spell out long repeated test strings. Expanded repeated fill is limited to 100000 UTF-16 characters; original literal fill is unchanged. Each advance_time is at most 3600000ms (one hour). For an exact date-boundary scenario, supply clockStart as ISO datetime with offset and optional IANA timezoneId; the browser clock starts paused at that instant, advancing only through advance_time. Every call starts a fresh isolated browser; include the complete scenario in that call. Inspect body after each action, pageErrors, consoleErrors, resourceErrors, blockedResources, clockTime, measured layout widths/horizontalOverflow and the exact screenshot with Read. These observations are evidence, not automatic acceptance or real phone lock-screen testing. No script/evaluate action, public or private network, external file paths, accounts or daily browser profile. Public research still uses Playwright/WebFetch. The only workspace writes are regenerable screenshots under .workflow/validation; storage fixtures affect only the temporary validation profile.' },
  renderToolUseMessage(input) { return '本地页面验证: ' + input.entry },
  renderToolResultMessage(output) { return '本地页面验证: ' + output.status },
  mapToolResultToToolResultBlockParam(output, toolUseID) { return { type: 'tool_result' as const, tool_use_id: toolUseID, content: JSON.stringify(output) } },
  async call(input, context) {
    const state = await requireBinding(context)
    return { data: await runWorkflowBrowserWithNode({ workDir: context.workflowWorkerContract?.workspaceRoot || state.workspaceRoot || getCwd(), input, signal: context.abortController.signal }) }
  },
})
