import { realpathSync } from 'node:fs'
import path from 'node:path'
import picomatch from 'picomatch'
import { applyEditToFile } from '../../tools/FileEditTool/utils.js'
import { readFileSyncWithMetadata } from '../../utils/fileRead.js'
import { hasDevelopmentFinalWorkOrderEditCapability } from './developmentFinalWorkOrderCapability.js'
import type { WorkflowSessionState } from './workflowTypes.js'
import { DEPENDENCY_RISK_FINDING_EXAMPLE, DEPENDENCY_RISK_REVIEW_GUIDANCE } from './workflowDependencyRiskPolicy.js'

const DEVELOPMENT_MANAGED_TEMPLATE_IDS = new Set([
  'efficient-constrained-dev-debug-workflow-v5',
  'stradn-managed-development-workflow-v1',
])
export const DEVELOPMENT_BATCH_COMPLETION_ORDER = 'Complete authorized Coder implementation/checks before Reviewer. Coder readyForReview=false means unfinished work; Reviewer needs-fix means same-Batch Coder repair, then Reviewer again. Reviewer pass is not permission for Coder work. Preserve existing approvals, scopes and evidence; return only a concrete uncovered action or blocker to the Leader.'
export const DEVELOPMENT_CODER_RECEIPT_GUIDANCE = 'Coder: return one final JSON receipt, preferably a json code block, with the exact boolean key {"readyForReview":true} or {"readyForReview":false}, alongside changedFiles, checks, blockers and risks. Keep the key inside that JSON object; do not replace it with a Markdown heading, bold bullet or readyForReview=true prose line. True requires completed scoped work and promised checks; otherwise use false and the concrete remaining blocker. No extra handoff file is required.'
export const DEVELOPMENT_REVIEWER_RESULT_GUIDANCE = 'Every Reviewer final answer must include a machine-readable JSON object: {"workflowReview":{"reviewStatus":"pass","requiredFixes":[],"readyForNextBatch":true}}. requiredFixes accepts non-empty strings or finding objects with a concrete issue, fix, requiredChange, requiredAction, suggestedFix, description, detail, or message; include file/location and evidence when relevant. For example: {"workflowReview":{"reviewStatus":"needs-fix","requiredFixes":[{"file":"app/module.py","issue":"Observed incorrect behavior","requiredChange":"Concrete scoped repair or missing validation to perform"}],"readyForNextBatch":false}}. pass requires no fixes and true; needs-fix requires at least one concrete fix or required validation and false. Include evidence, userScenarioChecked, and remainingRisks alongside the result. Do not claim unperformed checks passed. Identify whether each required item is a code defect or missing validation, and distinguish Coder-provided evidence from checks you independently performed. The canonical readiness field is readyForNextBatch.'
export type DevelopmentWorkerContract = {
  sessionId: string
  phaseId: string
  runId?: string
  batchId?: string
  agentId?: string
  role: 'coder' | 'reviewer' | 'qa' | 'debug'
  workspaceRoot: string
  writeScopes: string[]
}

const CONTROL_TOOLS = new Set(['AskUserQuestion', 'request_workflow_route', 'submit_phase_completion', 'TaskOutput', 'TaskStop'])
const WORKER_AUTHORITY_TOOLS = new Set(['Agent', 'Task', 'AskUserQuestion', 'request_workflow_route', 'submit_phase_completion'])
const FILE_MUTATIONS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])
const REVIEW_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'TodoWrite', 'Skill'])
const MANAGED_VALIDATION_OUTPUT_GUIDANCE = 'WorkflowBrowser-generated screenshots and validation receipts in its managed .workflow/validation cache are regenerable tool outputs, not direct product edits outside a Batch write scope. Their existence alone is not a scope violation or a blocker. This does not authorize Write/Edit/Bash changes to that cache or expand product write scopes. Inspect the actual tool receipt and retain its evidence.'
const PHASE_ROLES: Record<string, string[]> = {
  'delegate-implement': ['coder', 'reviewer', 'qa', 'debug'],
  'stradn-delivery': ['coder', 'reviewer', 'qa', 'debug'],
  'scenario-review': ['qa'],
  'local-preview': ['debug'],
}

function phaseForbids(state: WorkflowSessionState, action: string): boolean {
  return state.templateSnapshot?.phases?.find(phase => phase.id === state.activePhaseId)?.runtimeContract?.forbiddenActions?.includes(action) ?? false
}

export function developmentHostManagedPreviewRequired(state: WorkflowSessionState | undefined): boolean {
  return Boolean(state && isDevelopmentManagedWorkflowId(templateId(state)) && state.activePhaseId === 'local-preview' && phaseForbids(state, 'leader-shell-preview'))
}

/** Instructions and dispatch validation share this role/tool policy. */
export function developmentExecutionCapabilityPrompt(state: WorkflowSessionState): string {
  if (!isDevelopmentManagedWorkflowId(templateId(state))) return ''
  if (state.activePhaseId === 'finish-memory') {
    return [
      'Final work order: Read the current .workflow/work-order.md before updating it. Copy the original body verbatim, line for line in its original order, including historical plans and evidence limits; do not paraphrase, correct wording or replace stale facts in place. Append a new final outcome/follow-up section that supersedes historical facts explicitly. On WORKFLOW_WORK_ORDER_CONTEXT_LOSS, restore the exact reported original line and all remaining original body lines.',
      hasDevelopmentFinalWorkOrderEditCapability(state)
        ? 'Prefer exact Edit with a unique unchanged ending anchor to append the final section; update initial header lifecycle metadata with separate small exact Edits. This avoids retranscribing the document. If Write is available in the actual tool pool, it may write only the complete preserved document. Both operations enforce the same original-body preservation check. Other artifacts still require their allowed Write capability; if Write is unavailable, report that concrete limitation rather than expanding Edit beyond the work order. After a rejected full rewrite, Read the current file and use a small append Edit.'
        : 'Use Write for the complete preserved document, updating only initial header lifecycle metadata and appending the final section. This template does not grant an incremental Edit capability.',
      ...(phaseForbids(state, 'duplicate-finish-confirmation') ? ['Final phase: ask at most one next-action question when that decision is still missing. Reuse an accepted finish choice. Do not ask a second conversational close confirmation; submit completion and leave the final user confirmation to the workflow Finish control.'] : []),
    ].join('\n')
  }
  const phaseId = state.activePhaseId === 'delivery-plan' ? 'delegate-implement' : state.activePhaseId ?? ''
  const roles = PHASE_ROLES[phaseId]
  if (!roles) return ''
  return [
    `Runtime role policy for ${phaseId}: ${roles.join(', ')}.`,
    'Each Agent call in this phase must set workflow_role to one of these declared roles.',
    `Reviewer tools: ${[...REVIEW_TOOLS].filter(tool => developmentWorkerToolAllowed(tool, 'reviewer', state)).join(', ')}. Reviewer cannot run Bash, PowerShell or browser actions; assign executable validation to Coder or QA and have Reviewer inspect its evidence.`,
    'Every delivery-plan DAG Batch, including execution_mode="read", has a Coder attempt followed by Reviewer. The execution_mode enum is exactly "read" or "write". Read-only means evidence/check work without product edits; it does not create a Reviewer-only Batch.',
    'QA/Debug are supporting validation/investigation tasks; omit workflow_parallel_plan. Coder/Reviewer follow the full recorded plan and the runtime background-dispatch contract below. Never dispatch a dependent Batch before its prerequisites pass.',
    'Start App / Stop App are desktop UI controls, not callable Agent tools. Coder and QA cannot invoke them. Keep real host-origin start/stop receipts and host preview feedback in the existing local-preview phase. Do not make host Start/Stop receipts an exit condition of a Stage 4 Batch; plan its executable local HTML interaction checks with the declared WorkflowBrowser instead. User authorization to use the desktop preview does not add a missing tool to an Agent. Preserve the later host-preview checks; isolated browser observations do not prove the real host origin or process lifecycle.',
    ...(developmentHostManagedPreviewRequired(state) ? ['Host-managed preview: use the desktop Start App / Stop App controls as the only preview process owner. The Leader has no Bash/PowerShell in this phase. Ask the user to start the host preview, observe its real URL and report feedback once. Plain index.html needs no dependencies or Python. If the host control is unavailable, record that concrete blocker rather than launching another server. Debug may use bounded diagnostic commands for a reported issue, and returns findings without repairs.'] : []),
    'When declared, use WorkflowBrowser for workspace HTML interaction checks; it uses isolated managed Chromium and returns screenshots, action observations and errors. Public-web Playwright cannot access localhost or file URLs. Do not recreate CDP/Edge scripts or request external computer-use access for a local HTML scenario supported by WorkflowBrowser.',
    MANAGED_VALIDATION_OUTPUT_GUIDANCE,
    WORKFLOW_BROWSER_STORAGE_GUIDANCE,
    'On WORKFLOW_TASK_WAIT_STALLED, preserve the batch and logs. Do not repeat unchanged waits, poll the same file indefinitely or launch a duplicate worker; report the concrete blocker and offer explicit retry or pause.',
  ].join('\n')
}

export function isDevelopmentManagedWorkflowId(value: string | undefined): boolean {
  return typeof value === 'string' && DEVELOPMENT_MANAGED_TEMPLATE_IDS.has(value)
}

export function createDevelopmentWorkerContract(
  state: WorkflowSessionState | undefined,
  role: DevelopmentWorkerContract['role'] | undefined,
  workspaceRoot: string,
  batchId?: string,
  writeScopes: string[] = [],
): DevelopmentWorkerContract | undefined {
  if (!isDevelopmentManagedWorkflowId(templateId(state)) || !role || !state?.activePhaseId) return undefined
  return {
    sessionId: state.sessionId, phaseId: state.activePhaseId, runId: state.activeWorkflowRunId,
    role, batchId, workspaceRoot, writeScopes: [...writeScopes],
  }
}

export function isDefaultDevelopmentImplementationWorker(
  state: WorkflowSessionState | undefined,
  role: DevelopmentWorkerContract['role'] | undefined,
): boolean {
  return templateId(state) === 'efficient-constrained-dev-debug-workflow-v5'
    && state?.activePhaseId === 'delegate-implement' && role !== undefined
}

export function developmentWorkerToolAllowed(toolName: string, role: DevelopmentWorkerContract['role'], state?: WorkflowSessionState): boolean {
  if (WORKER_AUTHORITY_TOOLS.has(toolName)) return false
  if (toolName === 'Skill' && isDefaultDevelopmentImplementationWorker(state, role)) return false
  if (role === 'reviewer') return REVIEW_TOOLS.has(toolName)
  return role === 'coder' || !FILE_MUTATIONS.has(toolName)
}

export function developmentWorkerContractPrompt(worker: DevelopmentWorkerContract, state?: WorkflowSessionState): string {
  const canonicalImplementation = isDefaultDevelopmentImplementationWorker(state, worker.role)
    && worker.phaseId === state?.activePhaseId
    && worker.sessionId === state?.sessionId && Boolean(worker.runId) && worker.runId === state?.activeWorkflowRunId
    && PHASE_ROLES[worker.phaseId]?.includes(worker.role)
  return [
    'Default development worker execution contract (runtime enforced)',
    JSON.stringify(worker),
    ...(canonicalImplementation
      && (worker.role === 'coder' || worker.role === 'reviewer') ? [DEVELOPMENT_BATCH_COMPLETION_ORDER, DEPENDENCY_RISK_REVIEW_GUIDANCE, `Dependency finding shape (replace example values with verified facts): ${DEPENDENCY_RISK_FINDING_EXAMPLE}`] : []),
    'Only the Leader can ask the user, delegate, submit phase completion, or route a phase. Return blockers to the Leader.',
    MANAGED_VALIDATION_OUTPUT_GUIDANCE,
    'This is an assigned evidence/implementation lane, not a new independent workflow. Follow the already supplied role and method references within this assignment. Do not start an independent workflow that requires its own user confirmation, session, handoff files, or delegation. If a reference describes those Leader duties, keep them with the Leader and continue the permitted investigation or implementation directly.',
    worker.role === 'reviewer'
      ? `Review files and recorded evidence only. Shell tools are unavailable. Use Coder-provided commands, results and recorded evidence together with source and test reads; identify their source and check they cover this batch. Do not treat unavailable shell access itself as a code defect or require repeating already evidenced checks. If a promised check lacks sufficient evidence, identify the exact missing validation and return it to the Leader for an authorized runner; do not invent a source-code repair or pass unverified behavior.\n${DEVELOPMENT_REVIEWER_RESULT_GUIDANCE}`
      : worker.role === 'coder'
        ? canonicalImplementation
          ? `Direct file mutations must stay within writeScopes. Shell commands still use the existing execution permissions and sandbox; do not use them to bypass scope or disable the sandbox. ${DEVELOPMENT_CODER_RECEIPT_GUIDANCE}`
          : 'Direct file mutations must stay within writeScopes. Shell commands still use the existing execution permissions and sandbox; do not use them to bypass scope or disable the sandbox. Default development Stage 4 Coder completion requires an explicit boolean readyForReview in the final JSON object or a standalone readyForReview: true/false line. Return true only when the scoped work and promised checks are ready for review; return false with the concrete remaining blocker or unperformed check otherwise. Keep the existing files and report; no additional handoff document is required.'
        : 'Validate or investigate only; do not edit files. Return required changes to the Leader for Coder repair.',
    'A tool error is not success. Correct only the identified fields or target and retry; if the contract blocks the task, return the blocker rather than bypassing it.',
  ].join('\n')
}

function discardedFields(raw: unknown, parsed: unknown, prefix = '', depth = 0): string[] {
  if (depth > 12 || !raw || typeof raw !== 'object' || !parsed || typeof parsed !== 'object') return []
  return Object.keys(raw).flatMap(key => {
    const field = prefix ? `${prefix}.${key}` : key
    return Object.prototype.hasOwnProperty.call(parsed, key)
      ? discardedFields((raw as Record<string, unknown>)[key], (parsed as Record<string, unknown>)[key], field, depth + 1)
      : [field]
  }).slice(0, 20)
}

function templateId(state: WorkflowSessionState | undefined): string | undefined {
  return state?.templateIdentity?.id ?? state?.templateSnapshot?.id ?? state?.template?.id
}

// Resolve existing ancestors as well as the final file: a new file inside a
// symlinked directory must not escape a declared task scope.
function canonicalPath(candidate: string): string | null {
  try { return realpathSync(candidate) } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null
    const parent = path.dirname(candidate)
    if (parent === candidate) return null
    const resolved = canonicalPath(parent)
    return resolved ? path.join(resolved, path.basename(candidate)) : null
  }
}

function isChild(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate)
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

function fileWithinScope(file: unknown, worker: DevelopmentWorkerContract): boolean {
  if (typeof file !== 'string' || !file.trim()) return false
  const root = path.resolve(worker.workspaceRoot)
  const target = path.resolve(root, file)
  const canonicalRoot = canonicalPath(root)
  const canonicalTarget = canonicalPath(target)
  if (!canonicalRoot || !canonicalTarget || !isChild(root, target) || !isChild(canonicalRoot, canonicalTarget)) return false
  const relative = path.relative(root, target).split(path.sep).join('/')
  const realRelative = path.relative(canonicalRoot, canonicalTarget).split(path.sep).join('/')
  return worker.writeScopes.some(scope => {
    const normalized = scope.replaceAll('\\', '/').replace(/^\.\//, '')
    if (path.isAbsolute(normalized) || normalized.startsWith('!') || /^[A-Za-z]:/.test(normalized) || normalized.split('/').includes('..')) return false
    const prefix = normalized.replace(/\/$/, '') + '/'
    if ((relative === normalized || relative.startsWith(prefix)) && (realRelative === normalized || realRelative.startsWith(prefix))) return true
    return picomatch.isMatch(relative, normalized, { dot: true }) && picomatch.isMatch(realRelative, normalized, { dot: true })
  })
}

export function developmentArtifactWriteAllowed(workspaceRoot: string, file: unknown): boolean {
  return fileWithinScope(file, { sessionId: '', phaseId: '', role: 'coder', workspaceRoot, writeScopes: ['.workflow/**'] })
}

function finalWorkOrderViolation(toolName: string, input: Record<string, unknown>, state: WorkflowSessionState): string | null {
  if (state.activePhaseId !== 'finish-memory' || !FILE_MUTATIONS.has(toolName) || !state.workspaceRoot || typeof input.file_path !== 'string') return null
  const target = path.resolve(state.workspaceRoot, input.file_path)
  const expected = path.resolve(state.workspaceRoot, '.workflow/work-order.md')
  const identity = (value: string) => process.platform === 'win32' ? value.toLowerCase() : value
  if (identity(canonicalPath(target) ?? target) !== identity(canonicalPath(expected) ?? expected)
    || (toolName === 'Edit' && !developmentArtifactWriteAllowed(state.workspaceRoot, target))) {
    return toolName === 'Edit'
      ? 'WORKFLOW_WORK_ORDER_EDIT_SCOPE: Final-stage Edit is limited to the current workspace .workflow/work-order.md. Use Write for other allowed workflow artifacts; production files remain protected. No file was modified.'
      : null
  }
  if (toolName !== 'Write' && toolName !== 'Edit') {
    return 'WORKFLOW_WORK_ORDER_CONTEXT_LOSS: Read the existing work-order.md, use a small exact Edit to append the final outcome or update header lifecycle metadata, or Write the complete preserved document. No file was modified.'
  }
  let existing: string
  try { existing = readFileSyncWithMetadata(target).content } catch {
    return 'WORKFLOW_WORK_ORDER_CONTEXT_UNAVAILABLE: The accepted work-order.md could not be read. Restore or locate the accepted work order before finalizing; do not replace missing context with a summary. No file was modified.'
  }
  let content: string
  if (toolName === 'Edit') {
    const old = input.old_string
    const next = input.new_string
    if (typeof old !== 'string' || !old || typeof next !== 'string'
      || (input.replace_all !== undefined && typeof input.replace_all !== 'boolean')
      || !existing.includes(old) || (input.replace_all !== true && existing.split(old).length !== 2)) {
      return 'WORKFLOW_WORK_ORDER_CONTEXT_LOSS: Final work-order Edit requires an exact, nonempty, unique old_string copied from the latest Read (or explicit replace_all). Use the unchanged ending as the anchor for appending; do not replace the accepted body. No file was modified.'
    }
    // Reuse the real Edit tool's literal replacement and deletion semantics.
    // Exact matches avoid its quote-normalization fallback; normal freshness
    // and permission validation still run in FileEditTool before disk mutation.
    content = applyEditToFile(existing, old, next, input.replace_all === true)
  } else {
    if (typeof input.content !== 'string') return 'WORKFLOW_WORK_ORDER_CONTEXT_LOSS: Write requires the complete preserved work-order content. No file was modified.'
    content = input.content
  }
  const meaningful = (value: string) => {
    let header = true
    let hasTitle = false
    let fence: string | undefined
    return value.replaceAll('\r\n', '\n').split('\n').map((text, index) => ({ text, line: index + 1 })).filter(({ text: line }) => {
      const marker = line.trim().match(/^(`{3,}|~{3,})/)
      if (marker) {
        if (!fence) fence = marker[1]![0]
        else if (marker[1]![0] === fence) fence = undefined
        return true
      }
      const heading = !fence && line.match(/^\s*(#+)\s/)
      if (heading) {
        if (hasTitle || heading[1]!.length > 1) header = false
        hasTitle = true
      }
      const lifecycle = header && !fence && /^\s*(?:[-*]\s+)?(?:status|currentPhaseId|finalStatus|followUpSuggestions|updatedAt|阶段状态|当前阶段目标|当前阶段边界)\s*[:：]/.test(line)
      return Boolean(line.trim()) && !lifecycle
    })
  }
  const proposed = meaningful(content).map(line => line.text)
  let cursor = 0
  for (const line of meaningful(existing)) {
    while (cursor < proposed.length && proposed[cursor] !== line.text) cursor++
    if (cursor === proposed.length) return `WORKFLOW_WORK_ORDER_CONTEXT_LOSS: Missing, altered or reordered original line ${line.line}: ${JSON.stringify(line.text.slice(0, 240))}. Copy the original body verbatim in order, including historical facts; update only initial header lifecycle metadata and append a new final outcome instead of rewriting accepted sections. Read the current file to restore this line and all remaining original lines. No file was modified.`
    cursor++
  }
  return null
}

/** Validates actual execution, independently of what the model was shown. */
export function developmentToolCallViolation(
  toolName: string,
  input: Record<string, unknown>,
  state?: WorkflowSessionState,
  worker?: DevelopmentWorkerContract,
  parsedInput?: Record<string, unknown>,
  isSubagent = false,
): string | null {
  if (worker && (!isDevelopmentManagedWorkflowId(templateId(state)) || state?.sessionId !== worker.sessionId || state?.activePhaseId !== worker.phaseId
    || (worker.runId !== undefined && state?.activeWorkflowRunId !== worker.runId))) {
    return 'WORKFLOW_WORKER_STALE: This worker no longer owns the active workflow phase. Stop and return its result to the Leader; do not execute another tool.'
  }
  if (!isDevelopmentManagedWorkflowId(templateId(state))) return null
  if (isSubagent && !worker) {
    return 'WORKFLOW_WORKER_CONTRACT_REQUIRED: This worker has no current runtime authority. Return to the Leader and relaunch from the validated Batch/role; do not infer permissions from an old transcript.'
  }
  if (worker?.batchId) {
    const task = state?.runtimeContract?.phaseStates?.[worker.phaseId]?.taskSnapshots?.find(candidate =>
      candidate.batchId === worker.batchId && candidate.workflowRole === worker.role)
    if (!task || task.status !== 'running' || !worker.agentId || task.agentRunId !== worker.agentId) {
      return 'WORKFLOW_WORKER_STALE: This Batch is no longer running under this Agent Run. Stop and return to the Leader.'
    }
  }
  if (worker && WORKER_AUTHORITY_TOOLS.has(toolName)) {
    return 'WORKFLOW_WORKER_AUTHORITY: Only the Leader may delegate, ask the user, submit completion, or route a phase. Return blockers and evidence to the Leader.'
  }
  if ((state?.pendingConfirmation || ['paused', 'waiting_for_user', 'blocked', 'stopped', 'cancelled'].includes(state?.runStatus ?? '')
    || ['pending-confirmation', 'completed', 'cancelled', 'failed'].includes(state?.workflowStatus ?? '')) && !CONTROL_TOOLS.has(toolName)) {
    return 'WORKFLOW_EXECUTION_SUSPENDED: No business tool was executed. Wait for the Leader/user to resume or resolve the current workflow state.'
  }
  if (!worker && (toolName === 'Bash' || toolName === 'PowerShell') && developmentHostManagedPreviewRequired(state)) {
    return 'WORKFLOW_PREVIEW_HOST_CONTROL_REQUIRED: Use Start App / Stop App and the host-owned preview URL. The Leader must not start or manage another shell preview. For an actual failure, assign bounded read-only Debug diagnosis and return its findings; do not bypass the managed process owner.'
  }
  if (parsedInput) {
    const discarded = discardedFields(input, parsedInput)
    if (discarded.length) return `WORKFLOW_TOOL_FIELDS_INVALID: Remove unsupported fields: ${discarded.join(', ')}. Reissue this tool with its declared schema; no tool was executed.`
  }
  if (!worker && state) {
    const finalOrderError = finalWorkOrderViolation(toolName, input, state)
    if (finalOrderError) return finalOrderError
  }
  if (toolName === 'Skill' && !developmentWorkerToolAllowed(toolName, worker?.role ?? 'coder', worker ? state : undefined)) {
    return 'WORKFLOW_WORKER_SKILL_BOUNDARY: This default development Stage 4 worker is already executing its Leader-authorized assignment. Do not start a nested Skill workflow or request another confirmation/session. Use the already supplied method references and permitted file tools to continue this same task directly; return actual blockers to the Leader. No Skill was invoked.'
  }
  if (worker?.role === 'reviewer' && !REVIEW_TOOLS.has(toolName)) {
    return 'WORKFLOW_WORKER_READ_ONLY: Reviewer may only inspect files and evidence. Return required fixes or missing validation to the Leader; do not execute shell commands or mutation tools.'
  }
  if (worker && worker.role !== 'coder' && FILE_MUTATIONS.has(toolName)) {
    return 'WORKFLOW_WORKER_READ_ONLY: This worker must not edit files. Return the issue and evidence to the Leader for a Coder repair.'
  }
  if (worker?.role === 'coder' && FILE_MUTATIONS.has(toolName) && !fileWithinScope(input.file_path ?? input.notebook_path, worker)) {
    return 'WORKFLOW_WRITE_SCOPE: The target is outside this Batch write_scopes or crosses a symlink boundary. Use a declared target, or return a scope-change request to the Leader; no file was modified.'
  }
  if ((toolName === 'Bash' || toolName === 'PowerShell') && input.dangerouslyDisableSandbox === true) {
    return 'WORKFLOW_SANDBOX_BYPASS_FORBIDDEN: Omit dangerouslyDisableSandbox. A workflow tool call cannot disable the execution sandbox.'
  }
  if (toolName === 'Agent' || toolName === 'Task') {
    const role = input.workflow_role
    const allowed = PHASE_ROLES[state?.activePhaseId ?? ''] ?? []
    if (typeof role !== 'string' || !allowed.includes(role)) return `WORKFLOW_AGENT_ROLE: workflow_role is required and must be one of [${allowed.join(', ')}] for the active phase.`
    for (const field of ['description', 'prompt']) {
      if (typeof input[field] !== 'string' || !(input[field] as string).trim()) return `WORKFLOW_AGENT_FIELDS: ${field} must contain the assigned task. Reissue the Agent call with a non-empty ${field}.`
    }
    if (input.cwd !== undefined || input.name !== undefined || input.team_name !== undefined || input.mode !== undefined) return 'WORKFLOW_AGENT_FIELDS: Omit cwd, name, team_name, and mode. Use the current workflow workspace and normal scoped subagents; use isolation=worktree when required.'
    if ((role === 'coder' || role === 'reviewer') && input.run_in_background !== true) return 'WORKFLOW_AGENT_FIELDS: Coder/Reviewer require run_in_background=true and the complete workflow_parallel_plan.'
    if ((role === 'qa' || role === 'debug') && input.workflow_parallel_plan !== undefined) return 'WORKFLOW_AGENT_FIELDS: QA/Debug must omit workflow_parallel_plan; Batch scheduling belongs to Coder/Reviewer.'
  }
  return null
}
import { WORKFLOW_BROWSER_STORAGE_GUIDANCE } from './workflowBrowserStorage.js'
