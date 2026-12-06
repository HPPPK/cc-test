import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { developmentToolCallViolation } from './developmentToolExecutionPolicy.js'
import type { WorkflowSessionState } from './workflowTypes.js'

let root = ''
const accepted = '# 工作单\nstatus: active\ncurrentPhaseId: delivery-plan\n\n## 已确认的范围\n- 昵称 trim 后 1–20 个 Unicode 码点\n- 上限50条，编辑原身份和位置不变\n- 保存失败保留输入和上次成功数据，恢复仅提交一次\n\n## 验收\n1. 搜索组合筛选、签到撤销和删除取消/确认\n'
function state(phase = 'finish-memory', id = 'efficient-constrained-dev-debug-workflow-v5') {
  return { sessionId: 's', activePhaseId: phase, workspaceRoot: root, runStatus: 'active',
    templateIdentity: { id }, templateSnapshot: { phases: [{ id: phase }] } } as unknown as WorkflowSessionState
}
const call = (content: string, current = state()) => developmentToolCallViolation('Write', {
  file_path: path.join(root, '.workflow/work-order.md'), content,
}, current)
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'final-work-order-'))
  await mkdir(path.join(root, '.workflow'))
  await writeFile(path.join(root, '.workflow/work-order.md'), accepted)
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

test('finish cannot replace accepted detailed requirements with a summary', () => {
  expect(call('# 工作单\nfinalStatus: completed\n## 完成范围\n已完成报名和签到。')).toContain('WORKFLOW_WORK_ORDER_CONTEXT_LOSS')
})
test('finish may update lifecycle metadata and append final outcome without losing scope', () => {
  const final = accepted.replace('status: active', 'status: completed').replace('currentPhaseId: delivery-plan', 'currentPhaseId: finish-memory')
    + '\nfinalStatus: completed\nfollowUpSuggestions: none\n'
  expect(call(final.replaceAll('\n', '\r\n'))).toBeNull()
})

test('final header timestamps and observed Chinese phase metadata can advance', async () => {
  const original = '# Work Order\n\n- updatedAt: 2026-12-06\n- 阶段状态：当前阶段三\n- 当前阶段目标：确定批次\n- 当前阶段边界：尚不实施\n\n## 已确认范围\n- 50条上限\n'
  await writeFile(path.join(root, '.workflow/work-order.md'), original)
  expect(call(original.replace('2026-12-06', '2026-12-07').replace('当前阶段三', '已完成七阶段')
    .replace('确定批次', '交付并保留成果').replace('尚不实施', '不新增范围'))).toBeNull()
})

test('metadata-named business requirements and fenced header examples remain protected', async () => {
  for (const original of [
    accepted + '\nupdatedAt: 业务记录必须保留时间\n',
    accepted + '\nstatus: 业务字段不可删除\n',
    '# Work Order\n```yaml\nupdatedAt: business timestamp\nstatus: required\n```\n## 范围\n不可丢失\n',
  ]) {
    await writeFile(path.join(root, '.workflow/work-order.md'), original)
    expect(call(original.split('\n').filter(line => !/^(updatedAt|status):/.test(line)).join('\n')))
      .toContain('WORKFLOW_WORK_ORDER_CONTEXT_LOSS')
  }
})

test('a second level-one heading ends lifecycle metadata even in a legacy work order', async () => {
  const original = '# Work Order\nstatus: active\n\n# Business requirements\nupdatedAt: keep each record timestamp\nstatus: required business field\n'
  await writeFile(path.join(root, '.workflow/work-order.md'), original)
  expect(call(original.replace('status: active', 'status: completed'))).toBeNull()
  expect(call(original.replace('updatedAt: keep each record timestamp\n', ''))).toContain('WORKFLOW_WORK_ORDER_CONTEXT_LOSS')
  expect(call(original.replace('status: required business field\n', ''))).toContain('WORKFLOW_WORK_ORDER_CONTEXT_LOSS')
})

test('context-loss diagnosis identifies the exact original line without allowing paraphrase', () => {
  const changed = accepted.replace('上限50条，编辑原身份和位置不变', '最多50个，编辑保持顺序')
  const error = call(changed)
  expect(error).toContain('original line 7')
  expect(error).toContain('- 上限50条，编辑原身份和位置不变')
  expect(error).toContain('Copy the original body verbatim')
  expect(call(accepted + '\n## 最终交付\n已完成\n')).toBeNull()
})

test('finalization can append through an exact Edit without retranscribing the accepted body', () => {
  const old_string = '1. 搜索组合筛选、签到撤销和删除取消/确认\n'
  expect(developmentToolCallViolation('Edit', {
    file_path: '.workflow/work-order.md', old_string,
    new_string: old_string + '\n## 最终结果\n全部通过；费用示例$1与$&保持字面值\n',
  }, state())).toBeNull()
  expect(developmentToolCallViolation('Edit', {
    file_path: '.workflow/work-order.md', old_string: 'status: active', new_string: 'status: completed',
  }, state())).toBeNull()
})

test('exact Edit keeps the same body preservation rule and fails closed on ambiguous anchors', async () => {
  const edit = (old_string: unknown, new_string: unknown, replace_all?: boolean) => developmentToolCallViolation('Edit', {
    file_path: '.workflow/work-order.md', old_string, new_string, replace_all,
  }, state())
  expect(edit('- 上限50条，编辑原身份和位置不变', '- 最多50条')).toContain('original line 7')
  for (const old of ['', 'not present', undefined]) expect(edit(old, 'replacement')).not.toBeNull()
  expect(edit('status: active', undefined)).not.toBeNull()
  await writeFile(path.join(root, '.workflow/work-order.md'), accepted + '\n## 重复字段示例\nstatus: active\n')
  expect(edit('status: active', 'status: completed')).not.toBeNull()
  expect(edit('status: active', 'status: completed', true)).toContain('WORKFLOW_WORK_ORDER_CONTEXT_LOSS')
})

test('exact incremental finalization works with existing CRLF without editing protected body fields', async () => {
  await writeFile(path.join(root, '.workflow/work-order.md'), accepted.replaceAll('\n', '\r\n'))
  expect(developmentToolCallViolation('Edit', {
    file_path: '.workflow/work-order.md', old_string: '1. 搜索组合筛选、签到撤销和删除取消/确认\n',
    new_string: '1. 搜索组合筛选、签到撤销和删除取消/确认\n\n## 交付\n完成\n',
  }, state())).toBeNull()
})

test('incremental finalization reads a legacy UTF-16LE work order like the real Edit tool', async () => {
  await writeFile(path.join(root, '.workflow/work-order.md'), Buffer.from('\ufeff' + accepted, 'utf16le'))
  expect(developmentToolCallViolation('Edit', {
    file_path: '.workflow/work-order.md', old_string: 'status: active', new_string: 'status: completed',
  }, state())).toBeNull()
  expect(call(accepted.replace('上限50条，编辑原身份和位置不变', '删除业务要求'))).toContain('WORKFLOW_WORK_ORDER_CONTEXT_LOSS')
})

test('the final Edit exception cannot edit other artifacts or production paths', () => {
  for (const file_path of ['app.js', '.workflow/run-report.md', '../work-order.md']) {
    expect(developmentToolCallViolation('Edit', { file_path, old_string: 'old', new_string: 'new' }, state()))
      .toContain('WORKFLOW_WORK_ORDER_EDIT_SCOPE')
  }
})
test('preservation check reads current disk content and fails closed if unavailable', async () => {
  const extended = accepted + '- 新确认要求不可丢失\n'
  await writeFile(path.join(root, '.workflow/work-order.md'), extended)
  expect(call(accepted)).toContain('WORKFLOW_WORK_ORDER_CONTEXT_LOSS')
  await rm(path.join(root, '.workflow/work-order.md'))
  expect(call(accepted)).toContain('WORKFLOW_WORK_ORDER_CONTEXT_UNAVAILABLE')
})
test('scope and plan edits and specialized workflows keep their existing behavior', () => {
  expect(call('Changed accepted scope', state('scope-plan'))).toBeNull()
  expect(call('Different workflow', state('finish-memory', 'feature-extension-workflow-v8'))).toBeNull()
  expect(developmentToolCallViolation('Write', { file_path: path.join(root, '.workflow/run-report.md'), content: 'Summary' }, state())).toBeNull()
})

test('finalization cannot bypass preservation through partial edits or Windows path casing', () => {
  for (const tool of ['Edit', 'MultiEdit']) {
    expect(developmentToolCallViolation(tool, { file_path: '.workflow/work-order.md', old_string: accepted, new_string: 'Summary' }, state())).toContain('WORKFLOW_WORK_ORDER_CONTEXT_LOSS')
  }
  if (process.platform === 'win32') {
    expect(developmentToolCallViolation('Write', { file_path: path.join(root, '.WORKFLOW/WORK-ORDER.MD'), content: 'Summary' }, state())).toContain('WORKFLOW_WORK_ORDER_CONTEXT_LOSS')
  }
  expect(call(accepted.split('\n').reverse().join('\n'))).toContain('WORKFLOW_WORK_ORDER_CONTEXT_LOSS')
})
