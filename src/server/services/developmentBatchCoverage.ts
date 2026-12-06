import { createHash } from 'node:crypto'
import type { WorkflowArtifactPointer, WorkflowSessionState } from './workflowTypes.js'

type Requirement = { id: string, kind: 'implementation' | 'acceptance', text: string }
type CoverageSource = {
  source: { sessionId: string, runId: string, artifactId: string, contentHash: string }
  requirements: Requirement[]
}
type Batch = { id: string, executionMode?: 'read' | 'write' }
const templateId = 'efficient-constrained-dev-debug-workflow-v5'
const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const scopeFactFields = ['mvpFeatures', 'coreUserFlows', 'acceptanceCriteria'] as const

function scopeFactStrings(handoff: Record<string, unknown>, field: typeof scopeFactFields[number]): string[] | null {
  // Explicit direct fields win, including malformed ones: never hide an invalid
  // new field behind a differently shaped legacy summary.
  const raw = Object.hasOwn(handoff, field) ? handoff[field]
    : record(handoff.keyDecisions) ? handoff.keyDecisions[field] : undefined
  const values = typeof raw === 'string' ? [raw] : raw
  return Array.isArray(values) && values.length > 0 && values.every(value => typeof value === 'string' && value.trim()) ? values : null
}

export function developmentScopeFactsIssues(handoff: Record<string, unknown>): string[] {
  return scopeFactFields.filter(field => !scopeFactStrings(handoff, field))
    .map(field => `handoff.${field} must contain the exact confirmed scope as a non-empty string or non-empty string array (legacy keyDecisions.${field} objects are also supported).`)
}

export const DEVELOPMENT_SCOPE_FACTS_PROMPT = [
  'Stage 2 completion scope facts: submit_phase_completion.handoff must include named handoff.mvpFeatures, handoff.coreUserFlows, and handoff.acceptanceCriteria.',
  'Copy every confirmed item from the corresponding accepted work-order sections, preserving the exact text and order, as a non-empty string or string array. Use one array entry per already confirmed item; do not summarize, semantically split, add or omit requirements. Existing keyDecisions objects with these exact named fields remain supported. A narrative keyDecisions array can remain, but cannot replace these named facts.',
  'This is a machine-readable handoff of decisions already made, not another user approval. Fill missing named fields from the confirmed work order within this same phase; do not ask the user to repeat decisions or claim ready from a summary alone.',
].join('\n')

function currentRun(state: WorkflowSessionState) {
  return state.workflowRuns?.find(run => state.activeWorkflowRunId ? run.id === state.activeWorkflowRunId : run.status === 'active')
}

function canonicalDevelopment(state: WorkflowSessionState) {
  return (state.templateIdentity?.id ?? state.templateSnapshot?.id ?? state.template?.id) === templateId
}

/** Accepted prose remains prose: a string is one fact, never split by guessed semantics. */
export function developmentBatchCoverageSource(state: WorkflowSessionState): CoverageSource | null {
  if (!canonicalDevelopment(state)) return null
  const run = currentRun(state)
  if (!run || run.templateId !== templateId) return null
  const start = Date.parse(run.createdAt)
  const end = Date.parse(run.updatedAt)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null
  const phasePointers = state.phases?.find(phase => phase.id === 'scope-plan')?.artifactPointers ?? []
  const nextRunStart = Math.min(...(state.workflowRuns ?? [])
    .filter(other => other.id !== run.id).map(other => Date.parse(other.createdAt))
    .filter(at => at > start))
  const pointers = [...Object.values(state.artifactIndex ?? {}), ...phasePointers]
  const candidates = pointers.filter((pointer): pointer is WorkflowArtifactPointer => {
    const at = Date.parse(pointer.createdAt)
    return pointer.sessionId === state.sessionId && pointer.phaseId === 'scope-plan'
      && pointer.lifecycleStatus === 'accepted' && pointer.submission?.phaseId === 'scope-plan'
      && (pointer.submission.status === 'ready' || pointer.submission.status === 'needs_user')
      && at >= start && at <= end && at < nextRunStart
  }).sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt)
    || (right.submission?.stateVersion ?? 0) - (left.submission?.stateVersion ?? 0))
  const accepted = candidates[0]
  const handoff = accepted?.submission?.handoff
  if (!accepted || !record(handoff)) return null
  const requirements: Requirement[] = []
  for (const field of scopeFactFields) {
    const values = scopeFactStrings(handoff, field)
    if (!values) continue
    values.forEach((text: string, index: number) => requirements.push({
      id: `${field}:${index + 1}`, kind: field === 'acceptanceCriteria' ? 'acceptance' : 'implementation', text,
    }))
  }
  if (!requirements.length) return null
  const identity = { sessionId: state.sessionId, runId: run.id, artifactId: accepted.artifactId }
  const contentHash = 'sha256-' + createHash('sha256').update(JSON.stringify({ ...identity, requirements })).digest('hex')
  return { source: { ...identity, contentHash }, requirements }
}

function ids(value: unknown): string[] | null {
  return Array.isArray(value) && value.every(item => typeof item === 'string' && item.trim()) && new Set(value).size === value.length ? value : null
}

/** Completion-only gate: legacy accepted Stage 4 plans without this contract stay readable. */
export function validateDevelopmentBatchCoverage(state: WorkflowSessionState, tasks: Batch[], contract: unknown): string[] {
  if (!canonicalDevelopment(state)) return []
  const source = developmentBatchCoverageSource(state)
  if (contract === undefined) {
    return state.activePhaseId === 'delivery-plan' && source && tasks.some(task => task.executionMode === 'write')
      ? ['coverage_contract version 1 is required: assign every accepted MVP/core-flow fact to a write Batch and every acceptance fact to a validation Batch. Use the host-generated source and requirement IDs from the Stage 3 contract without retranscribing text or kind.'] : []
  }
  if (!source) return ['coverage_contract cannot bind to accepted scope evidence for the current session/run; do not invent accepted facts.']
  if (!record(contract) || contract.version !== 1 || !record(contract.source) || !Array.isArray(contract.requirements)) {
    return ['coverage_contract must use version 1 with source and requirements.']
  }
  const issues: string[] = []
  for (const [key, value] of Object.entries(source.source)) {
    if (contract.source[key] !== value) issues.push(`coverage_contract.source.${key} does not match the current accepted scope record.`)
  }
  const facts = new Map(source.requirements.map(fact => [fact.id, fact]))
  const batches = new Map(tasks.map(task => [task.id, task]))
  const seen = new Set<string>()
  for (const entry of contract.requirements) {
    if (!record(entry) || typeof entry.id !== 'string' || !facts.has(entry.id)) {
      issues.push('coverage_contract contains an unknown requirement ID.')
      continue
    }
    const fact = facts.get(entry.id)!
    if (seen.has(fact.id)) issues.push(`coverage_contract requirement ${fact.id} is duplicated.`)
    seen.add(fact.id)
    if ((Object.hasOwn(entry, 'text') && entry.text !== fact.text)
      || (Object.hasOwn(entry, 'kind') && entry.kind !== fact.kind)) issues.push(`coverage_contract ${fact.id} must preserve the exact accepted text and kind when explicitly supplied; omit redundant text/kind and keep its stable ID instead.`)
    const implementation = ids(entry.implementation_batches ?? [])
    const validation = ids(entry.validation_batches ?? [])
    if (!implementation || !validation) {
      issues.push(`coverage_contract ${fact.id} owners must be distinct Batch ID arrays.`)
      continue
    }
    if (fact.kind === 'implementation' && !implementation.length) issues.push(`coverage_contract ${fact.id} needs a write implementation owner; read-only QA cannot implement a feature.`)
    if (fact.kind === 'acceptance' && !validation.length) issues.push(`coverage_contract ${fact.id} needs a validation owner.`)
    for (const id of implementation) {
      if (batches.get(id)?.executionMode !== 'write') issues.push(`coverage_contract ${fact.id} implementation owner ${id} must be an existing write Batch.`)
    }
    for (const id of validation) {
      if (!batches.has(id)) issues.push(`coverage_contract ${fact.id} validation owner ${id} does not exist.`)
    }
  }
  for (const id of facts.keys()) if (!seen.has(id)) issues.push(`coverage_contract is missing accepted requirement ${id}.`)
  return issues
}

export function developmentBatchCoverageStagePrompt(state: WorkflowSessionState): string {
  const source = developmentBatchCoverageSource(state)
  if (!source) return 'Accepted requirement coverage: no structured accepted MVP/core-flow/acceptance facts are available for this run. Legacy compatibility cannot prove requirement coverage; do not claim that it does. Read the confirmed work order and check completeness explicitly.'
  return [
    'Accepted requirement ownership contract (Stage 3): add coverage_contract to the SAME delivery-plan JSON object as tasks.',
    'Use version: 1 and the host-generated source and stable requirement IDs in this draft. Fill only implementation_batches and validation_batches with existing Batch IDs; do not copy text or kind back into the plan. The host resolves each ID to its accepted original text and kind for initial and resumed workers. Every implementation fact needs at least one existing write Batch; read-only QA is not an implementation owner. Every acceptance fact needs an existing validation Batch. Do not omit, rename or invent IDs. If multiple Batches share one fact, describe each approved scoped portion in the existing task packets so their combined work covers the full original fact without duplicate or unassigned work. Whole-fact completion requires all implementation owners and the existing review/validation steps; each worker keeps its original write authority.',
    '<coverage-contract-draft>',
    JSON.stringify({ coverage_contract: { version: 1, source: source.source,
      requirements: source.requirements.map(fact => ({ id: fact.id, implementation_batches: [], validation_batches: [] })),
    } }, null, 2),
    '</coverage-contract-draft>',
    'Accepted facts (read-only reference for allocating owners; do not copy text or kind back into coverage_contract):',
    JSON.stringify(source.requirements, null, 2),
    'This contract records responsibility only; structural coverage does not prove the product was implemented or tested. Verify complete behavior in the existing subsequent stages.',
  ].join('\n')
}

/** Injected into BOTH worker roles: responsibility travels with its exact accepted prose. */
export function renderDevelopmentBatchCoveragePrompt(
  state: WorkflowSessionState,
  batchId: string,
  role: 'coder' | 'reviewer',
  parsed: { plan: Batch[] | null, coverageContract?: unknown } | null,
): string {
  if (!canonicalDevelopment(state)) return ''
  if (!parsed?.plan || parsed.coverageContract === undefined) return 'Legacy accepted plan: no requirement ownership contract was recorded. Do not claim machine-verified coverage; read the full confirmed work order and accepted plan before implementing or reviewing.'
  if (validateDevelopmentBatchCoverage(state, parsed.plan, parsed.coverageContract).length) return 'Requirement ownership evidence does not match the current accepted scope. Do not invent assignments or claim verified coverage; report the evidence mismatch to the Leader.'
  const coverage = parsed.coverageContract as { requirements: Array<{ id: string, implementation_batches?: string[], validation_batches?: string[] }> }
  const acceptedFacts = new Map(developmentBatchCoverageSource(state)!.requirements.map(fact => [fact.id, fact]))
  const assigned = coverage.requirements.filter(fact => fact.implementation_batches?.includes(batchId) || fact.validation_batches?.includes(batchId))
  return [
    `Accepted requirement responsibilities for ${batchId} (${role}):`,
    ...assigned.map(fact => {
      const accepted = acceptedFacts.get(fact.id)!
      const responsibilities = [fact.implementation_batches?.includes(batchId) ? 'implementation' : '', fact.validation_batches?.includes(batchId) ? 'validation' : ''].filter(Boolean)
      return `${fact.id} [${responsibilities.join(' + ')}]; accepted kind: ${accepted.kind}; implementation owners: ${fact.implementation_batches?.join(', ') || '(none)'}; validation owners: ${fact.validation_batches?.join(', ') || '(none)'}: ${accepted.text}`
    }),
    ...(!assigned.length ? ['No requirements are assigned to this Batch in the accepted coverage contract.'] : []),
    'Keep the full original fact as acceptance context. Implement only your approved scoped portion from the accepted task packet and writeScopes; peer Batch responsibilities never expand your authority. Validation-only ownership does not authorize implementation. If the task packets leave part of a shared fact unassigned or conflict with scope, report that concrete gap to the Leader rather than editing another owner\'s files. Do not claim the whole fact is complete until all implementation owners finish their portions and the existing review/validation steps pass. This assignment does not expand file write authority and does not prove implementation or test success.',
  ].join('\n')
}
