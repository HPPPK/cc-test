// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSettingsStore } from '../../stores/settingsStore'
import type { WorkflowStatusPanelSummary } from './WorkflowStatusPanel'
import { WorkflowTransitionControls } from './WorkflowTransitionControls'

describe('confirmed Batch file scope amendment', () => {
  afterEach(cleanup)
  it.each(['zh', 'en'] as const)('shows precise files and keeps confirmation bound to this request (%s)', locale => {
    useSettingsStore.setState({ locale })
    const confirm = vi.fn()
    const reject = vi.fn()
    const workflow = { status: 'pending-confirmation', activePhaseId: 'delegate-implement', activePhaseIndex: 3,
      phaseCount: 7, pendingConfirmation: false, pendingConfirmationId: 'scope-123',
      pendingRoute: { routeId: 'scope-123', intent: 'rework_current_phase', status: 'pending',
        phaseId: 'delegate-implement', fromPhaseId: 'delegate-implement', targetPhaseId: 'delegate-implement',
        approvedTargetPhaseId: 'delegate-implement', rationale: 'Register the roster app', requiresConfirmation: true,
        scopeAmendment: { batchId: 'B3', addWriteScopes: ['config/settings.py'] } },
    } as WorkflowStatusPanelSummary
    render(<WorkflowTransitionControls workflow={workflow} stateVersion={42} onConfirm={confirm} onReject={reject} onRetry={vi.fn()} />)
    expect(screen.getByText('config/settings.py')).toBeInTheDocument()
    expect(screen.getByText('Register the roster app')).toBeInTheDocument()
    expect(screen.getByText(locale === 'zh' ? '仅为 B3 新增文件修改范围' : 'Add file scope only for B3')).toBeInTheDocument()
    expect(screen.getByText(locale === 'zh'
      ? '批准后在当前阶段继续，保留不受影响的已通过批次；不会自动编辑这些文件。'
      : 'Continue in this step and retain unaffected passing batches. Approval does not edit these files automatically.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: locale === 'zh' ? /批准这些文件/ : /Approve these files/ }))
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ action: 'confirm', confirmationId: 'scope-123', phaseId: 'delegate-implement', stateVersion: 42 }))
    expect(reject).not.toHaveBeenCalled()
  })
})

describe('terminal phase confirmation', () => {
  afterEach(cleanup)
  it.each(['zh', 'en'] as const)('finishes the workflow instead of promising a nonexistent next step (%s)', locale => {
    useSettingsStore.setState({ locale })
    const confirm = vi.fn()
    const workflow = { status: 'pending-confirmation', activePhaseId: 'finish-memory', activePhaseIndex: 6,
      phaseCount: 7, pendingConfirmation: true, pendingConfirmationId: 'finish-1' } as WorkflowStatusPanelSummary
    render(<WorkflowTransitionControls workflow={workflow} stateVersion={8} onConfirm={confirm} onReject={vi.fn()} onRetry={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: locale === 'zh' ? /完成工作流/ : /Finish the workflow/ }))
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ phaseId: 'finish-memory', action: 'confirm', confirmationId: 'finish-1', stateVersion: 8 }))
    expect(screen.queryByText(locale === 'zh' ? '进入下一阶段' : 'Go to next stage')).not.toBeInTheDocument()
  })
})

describe('pause route confirmation', () => {
  afterEach(cleanup)
  it.each(['zh', 'en'] as const)('confirms the actual pause request without implying phase completion (%s)', locale => {
    useSettingsStore.setState({ locale })
    const confirm = vi.fn()
    const reject = vi.fn()
    const workflow = { status: 'pending-confirmation', activePhaseId: 'delegate-implement', activePhaseIndex: 3,
      phaseCount: 7, pendingConfirmation: false, pendingConfirmationId: 'pause-132',
      pendingRoute: { routeId: 'pause-132', intent: 'pause', status: 'pending', phaseId: 'delegate-implement',
        fromPhaseId: 'delegate-implement', targetPhaseId: null, requiresConfirmation: true },
    } as WorkflowStatusPanelSummary
    render(<WorkflowTransitionControls workflow={workflow} stateVersion={132} onConfirm={confirm} onReject={reject} onRetry={vi.fn()} />)
    expect(screen.queryByText(locale === 'zh' ? '进入下一阶段' : 'Go to next stage')).not.toBeInTheDocument()
    expect(screen.queryByText(locale === 'zh' ? '关键结果：当前阶段已完成，正在等待你的确认。' : 'Key result: this step is complete and waiting for your confirmation.')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: locale === 'zh' ? /暂不暂停/ : /Do not pause/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: locale === 'zh' ? /暂停工作流/ : /Pause the workflow/ }))
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ action: 'confirm', phaseId: 'delegate-implement', stateVersion: 132, confirmationId: 'pause-132' }))
    expect(reject).not.toHaveBeenCalled()
  })
})

describe('backward route confirmation', () => {
  afterEach(cleanup)
  it.each(['zh', 'en'] as const)('describes the route and blocker without claiming completion (%s)', locale => {
    useSettingsStore.setState({ locale })
    const confirm = vi.fn()
    const workflow = { status: 'pending-confirmation', activePhaseId: 'delegate-implement', activePhaseIndex: 3,
      phaseCount: 7, pendingConfirmation: false, pendingConfirmationId: 'route-1',
      pendingTargetPhaseIndex: 2, pendingTargetPhaseLabel: '定方案',
      pendingRoute: { routeId: 'route-1', intent: 'jump_to_phase', status: 'pending', phaseId: 'delegate-implement',
        fromPhaseId: 'delegate-implement', targetPhaseId: 'delivery-plan', requiresConfirmation: true,
        rationale: '浏览器验证尚未完成' },
    } as WorkflowStatusPanelSummary
    render(<WorkflowTransitionControls workflow={workflow} stateVersion={12} onConfirm={confirm} onReject={vi.fn()} onRetry={vi.fn()} />)
    expect(screen.queryByText(/当前阶段已完成|this step is complete/i)).not.toBeInTheDocument()
    expect(screen.getByText('浏览器验证尚未完成')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: locale === 'zh' ? /返回指定阶段/ : /Return to target stage/ }))
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ confirmationId: 'route-1', stateVersion: 12, action: 'confirm' }))
  })
})
