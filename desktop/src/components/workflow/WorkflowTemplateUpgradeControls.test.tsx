// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { WorkflowTemplateUpgradeControls } from './WorkflowTemplateUpgradeControls'
import { previewWorkflowTemplateUpgrade, confirmWorkflowTemplateUpgrade } from '../../api/workflowTemplateUpgrade'
vi.mock('../../api/workflowTemplateUpgrade', () => ({ previewWorkflowTemplateUpgrade: vi.fn(), confirmWorkflowTemplateUpgrade: vi.fn() }))
vi.mock('../shared/Modal', () => ({ Modal: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? <div role="dialog">{children}</div> : null }))
afterEach(() => { cleanup(); vi.resetAllMocks() })
const preview = { sessionId: 'old', stateVersion: 7, currentVersion: '35', targetVersion: '36', sourceHash: 'source', targetHash: 'target', confirmationId: 'confirmation', eligible: true, alreadyCurrent: false, changes: ['自动补查公开资料'], blockers: [] }
it('shows exact rule changes before explicit confirmation and keeps paused', async () => {
  vi.mocked(previewWorkflowTemplateUpgrade).mockResolvedValue(preview)
  vi.mocked(confirmWorkflowTemplateUpgrade).mockResolvedValue({} as never)
  render(<WorkflowTemplateUpgradeControls sessionId="old" />)
  fireEvent.click(screen.getByRole('button', { name: '更新工作流规则' }))
  expect(await screen.findByText('自动补查公开资料')).toBeTruthy()
  expect(confirmWorkflowTemplateUpgrade).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '确认升级并保持暂停' }))
  expect(await screen.findByText(/规则已更新/)).toBeTruthy()
  expect(confirmWorkflowTemplateUpgrade).toHaveBeenCalledWith('old', preview)
})
it('shows eligibility blockers and requires fresh preview after stale failure', async () => {
  vi.mocked(previewWorkflowTemplateUpgrade).mockResolvedValue({ ...preview, eligible: false, blockers: ['请先暂停工作流'] })
  render(<WorkflowTemplateUpgradeControls sessionId="old" />)
  fireEvent.click(screen.getByRole('button', { name: '更新工作流规则' }))
  expect(await screen.findByText('请先暂停工作流')).toBeTruthy()
  expect((screen.getByRole('button', { name: '确认升级并保持暂停' }) as HTMLButtonElement).disabled).toBe(true)
})
it('retains the original confirmation after a sync failure for an idempotent retry', async () => {
  vi.mocked(previewWorkflowTemplateUpgrade).mockResolvedValue(preview)
  vi.mocked(confirmWorkflowTemplateUpgrade).mockRejectedValueOnce(new Error('metadata save failed')).mockResolvedValueOnce({} as never)
  render(<WorkflowTemplateUpgradeControls sessionId="old" />)
  fireEvent.click(screen.getByRole('button', { name: '更新工作流规则' }))
  fireEvent.click(await screen.findByRole('button', { name: '确认升级并保持暂停' }))
  expect(await screen.findByText(/状态可能已保存/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '确认升级并保持暂停' }))
  expect(await screen.findByText(/规则已更新/)).toBeTruthy()
  expect(confirmWorkflowTemplateUpgrade).toHaveBeenNthCalledWith(2, 'old', preview)
  expect(previewWorkflowTemplateUpgrade).toHaveBeenCalledTimes(1)
})
