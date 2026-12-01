import { useEffect, useState } from 'react'
import { Modal } from '../shared/Modal'
import { previewWorkflowTemplateUpgrade, confirmWorkflowTemplateUpgrade, type WorkflowTemplateUpgradePreview } from '../../api/workflowTemplateUpgrade'
import type { WorkflowSessionStateResponse } from '../../types/session'

type Props = {
  sessionId: string
  onUpgraded?: (result: WorkflowSessionStateResponse) => void
}

export function WorkflowTemplateUpgradeControls({ sessionId, onUpgraded }: Props) {
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState<WorkflowTemplateUpgradePreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => {
    setOpen(false)
    setPreview(null)
    setMessage('')
  }, [sessionId])
  const load = async () => {
    setOpen(true)
    setBusy(true)
    setMessage('')
    setPreview(null)
    try { setPreview(await previewWorkflowTemplateUpgrade(sessionId)) }
    catch (error) { setMessage(error instanceof Error ? error.message : '预览失败，请重试') }
    finally { setBusy(false) }
  }
  const confirm = async () => {
    if (!preview?.eligible) return
    setBusy(true)
    try {
      const result = await confirmWorkflowTemplateUpgrade(sessionId, preview)
      onUpgraded?.(result)
      setPreview(null)
      setMessage('规则已更新，成果和历史已保留。工作流保持暂停，可在检查后继续。')
    } catch (error) {
      const reason = error instanceof Error ? error.message : '升级同步失败'
      setMessage(`${reason}。状态可能已保存，可重试本次确认以完成同步；规则或会话已变化时请重新预览。`)
    } finally { setBusy(false) }
  }
  return <>
    <button className="text-xs text-[var(--color-text-secondary)]" onClick={() => { void load() }}>更新工作流规则</button>
    <Modal open={open} onClose={() => { if (!busy) setOpen(false) }} title="更新当前会话的工作流规则">
      <div className="space-y-3 px-6 py-4 text-sm">
        {busy && <p role="status">正在检查规则与会话状态…</p>}
        {message && <p role="status">{message}</p>}
        {preview && <>
          <p>当前版本 {preview.currentVersion} → 应用内版本 {preview.targetVersion}</p>
          <ul className="list-disc pl-5">{preview.changes.map(change => <li key={change}>{change}</li>)}</ul>
          {preview.alreadyCurrent && <p>已使用当前规则，无需升级。</p>}
          {preview.blockers.map(blocker => <p key={blocker} role="alert">{blocker}</p>)}
          <button disabled={busy || !preview.eligible} onClick={() => { void confirm() }}>确认升级并保持暂停</button>
        </>}
        {!busy && <button onClick={() => { void load() }}>重新预览</button>}
      </div>
    </Modal>
  </>
}
