import { createHash } from 'node:crypto'
import * as fs from 'node:fs/promises'
import { PackRegistryService } from './packRegistryService.js'
import { ZipPackAdapter } from './zipPackAdapter.js'
import { verifyWorkflowPackChecksums } from './workflowPackSkillService.js'
import { validateAndNormalizeWorkflowTemplate } from './workflowTemplateValidation.js'
import { toWorkflowTemplate, workflowTemplateSnapshotHash } from './workflowRuntimeTemplateService.js'
import { WorkflowSessionStateService } from './workflowSessionStateService.js'
import { resolveWorkflowPublicWebCapability } from './publicWebCapability.js'
import { workflowHasLocalBrowser } from './workflowToolPolicy.js'
import { developmentHostManagedPreviewRequired } from './developmentToolExecutionPolicy.js'
import type { WorkflowSessionState, WorkflowTemplate } from './workflowTypes.js'

export const UPGRADE_TEMPLATE_ID = 'efficient-constrained-dev-debug-workflow-v5'
// Pinned shipped rules, independent of editable installed packages.
const OFFICIAL_RULES_HASHES = new Set([
  'f52de96d8e1065e767142726b1690b51ca7f460eba678da0c391a7661ed29637',
  // Legacy shared converter omitted the derived toolPolicy field.
  '69d6e91ba3137336c821801073dd4bd4cad2ed2923075d1719452340e3cecf23',
  // v36, with and without the legacy converter's derived toolPolicy.
  '926d0896caad7d4db9fc615c83fe1e70dc54e2daed9c7bb15961ee9a84c39297',
  'c1530673ec92152d454adddd054ed77a20e02a38df1195d31ba3db439dbf3326',
  // v37 canonical normalization and the frozen actual runtime snapshot agree.
  '8c5165a2849b763f2b02b6a49b85bac81ef2aa5c7193ff41e28632d8e68b1da3',
  '917dfccd29fb35a7db499c3744a4df13454ee82a3c6d5f0154400f7d7bac15ec',
])
const metadataKeys = new Set(['source', 'registryKey', 'contentHash', 'packId', 'packName', 'packVersion', 'packEntrypoint'])
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => [k, stable(v)]))
  }
  return value
}
function hash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(stable(value))).digest('hex')
}
export function workflowTemplateRulesHash(template: WorkflowTemplate): string {
  return hash(Object.fromEntries(Object.entries(template).filter(([key]) => !metadataKeys.has(key))))
}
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
type UpgradeReceipt = {
  confirmationId: string
  targetHash: string
  sourceHash: string
  at: string
  previousTemplateSnapshot: WorkflowTemplate
}
function history(state: WorkflowSessionState): UpgradeReceipt[] {
  return Array.isArray(state.templateUpgradeHistory) ? state.templateUpgradeHistory as UpgradeReceipt[] : []
}
function compatibleMapping(template: WorkflowTemplate) {
  // Prompt and execution permissions are the rules being upgraded. Structural
  // obligations stay fixed so existing artifacts and decisions remain applicable.
  const ruleKeys = new Set(['instructions', 'executionRules', 'actionPolicy', 'toolPolicy', 'runtimeContract'])
  return template.phases.map(phase => ({
    id: phase.id,
    transitionAuthority: phase.transitionAuthority,
    requiredArtifacts: phase.requiredArtifacts,
    evidencePolicy: phase.evidencePolicy,
    skills: phase.skills,
    skillBindings: phase.skillBindings,
    completionCriteria: phase.completionCriteria,
    outputArtifacts: phase.outputArtifacts,
    contract: phase.contract && Object.fromEntries(Object.entries(phase.contract).filter(([key]) => !ruleKeys.has(key))),
  }))
}
export function assessWorkflowTemplateUpgrade(state: WorkflowSessionState, target: WorkflowTemplate, runtimeBusy = false): WorkflowTemplateUpgradePreview {
  const source = state.templateSnapshot
  const sourceHash = source ? workflowTemplateRulesHash(source) : ''
  const targetHash = workflowTemplateRulesHash(target)
  const alreadyCurrent = sourceHash === targetHash
  const blockers: string[] = []
  if (!source || source.id !== UPGRADE_TEMPLATE_ID || target.id !== UPGRADE_TEMPLATE_ID) blockers.push('仅支持已固定原始规则的引导式产品开发流程')
  if (source && (state.templateIdentity.id !== source.id || String(state.templateIdentity.version) !== String(source.version))) blockers.push('会话模板标识与快照不一致')
  if (state.templateUpgradeHistory !== undefined && !Array.isArray(state.templateUpgradeHistory)) blockers.push('升级历史格式异常，请保留现场')
  if (source && state.templateSnapshotHash && workflowTemplateSnapshotHash(source) !== state.templateSnapshotHash) blockers.push('会话模板快照校验失败')
  if (!alreadyCurrent && !OFFICIAL_RULES_HASHES.has(sourceHash)) blockers.push('原模板经过自定义或版本无法识别，不能原地升级')
  if (source && hash(compatibleMapping(source)) !== hash(compatibleMapping(target))) blockers.push('阶段或成果约定不兼容，不能原地升级')
  if (state.runStatus !== 'paused') blockers.push('请先暂停工作流')
  if (state.pendingConfirmation || state.pendingRoute) blockers.push('请先处理阶段确认或路由选择')
  if (!state.runtimeContract || state.runtimeContract.migrationStatus !== 'current') blockers.push('会话状态需要重建，请先重试当前阶段')
  const phases = Object.values(state.runtimeContract?.phaseStates ?? {})
  if (phases.some(p => p.issues.some(i => ['open', 'answered-pending-processing', 'needs-clarification', 'conflict'].includes(i.status)))) blockers.push('仍有待处理问答')
  if (runtimeBusy || phases.some(p => p.taskSnapshots.some(t => ['pending', 'waiting_dependency', 'running', 'waiting_user'].includes(t.status)))) blockers.push('仍有运行中请求或子任务')
  const stateVersion = state.stateVersion
  const changes = target.phases.flatMap(phase => {
    const current = resolveWorkflowPublicWebCapability({ ...state, activePhaseId: phase.id })
    const updated = resolveWorkflowPublicWebCapability({ ...state, activePhaseId: phase.id, templateSnapshot: target })
    return current.enabled !== updated.enabled
      ? [`${phase.label}：公开资料补查${current.enabled ? '允许' : '未启用'} → ${updated.enabled ? '允许（Playwright / WebFetch，无需搜索 Key）' : '未启用'}`] : []
  })
  for (const phase of target.phases) {
    const current = workflowHasLocalBrowser({ ...state, mode: 'workflow', workflowStatus: 'running', activePhaseId: phase.id })
    const updated = workflowHasLocalBrowser({ ...state, mode: 'workflow', workflowStatus: 'running', activePhaseId: phase.id, templateSnapshot: target })
    if (current !== updated) changes.push(`${phase.label}：隔离本地页面验证 ${current ? '启用' : '未启用'} → ${updated ? '启用（WorkflowBrowser）' : '未启用'}`)
    if (!developmentHostManagedPreviewRequired({ ...state, activePhaseId: phase.id })
      && developmentHostManagedPreviewRequired({ ...state, activePhaseId: phase.id, templateSnapshot: target })) changes.push(`${phase.label}：受管预览统一由 Start App / Stop App 控制，主代理不再用 shell 另起服务`)
  }
  if (!alreadyCurrent) changes.push('同步当前官方阶段说明、执行权限与提示词')
  changes.push('已完成成果、用户决定和历史记录保留；升级后继续保持暂停')
  return { sessionId: state.sessionId, stateVersion, currentVersion: String(source?.version ?? state.templateIdentity.version), targetVersion: String(target.version), sourceHash, targetHash,
    confirmationId: hash([state.sessionId, stateVersion, sourceHash, targetHash]), eligible: blockers.length === 0 && !alreadyCurrent, alreadyCurrent,
    changes, blockers }
}
export function applyWorkflowTemplateUpgrade(state: WorkflowSessionState, target: WorkflowTemplate, confirmation: Pick<WorkflowTemplateUpgradePreview, 'confirmationId' | 'targetHash' | 'stateVersion'>, runtimeBusy = false): WorkflowSessionState {
  const receipts = history(state)
  if (receipts.some(r => r.confirmationId === confirmation.confirmationId && r.targetHash === workflowTemplateRulesHash(target)) && state.templateSnapshot && workflowTemplateRulesHash(state.templateSnapshot) === confirmation.targetHash) return state
  const preview = assessWorkflowTemplateUpgrade(state, target, runtimeBusy)
  if (!preview.eligible || preview.stateVersion !== confirmation.stateVersion || preview.targetHash !== confirmation.targetHash || preview.confirmationId !== confirmation.confirmationId) throw new Error(preview.blockers.join('；') || '升级预览已变化，请重新预览并确认')
  const next = structuredClone(state)
  const at = new Date().toISOString()
  next.updatedAt = at
  next.templateUpgradeHistory = [...receipts, { confirmationId: preview.confirmationId, sourceHash: preview.sourceHash, targetHash: preview.targetHash, at, previousTemplateSnapshot: structuredClone(state.templateSnapshot!) } satisfies UpgradeReceipt]
  next.templateSnapshot = structuredClone(target)
  next.templateSnapshotHash = workflowTemplateSnapshotHash(target)
  next.template = structuredClone(target)
  next.templateIdentity = { id: target.id, source: target.source, version: target.version, registryKey: target.registryKey, contentHash: target.contentHash }
  next.sourceTemplateStatus = 'current'
  next.runtimeContract!.audit.push({ at, type: 'workflow-template-upgraded', summary: `用户确认将工作流规则从 ${preview.currentVersion} 升级到 ${preview.targetVersion}`, confirmationId: preview.confirmationId, sourceHash: preview.sourceHash, targetHash: preview.targetHash })
  return next
}

async function loadBundledTarget(): Promise<WorkflowTemplate> {
  const packs = await new PackRegistryService().listBundledPacks()
  const candidates = packs.flatMap(pack => pack.workflows.filter(w => w.id === UPGRADE_TEMPLATE_ID).map(workflow => ({ pack, workflow })))
  candidates.sort((a, b) => String(b.workflow.version).localeCompare(String(a.workflow.version), undefined, { numeric: true }))
  const candidate = candidates[0]
  if (!candidate) throw new Error('未找到应用随附的官方工作流规则')
  const zip = await new ZipPackAdapter().read(await fs.readFile(candidate.pack.storage.path))
  await verifyWorkflowPackChecksums(zip, candidate.pack.manifest.schemaVersion === 2)
  const raw = await zip.readJson<Record<string, unknown>>(candidate.workflow.entrypoint)
  const result = validateAndNormalizeWorkflowTemplate({ ...raw, source: 'pack' }, { basePath: 'bundled-upgrade', source: 'import' })
  if (!result.template || result.issues.some(i => i.severity === 'error')) throw new Error('官方目标模板无效')
  return toWorkflowTemplate({ ...result.template, source: 'user' })
}
export class WorkflowTemplateUpgradeService {
  constructor(
    private states = new WorkflowSessionStateService(),
    private loadTarget = loadBundledTarget,
    private isBusy: (sessionId: string) => boolean = () => false,
  ) {}
  async preview(sessionId: string) {
    const result = await this.states.readState(sessionId)
    if (!result.state) throw new Error('工作流会话状态不存在或已损坏')
    return assessWorkflowTemplateUpgrade(result.state, await this.loadTarget(), this.isBusy(sessionId))
  }
  async confirm(sessionId: string, confirmation: Pick<WorkflowTemplateUpgradePreview, 'confirmationId' | 'targetHash' | 'stateVersion'>) {
    const target = await this.loadTarget()
    const current = await this.states.readState(sessionId)
    if (!current.state) throw new Error('工作流会话状态不存在或已损坏')
    if (applyWorkflowTemplateUpgrade(current.state, target, confirmation, this.isBusy(sessionId)) === current.state) return { state: current.state, changed: false }
    const result = await this.states.updateState(sessionId, state => applyWorkflowTemplateUpgrade(state, target, confirmation, this.isBusy(sessionId)), { expectedStateVersion: confirmation.stateVersion })
    return { ...result, changed: true }
  }
}
