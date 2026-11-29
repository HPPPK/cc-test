// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { BackgroundTaskEventCard } from './MessageList'
import { useChatStore } from '../../stores/chatStore'
import { useSettingsStore } from '../../stores/settingsStore'
import type { UIMessage } from '../../types/chat'

afterEach(() => { cleanup(); vi.useRealTimers(); useChatStore.setState({ sessions: {} }) })

it('updates running elapsed time and replaces a stale running card with the current terminal receipt', () => {
  vi.useFakeTimers(); vi.setSystemTime(100_000)
  useSettingsStore.setState({ locale: 'en' })
  const task = { taskId: 'agent', toolUseId: 'tool', status: 'running' as const, startedAt: 99_000, updatedAt: 100_000, usage: { durationMs: 1000 } }
  const message = { id: 'event', type: 'background_task', timestamp: 100_000, task } as Extract<UIMessage, { type: 'background_task' }>
  useChatStore.setState({ sessions: { test: { messages: [], backgroundAgentTasks: { agent: task } } } } as never)
  render(<BackgroundTaskEventCard message={message} sessionId="test" />)
  expect(screen.getByText('1s')).toBeInTheDocument()
  act(() => { vi.advanceTimersByTime(2000) })
  expect(screen.getByText('3s')).toBeInTheDocument()
  act(() => { useChatStore.setState({ sessions: { test: { messages: [], backgroundAgentTasks: { agent: { ...task, status: 'completed', updatedAt: 103_000, usage: { durationMs: 4000 } } } } } } as never) })
  expect(screen.getByTestId('background-task-event-card')).toHaveAttribute('data-status', 'completed')
  act(() => { vi.advanceTimersByTime(10_000) })
  expect(screen.getByText('4s')).toBeInTheDocument()
})
