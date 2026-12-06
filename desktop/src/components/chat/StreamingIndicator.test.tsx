import { render, screen, cleanup } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StreamingIndicator } from './StreamingIndicator'

const state = vi.hoisted(() => ({ session: {} as Record<string, unknown> }))
vi.mock('../../stores/tabStore', () => ({ useTabStore: (select: (s: unknown) => unknown) => select({ activeTabId: 'test' }) }))
vi.mock('../../stores/chatStore', () => ({ useChatStore: (select: (s: unknown) => unknown) => select({ sessions: { test: state.session } }) }))
vi.mock('../../i18n', async () => {
  const { zh } = await import('../../i18n/locales/zh')
  return { useTranslation: () => (key: keyof typeof zh, params?: Record<string, string | number>) => {
    let value: string = zh[key] ?? key
    for (const [name, replacement] of Object.entries(params ?? {})) value = value.replace(`{${name}}`, String(replacement))
    return value
  } }
})
afterEach(cleanup)

describe('observed model wait indicator', () => {
  it('describes request preparation without inventing model thinking', () => {
    state.session = { chatState: 'thinking', modelRequest: { phase: 'preparing', observedAt: 100 } }
    render(<StreamingIndicator />)
    expect(screen.getByText('准备模型请求，等待模型输出...')).toBeTruthy()
    expect(screen.queryByText('思考中...')).toBeNull()
  })
  it('reports an existing SDK retry and preserves elapsed runtime', () => {
    state.session = { chatState: 'thinking', elapsedSeconds: 276, modelRequest: { phase: 'retrying', attempt: 1, observedAt: 100 } }
    render(<StreamingIndicator />)
    expect(screen.getByText('模型请求失败，SDK 正在按原策略重试（第 1 次）...')).toBeTruthy()
    expect(screen.getByText('4m 36s')).toBeTruthy()
  })
})
