import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MessageEntry, WorkflowSessionSummary } from '../types/session'
import { useSessionRuntimeStore } from './sessionRuntimeStore'

describe('global Expert verification notification', () => {
  it('notifies an inactive session once without opening the browser or requiring its modal', () => {
    notifyDesktopMock.mockClear()
    useChatStore.setState({ sessions: { 'background-research': makeSession() } })
    const frame = { type: 'permission_request', requestId: 'auth-gate', toolName: 'Playwright', input: {
      kind: 'expert-playwright-verification', verification: { url: 'https://example.org/login', detail: 'login verification' },
    } } as never
    useChatStore.getState().handleServerMessage('background-research', frame)
    useChatStore.getState().handleServerMessage('background-research', frame)
    expect(notifyDesktopMock).toHaveBeenCalledTimes(1)
    expect(notifyDesktopMock).toHaveBeenCalledWith(expect.objectContaining({
      dedupeKey: 'session-lifecycle:background-research:permission:auth-gate',
      body: expect.stringContaining('打开验证浏览器'),
      target: { type: 'session', sessionId: 'background-research' },
    }))
    expect(notifyDesktopMock.mock.calls[0]?.[0]).not.toHaveProperty('cooldownScope')
    expect(useChatStore.getState().sessions['background-research']?.pendingPermission?.requestId).toBe('auth-gate')
  })
})

const {
  sendMock,
  sendWorkflowTransitionMock,
  isConnectedMock,
  onConnectionStateMock,
  onMessageMock,
  clearConnectionStateHandlersMock,
  getMemberBySessionIdMock,
  sendMessageToMemberMock,
  handleTeamCreatedMock,
  handleTeamUpdateMock,
  handleTeamDeletedMock,
  fetchSessionTasksMock,
  clearTasksMock,
  setTasksFromTodosMock,
  markCompletedAndDismissedMock,
  resetCompletedTasksMock,
  refreshTasksMock,
  notifyDesktopMock,
  updateTabTitleMock,
  updateTabStatusMock,
  updateSessionTitleMock,
  sessionStoreSnapshot,
  cliTaskStoreSnapshot,
} = vi.hoisted(() => ({
  sendMock: vi.fn(),
  sendWorkflowTransitionMock: vi.fn<(...args: unknown[]) => Promise<'sent' | 'unavailable'>>(async () => 'sent'),
  isConnectedMock: vi.fn(() => false),
  onConnectionStateMock: vi.fn<(sessionId: string, handler: (state: 'connecting' | 'connected' | 'reconnecting' | 'disconnected') => void) => () => void>(() => () => {}),
  onMessageMock: vi.fn<(sessionId: string, handler: (message: any) => void) => () => void>(() => () => {}),
  clearConnectionStateHandlersMock: vi.fn(),
  getMemberBySessionIdMock: vi.fn<(sessionId: string) => any>(() => null),
  sendMessageToMemberMock: vi.fn(async () => {}),
  handleTeamCreatedMock: vi.fn(),
  handleTeamUpdateMock: vi.fn(),
  handleTeamDeletedMock: vi.fn(),
  fetchSessionTasksMock: vi.fn(),
  clearTasksMock: vi.fn(),
  setTasksFromTodosMock: vi.fn(),
  markCompletedAndDismissedMock: vi.fn(),
  resetCompletedTasksMock: vi.fn(async () => {}),
  refreshTasksMock: vi.fn(),
  notifyDesktopMock: vi.fn(),
  updateTabTitleMock: vi.fn(),
  updateTabStatusMock: vi.fn(),
  updateSessionTitleMock: vi.fn(),
  sessionStoreSnapshot: {
    sessions: [] as Array<{
      id: string
      title: string
      createdAt: string
      modifiedAt: string
      messageCount: number
      projectPath: string
      workDir: string | null
      workDirExists: boolean
      workflow?: WorkflowSessionSummary
    }>,
  },
  cliTaskStoreSnapshot: {
    tasks: [] as Array<{ id: string; subject: string; status: string; activeForm?: string }>,
    sessionId: null as string | null,
  },
}))

vi.mock('../lib/desktopNotifications', () => ({
  notifyDesktop: notifyDesktopMock,
}))

vi.mock('../api/websocket', () => ({
  createWorkflowTransitionId: (
    phaseId: string,
    stateVersion: number | undefined,
    action: string,
    confirmationId?: string,
  ) => {
    const base = `workflow-transition:${phaseId}:${typeof stateVersion === 'number' ? stateVersion : 'unknown'}:${action}`
    return confirmationId ? `${base}:${encodeURIComponent(confirmationId)}` : base
  },
  wsManager: {
    connect: vi.fn(),
    isConnected: isConnectedMock,
    onConnectionState: onConnectionStateMock,
    clearConnectionStateHandlers: clearConnectionStateHandlersMock,
    disconnect: vi.fn(),
    onMessage: onMessageMock,
    clearHandlers: vi.fn(),
    send: sendMock,
    sendWorkflowTransition: sendWorkflowTransitionMock,
  },
}))

vi.mock('../api/sessions', () => ({
  sessionsApi: {
    list: vi.fn(async () => ({ sessions: [], total: 0 })),
    getMessages: vi.fn(async () => ({ messages: [] })),
    getSlashCommands: vi.fn(async () => ({ commands: [] })),
  },
}))

vi.mock('./teamStore', () => ({
  useTeamStore: {
    getState: () => ({
      getMemberBySessionId: getMemberBySessionIdMock,
      sendMessageToMember: sendMessageToMemberMock,
      handleTeamCreated: handleTeamCreatedMock,
      handleTeamUpdate: handleTeamUpdateMock,
      handleTeamDeleted: handleTeamDeletedMock,
    }),
  },
}))

vi.mock('./tabStore', () => ({
  useTabStore: {
    getState: () => ({
      updateTabStatus: updateTabStatusMock,
      updateTabTitle: updateTabTitleMock,
    }),
  },
}))

vi.mock('./sessionStore', () => ({
  useSessionStore: {
    getState: () => ({
      sessions: sessionStoreSnapshot.sessions,
      updateSessionTitle: updateSessionTitleMock,
    }),
    setState: vi.fn((updater: any) => {
      const next = typeof updater === 'function'
        ? updater(sessionStoreSnapshot)
        : updater
      if (next?.sessions) {
        sessionStoreSnapshot.sessions = next.sessions
      }
    }),
  },
}))

vi.mock('./cliTaskStore', () => ({
  useCLITaskStore: {
    getState: () => ({
      fetchSessionTasks: fetchSessionTasksMock,
      tasks: cliTaskStoreSnapshot.tasks,
      sessionId: cliTaskStoreSnapshot.sessionId,
      clearTasks: clearTasksMock,
      setTasksFromTodos: setTasksFromTodosMock,
      markCompletedAndDismissed: markCompletedAndDismissedMock,
      resetCompletedTasks: resetCompletedTasksMock,
      refreshTasks: refreshTasksMock,
    }),
  },
}))

import { sessionsApi } from '../api/sessions'
import {
  mapHistoryMessagesToUiMessages,
  reconstructAgentNotifications,
  type PerSessionState,
  useChatStore,
} from './chatStore'

const TEST_SESSION_ID = 'test-session-1'
const initialState = useChatStore.getState()

function makeSession(overrides: Partial<PerSessionState> = {}): PerSessionState {
  return {
    messages: [],
    chatState: 'streaming',
    connectionState: 'connected',
    streamingText: '',
    streamingToolInput: '',
    activeToolUseId: null,
    activeToolName: null,
    activeThinkingId: null,
    pendingPermission: null,
    pendingComputerUsePermission: null,
    tokenUsage: { input_tokens: 0, output_tokens: 0 },
    elapsedSeconds: 0,
    statusVerb: '',
    modelRequest: null,
    slashCommands: [],
    agentTaskNotifications: {},
    backgroundAgentTasks: {},
    elapsedTimer: null,
    ...overrides,
  }
}

describe('message completion text classification', () => {
  it.each(['CSU 是英文缩写。', 'B1 正在创建项目。'])('settles deferred paragraphs at completion without leaking into the next turn: %s', tail => {
    vi.useFakeTimers()
    const id = `completed-deferred-${tail}`
    useChatStore.setState({ sessions: { [id]: makeSession() } })
    const receive = useChatStore.getState().handleServerMessage
    try {
      receive(id, { type: 'content_start', blockType: 'text' })
      receive(id, { type: 'content_delta', text: `第一轮介绍。\n\n${tail}` })
      vi.advanceTimersByTime(100)
      receive(id, { type: 'message_complete', usage: { input_tokens: 1, output_tokens: 1 } })
      const original = useChatStore.getState().sessions[id]!.messages
        .filter(m => m.type === 'assistant_text').map(m => m.content).join('')
      expect(original).toContain(tail)
      receive(id, { type: 'content_start', blockType: 'text' })
      receive(id, { type: 'content_delta', text: '第二轮答案。' })
      vi.advanceTimersByTime(100)
      receive(id, { type: 'message_complete', usage: { input_tokens: 1, output_tokens: 1 } })
      const all = useChatStore.getState().sessions[id]!.messages
        .filter(m => m.type === 'assistant_text').map(m => m.content).join('')
      expect(all.split(tail)).toHaveLength(2)
      expect(all).toContain('第二轮答案。')
      expect(useChatStore.getState().sessions[id]!.streamingText).toBe('')
    } finally {
      receive(id, { type: 'status', state: 'idle' })
      vi.useRealTimers()
    }
  })
})

describe('runtime-driven elapsed clock', () => {
  it('starts on automatic continuation, keeps one clock through active frames, and resets only on a new turn', () => {
    vi.useFakeTimers()
    const id = 'automatic-workflow-clock'
    useChatStore.setState({ sessions: { [id]: makeSession({ chatState: 'idle', elapsedSeconds: 112 }) } })
    const receive = useChatStore.getState().handleServerMessage
    try {
      receive(id, { type: 'status', state: 'thinking' })
      vi.advanceTimersByTime(2000)
      expect(useChatStore.getState().sessions[id]?.elapsedSeconds).toBe(2)
      const timer = useChatStore.getState().sessions[id]?.elapsedTimer
      receive(id, { type: 'status', state: 'thinking' })
      receive(id, { type: 'content_start', blockType: 'tool_use', toolName: 'Read', toolUseId: 'read-clock' })
      vi.advanceTimersByTime(3000)
      expect(useChatStore.getState().sessions[id]?.elapsedTimer).toBe(timer)
      expect(useChatStore.getState().sessions[id]?.elapsedSeconds).toBe(5)
      receive(id, { type: 'status', state: 'idle' })
      expect(useChatStore.getState().sessions[id]?.elapsedTimer).toBeNull()
      vi.advanceTimersByTime(2000)
      expect(useChatStore.getState().sessions[id]?.elapsedSeconds).toBe(5)
      receive(id, { type: 'content_start', blockType: 'text' })
      vi.advanceTimersByTime(1000)
      expect(useChatStore.getState().sessions[id]?.elapsedSeconds).toBe(1)
    } finally {
      receive(id, { type: 'status', state: 'idle' })
      vi.useRealTimers()
    }
  })
})

describe('chatStore history mapping', () => {
  it('reconciles existing UI history when a socket is recreated after server cleanup', async () => {
    const sid = 'reconnect-remounted-socket'
    useChatStore.setState({ sessions: { [sid]: makeSession({ messages: [{ id: 'stale', type: 'assistant_text', content: '旧结果', timestamp: 1 }], connectionState: 'disconnected' }) } })
    vi.mocked(sessionsApi.getMessages).mockResolvedValue({ messages: [{ id: 'full', type: 'assistant', timestamp: '2026-09-16T04:13:00.000Z', content: [{ type: 'text', text: '断线期间完成的结果' }] }] } as any)
    useChatStore.getState().connectToSession(sid)
    const handler = onMessageMock.mock.calls.find(([id]) => id === sid)![1]
    handler({ type: 'connected', sessionId: sid })
    handler({ type: 'system_notification', subtype: 'session_state', data: { state: 'idle', reconnected: false } })
    await vi.waitFor(() => expect(useChatStore.getState().sessions[sid]!.messages.some(m => m.type === 'assistant_text' && m.content === '断线期间完成的结果')).toBe(true))
    useChatStore.getState().disconnectSession(sid)
    vi.mocked(sessionsApi.getMessages).mockResolvedValue({ messages: [] })
  })

  it('retries history reconciliation if a newer turn completes before the previous history read returns', async () => {
    const sid = 'reconnect-fast-completion'
    useChatStore.setState({ sessions: { [sid]: makeSession() } })
    let resolveHistory!: (value: any) => void
    vi.mocked(sessionsApi.getMessages).mockImplementationOnce(() => new Promise(resolve => { resolveHistory = resolve }))
    useChatStore.getState().handleServerMessage(sid, { type: 'system_notification', subtype: 'session_state', data: { state: 'idle', reconnected: true } })
    useChatStore.getState().handleServerMessage(sid, { type: 'content_start', blockType: 'text' })
    useChatStore.getState().handleServerMessage(sid, { type: 'content_delta', text: '部分回复' })
    useChatStore.getState().handleServerMessage(sid, { type: 'message_complete', usage: { input_tokens: 0, output_tokens: 1 } })
    vi.mocked(sessionsApi.getMessages).mockResolvedValueOnce({ messages: [{ id: 'full', type: 'assistant', timestamp: '2026-09-16T04:13:00.000Z', content: [{ type: 'text', text: '补回完整结果' }] }] } as any)
    resolveHistory({ messages: [] })
    await vi.waitFor(() => expect(useChatStore.getState().sessions[sid]!.messages.some(m => m.type === 'assistant_text' && m.content === '补回完整结果')).toBe(true))
  })

  it('never overwrites a live turn with a late reconnect history response and retries at completion', async () => {
    const sid = 'reconnect-history-race'
    useChatStore.setState({ sessions: { [sid]: makeSession() } })
    let resolveHistory!: (value: any) => void
    vi.mocked(sessionsApi.getMessages).mockImplementationOnce(() => new Promise(resolve => { resolveHistory = resolve }))
    useChatStore.getState().handleServerMessage(sid, { type: 'system_notification', subtype: 'session_state', data: { state: 'idle', reconnected: true } })
    useChatStore.getState().handleServerMessage(sid, { type: 'content_start', blockType: 'text' })
    useChatStore.getState().handleServerMessage(sid, { type: 'content_delta', text: '新回复' })
    resolveHistory({ messages: [{ id: 'old-result', type: 'assistant', timestamp: '2026-09-16T04:12:00.000Z', content: [{ type: 'text', text: '旧回复' }] }] })
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
    expect(useChatStore.getState().sessions[sid]!.chatState).toBe('streaming')
    expect(useChatStore.getState().sessions[sid]!.messages.some(m => m.type === 'assistant_text' && m.content === '旧回复')).toBe(false)
    vi.mocked(sessionsApi.getMessages).mockResolvedValueOnce({ messages: [{ id: 'new-result', type: 'assistant', timestamp: '2026-09-16T04:13:00.000Z', content: [{ type: 'text', text: '新回复（完整历史）' }] }] } as any)
    useChatStore.getState().handleServerMessage(sid, { type: 'message_complete', usage: { input_tokens: 0, output_tokens: 1 } })
    await vi.waitFor(() => expect(useChatStore.getState().sessions[sid]!.messages.some(m => m.type === 'assistant_text' && m.content === '新回复（完整历史）')).toBe(true))
  })

  it('keeps tool-input buffers isolated and flushes them before a new tool block', () => {
    vi.useFakeTimers()
    const a = 'tool-buffer-a', b = 'tool-buffer-b'
    useChatStore.setState({ sessions: { [a]: makeSession(), [b]: makeSession() } })
    try {
      for (const sid of [a, b]) for (let i = 0; i < 10; i++) useChatStore.getState().handleServerMessage(sid, { type: 'content_delta', toolInput: sid })
      useChatStore.getState().handleServerMessage(a, { type: 'content_start', blockType: 'tool_use', toolUseId: 'new-tool', toolName: 'Read' })
      vi.advanceTimersByTime(50)
      expect(useChatStore.getState().sessions[a]!.streamingToolInput).toBe('')
      expect(useChatStore.getState().sessions[b]!.streamingToolInput).toBe(b.repeat(10))
    } finally { useChatStore.getState().disconnectSession(a); useChatStore.getState().disconnectSession(b); vi.useRealTimers() }
  })

  it('batches thousands of tool-input fragments without losing bytes or reviving a stopped session', () => {
    vi.useFakeTimers()
    const sid = 'batched-tool-fragments'
    useChatStore.setState({ sessions: { [sid]: makeSession() } })
    let updates = 0
    const unsubscribe = useChatStore.subscribe(() => { updates++ })
    try {
      useChatStore.getState().handleServerMessage(sid, { type: 'content_start', blockType: 'tool_use', toolUseId: 't', toolName: 'Write' })
      updates = 0
      for (let i = 0; i < 5000; i++) useChatStore.getState().handleServerMessage(sid, { type: 'content_delta', toolInput: '字' })
      expect(updates).toBeLessThan(5)
      vi.advanceTimersByTime(50)
      expect(useChatStore.getState().sessions[sid]!.streamingToolInput).toBe('字'.repeat(5000))
      useChatStore.getState().handleServerMessage(sid, { type: 'content_delta', toolInput: 'end' })
      useChatStore.getState().stopGeneration(sid)
      vi.advanceTimersByTime(100)
      expect(useChatStore.getState().sessions[sid]!.streamingToolInput).toBe('')
      expect(useChatStore.getState().sessions[sid]!.chatState).toBe('idle')
    } finally { unsubscribe(); useChatStore.getState().disconnectSession(sid); vi.useRealTimers() }
  })

  it('batches thinking fragments and flushes before the following tool starts', () => {
    vi.useFakeTimers()
    const sid = 'batched-thinking-fragments'
    useChatStore.setState({ sessions: { [sid]: makeSession() } })
    let updates = 0
    const unsubscribe = useChatStore.subscribe(() => { updates++ })
    try {
      for (let i = 0; i < 1000; i++) useChatStore.getState().handleServerMessage(sid, { type: 'thinking', text: '想' })
      expect(updates).toBeLessThan(5)
      useChatStore.getState().handleServerMessage(sid, { type: 'content_start', blockType: 'tool_use', toolUseId: 't2', toolName: 'Read' })
      expect(useChatStore.getState().sessions[sid]!.messages.filter(m => m.type === 'thinking').map(m => m.content).join('')).toBe('想'.repeat(1000))
      vi.advanceTimersByTime(100)
      expect(useChatStore.getState().sessions[sid]!.chatState).toBe('tool_executing')
    } finally { unsubscribe(); useChatStore.getState().disconnectSession(sid); vi.useRealTimers() }
  })

  it('does not invalidate the whole store for every text fragment', () => {
    vi.useFakeTimers()
    const sid = 'batched-text-fragments'
    useChatStore.setState({ sessions: { [sid]: makeSession({ undoableSubmittedMessage: null }) } })
    let updates = 0
    const unsubscribe = useChatStore.subscribe(() => { updates++ })
    try {
      for (let i = 0; i < 1000; i++) useChatStore.getState().handleServerMessage(sid, { type: 'content_delta', text: '字' })
      expect(updates).toBeLessThan(5)
      vi.advanceTimersByTime(50)
      expect(useChatStore.getState().sessions[sid]!.streamingText).toBe('字'.repeat(1000))
    } finally { unsubscribe(); useChatStore.getState().disconnectSession(sid); vi.useRealTimers() }
  })

  it('restores a result completed while disconnected from the authoritative history', async () => {
    const sid = 'offline-history-result'
    useChatStore.setState({ sessions: { [sid]: makeSession() } })
    vi.mocked(sessionsApi.getMessages).mockResolvedValueOnce({ messages: [{ id: 'final-offline', type: 'assistant', timestamp: '2026-09-16T04:12:00.000Z', content: [{ type: 'text', text: '完整最终结果' }] }] } as any)
    useChatStore.getState().handleServerMessage(sid, { type: 'system_notification', subtype: 'session_state', data: { state: 'idle', reconnected: true } })
    await vi.waitFor(() => expect(useChatStore.getState().sessions[sid]!.messages.some(m => m.type === 'assistant_text' && m.content === '完整最终结果')).toBe(true))
    expect(useChatStore.getState().sessions[sid]!.chatState).toBe('idle')
  })

  beforeEach(() => {
    sendMock.mockReset()
    sendWorkflowTransitionMock.mockReset()
    sendWorkflowTransitionMock.mockResolvedValue('sent')
    isConnectedMock.mockReset()
    isConnectedMock.mockReturnValue(false)
    onConnectionStateMock.mockReset()
    onConnectionStateMock.mockReturnValue(() => {})
    onMessageMock.mockReset()
    onMessageMock.mockReturnValue(() => {})
    clearConnectionStateHandlersMock.mockReset()
    getMemberBySessionIdMock.mockReset()
    getMemberBySessionIdMock.mockReturnValue(null)
    sendMessageToMemberMock.mockReset()
    fetchSessionTasksMock.mockReset()
    clearTasksMock.mockReset()
    setTasksFromTodosMock.mockReset()
    markCompletedAndDismissedMock.mockReset()
    resetCompletedTasksMock.mockReset()
    refreshTasksMock.mockReset()
    notifyDesktopMock.mockReset()
    updateTabTitleMock.mockReset()
    updateTabStatusMock.mockReset()
    updateSessionTitleMock.mockReset()
    sessionStoreSnapshot.sessions = []
    cliTaskStoreSnapshot.tasks = []
    cliTaskStoreSnapshot.sessionId = null
    useSessionRuntimeStore.setState({ selections: {} })
    localStorage.clear()
    useChatStore.setState({
      ...initialState,
      sessions: {},
    })
  })

  it('preserves thinking blocks when restoring transcript history', () => {
    const messages: MessageEntry[] = [
      {
        id: 'assistant-1',
        type: 'assistant',
        timestamp: '2026-04-06T00:00:00.000Z',
        model: 'opus',
        parentToolUseId: 'agent-1',
        content: [
          { type: 'thinking', thinking: 'internal reasoning' },
          { type: 'text', text: '目录结构分析' },
          { type: 'tool_use', name: 'Read', id: 'tool-1', input: { file_path: 'src/App.tsx' } },
        ],
      },
      {
        id: 'user-1',
        type: 'user',
        timestamp: '2026-04-06T00:00:01.000Z',
        parentToolUseId: 'agent-1',
        content: [
          { type: 'tool_result', tool_use_id: 'tool-1', content: 'ok', is_error: false },
        ],
      },
    ]

    const mapped = mapHistoryMessagesToUiMessages(messages)

    expect(mapped.map((message) => message.type)).toEqual([
      'thinking',
      'assistant_text',
      'tool_use',
      'tool_result',
    ])
    expect(mapped[2]).toMatchObject({ parentToolUseId: 'agent-1' })
    expect(mapped[3]).toMatchObject({ parentToolUseId: 'agent-1' })
  })

  it('merges persisted nested agent tool activity into an already-live parent Agent card', async () => {
    vi.mocked(sessionsApi.getMessages).mockResolvedValueOnce({
      messages: [
        {
          id: 'history-agent-use',
          type: 'assistant',
          timestamp: '2026-04-06T00:00:00.000Z',
          content: [{ type: 'tool_use', name: 'Agent', id: 'agent-parent', input: { description: 'Verify competitor evidence' } }],
        },
        {
          id: 'history-playwright-use',
          type: 'assistant',
          timestamp: '2026-04-06T00:00:01.000Z',
          parentToolUseId: 'agent-parent',
          content: [{ type: 'tool_use', name: 'Playwright', id: 'browser-child', input: { actions: [{ type: 'navigate', url: 'https://www.bing.com/' }] } }],
        },
        {
          id: 'history-playwright-result',
          type: 'user',
          timestamp: '2026-04-06T00:00:02.000Z',
          parentToolUseId: 'agent-parent',
          content: [{ type: 'tool_result', tool_use_id: 'browser-child', content: 'opened Bing', is_error: false }],
        },
      ],
    })
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          messages: [
            { id: 'live-agent-use', type: 'tool_use', toolName: 'Agent', toolUseId: 'agent-parent', input: { description: 'Verify competitor evidence' }, timestamp: 0 },
            { id: 'live-agent-result', type: 'tool_result', toolUseId: 'agent-parent', content: 'status: partial', isError: false, timestamp: 3_000 },
          ],
        }),
      },
    })

    await useChatStore.getState().loadHistory(TEST_SESSION_ID)

    const messages = useChatStore.getState().sessions[TEST_SESSION_ID]?.messages ?? []
    expect(messages.filter((message) => message.type === 'tool_use' && message.toolUseId === 'agent-parent')).toHaveLength(1)
    expect(messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'tool_use', toolName: 'Playwright', toolUseId: 'browser-child', parentToolUseId: 'agent-parent' }),
      expect.objectContaining({ type: 'tool_result', toolUseId: 'browser-child', parentToolUseId: 'agent-parent', content: 'opened Bing' }),
    ]))
  })

  it('fills ordinary history around remaining question cards without resetting a live turn', async () => {
    const sid = 'partial-history-restoration'
    const stamp = Date.parse('2026-04-06T00:00:00Z')
    const response: Awaited<ReturnType<typeof sessionsApi.getMessages>> = { messages: [
      { id: 'history-user-1', type: 'user', timestamp: new Date(stamp).toISOString(), content: '继续' },
      { id: 'history-answer', type: 'assistant', timestamp: new Date(stamp + 1000).toISOString(), content: [{ type: 'text', text: '普通历史回答' }] },
      { id: 'history-read', type: 'assistant', timestamp: new Date(stamp + 2000).toISOString(), content: [{ type: 'tool_use', name: 'Read', id: 'restored-read', input: {} }] },
      { id: 'history-result', type: 'user', timestamp: new Date(stamp + 3000).toISOString(), content: [{ type: 'tool_result', tool_use_id: 'restored-read', content: 'file contents' }] },
      { id: 'history-user-2', type: 'user', timestamp: new Date(stamp + 4000).toISOString(), content: '继续' },
    ] }
    const permission = { requestId: 'live-permission', toolName: 'Bash', input: {} }
    useChatStore.setState({ sessions: { [sid]: makeSession({
      messages: [
        { id: 'question', type: 'tool_use', toolName: 'AskUserQuestion', toolUseId: 'live-question', input: {}, timestamp: stamp + 500 },
        { id: 'live-answer', type: 'assistant_text', content: '普通历史回答', timestamp: stamp + 999 },
      ],
      streamingText: '实时输出', activeToolName: 'Bash', activeToolUseId: 'live-tool',
      pendingPermission: permission,
    }) } })
    let resolve!: (value: typeof response) => void
    vi.mocked(sessionsApi.getMessages).mockImplementationOnce(() => new Promise(done => { resolve = done }))
    const loading = useChatStore.getState().loadHistory(sid)
    useChatStore.setState(state => ({ sessions: { ...state.sessions, [sid]: {
      ...state.sessions[sid]!, messages: [...state.sessions[sid]!.messages,
        { id: 'new-live-user', type: 'user_text', content: '继续', timestamp: stamp + 10_000 }],
    } } }))
    resolve(response)
    await loading
    vi.mocked(sessionsApi.getMessages).mockResolvedValueOnce(response)
    await useChatStore.getState().loadHistory(sid)
    const session = useChatStore.getState().sessions[sid]!
    expect(session.messages.filter(m => m.type === 'user_text' && m.content === '继续')).toHaveLength(3)
    expect(session.messages.filter(m => m.type === 'assistant_text' && m.content === '普通历史回答')).toHaveLength(1)
    expect(session.messages.filter(m => m.type === 'tool_use' && m.toolUseId === 'restored-read')).toHaveLength(1)
    expect(session.messages.filter(m => m.type === 'tool_result' && m.toolUseId === 'restored-read')).toHaveLength(1)
    expect(session.messages.some(m => m.id === 'new-live-user')).toBe(true)
    expect(session.messages.some(m => m.id === 'live-answer')).toBe(true)
    expect(session).toMatchObject({ chatState: 'streaming', streamingText: '实时输出', activeToolName: 'Bash', activeToolUseId: 'live-tool', pendingPermission: permission })
  })

  it('does not duplicate a completed live reply whose completion timestamp is later than transcript creation', async () => {
    const stamp = Date.parse('2026-04-06T00:00:00Z')
    const response = { messages: [{ id: 'persisted-reply', type: 'assistant' as const,
      timestamp: new Date(stamp).toISOString(), content: [{ type: 'text', text: '已读取 Word，等待阶段确认。' }] }] }
    useChatStore.setState({ sessions: { [TEST_SESSION_ID]: makeSession({ messages: [
      { id: 'live-reply', type: 'assistant_text', content: '已读取 Word，等待阶段确认。', timestamp: stamp + 5000 },
    ] }) } })
    vi.mocked(sessionsApi.getMessages).mockResolvedValue(response)
    await useChatStore.getState().loadHistory(TEST_SESSION_ID)
    await useChatStore.getState().loadHistory(TEST_SESSION_ID)
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]!.messages.filter(m => m.type === 'assistant_text')).toHaveLength(1)
  })

  it('matches the request-start text snapshot when live text grows while history is in flight', async () => {
    useChatStore.setState({ sessions: { [TEST_SESSION_ID]: makeSession({ messages: [
      { id: 'live-growing', type: 'assistant_text', content: '第一阶段完成。', timestamp: 10 },
    ] }) } })
    let resolve!: (value: Awaited<ReturnType<typeof sessionsApi.getMessages>>) => void
    vi.mocked(sessionsApi.getMessages).mockImplementationOnce(() => new Promise(done => { resolve = done }))
    const loading = useChatStore.getState().loadHistory(TEST_SESSION_ID)
    useChatStore.setState(state => ({ sessions: { ...state.sessions, [TEST_SESSION_ID]: {
      ...state.sessions[TEST_SESSION_ID]!, messages: [{ id: 'live-growing', type: 'assistant_text', content: '第一阶段完成。第二阶段开始。', timestamp: 10 }],
    } } }))
    resolve({ messages: [{ id: 'persisted-first', type: 'assistant', timestamp: new Date(1).toISOString(), content: [{ type: 'text', text: '第一阶段完成。' }] }] })
    await loading
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]!.messages.filter(m => m.type === 'assistant_text')).toHaveLength(1)
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]!.messages[0]).toMatchObject({ content: '第一阶段完成。第二阶段开始。' })
  })

  it.each([false, true])('reconciles separately persisted replies already coalesced in a live bubble, growth during read=%s', async grows => {
    const first = '阶段已重新开启。'
    const second = '现在核验第一批，不重写功能。'
    const response = { messages: [first, second].map((text, index) => ({ id: `split-${index}`, type: 'assistant' as const,
      timestamp: new Date(index + 1).toISOString(), content: [{ type: 'text', text }] })) }
    useChatStore.setState({ sessions: { [TEST_SESSION_ID]: makeSession({ messages: [
      { id: 'live-coalesced', type: 'assistant_text', content: grows ? first : first + second, timestamp: 100 },
    ] }) } })
    let resolve!: (value: typeof response) => void
    vi.mocked(sessionsApi.getMessages).mockImplementationOnce(() => new Promise(done => { resolve = done }))
    const loading = useChatStore.getState().loadHistory(TEST_SESSION_ID)
    if (grows) useChatStore.setState(state => ({ sessions: { ...state.sessions, [TEST_SESSION_ID]: {
      ...state.sessions[TEST_SESSION_ID]!, messages: [{ id: 'live-coalesced', type: 'assistant_text', content: first + second, timestamp: 100 }],
    } } }))
    resolve(response)
    await loading
    vi.mocked(sessionsApi.getMessages).mockResolvedValue(response)
    await useChatStore.getState().loadHistory(TEST_SESSION_ID)
    const texts = useChatStore.getState().sessions[TEST_SESSION_ID]!.messages.filter(m => m.type === 'assistant_text')
    expect(texts).toHaveLength(1)
    expect(texts[0]).toMatchObject({ id: 'live-coalesced', content: first + second })
  })

  it('replaces a live unanswered AskUserQuestion card with its persisted answered pair after history reload', async () => {
    vi.mocked(sessionsApi.getMessages).mockResolvedValueOnce({
      messages: [
        {
          id: 'history-question-use',
          type: 'assistant',
          timestamp: '2026-04-06T00:00:01.000Z',
          content: [{
            type: 'tool_use',
            name: 'AskUserQuestion',
            id: 'question-1',
            input: { prompt: '历史中的已回答问题', choices: ['选项 A', '选项 B'] },
          }],
        },
        {
          id: 'history-question-result',
          type: 'user',
          timestamp: '2026-04-06T00:00:02.000Z',
          content: [{
            type: 'tool_result',
            tool_use_id: 'question-1',
            content: 'User has answered your questions: 选项 A',
            is_error: false,
          }],
        },
      ],
    })
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          messages: [{
            id: 'live-stale-question',
            type: 'tool_use',
            toolName: 'AskUserQuestion',
            toolUseId: 'question-1',
            input: { prompt: '旧的未回答卡片', choices: ['过时选项'] },
            timestamp: 0,
          }],
        }),
      },
    })

    await useChatStore.getState().loadHistory(TEST_SESSION_ID)

    const messages = useChatStore.getState().sessions[TEST_SESSION_ID]?.messages ?? []
    expect(messages.filter((message) => message.type === 'tool_use' && message.toolUseId === 'question-1')).toEqual([
      expect.objectContaining({
        toolName: 'AskUserQuestion',
        input: { prompt: '历史中的已回答问题', choices: ['选项 A', '选项 B'] },
      }),
    ])
    expect(messages).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: 'tool_result',
        toolUseId: 'question-1',
        content: 'User has answered your questions: 选项 A',
        isError: false,
      }),
    ]))
  })

  it('restores saved memory system events from transcript history', () => {
    const messages: MessageEntry[] = [
      {
        id: 'memory-1',
        type: 'system',
        timestamp: '2026-04-06T00:00:00.000Z',
        content: {
          subtype: 'memory_saved',
          writtenPaths: ['/Users/test/.claude/projects/example/memory/preferences.md'],
          teamCount: 0,
        },
      },
    ]

    const mapped = mapHistoryMessagesToUiMessages(messages)

    expect(mapped).toMatchObject([
      {
        id: 'memory-1',
        type: 'memory_event',
        event: 'saved',
        files: [
          {
            path: '/Users/test/.claude/projects/example/memory/preferences.md',
            action: 'saved',
          },
        ],
      },
    ])
  })

  it('restores /goal local command output from transcript history', () => {
    const messages: MessageEntry[] = [
      {
        id: 'goal-command',
        type: 'system',
        timestamp: '2026-04-06T00:00:00.000Z',
        content: '<command-name>/goal</command-name>\n<command-args>ship the smoke test</command-args>',
      },
      {
        id: 'goal-output',
        type: 'system',
        timestamp: '2026-04-06T00:00:01.000Z',
        content: '<local-command-stdout>Goal set: ship the smoke test</local-command-stdout>',
      },
    ]

    expect(mapHistoryMessagesToUiMessages(messages)).toMatchObject([
      {
        id: 'goal-command',
        type: 'user_text',
        content: '/goal ship the smoke test',
      },
      {
        id: 'goal-output',
        type: 'goal_event',
        action: 'created',
        status: 'active',
        objective: 'ship the smoke test',
      },
    ])
  })

  it('restores repeated /goal set output as the current created event', () => {
    const messages: MessageEntry[] = [
      {
        id: 'goal-command',
        type: 'system',
        timestamp: '2026-04-06T00:00:00.000Z',
        content: '<command-name>/goal</command-name>\n<command-args>ship the replacement target</command-args>',
      },
      {
        id: 'goal-output',
        type: 'system',
        timestamp: '2026-04-06T00:00:01.000Z',
        content: '<local-command-stdout>Goal set: ship the replacement target</local-command-stdout>',
      },
    ]

    expect(mapHistoryMessagesToUiMessages(messages)).toMatchObject([
      {
        id: 'goal-command',
        type: 'user_text',
        content: '/goal ship the replacement target',
      },
      {
        id: 'goal-output',
        type: 'goal_event',
        action: 'created',
        status: 'active',
        objective: 'ship the replacement target',
      },
    ])
  })

  it('restores completed /goal state from transcript history after app restart', async () => {
    vi.mocked(sessionsApi.getMessages).mockResolvedValueOnce({
      messages: [
        {
          id: 'goal-command',
          type: 'system',
          timestamp: '2026-04-06T00:00:00.000Z',
          content: '<command-name>/goal</command-name>\n<command-args>ship the smoke test</command-args>',
        },
        {
          id: 'goal-output',
          type: 'system',
          timestamp: '2026-04-06T00:00:01.000Z',
          content: '<local-command-stdout>Goal set: ship the smoke test</local-command-stdout>',
        },
        {
          id: 'goal-complete',
          type: 'system',
          timestamp: '2026-04-06T00:00:02.000Z',
          content: '<local-command-stdout>Goal marked complete.</local-command-stdout>',
        },
      ],
    })

    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({ messages: [] }),
      },
    })

    await useChatStore.getState().loadHistory(TEST_SESSION_ID)

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toMatchObject([
      {
        id: 'goal-command',
        type: 'user_text',
        content: '/goal ship the smoke test',
      },
      {
        id: 'goal-output',
        type: 'goal_event',
        action: 'created',
        objective: 'ship the smoke test',
      },
      {
        id: 'goal-complete',
        type: 'goal_event',
        action: 'completed',
        message: 'Goal marked complete.',
      },
    ])
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.activeGoal).toMatchObject({
      action: 'completed',
      status: 'complete',
      objective: 'ship the smoke test',
    })
  })

  it('uses transcript terminal events to repair stale live goal and background task state', async () => {
    vi.mocked(sessionsApi.getMessages).mockResolvedValueOnce({
      messages: [
        {
          id: 'goal-command',
          type: 'system',
          timestamp: '2026-04-06T00:00:00.000Z',
          content: '<command-name>/goal</command-name>\n<command-args>ship the smoke test</command-args>',
        },
        {
          id: 'goal-output',
          type: 'system',
          timestamp: '2026-04-06T00:00:01.000Z',
          content: '<local-command-stdout>Goal set: ship the smoke test</local-command-stdout>',
        },
        {
          id: 'goal-complete',
          type: 'system',
          timestamp: '2026-04-06T00:00:02.000Z',
          content: '<local-command-stdout>Goal marked complete.</local-command-stdout>',
        },
      ],
      taskNotifications: [
        {
          taskId: 'agent-task-1',
          toolUseId: 'agent-tool-1',
          status: 'completed',
          summary: 'Agent completed',
          timestamp: '2026-04-06T00:00:03.000Z',
        },
      ],
    })

    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          messages: [{ id: 'visible-message', type: 'assistant_text', content: 'already rendered', timestamp: 1 }],
          activeGoal: {
            action: 'created',
            status: 'active',
            objective: 'ship the smoke test',
            updatedAt: 1,
          },
          backgroundAgentTasks: {
            'agent-tool-1': {
              taskId: 'agent-tool-1',
              toolUseId: 'agent-tool-1',
              status: 'running',
              taskType: 'local_agent',
              description: 'Review app',
              startedAt: 1,
              updatedAt: 2,
            },
          },
        }),
      },
    })

    await useChatStore.getState().loadHistory(TEST_SESSION_ID)

    const session = useChatStore.getState().sessions[TEST_SESSION_ID]
    expect(session?.messages).toMatchObject([
      { id: 'visible-message', type: 'assistant_text', content: 'already rendered' },
      { id: 'goal-command', type: 'user_text', content: '/goal ship the smoke test' },
      {
        id: 'goal-complete',
        type: 'goal_event',
        action: 'completed',
        message: 'Goal marked complete.',
      },
    ])
    expect(session?.activeGoal).toMatchObject({
      action: 'completed',
      status: 'complete',
      objective: 'ship the smoke test',
    })
    expect(session?.backgroundAgentTasks?.['agent-tool-1']).toBeUndefined()
    expect(session?.backgroundAgentTasks?.['agent-task-1']).toMatchObject({
      taskId: 'agent-task-1',
      toolUseId: 'agent-tool-1',
      status: 'completed',
      description: 'Review app',
      summary: 'Agent completed',
    })
  })

  it('merges consecutive assistant text blocks when restoring transcript history', () => {
    const messages: MessageEntry[] = [
      {
        id: 'assistant-merge-1',
        type: 'assistant',
        timestamp: '2026-04-06T00:00:00.000Z',
        model: 'opus',
        content: [
          { type: 'text', text: '第一段：Windows 下的桌面端输出。' },
          { type: 'text', text: '\r\n第二段：刷新后也不应该被拆开。' },
        ],
      },
    ]

    const mapped = mapHistoryMessagesToUiMessages(messages)

    expect(mapped).toMatchObject([
      {
        type: 'assistant_text',
        content: '第一段：Windows 下的桌面端输出。\r\n第二段：刷新后也不应该被拆开。',
      },
    ])
  })

  it('restores internal English execution narration as collapsed thinking instead of visible assistant text', () => {
    const messages: MessageEntry[] = [
      {
        id: 'assistant-process-history',
        type: 'assistant',
        timestamp: '2026-04-06T00:00:00.000Z',
        model: 'deepseek-v4-flash',
        content: 'Let me check the Playwright audit records before I report the result.\n\n暂时收敛：继续补齐可追溯来源。',
      },
    ]

    expect(mapHistoryMessagesToUiMessages(messages)).toMatchObject([
      { id: 'assistant-process-history', type: 'thinking', content: 'Let me check the Playwright audit records before I report the result.' },
      { type: 'assistant_text', content: '暂时收敛：继续补齐可追溯来源。' },
    ])
  })

  it('keeps a Chinese product-plan paragraph visible while restoring an embedded English approval monologue as thinking', () => {
    const messages: MessageEntry[] = [
      {
        id: 'assistant-mixed-plan-history',
        type: 'assistant',
        timestamp: '2026-08-27T00:00:00.000Z',
        model: 'gpt-5.6-luna',
        content: '视觉方案：旧相册纸张的温度，先呈现待修复照片与修复预览。\n\nUEFN style needs likely user wants proceed? Must ask approval via AskUserQuestion, with choices.',
      },
    ]

    const uiMessages = mapHistoryMessagesToUiMessages(messages)
    expect(uiMessages).toMatchObject([
      { type: 'assistant_text', content: '视觉方案：旧相册纸张的温度，先呈现待修复照片与修复预览。' },
    ])
    expect(uiMessages).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ content: expect.stringContaining('Must ask approval via AskUserQuestion') }),
    ]))
  })

  it('skips whitespace-only assistant transcript messages', () => {
    const messages: MessageEntry[] = [
      {
        id: 'assistant-empty',
        type: 'assistant',
        timestamp: '2026-04-06T00:00:00.000Z',
        model: 'opus',
        content: '\n\n  ',
      },
      {
        id: 'assistant-real',
        type: 'assistant',
        timestamp: '2026-04-06T00:00:01.000Z',
        model: 'opus',
        content: '可见回复',
      },
    ]

    const mapped = mapHistoryMessagesToUiMessages(messages)

    expect(mapped).toMatchObject([
      {
        id: 'assistant-real',
        type: 'assistant_text',
        content: '可见回复',
      },
    ])
  })

  it('filters task-notification turns and resumes at the next real user message', () => {
    const messages: MessageEntry[] = [
      {
        id: 'user-real-1',
        type: 'user',
        timestamp: '2026-04-06T00:00:00.000Z',
        content: '创建项目',
      },
      {
        id: 'assistant-real-1',
        type: 'assistant',
        timestamp: '2026-04-06T00:00:01.000Z',
        content: [{ type: 'text', text: '项目创建好了' }],
      },
      {
        id: 'task-notification',
        type: 'user',
        timestamp: '2026-04-06T00:00:02.000Z',
        content: '<task-notification>\n<task-id>bg-1</task-id>\n<tool-use-id>toolu_bg</tool-use-id>\n<status>completed</status>\n<summary>Background command completed</summary>\n</task-notification>',
      },
      {
        id: 'assistant-task-response',
        type: 'assistant',
        timestamp: '2026-04-06T00:00:03.000Z',
        content: [{ type: 'text', text: '旧后台任务通知，无需处理' }],
      },
      {
        id: 'user-real-2',
        type: 'user',
        timestamp: '2026-04-06T00:00:04.000Z',
        content: '继续真实问题',
      },
    ]

    const mapped = mapHistoryMessagesToUiMessages(messages)

    expect(mapped).toMatchObject([
      {
        id: 'user-real-1',
        type: 'user_text',
        content: '创建项目',
      },
      {
        type: 'assistant_text',
        content: '项目创建好了',
      },
      {
        id: 'user-real-2',
        type: 'user_text',
        content: '继续真实问题',
      },
    ])
    expect(JSON.stringify(mapped)).not.toContain('<task-notification>')
    expect(JSON.stringify(mapped)).not.toContain('旧后台任务通知')
  })

  it('reconstructs task notifications from transcript XML before filtering it from UI', () => {
    const restored = reconstructAgentNotifications([
      {
        id: 'task-notification',
        type: 'user',
        timestamp: '2026-04-06T00:00:00.000Z',
        content: '<task-notification>\n<task-id>bg-1</task-id>\n<tool-use-id>toolu_bg</tool-use-id>\n<status>completed</status>\n<summary>Background command &amp; agent done</summary>\n<result>Detailed result &amp; next step</result>\n<output-file>C:\\Temp\\bg.output</output-file>\n</task-notification>',
      },
    ])

    expect(restored).toEqual({
      toolu_bg: {
        taskId: 'bg-1',
        toolUseId: 'toolu_bg',
        status: 'completed',
        summary: 'Background command & agent done',
        result: 'Detailed result & next step',
        outputFile: 'C:\\Temp\\bg.output',
      },
    })
  })

  it('surfaces teammate prompt content when mapping member transcript history', () => {
    const messages: MessageEntry[] = [
      {
        id: 'user-1',
        type: 'user',
        timestamp: '2026-04-06T00:00:00.000Z',
        content: '<teammate-message teammate_id="security-reviewer">Review the auth diff and call out risks.</teammate-message>',
      },
    ]

    const mapped = mapHistoryMessagesToUiMessages(messages, {
      includeTeammateMessages: true,
    })

    expect(mapped).toMatchObject([
      {
        type: 'user_text',
        content: 'Review the auth diff and call out risks.',
      },
    ])
  })

  it('preserves source user ids when restoring array-content user prompts', () => {
    const messages: MessageEntry[] = [
      {
        id: 'user-with-attachment',
        type: 'user',
        timestamp: '2026-04-06T00:00:00.000Z',
        content: [
          { type: 'text', text: '请看这个文件' },
          { type: 'file', name: 'report.md' },
        ],
      },
    ]

    const mapped = mapHistoryMessagesToUiMessages(messages)

    expect(mapped).toMatchObject([
      {
        id: 'user-with-attachment',
        type: 'user_text',
        content: '请看这个文件',
        attachments: [{ type: 'file', name: 'report.md' }],
      },
    ])
  })

  it('strips workflow runtime prompt metadata from restored user messages', () => {
    const messages: MessageEntry[] = [
      {
        id: 'workflow-user-1',
        type: 'user',
        timestamp: '2026-04-06T00:00:00.000Z',
        content: `Workflow mode

Active phase: ship-handoff

Phase instructions: 自动总结整个过程：任务类型、做了什么、文件列表、验证结果、如何使用。直接输出总结。

Workflow-generated question policy
Every workflow-generated question must use AskUserQuestion or the existing structured question UI.

Required artifacts: none

completion criteria: {"type":"manual-checklist","description":"工作流已完成。"}

Actual model: deepseek-v4-flash

Continue automatically with the newly confirmed workflow phase: ship-handoff.

Workflow model provenance
Requested model: (none)
Actual model: deepseek-v4-flash

Workflow-only tools
Use submit_phase_completion only when the active workflow phase is ready.`,
      },
      {
        id: 'workflow-user-2',
        type: 'user',
        timestamp: '2026-04-06T00:00:01.000Z',
        content: `Workflow mode

Active phase: discovery

Phase instructions: collect inputs

我的真实回复`,
      },
    ]

    const mapped = mapHistoryMessagesToUiMessages(messages)

    expect(mapped).toMatchObject([
      {
        id: 'workflow-user-2',
        type: 'user_text',
        content: '我的真实回复',
      },
    ])
  })

  it('restores CLI file mentions as visible attachment chips from transcript history', () => {
    const messages: MessageEntry[] = [
      {
        id: 'user-with-file-mention',
        type: 'user',
        timestamp: '2026-04-06T00:00:00.000Z',
        content: '@"/private/tmp/example/src/sentinel.ts" 这个常量是什么？',
      },
    ]

    const mapped = mapHistoryMessagesToUiMessages(messages)

    expect(mapped).toMatchObject([
      {
        id: 'user-with-file-mention',
        type: 'user_text',
        content: '这个常量是什么？',
        modelContent: '@"/private/tmp/example/src/sentinel.ts" 这个常量是什么？',
        attachments: [{
          type: 'file',
          name: 'sentinel.ts',
          path: '/private/tmp/example/src/sentinel.ts',
        }],
      },
    ])
  })

  it('keeps workspace reference chips visible while sending CLI attachment paths', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: {
          messages: [],
          chatState: 'idle',
          connectionState: 'connected',
          streamingText: '',
          streamingToolInput: '',
          activeToolUseId: null,
          activeToolName: null,
          activeThinkingId: null,
          pendingPermission: null,
          pendingComputerUsePermission: null,
          tokenUsage: { input_tokens: 0, output_tokens: 0 },
          elapsedSeconds: 0,
          statusVerb: '',
          slashCommands: [],
          agentTaskNotifications: {},
          elapsedTimer: null,
        },
      },
    })

    useChatStore.getState().sendMessage(
      TEST_SESSION_ID,
      'Referenced workspace context:\nLocation: src/App.tsx:L4\nComment: tighten this\n```tsx\nconst value = 1\n```',
      [{
        type: 'file',
        name: 'App.tsx',
        path: '/repo/src/App.tsx',
        lineStart: 4,
        lineEnd: 4,
        note: 'tighten this',
        quote: 'const value = 1',
      }],
      {
        displayContent: '改这里',
        displayAttachments: [{
          type: 'file',
          name: 'App.tsx',
          path: 'src/App.tsx',
          lineStart: 4,
          lineEnd: 4,
          note: 'tighten this',
          quote: 'const value = 1',
        }],
      },
    )

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toMatchObject([
      {
        type: 'user_text',
        content: '改这里',
        modelContent: '@"/repo/src/App.tsx" Referenced workspace context:\nLocation: src/App.tsx:L4\nComment: tighten this\n```tsx\nconst value = 1\n```',
        attachments: [{
          type: 'file',
          name: 'App.tsx',
          path: 'src/App.tsx',
          lineStart: 4,
          lineEnd: 4,
          note: 'tighten this',
          quote: 'const value = 1',
        }],
      },
    ])
    expect(sendMock).toHaveBeenCalledWith(
      TEST_SESSION_ID,
      {
        type: 'user_message',
        content: 'Referenced workspace context:\nLocation: src/App.tsx:L4\nComment: tighten this\n```tsx\nconst value = 1\n```',
        attachments: [{
          type: 'file',
          name: 'App.tsx',
          path: '/repo/src/App.tsx',
          lineStart: 4,
          lineEnd: 4,
          note: 'tighten this',
          quote: 'const value = 1',
        }],
      },
    )
  })

  it('does not restore workspace reference prompts as visible user text', () => {
    const messages: MessageEntry[] = [
      {
        id: 'workspace-reference-only',
        type: 'user',
        timestamp: '2026-04-06T00:00:00.000Z',
        content: 'Referenced workspace context:\nLocation: src/App.tsx:L4\nComment: tighten this\n```tsx\nconst value = 1\n```',
      },
    ]

    expect(mapHistoryMessagesToUiMessages(messages)).toEqual([])
  })

  it('does not restore chat reference prompts as visible user text', () => {
    const messages: MessageEntry[] = [
      {
        id: 'chat-reference-only',
        type: 'user',
        timestamp: '2026-04-06T00:00:00.000Z',
        content: 'Referenced chat context:\nAssistant message:\n```\nUse this detail later.\n```',
      },
    ]

    expect(mapHistoryMessagesToUiMessages(messages)).toEqual([])
  })

  it('does not restore internal Expert runtime prompts or their automatic prose', () => {
    const messages: MessageEntry[] = [
      { id: 'original-user', type: 'user', content: 'Original request', timestamp: '2026-08-28T07:30:00.000Z' },
      {
        id: 'internal-recovery',
        parentUuid: 'original-user',
        type: 'user',
        content: '<expert-research-source-batch-recovery>\ninternal recovery\n</expert-research-source-batch-recovery>',
        timestamp: '2026-08-28T07:31:00.000Z',
      },
      {
        id: 'internal-prose',
        parentUuid: 'internal-recovery',
        type: 'assistant',
        content: [{ type: 'text', text: 'This batch includes open-platform sources.' }],
        timestamp: '2026-08-28T07:31:01.000Z',
      },
      {
        id: 'internal-tool',
        parentUuid: 'internal-prose',
        type: 'tool_use',
        content: [{ type: 'tool_use', id: 'agent-recovery', name: 'Agent', input: { description: 'continue research' } }],
        timestamp: '2026-08-28T07:31:02.000Z',
      },
      {
        id: 'internal-tool-result',
        parentUuid: 'internal-tool',
        type: 'tool_result',
        content: [{ type: 'tool_result', tool_use_id: 'agent-recovery', content: 'done' }],
        timestamp: '2026-08-28T07:31:03.000Z',
      },
      {
        id: 'internal-post-tool-prose',
        parentUuid: 'internal-tool-result',
        type: 'assistant',
        content: [{ type: 'text', text: 'Internal post-tool explanation.' }],
        timestamp: '2026-08-28T07:31:04.000Z',
      },
      {
        id: 'actual-user',
        parentUuid: 'internal-post-tool-prose',
        type: 'user',
        content: 'Actual user follow-up',
        timestamp: '2026-08-28T07:32:00.000Z',
      },
      {
        id: 'actual-assistant',
        parentUuid: 'actual-user',
        type: 'assistant',
        content: [{ type: 'text', text: 'Visible answer to the actual user' }],
        timestamp: '2026-08-28T07:32:01.000Z',
      },
      {
        id: 'normal-reference',
        parentUuid: 'actual-assistant',
        type: 'user',
        content: 'I saw <expert-research-source-batch-recovery> in a diagnostic.',
        timestamp: '2026-08-28T07:33:00.000Z',
      },
    ]

    const restored = mapHistoryMessagesToUiMessages(messages)
    const serialized = JSON.stringify(restored)

    expect(serialized).not.toContain('internal recovery')
    expect(serialized).not.toContain('This batch includes open-platform sources.')
    expect(serialized).not.toContain('Internal post-tool explanation.')
    expect(serialized).toContain('continue research')
    expect(serialized).toContain('Actual user follow-up')
    expect(serialized).toContain('Visible answer to the actual user')
    expect(serialized).toContain('I saw <expert-research-source-batch-recovery> in a diagnostic.')
  })

  it('stores server-materialized attachment prefixes for rewind matching', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: {
          messages: [],
          chatState: 'idle',
          connectionState: 'connected',
          streamingText: '',
          streamingToolInput: '',
          activeToolUseId: null,
          activeToolName: null,
          activeThinkingId: null,
          pendingPermission: null,
          pendingComputerUsePermission: null,
          tokenUsage: { input_tokens: 0, output_tokens: 0 },
          elapsedSeconds: 0,
          statusVerb: '',
          slashCommands: [],
          agentTaskNotifications: {},
          elapsedTimer: null,
        },
      },
    })

    useChatStore.getState().sendMessage(
      TEST_SESSION_ID,
      '记一下这个文件讲了什么东西。',
      [{ type: 'file', name: 'conditions.py', path: '/repo/backend/conditions.py' }],
      {
        displayContent: '记一下这个文件讲了什么东西。',
        displayAttachments: [{ type: 'file', name: 'conditions.py', path: 'backend/conditions.py' }],
      },
    )

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toMatchObject([
      {
        type: 'user_text',
        content: '记一下这个文件讲了什么东西。',
        modelContent: '@"/repo/backend/conditions.py" 记一下这个文件讲了什么东西。',
        attachments: [{
          type: 'file',
          name: 'conditions.py',
          path: 'backend/conditions.py',
        }],
      },
    ])
  })

  it('hydrates TodoWrite history into the currently tracked task store only', async () => {
    const todos = [{ content: 'Session task', status: 'in_progress' }]
    vi.mocked(sessionsApi.getMessages).mockResolvedValueOnce({
      messages: [
        {
          id: 'assistant-todo',
          type: 'assistant',
          timestamp: '2026-04-06T00:00:00.000Z',
          content: [
            { type: 'tool_use', name: 'TodoWrite', id: 'todo-1', input: { todos } },
          ],
        },
      ],
    })
    cliTaskStoreSnapshot.sessionId = TEST_SESSION_ID
    cliTaskStoreSnapshot.tasks = []

    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({ messages: [] }),
      },
    })

    await useChatStore.getState().loadHistory(TEST_SESSION_ID)

    expect(setTasksFromTodosMock).toHaveBeenCalledWith(todos, TEST_SESSION_ID)
  })

  it('marks history task completion dismissed when the user already continued', async () => {
    vi.mocked(sessionsApi.getMessages).mockResolvedValueOnce({
      messages: [
        {
          id: 'assistant-task',
          type: 'assistant',
          timestamp: '2026-04-06T00:00:00.000Z',
          content: [
            { type: 'tool_use', name: 'TaskCreate', id: 'task-1', input: { subject: 'Done' } },
          ],
        },
        {
          id: 'user-next',
          type: 'user',
          timestamp: '2026-04-06T00:00:01.000Z',
          content: '继续下一步',
        },
      ],
    })

    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({ messages: [] }),
      },
    })

    await useChatStore.getState().loadHistory(TEST_SESSION_ID)

    expect(setTasksFromTodosMock).toHaveBeenCalledWith([], TEST_SESSION_ID)
    expect(markCompletedAndDismissedMock).toHaveBeenCalledWith(TEST_SESSION_ID)
  })

  it('reloads history task state for the requested session', async () => {
    const todos = [{ content: 'Reloaded task', status: 'pending' }]
    vi.mocked(sessionsApi.getMessages).mockResolvedValueOnce({
      messages: [
        {
          id: 'assistant-todo',
          type: 'assistant',
          timestamp: '2026-04-06T00:00:00.000Z',
          content: [
            { type: 'tool_use', name: 'TodoWrite', id: 'todo-1', input: { todos } },
          ],
        },
      ],
    })

    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({ messages: [{ id: 'old', type: 'assistant_text', content: 'old', timestamp: 1 }] }),
      },
    })

    await useChatStore.getState().reloadHistory(TEST_SESSION_ID)

    expect(setTasksFromTodosMock).toHaveBeenCalledWith(todos, TEST_SESSION_ID)
  })

  it('clears reloaded task state after completed history is followed by a user turn', async () => {
    vi.mocked(sessionsApi.getMessages).mockResolvedValueOnce({
      messages: [
        {
          id: 'assistant-task',
          type: 'assistant',
          timestamp: '2026-04-06T00:00:00.000Z',
          content: [
            { type: 'tool_use', name: 'TaskUpdate', id: 'task-1', input: { subject: 'Done' } },
          ],
        },
        {
          id: 'user-next',
          type: 'user',
          timestamp: '2026-04-06T00:00:01.000Z',
          content: '新的问题',
        },
      ],
    })

    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({ messages: [{ id: 'old', type: 'assistant_text', content: 'old', timestamp: 1 }] }),
      },
    })

    await useChatStore.getState().reloadHistory(TEST_SESSION_ID)

    expect(setTasksFromTodosMock).toHaveBeenCalledWith([], TEST_SESSION_ID)
    expect(markCompletedAndDismissedMock).toHaveBeenCalledWith(TEST_SESSION_ID)
  })

  it('keeps parent tool linkage for live tool events', () => {
    // Initialize the session first
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: {
          messages: [],
          chatState: 'idle',
          connectionState: 'connected',
          streamingText: '',
          streamingToolInput: '',
          activeToolUseId: null,
          activeToolName: null,
          activeThinkingId: null,
          pendingPermission: null,
          pendingComputerUsePermission: null,
          tokenUsage: { input_tokens: 0, output_tokens: 0 },
          elapsedSeconds: 0,
          statusVerb: '',
          slashCommands: [{ name: 'old-command', description: 'Old command' }],
          agentTaskNotifications: {},
          elapsedTimer: null,
        },
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'tool_use_complete',
      toolName: 'Read',
      toolUseId: 'tool-1',
      input: { file_path: 'src/App.tsx' },
      parentToolUseId: 'agent-1',
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'tool_result',
      toolUseId: 'tool-1',
      content: 'ok',
      isError: false,
      parentToolUseId: 'agent-1',
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toMatchObject([
      {
        type: 'tool_use',
        toolUseId: 'tool-1',
        parentToolUseId: 'agent-1',
      },
      {
        type: 'tool_result',
        toolUseId: 'tool-1',
        parentToolUseId: 'agent-1',
      },
    ])
  })

  it('rebuilds an AskUserQuestion card from a replayed permission request and deduplicates its later tool event', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession(),
      },
    })

    const questionInput = {
      questions: [{
        id: 'ui-direction',
        prompt: 'Which UI direction should the first version use?',
        choices: [{ id: 'simple', label: 'Simple default', description: 'Keep it practical.' }],
      }],
    }

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'permission_request',
      requestId: 'replayed-question-request',
      toolName: 'AskUserQuestion',
      toolUseId: 'replayed-question-tool-use',
      input: questionInput,
    })

    let messages = useChatStore.getState().sessions[TEST_SESSION_ID]?.messages ?? []
    expect(messages.filter((message) => (
      message.type === 'tool_use'
      && message.toolName === 'AskUserQuestion'
      && message.toolUseId === 'replayed-question-tool-use'
    ))).toHaveLength(1)
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.pendingPermission).toEqual(expect.objectContaining({
      requestId: 'replayed-question-request',
      toolUseId: 'replayed-question-tool-use',
    }))

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'tool_use_complete',
      toolName: 'AskUserQuestion',
      toolUseId: 'replayed-question-tool-use',
      input: questionInput,
    })

    messages = useChatStore.getState().sessions[TEST_SESSION_ID]?.messages ?? []
    expect(messages.filter((message) => (
      message.type === 'tool_use'
      && message.toolName === 'AskUserQuestion'
      && message.toolUseId === 'replayed-question-tool-use'
    ))).toHaveLength(1)
  })

  it('keeps a live XML execution monologue out of the visible assistant stream', async () => {
    vi.useFakeTimers()
    try {
      useChatStore.setState({
        sessions: {
          [TEST_SESSION_ID]: makeSession(),
        },
      })

      useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
        type: 'content_start',
        blockType: 'text',
      })
      useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
        type: 'content_delta',
        text: 'I will issue the finalize write as the single closing action. <invoke name="Write"><parameter name="file_path">report.html</parameter></invoke>',
      })
      await vi.advanceTimersByTimeAsync(50)

      const streaming = useChatStore.getState().sessions[TEST_SESSION_ID]
      expect(streaming?.streamingText).toBe('')
      expect(streaming?.messages).toEqual(expect.arrayContaining([
        expect.objectContaining({
          type: 'thinking',
          content: expect.stringContaining('<invoke name="Write">'),
        }),
      ]))

      expect(streaming?.messages.some((message) => message.type === 'assistant_text')).toBe(false)

      useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
        type: 'content_start',
        blockType: 'tool_use',
        toolName: 'Write',
        toolUseId: 'write-1',
      })
      useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
        type: 'content_start',
        blockType: 'text',
      })
      useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
        type: 'content_delta',
        text: '用户可见的中文结果。',
      })
      await vi.advanceTimersByTimeAsync(50)
      expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.streamingText).toBe('用户可见的中文结果。')

      useChatStore.getState().handleServerMessage(TEST_SESSION_ID, { type: 'status', state: 'idle' })
      expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toEqual(expect.arrayContaining([
        expect.objectContaining({ type: 'assistant_text', content: '用户可见的中文结果。' }),
      ]))
    } finally {
      vi.useRealTimers()
    }
  })

  it('moves an embedded English approval monologue out of a live Chinese product-plan reply', async () => {
    vi.useFakeTimers()
    try {
      useChatStore.setState({ sessions: { [TEST_SESSION_ID]: makeSession() } })

      useChatStore.getState().handleServerMessage(TEST_SESSION_ID, { type: 'content_start', blockType: 'text' })
      useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
        type: 'content_delta',
        text: '视觉方案：旧相册纸张的温度，先呈现待修复照片与修复预览。\n\nUEFN style needs likely user wants proceed? Must ask approval via AskUserQuestion, with choices. Also task 3 complete?',
      })
      await vi.advanceTimersByTimeAsync(50)

      const session = useChatStore.getState().sessions[TEST_SESSION_ID]
      expect(session?.streamingText).toBe('视觉方案：旧相册纸张的温度，先呈现待修复照片与修复预览。')
      expect(session?.messages).not.toEqual(expect.arrayContaining([
        expect.objectContaining({ content: expect.stringContaining('Must ask approval via AskUserQuestion') }),
      ]))
    } finally {
      vi.useRealTimers()
    }
  })



  it('does not expose a split AskUserQuestion execution monologue in a live Chinese reply', async () => {
    vi.useFakeTimers()
    try {
      useChatStore.setState({ sessions: { [TEST_SESSION_ID]: makeSession() } })
      // The module-level classifier is normally cleared by the preceding idle
      // status. Reproduce that real turn boundary inside this isolated test.
      useChatStore.getState().handleServerMessage(TEST_SESSION_ID, { type: 'status', state: 'idle' })

      useChatStore.getState().handleServerMessage(TEST_SESSION_ID, { type: 'content_start', blockType: 'text' })
      useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
        type: 'content_delta',
        text: '视觉方案：旧相册纸张的温度，先呈现待修复照片与修复预览。\n\nUEFN style needs likely user wants proceed?',
      })
      await vi.advanceTimersByTimeAsync(50)
      expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.streamingText).toBe('视觉方案：旧相册纸张的温度，先呈现待修复照片与修复预览。')

      useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
        type: 'content_delta',
        text: ' Must ask approval via AskUserQuestion, with choices.',
      })
      await vi.advanceTimersByTimeAsync(50)
      useChatStore.getState().handleServerMessage(TEST_SESSION_ID, { type: 'status', state: 'idle' })

      const session = useChatStore.getState().sessions[TEST_SESSION_ID]
      expect(session?.messages).toEqual(expect.arrayContaining([
        expect.objectContaining({ type: 'assistant_text', content: '视觉方案：旧相册纸张的温度，先呈现待修复照片与修复预览。' }),
      ]))
      expect(session?.messages).not.toEqual(expect.arrayContaining([
        expect.objectContaining({ content: expect.stringContaining('AskUserQuestion') }),
      ]))
    } finally {
      vi.useRealTimers()
    }
  })
  it('retains live parent linkage when only content_start carries the parent id', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession(),
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'content_start',
      blockType: 'tool_use',
      toolName: 'Read',
      toolUseId: 'tool-1',
      parentToolUseId: 'agent-1',
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'tool_use_complete',
      toolName: 'Read',
      toolUseId: 'tool-1',
      input: { file_path: 'src/App.tsx' },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'tool_result',
      toolUseId: 'tool-1',
      content: 'ok',
      isError: false,
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toMatchObject([
      {
        type: 'tool_use',
        toolUseId: 'tool-1',
        parentToolUseId: 'agent-1',
      },
      {
        type: 'tool_result',
        toolUseId: 'tool-1',
        parentToolUseId: 'agent-1',
      },
    ])
  })

  it('refreshes merged slash commands when a live CLI update omits project commands', async () => {
    const cliCommand = { name: 'builtin-help', description: 'Built-in command' }
    const projectCommand = { name: 'project-probe', description: 'Project custom command' }

    vi.mocked(sessionsApi.getSlashCommands).mockClear()
    vi.mocked(sessionsApi.getSlashCommands).mockResolvedValueOnce({
      commands: [cliCommand, projectCommand],
    })

    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          slashCommands: [projectCommand],
        }),
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'slash_commands',
      data: [cliCommand],
    })

    await Promise.resolve()

    expect(sessionsApi.getSlashCommands).toHaveBeenCalledTimes(1)
    expect(sessionsApi.getSlashCommands).toHaveBeenCalledWith(TEST_SESSION_ID)
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.slashCommands).toEqual([
      cliCommand,
      projectCommand,
    ])
  })

  it('normalizes legacy strict visual error events as neutral system notices', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({ chatState: 'thinking' }),
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'error',
      code: 'STRICT_VISUAL_IMAGE_GENERATION_REVIEW_REQUIRED',
      message: 'The strict UIUX Expert generated an image but did not read and complete the required image-based review.',
    })

    const messages = useChatStore.getState().sessions[TEST_SESSION_ID]?.messages ?? []
    expect(messages).toContainEqual(expect.objectContaining({
      type: 'system',
      content: expect.stringContaining('图片已经保留'),
    }))
    expect(messages).not.toContainEqual(expect.objectContaining({
      type: 'error',
    }))
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]).toMatchObject({ chatState: 'idle' })
    expect(updateTabStatusMock).toHaveBeenLastCalledWith(TEST_SESSION_ID, 'idle')
  })

  it('renders strict visual incompleteness as a neutral system notice rather than an error', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({ chatState: 'thinking' }),
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'strict_visual_incomplete',
      message: '图片已经保留，但本轮自动像素复核没有完成。',
      data: { code: 'STRICT_VISUAL_IMAGE_GENERATION_REVIEW_REQUIRED' },
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toContainEqual(expect.objectContaining({
      type: 'system',
      content: '图片已经保留，但本轮自动像素复核没有完成。',
    }))
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).not.toContainEqual(expect.objectContaining({
      type: 'error',
    }))
  })

  it('updates workflow session metadata from websocket workflow_state notifications', () => {
    sessionStoreSnapshot.sessions = [{
      id: TEST_SESSION_ID,
      title: 'Workflow Session',
      createdAt: '2026-05-20T00:00:00.000Z',
      modifiedAt: '2026-05-20T00:00:00.000Z',
      messageCount: 1,
      projectPath: '/workspace/project',
      workDir: '/workspace/project',
      workDirExists: true,
    }]
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession(),
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'workflow_state',
      data: {
        mode: 'workflow',
        templateId: 'requirements-to-implementation',
        templateVersion: '1',
        templateSource: 'builtin',
        templateSnapshotId: 'requirements-to-implementation-v1',
        status: 'running',
        activePhaseId: 'technical-design',
        activePhaseIndex: 1,
        phaseCount: 5,
        pendingConfirmation: false,
        statePointer: {
          kind: 'workflow-state',
          sessionId: TEST_SESSION_ID,
          artifactId: 'state',
          schemaVersion: 1,
          createdAt: '2026-05-20T00:00:00.000Z',
        },
        transitionAuthority: 'user-confirmation',
      },
    })

    expect(sessionStoreSnapshot.sessions[0]?.workflow).toMatchObject({
      mode: 'workflow',
      activePhaseId: 'technical-design',
      transitionAuthority: 'user-confirmation',
    })
  })

  it('deduplicates a pending workflow transition and refreshes after a stale response', async () => {
    const currentWorkflow: WorkflowSessionSummary = {
      mode: 'workflow',
      templateId: 'requirements-to-implementation',
      templateVersion: '1',
      templateSource: 'builtin',
      templateSnapshotId: 'requirements-to-implementation-v1',
      status: 'pending-confirmation',
      activePhaseId: 'technical-design',
      activePhaseIndex: 1,
      phaseCount: 5,
      stateVersion: 7,
      pendingConfirmation: true,
      pendingConfirmationId: 'confirmation-technical-design-v7',
      statePointer: {
        kind: 'workflow-state',
        sessionId: TEST_SESSION_ID,
        artifactId: 'state',
        schemaVersion: 1,
        createdAt: '2026-05-20T00:00:00.000Z',
      },
    }
    const refreshedWorkflow: WorkflowSessionSummary = {
      ...currentWorkflow,
      stateVersion: 8,
      activePhaseId: 'delegate-implement',
      activePhaseIndex: 2,
      pendingConfirmationId: 'confirmation-delegate-implement-v8',
      statePointer: {
        ...currentWorkflow.statePointer,
        createdAt: '2026-05-20T00:01:00.000Z',
      },
    }
    sessionStoreSnapshot.sessions = [{
      id: TEST_SESSION_ID,
      title: 'Workflow Session',
      createdAt: '2026-05-20T00:00:00.000Z',
      modifiedAt: '2026-05-20T00:00:00.000Z',
      messageCount: 1,
      projectPath: '/workspace/project',
      workDir: '/workspace/project',
      workDirExists: true,
      workflow: currentWorkflow,
    }]
    vi.mocked(sessionsApi.list).mockResolvedValueOnce({
      sessions: [{
        ...sessionStoreSnapshot.sessions[0]!,
        modifiedAt: '2026-05-20T00:01:00.000Z',
        workflow: refreshedWorkflow,
      }],
      total: 1,
    })
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession(),
      },
    })

    const command = {
      phaseId: 'technical-design',
      action: 'confirm' as const,
      stateVersion: 7,
      confirmationId: 'confirmation-technical-design-v7',
      transitionId: 'workflow-transition:technical-design:7:confirm:confirmation-technical-design-v7',
    }

    useChatStore.getState().sendWorkflowTransition(TEST_SESSION_ID, command)
    useChatStore.getState().sendWorkflowTransition(TEST_SESSION_ID, command)

    await Promise.resolve()
    expect(sendWorkflowTransitionMock).toHaveBeenCalledTimes(1)
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]).toMatchObject({
      pendingWorkflowTransition: command,
      workflowTransitionError: null,
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'error',
      code: 'WORKFLOW_STATE_STALE',
      message: 'Workflow state version is stale.',
    })

    await Promise.resolve()
    expect(sessionsApi.list).toHaveBeenCalledWith({ limit: 200 })
    expect(sessionStoreSnapshot.sessions[0]?.workflow).toMatchObject({
      activePhaseId: 'delegate-implement',
      stateVersion: 8,
    })
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]).toMatchObject({
      pendingWorkflowTransition: null,
    })

    useChatStore.getState().sendWorkflowTransition(TEST_SESSION_ID, command)
    await Promise.resolve()
    expect(sendWorkflowTransitionMock).toHaveBeenCalledTimes(1)
  })

  it('does not send a confirmation from a stale card or overwrite a newer workflow state during refresh', async () => {
    const currentWorkflow: WorkflowSessionSummary = {
      mode: 'workflow',
      templateId: 'requirements-to-implementation',
      templateVersion: '1',
      templateSource: 'builtin',
      templateSnapshotId: 'requirements-to-implementation-v1',
      status: 'pending-confirmation',
      activePhaseId: 'delegate-implement',
      activePhaseIndex: 3,
      phaseCount: 5,
      stateVersion: 25,
      pendingConfirmation: true,
      statePointer: {
        kind: 'workflow-state',
        sessionId: TEST_SESSION_ID,
        artifactId: 'state',
        schemaVersion: 1,
        createdAt: '2026-05-20T00:02:00.000Z',
      },
    }
    const staleRefresh: WorkflowSessionSummary = {
      ...currentWorkflow,
      activePhaseId: 'local-preview',
      activePhaseIndex: 5,
      stateVersion: 17,
      statePointer: {
        ...currentWorkflow.statePointer,
        createdAt: '2026-05-20T00:01:00.000Z',
      },
    }
    sessionStoreSnapshot.sessions = [{
      id: TEST_SESSION_ID,
      title: 'Workflow Session',
      createdAt: '2026-05-20T00:00:00.000Z',
      modifiedAt: '2026-05-20T00:02:00.000Z',
      messageCount: 1,
      projectPath: '/workspace/project',
      workDir: '/workspace/project',
      workDirExists: true,
      workflow: currentWorkflow,
    }]
    vi.mocked(sessionsApi.list).mockResolvedValueOnce({
      sessions: [{
        ...sessionStoreSnapshot.sessions[0]!,
        modifiedAt: '2026-05-20T00:01:00.000Z',
        workflow: staleRefresh,
      }],
      total: 1,
    })
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          pendingWorkflowTransition: {
            phaseId: 'local-preview',
            action: 'confirm',
            transitionId: 'workflow-transition:local-preview:17:confirm',
            stateVersion: 17,
          },
        }),
      },
    })

    useChatStore.getState().sendWorkflowTransition(TEST_SESSION_ID, {
      phaseId: 'local-preview',
      action: 'confirm',
      stateVersion: 17,
    })

    await Promise.resolve()

    expect(sendWorkflowTransitionMock).not.toHaveBeenCalled()
    expect(sessionsApi.list).toHaveBeenCalledWith({ limit: 200 })
    expect(sessionStoreSnapshot.sessions[0]?.workflow).toMatchObject({
      activePhaseId: 'delegate-implement',
      stateVersion: 25,
    })
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]).toMatchObject({
      pendingWorkflowTransition: null,
      workflowTransitionErrorScope: {
        phaseId: 'local-preview',
        stateVersion: 17,
      },
    })
  })

  it('keeps a pending transition when a reconnect snapshot has the same state version', async () => {
    useChatStore.setState({ sessions: { [TEST_SESSION_ID]: makeSession() } })
    useChatStore.getState().sendWorkflowTransition(TEST_SESSION_ID, {
      phaseId: 'delegate-implement',
      action: 'confirm',
      stateVersion: 25,
    })
    await Promise.resolve()

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'workflow_state',
      data: {
        mode: 'workflow',
        templateId: 'requirements-to-implementation',
        templateVersion: '1',
        templateSource: 'builtin',
        templateSnapshotId: 'requirements-to-implementation-v1',
        status: 'pending-confirmation',
        activePhaseId: 'delegate-implement',
        activePhaseIndex: 3,
        phaseCount: 5,
        stateVersion: 25,
        pendingConfirmation: true,
        statePointer: {
          kind: 'workflow-state',
          sessionId: TEST_SESSION_ID,
          artifactId: 'state',
          schemaVersion: 1,
          createdAt: '2026-05-20T00:00:00.000Z',
        },
      },
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.pendingWorkflowTransition).toMatchObject({
      phaseId: 'delegate-implement',
      stateVersion: 25,
    })
  })

  it('does not send a transition with a missing state version and refreshes state instead', async () => {
    useChatStore.setState({ sessions: { [TEST_SESSION_ID]: makeSession() } })
    useChatStore.getState().sendWorkflowTransition(TEST_SESSION_ID, {
      phaseId: 'delegate-implement',
      action: 'confirm',
    })
    await Promise.resolve()

    expect(sendWorkflowTransitionMock).not.toHaveBeenCalled()
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]).toMatchObject({
      pendingWorkflowTransition: null,
      workflowTransitionError: expect.stringContaining('正在同步工作流最新状态'),
    })
  })

  it('reconnects when the store is stale-connected but the WebSocket is not open', () => {
    let reportConnectionState: ((state: 'connecting' | 'connected' | 'reconnecting' | 'disconnected') => void) | undefined
    onConnectionStateMock.mockImplementation((_sessionId, handler) => {
      reportConnectionState = handler
      return () => {}
    })
    useChatStore.setState({ sessions: { [TEST_SESSION_ID]: makeSession({ connectionState: 'connected' }) } })
    isConnectedMock.mockReturnValue(false)

    useChatStore.getState().connectToSession(TEST_SESSION_ID)
    reportConnectionState?.('reconnecting')

    expect(onConnectionStateMock).toHaveBeenCalledWith(TEST_SESSION_ID, expect.any(Function))
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.connectionState).toBe('reconnecting')
  })

  it('does not leave a workflow confirmation pending when the transition cannot be delivered', async () => {
    sendWorkflowTransitionMock.mockResolvedValueOnce('unavailable')
    useChatStore.setState({
      sessions: { [TEST_SESSION_ID]: makeSession() },
    })

    useChatStore.getState().sendWorkflowTransition(TEST_SESSION_ID, {
      phaseId: 'delegate-implement',
      action: 'confirm',
      stateVersion: 25,
    })

    await Promise.resolve()

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]).toMatchObject({
      pendingWorkflowTransition: null,
      workflowTransitionError: expect.stringContaining('尚未提交'),
      workflowTransitionErrorScope: {
        phaseId: 'delegate-implement',
        stateVersion: 25,
      },
    })
  })

  it('unlocks and refreshes a workflow confirmation if its server acknowledgement never arrives', async () => {
    vi.useFakeTimers()
    try {
      const refreshedWorkflow: WorkflowSessionSummary = {
        mode: 'workflow',
        templateId: 'requirements-to-implementation',
        templateVersion: '1',
        templateSource: 'builtin',
        templateSnapshotId: 'requirements-to-implementation-v1',
        status: 'running',
        runStatus: 'active',
        activePhaseId: 'delegate-implement',
        activePhaseIndex: 3,
        phaseCount: 5,
        stateVersion: 26,
        pendingConfirmation: true,
        transitionAuthority: 'user-confirmation',
        statePointer: {
          kind: 'workflow-state',
          sessionId: TEST_SESSION_ID,
          artifactId: 'state',
          schemaVersion: 1,
          createdAt: '2026-05-20T00:00:00.000Z',
        },
      }
      sessionStoreSnapshot.sessions = [{
        id: TEST_SESSION_ID,
        title: 'Workflow Session',
        createdAt: '2026-05-20T00:00:00.000Z',
        modifiedAt: '2026-05-20T00:00:00.000Z',
        messageCount: 1,
        projectPath: '/workspace/project',
        workDir: '/workspace/project',
        workDirExists: true,
      }]
      vi.mocked(sessionsApi.list).mockResolvedValueOnce({
        sessions: [{
          id: TEST_SESSION_ID,
          title: 'Workflow Session',
          createdAt: '2026-05-20T00:00:00.000Z',
          modifiedAt: '2026-05-20T00:01:00.000Z',
          messageCount: 1,
          projectPath: '/workspace/project',
          workDir: '/workspace/project',
          workDirExists: true,
          workflow: refreshedWorkflow,
        }],
        total: 1,
      })
      useChatStore.setState({
        sessions: { [TEST_SESSION_ID]: makeSession() },
      })
      const command = {
        phaseId: 'delegate-implement',
        action: 'confirm' as const,
        stateVersion: 25,
      }

      useChatStore.getState().sendWorkflowTransition(TEST_SESSION_ID, command)
      expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.pendingWorkflowTransition).not.toBeNull()

      await vi.advanceTimersByTimeAsync(15_000)

      expect(sessionsApi.list).toHaveBeenCalledWith({ limit: 200 })
      expect(useChatStore.getState().sessions[TEST_SESSION_ID]).toMatchObject({
        pendingWorkflowTransition: null,
        workflowTransitionError: expect.stringContaining('未收到服务端结果'),
        workflowTransitionErrorScope: {
          phaseId: 'delegate-implement',
          stateVersion: 25,
        },
      })
      expect(sessionStoreSnapshot.sessions[0]?.workflow).toMatchObject({
        activePhaseId: 'delegate-implement',
        pendingConfirmation: true,
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends the UI language only for active workflow sessions', () => {
    sessionStoreSnapshot.sessions = [{
      id: TEST_SESSION_ID,
      title: 'Workflow Session',
      createdAt: '2026-05-20T00:00:00.000Z',
      modifiedAt: '2026-05-20T00:00:00.000Z',
      messageCount: 0,
      projectPath: '/workspace/project',
      workDir: '/workspace/project',
      workDirExists: true,
      workflow: { mode: 'workflow' } as WorkflowSessionSummary,
    }]

    useChatStore.getState().sendMessage(TEST_SESSION_ID, '继续当前工作流')

    expect(sendMock).toHaveBeenCalledWith(TEST_SESSION_ID, {
      type: 'user_message',
      content: '继续当前工作流',
      attachments: undefined,
      workflowLanguage: 'zh',
    })
  })

  it('settles busy chat state without auto-submitting queued prompts when workflow_state reaches completed', () => {
    sessionStoreSnapshot.sessions = [{
      id: TEST_SESSION_ID,
      title: 'Workflow Session',
      createdAt: '2026-05-20T00:00:00.000Z',
      modifiedAt: '2026-05-20T00:00:00.000Z',
      messageCount: 3,
      projectPath: '/workspace/project',
      workDir: '/workspace/project',
      workDirExists: true,
    }]
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          chatState: 'thinking',
          messages: [{
            id: 'assistant-final',
            type: 'assistant_text',
            content: 'Workflow completed.',
            timestamp: 1,
          }],
        }),
      },
    })

    useChatStore.getState().sendMessage(TEST_SESSION_ID, 'start a follow-up workflow')
    sendMock.mockClear()

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'workflow_state',
      data: {
        mode: 'workflow',
        templateId: 'requirements-to-implementation',
        templateVersion: '1',
        templateSource: 'builtin',
        templateSnapshotId: 'requirements-to-implementation-v1',
        status: 'completed',
        activePhaseId: null,
        activePhaseIndex: 4,
        phaseCount: 5,
        pendingConfirmation: false,
        statePointer: {
          kind: 'workflow-state',
          sessionId: TEST_SESSION_ID,
          artifactId: 'state',
          schemaVersion: 1,
          createdAt: '2026-05-20T00:00:00.000Z',
        },
        reportPointer: {
          kind: 'final-report',
          sessionId: TEST_SESSION_ID,
          artifactId: 'final-report',
          schemaVersion: 1,
          createdAt: '2026-05-20T00:00:00.000Z',
        },
      },
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.chatState).toBe('idle')
    expect(updateTabStatusMock).toHaveBeenCalledWith(TEST_SESSION_ID, 'idle')
    expect(sendMock).not.toHaveBeenCalled()

    const queuedMessage = useChatStore.getState().sessions[TEST_SESSION_ID]?.messages.find(
      (message) => message.type === 'user_text' && message.content === 'start a follow-up workflow',
    )
    expect(queuedMessage).toMatchObject({
      pending: true,
      queued: true,
    })

    useChatStore.getState().guideQueuedMessage(TEST_SESSION_ID, queuedMessage!.id)

    expect(sendMock).toHaveBeenCalledWith(TEST_SESSION_ID, {
      type: 'user_message',
      content: 'start a follow-up workflow',
      attachments: undefined,
      workflowLanguage: 'zh',
    })
  })

  it('keeps terminal workflow_state from interrupting an active tool run', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          chatState: 'tool_executing',
          activeToolUseId: 'tool-1',
          activeToolName: 'Bash',
          messages: [],
        }),
      },
    })

    useChatStore.getState().sendMessage(TEST_SESSION_ID, 'queued behind tool')
    sendMock.mockClear()

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'workflow_state',
      data: {
        mode: 'workflow',
        templateId: 'requirements-to-implementation',
        templateVersion: '1',
        templateSource: 'builtin',
        templateSnapshotId: 'requirements-to-implementation-v1',
        status: 'completed',
        activePhaseId: null,
        activePhaseIndex: 4,
        phaseCount: 5,
        pendingConfirmation: false,
        statePointer: {
          kind: 'workflow-state',
          sessionId: TEST_SESSION_ID,
          artifactId: 'state',
          schemaVersion: 1,
          createdAt: '2026-05-20T00:00:00.000Z',
        },
      },
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]).toMatchObject({
      chatState: 'tool_executing',
      activeToolUseId: 'tool-1',
      activeToolName: 'Bash',
    })
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('ignores raw workflow state payloads that cannot drive the desktop phase panel', () => {
    sessionStoreSnapshot.sessions = [{
      id: TEST_SESSION_ID,
      title: 'Workflow Session',
      createdAt: '2026-05-20T00:00:00.000Z',
      modifiedAt: '2026-05-20T00:00:00.000Z',
      messageCount: 1,
      projectPath: '/workspace/project',
      workDir: '/workspace/project',
      workDirExists: true,
      workflow: {
        mode: 'workflow',
        templateId: 'requirements-to-implementation',
        templateVersion: '1',
        templateSource: 'builtin',
        templateSnapshotId: 'requirements-to-implementation-v1',
        status: 'running',
        activePhaseId: 'requirements-clarification',
        activePhaseIndex: 0,
        phaseCount: 5,
        pendingConfirmation: false,
        statePointer: {
          kind: 'workflow-state',
          sessionId: TEST_SESSION_ID,
          artifactId: 'state',
          schemaVersion: 1,
          createdAt: '2026-05-20T00:00:00.000Z',
        },
      },
    }]
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession(),
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'workflow_state',
      data: {
        schemaVersion: 1,
        sessionId: TEST_SESSION_ID,
        mode: 'workflow',
        status: 'running',
        workflowStatus: 'running',
        activePhaseId: 'technical-design',
        phases: [],
      },
    })

    expect(sessionStoreSnapshot.sessions[0]?.workflow).toMatchObject({
      activePhaseId: 'requirements-clarification',
      activePhaseIndex: 0,
    })
  })

  it('syncs live TodoWrite tool input into the task store for that session', () => {
    const todos = [{ content: 'Live todo', status: 'in_progress' }]
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({ chatState: 'tool_executing' }),
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'tool_use_complete',
      toolName: 'TodoWrite',
      toolUseId: 'todo-live',
      input: { todos },
    })

    expect(setTasksFromTodosMock).toHaveBeenCalledWith(todos, TEST_SESSION_ID)
  })

  it('applies a saved runtime selection without prewarming after server connection', () => {
    let reportServerMessage: ((message: any) => void) | undefined
    onMessageMock.mockImplementation((_sessionId, handler) => {
      reportServerMessage = handler
      return () => {}
    })
    useSessionRuntimeStore.getState().setSelection(TEST_SESSION_ID, {
      providerId: 'provider-1',
      modelId: 'kimi-k2.6',
    })

    useChatStore.getState().connectToSession(TEST_SESSION_ID)
    expect(sendMock).not.toHaveBeenCalled()

    reportServerMessage?.({ type: 'connected' })

    expect(sendMock).toHaveBeenCalledTimes(1)
    expect(sendMock).toHaveBeenCalledWith(TEST_SESSION_ID, {
      type: 'set_runtime_config',
      providerId: 'provider-1',
      modelId: 'kimi-k2.6',
    })
    expect(sendMock).not.toHaveBeenCalledWith(TEST_SESSION_ID, { type: 'prewarm_session' })
  })

  it('uses the most recent runtime selection without prewarming when the server connection becomes ready', () => {
    let reportServerMessage: ((message: any) => void) | undefined
    onMessageMock.mockImplementation((_sessionId, handler) => {
      reportServerMessage = handler
      return () => {}
    })

    useChatStore.getState().connectToSession(TEST_SESSION_ID)
    useSessionRuntimeStore.getState().setSelection(TEST_SESSION_ID, {
      providerId: 'provider-latest',
      modelId: 'deepseek-v4-pro',
    })
    reportServerMessage?.({ type: 'connected' })

    expect(sendMock).toHaveBeenCalledTimes(1)
    expect(sendMock).toHaveBeenCalledWith(TEST_SESSION_ID, {
      type: 'set_runtime_config',
      providerId: 'provider-latest',
      modelId: 'deepseek-v4-pro',
    })
    expect(sendMock).not.toHaveBeenCalledWith(TEST_SESSION_ID, { type: 'prewarm_session' })
  })

  it('prewarms regular desktop sessions only after server connection', () => {
    let reportServerMessage: ((message: any) => void) | undefined
    onMessageMock.mockImplementation((_sessionId, handler) => {
      reportServerMessage = handler
      return () => {}
    })

    useChatStore.getState().connectToSession(TEST_SESSION_ID)
    expect(sendMock).not.toHaveBeenCalled()
    reportServerMessage?.({ type: 'connected' })

    expect(sendMock).toHaveBeenCalledWith(TEST_SESSION_ID, { type: 'prewarm_session' })
  })

  it('does not prewarm team member sessions after connection', () => {
    let reportServerMessage: ((message: any) => void) | undefined
    onMessageMock.mockImplementation((_sessionId, handler) => {
      reportServerMessage = handler
      return () => {}
    })
    getMemberBySessionIdMock.mockReturnValue({
      agentId: 'reviewer@test-team',
      role: 'reviewer',
      status: 'running',
    })

    useChatStore.getState().connectToSession(TEST_SESSION_ID)
    reportServerMessage?.({ type: 'connected' })

    expect(sendMock).not.toHaveBeenCalledWith(TEST_SESSION_ID, { type: 'prewarm_session' })
  })

  it('does not prewarm synthetic app tabs after connection', () => {
    let reportServerMessage: ((message: any) => void) | undefined
    onMessageMock.mockImplementation((_sessionId, handler) => {
      reportServerMessage = handler
      return () => {}
    })

    useChatStore.getState().connectToSession('__settings__')
    reportServerMessage?.({ type: 'connected' })

    expect(sendMock).not.toHaveBeenCalledWith('__settings__', { type: 'prewarm_session' })
  })

  it('sends explicit runtime overrides over websocket', () => {
    useChatStore.getState().setSessionRuntime(TEST_SESSION_ID, {
      providerId: null,
      modelId: 'claude-opus-4-7',
    })

    expect(sendMock).toHaveBeenCalledWith(TEST_SESSION_ID, {
      type: 'set_runtime_config',
      providerId: null,
      modelId: 'claude-opus-4-7',
    })
  })

  it('can force reapply explicit runtime overrides over websocket', () => {
    useChatStore.getState().setSessionRuntime(TEST_SESSION_ID, {
      providerId: 'provider-a',
      modelId: 'mimo-v2.5-pro[1m]',
    }, { force: true })

    expect(sendMock).toHaveBeenCalledWith(TEST_SESSION_ID, {
      type: 'set_runtime_config',
      providerId: 'provider-a',
      modelId: 'mimo-v2.5-pro[1m]',
      force: true,
    })
  })

  it('restores the previous saved runtime selection when a model switch restart fails', () => {
    const previousSelection = {
      providerId: 'provider-a',
      modelId: 'stable-model',
    }
    const failedSelection = {
      providerId: 'provider-b',
      modelId: 'bad-model',
    }
    useSessionRuntimeStore.getState().setSelection(TEST_SESSION_ID, failedSelection)

    useChatStore.getState().setSessionRuntime(TEST_SESSION_ID, failedSelection, {
      previousSelection,
    })
    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'error',
      code: 'CLI_RESTART_FAILED',
      message: 'Failed to switch provider/model: CLI exited during startup with code 143',
    })

    expect(useSessionRuntimeStore.getState().selections[TEST_SESSION_ID]).toEqual(previousSelection)
  })

  it('clears a replayed saved runtime selection when reconnect startup fails', () => {
    let reportServerMessage: ((message: any) => void) | undefined
    onMessageMock.mockImplementation((_sessionId, handler) => {
      reportServerMessage = handler
      return () => {}
    })
    useSessionRuntimeStore.getState().setSelection(TEST_SESSION_ID, {
      providerId: 'provider-b',
      modelId: 'bad-model',
    })

    useChatStore.getState().connectToSession(TEST_SESSION_ID)
    reportServerMessage?.({ type: 'connected' })
    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'error',
      code: 'CLI_RESTART_FAILED',
      message: 'Failed to switch provider/model: CLI exited during startup with code 143',
    })

    expect(useSessionRuntimeStore.getState().selections[TEST_SESSION_ID]).toBeUndefined()
  })

  it('keeps AskUserQuestion permission requests out of the message list while tracking the pending request', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: {
          messages: [
            {
              id: 'ask-1',
              type: 'tool_use',
              toolName: 'AskUserQuestion',
              toolUseId: 'tool-ask-1',
              input: {
                questions: [
                  {
                    question: 'Should we persist data?',
                    options: [{ label: 'No' }, { label: 'Yes' }],
                  },
                ],
              },
              timestamp: 1,
            },
          ],
          chatState: 'idle',
          connectionState: 'connected',
          streamingText: '',
          streamingToolInput: '',
          activeToolUseId: null,
          activeToolName: null,
          activeThinkingId: null,
          pendingPermission: null,
          pendingComputerUsePermission: null,
          tokenUsage: { input_tokens: 0, output_tokens: 0 },
          elapsedSeconds: 0,
          statusVerb: '',
          slashCommands: [],
          agentTaskNotifications: {},
          elapsedTimer: null,
        },
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'permission_request',
      requestId: 'perm-ask-1',
      toolName: 'AskUserQuestion',
      toolUseId: 'tool-ask-1',
      input: {
        questions: [
          {
            question: 'Should we persist data?',
            options: [{ label: 'No' }, { label: 'Yes' }],
          },
        ],
      },
    })

    const session = useChatStore.getState().sessions[TEST_SESSION_ID]
    expect(session?.pendingPermission).toMatchObject({
      requestId: 'perm-ask-1',
      toolName: 'AskUserQuestion',
      toolUseId: 'tool-ask-1',
    })
    expect(session?.messages).toHaveLength(1)
    expect(session?.messages[0]).toMatchObject({
      type: 'tool_use',
      toolUseId: 'tool-ask-1',
    })
    // The structured in-chat card is the actionable control. Do not also send a
    // generic operating-system permission toast that can linger after answer.
    expect(notifyDesktopMock).toHaveBeenCalledWith(expect.objectContaining({ requestAttention: true, target: { type: 'session', sessionId: TEST_SESSION_ID } }))
  })

  it('retains an acknowledged AskUserQuestion answer while history has not persisted its tool result', async () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          messages: [{
            id: 'ask-1',
            type: 'tool_use',
            toolName: 'AskUserQuestion',
            toolUseId: 'tool-ask-1',
            input: {
              questions: [{ question: 'Should we persist data?', options: [{ label: 'No' }, { label: 'Yes' }] }],
            },
            timestamp: 1,
          }],
          chatState: 'permission_pending',
          pendingPermission: {
            requestId: 'perm-ask-1',
            toolName: 'AskUserQuestion',
            toolUseId: 'tool-ask-1',
            input: {
              questions: [{ question: 'Should we persist data?', options: [{ label: 'No' }, { label: 'Yes' }] }],
            },
          },
        }),
      },
    })

    useChatStore.getState().respondToPermission(TEST_SESSION_ID, 'perm-ask-1', true, {
      updatedInput: {
        questions: [{ question: 'Should we persist data?', options: [{ label: 'No' }, { label: 'Yes' }] }],
        answers: { 'Should we persist data?': 'Yes' },
      },
    })
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.answeredAskUserQuestions).toEqual({
      'tool-ask-1': {
        requestId: 'perm-ask-1',
        status: 'submitting',
        answers: { 'Should we persist data?': 'Yes' },
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'permission_response_ack',
      requestId: 'perm-ask-1',
      status: 'accepted',
    })
    vi.mocked(sessionsApi.getMessages).mockResolvedValueOnce({ messages: [] })

    await useChatStore.getState().loadHistory(TEST_SESSION_ID)

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]).toMatchObject({
      pendingPermission: null,
      answeredAskUserQuestions: {
        'tool-ask-1': {
          requestId: 'perm-ask-1',
          status: 'accepted',
          answers: { 'Should we persist data?': 'Yes' },
        },
      },
    })
  })

  it('sends permission mode updates to the active session only', () => {
    useChatStore.getState().setSessionPermissionMode('nonexistent-session', 'acceptEdits')
    expect(sendMock).not.toHaveBeenCalled()

    useChatStore.setState({
      sessions: {
        'session-1': {
          messages: [],
          chatState: 'idle',
          connectionState: 'connected',
          streamingText: '',
          streamingToolInput: '',
          activeToolUseId: null,
          activeToolName: null,
          activeThinkingId: null,
          pendingPermission: null,
          pendingComputerUsePermission: null,
          tokenUsage: { input_tokens: 0, output_tokens: 0 },
          elapsedSeconds: 0,
          statusVerb: '',
          slashCommands: [],
          agentTaskNotifications: {},
          elapsedTimer: null,
        },
      },
    })
    useChatStore.getState().setSessionPermissionMode('session-1', 'acceptEdits')

    expect(sendMock).toHaveBeenCalledWith('session-1', {
      type: 'set_permission_mode',
      mode: 'acceptEdits',
    })
  })

  it('stores terminal task notifications for agent tool cards', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: {
          messages: [],
          chatState: 'idle',
          connectionState: 'connected',
          streamingText: '',
          streamingToolInput: '',
          activeToolUseId: null,
          activeToolName: null,
          activeThinkingId: null,
          pendingPermission: null,
          pendingComputerUsePermission: null,
          tokenUsage: { input_tokens: 0, output_tokens: 0 },
          elapsedSeconds: 0,
          statusVerb: '',
          slashCommands: [],
          agentTaskNotifications: {},
          elapsedTimer: null,
        },
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'task_notification',
      data: {
        task_id: 'agent-task-1',
        tool_use_id: 'agent-tool-1',
        status: 'completed',
        summary: 'Agent "修复异常处理" completed',
        result: '修复了异常处理并补充了回归覆盖。',
        output_file: '/tmp/agent-output.txt',
      },
    })

    expect(
      useChatStore.getState().sessions[TEST_SESSION_ID]?.agentTaskNotifications[
        'agent-tool-1'
      ],
    ).toMatchObject({
      taskId: 'agent-task-1',
      toolUseId: 'agent-tool-1',
      status: 'completed',
      summary: 'Agent "修复异常处理" completed',
      result: '修复了异常处理并补充了回归覆盖。',
      outputFile: '/tmp/agent-output.txt',
    })
  })

  it('tracks background agent task lifecycle without duplicating transcript cards', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-04-06T00:00:01.000Z'))

    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          chatState: 'tool_executing',
        }),
      },
    })

    vi.setSystemTime(new Date('2026-04-06T00:00:02.000Z'))

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'task_started',
      data: {
        task_id: 'agent-task-1',
        tool_use_id: 'agent-tool-1',
        description: 'Verify the todo app',
        task_type: 'local_agent',
        prompt: 'Run E2E verification',
      },
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.backgroundAgentTasks?.['agent-task-1']).toMatchObject({
      taskId: 'agent-task-1',
      toolUseId: 'agent-tool-1',
      status: 'running',
      description: 'Verify the todo app',
      taskType: 'local_agent',
      prompt: 'Run E2E verification',
    })
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toHaveLength(0)

    vi.setSystemTime(new Date('2026-04-06T00:00:03.000Z'))

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'task_progress',
      data: {
        task_id: 'agent-task-1',
        tool_use_id: 'agent-tool-1',
        description: 'Verify the todo app',
        summary: 'Running Playwright checks',
        last_tool_name: 'Bash',
        usage: {
          total_tokens: 1200,
          tool_uses: 4,
          duration_ms: 45000,
        },
      },
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.backgroundAgentTasks?.['agent-task-1']).toMatchObject({
      status: 'running',
      summary: 'Running Playwright checks',
      lastToolName: 'Bash',
      usage: {
        totalTokens: 1200,
        toolUses: 4,
        durationMs: 45000,
      },
    })
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toHaveLength(0)

    vi.setSystemTime(new Date('2026-04-06T00:00:04.000Z'))

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'task_notification',
      data: {
        task_id: 'agent-task-1',
        tool_use_id: 'agent-tool-1',
        status: 'completed',
        summary: 'Found and fixed localStorage corruption.',
        result: 'Root cause was a stale session cache entry.',
        output_file: '/tmp/agent-output.txt',
        usage: {
          total_tokens: 2400,
          tool_uses: 9,
          duration_ms: 120000,
        },
      },
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.backgroundAgentTasks?.['agent-task-1']).toMatchObject({
      status: 'completed',
      summary: 'Found and fixed localStorage corruption.',
      outputFile: '/tmp/agent-output.txt',
      usage: {
        totalTokens: 2400,
        toolUses: 9,
        durationMs: 120000,
      },
    })
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.agentTaskNotifications['agent-tool-1']).toMatchObject({
      status: 'completed',
      summary: 'Found and fixed localStorage corruption.',
      result: 'Root cause was a stale session cache entry.',
      outputFile: '/tmp/agent-output.txt',
    })
    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification', subtype: 'task_progress',
      data: { task_id: 'agent-task-1', tool_use_id: 'agent-tool-1', summary: 'Late running progress' },
    })
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.backgroundAgentTasks?.['agent-task-1']?.status).toBe('completed')
    vi.setSystemTime(new Date('2026-04-06T00:00:06.000Z'))
    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification', subtype: 'task_started',
      data: { task_id: 'agent-task-1', tool_use_id: 'agent-tool-2', description: 'Explicit new attempt' },
    })
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.backgroundAgentTasks?.['agent-task-1']).toMatchObject({
      status: 'running', startedAt: Date.now(), toolUseId: 'agent-tool-2',
    })
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toHaveLength(0)
    vi.useRealTimers()
  })

  it('tracks workflow scheduled agent queued, running, blocked, and worktree handoff metadata', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-04-06T00:00:01.000Z'))

    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession(),
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'task_started',
      data: {
        task_id: 'agent-task-queued',
        tool_use_id: 'agent-tool-queued',
        status: 'queued',
        description: 'Implement workflow UI handoff',
        task_type: 'local_agent',
        workflow_task_id: 'ui-handoff',
        execution_mode: 'write',
        write_scopes: ['desktop/src'],
        worktree_isolation: true,
      },
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.backgroundAgentTasks?.['agent-task-queued']).toMatchObject({
      status: 'queued',
      workflowTaskId: 'ui-handoff',
      executionMode: 'write',
      writeScopes: ['desktop/src'],
      worktreeIsolation: true,
    })
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toMatchObject([{
      type: 'background_task',
      task: {
        taskId: 'agent-task-queued',
        status: 'queued',
        workflowTaskId: 'ui-handoff',
      },
    }])

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'task_progress',
      data: {
        task_id: 'agent-task-queued',
        tool_use_id: 'agent-tool-queued',
        status: 'running',
        description: 'Implement workflow UI handoff',
        workflow_task_id: 'ui-handoff',
        execution_mode: 'write',
        worktree_isolation: true,
        usage: { total_tokens: 42, tool_uses: 1, duration_ms: 2000 },
      },
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.backgroundAgentTasks?.['agent-task-queued']).toMatchObject({
      status: 'running',
      workflowTaskId: 'ui-handoff',
      executionMode: 'write',
      worktreeIsolation: true,
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'task_progress',
      data: {
        task_id: 'agent-task-queued',
        tool_use_id: 'agent-tool-queued',
        status: 'blocked',
        description: 'Implement workflow UI handoff',
        workflow_task_id: 'ui-handoff',
        blocked_reason: 'depends on failed task api-contract',
      },
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.backgroundAgentTasks?.['agent-task-queued']).toMatchObject({
      status: 'blocked',
      blockedReason: 'depends on failed task api-contract',
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'task_notification',
      data: {
        task_id: 'agent-task-queued',
        tool_use_id: 'agent-tool-queued',
        status: 'failed',
        summary: 'Workflow task ui-handoff was blocked: depends on failed task api-contract',
      },
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.backgroundAgentTasks?.['agent-task-queued']).toMatchObject({
      status: 'blocked',
      summary: 'Workflow task ui-handoff was blocked: depends on failed task api-contract',
      blockedReason: 'depends on failed task api-contract',
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'task_notification',
      data: {
        task_id: 'agent-task-queued',
        tool_use_id: 'agent-tool-queued',
        status: 'completed',
        summary: 'Implemented handoff display.',
        worktree_path: 'C:/repo/.claude/worktrees/workflow-ui',
        worktree_branch: 'workflow-ui-handoff',
      },
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.backgroundAgentTasks?.['agent-task-queued']).toMatchObject({
      status: 'completed',
      worktreePath: 'C:/repo/.claude/worktrees/workflow-ui',
      worktreeBranch: 'workflow-ui-handoff',
    })
    vi.useRealTimers()
  })

  it('keeps non-agent background tasks visible and updates the existing transcript card', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-04-06T00:00:01.000Z'))

    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession(),
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'task_started',
      data: {
        task_id: 'shell-task-1',
        tool_use_id: 'shell-tool-1',
        description: 'Run desktop checks',
        task_type: 'local_bash',
      },
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toMatchObject([
      {
        type: 'background_task',
        task: {
          taskId: 'shell-task-1',
          toolUseId: 'shell-tool-1',
          status: 'running',
          taskType: 'local_bash',
          description: 'Run desktop checks',
        },
      },
    ])
    const insertedTaskTimestamp = useChatStore.getState().sessions[TEST_SESSION_ID]?.messages[0]?.timestamp

    vi.setSystemTime(new Date('2026-04-06T00:00:02.000Z'))

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'task_progress',
      data: {
        task_id: 'shell-task-1',
        tool_use_id: 'shell-tool-1',
        description: 'Run desktop checks',
        summary: 'Running Vitest',
        last_tool_name: 'Bash',
        task_type: 'local_bash',
      },
    })

    const session = useChatStore.getState().sessions[TEST_SESSION_ID]
    expect(session?.messages).toHaveLength(1)
    expect(session?.messages[0]).toMatchObject({
      type: 'background_task',
      task: {
        taskId: 'shell-task-1',
        status: 'running',
        summary: 'Running Vitest',
        lastToolName: 'Bash',
      },
    })
    expect(session?.messages[0]?.timestamp).toBe(insertedTaskTimestamp)
    vi.useRealTimers()
  })

  it('removes stale agent task transcript cards by matching tool use id', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          messages: [{
            id: 'background-task-old-agent-task',
            type: 'background_task',
            timestamp: 1,
            task: {
              taskId: 'old-agent-task',
              toolUseId: 'agent-tool-1',
              status: 'running',
              taskType: 'local_agent',
              startedAt: 1,
              updatedAt: 1,
            },
          }],
        }),
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'task_started',
      data: {
        task_id: 'new-agent-task',
        tool_use_id: 'agent-tool-1',
        task_type: 'local_agent',
        description: 'Review app',
      },
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toHaveLength(0)
  })

  it('clears local desktop chat state when the server confirms /clear', () => {
    vi.useFakeTimers()

    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: {
          messages: [
            { id: 'u1', type: 'user_text', content: '/clear', timestamp: Date.now() },
            { id: 'a1', type: 'assistant_text', content: 'old context', timestamp: Date.now() },
          ],
          chatState: 'thinking',
          connectionState: 'connected',
          streamingText: 'pending',
          streamingToolInput: 'tool',
          activeToolUseId: 'tool-1',
          activeToolName: 'Read',
          activeThinkingId: 'thinking-1',
          pendingPermission: null,
          pendingComputerUsePermission: null,
          tokenUsage: { input_tokens: 12, output_tokens: 34 },
          elapsedSeconds: 5,
          statusVerb: 'Thinking',
          slashCommands: [],
          agentTaskNotifications: {},
          elapsedTimer: null,
        },
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'content_delta',
      text: 'stale throttled delta',
    })
    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'session_cleared',
      message: 'Conversation cleared',
    })

    const session = useChatStore.getState().sessions[TEST_SESSION_ID]
    expect(session?.messages).toEqual([])
    expect(session?.streamingText).toBe('')
    expect(session?.chatState).toBe('idle')
    expect(session?.tokenUsage).toEqual({ input_tokens: 0, output_tokens: 0 })
    expect(session?.slashCommands).toEqual([])
    expect(clearTasksMock).toHaveBeenCalledWith(TEST_SESSION_ID)

    vi.advanceTimersByTime(60)
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.streamingText).toBe('')
    vi.useRealTimers()
  })

  it('clears local message state for only the requested session', () => {
    useChatStore.setState({
      sessions: {
        'session-a': makeSession({
          messages: [{ id: 'a1', type: 'assistant_text', content: 'A old', timestamp: 1 }],
          streamingText: 'A pending',
        }),
        'session-b': makeSession({
          messages: [{ id: 'b1', type: 'assistant_text', content: 'B old', timestamp: 1 }],
          streamingText: 'B pending',
        }),
      },
    })

    useChatStore.getState().clearMessages('session-a')

    expect(useChatStore.getState().sessions['session-a']?.messages).toEqual([])
    expect(useChatStore.getState().sessions['session-a']?.streamingText).toBe('')
    expect(useChatStore.getState().sessions['session-b']?.messages).toMatchObject([
      { content: 'B old' },
    ])
  })

  it('renders compact boundary notifications as system messages', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: {
          messages: [],
          chatState: 'idle',
          connectionState: 'connected',
          streamingText: '',
          streamingToolInput: '',
          activeToolUseId: null,
          activeToolName: null,
          activeThinkingId: null,
          pendingPermission: null,
          pendingComputerUsePermission: null,
          tokenUsage: { input_tokens: 0, output_tokens: 0 },
          elapsedSeconds: 0,
          statusVerb: '',
          slashCommands: [],
          agentTaskNotifications: {},
          elapsedTimer: null,
        },
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'compact_boundary',
      message: 'Context compacted',
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toMatchObject([
      { type: 'system', content: 'Context compacted' },
    ])
  })

  it('renders workflow welcome notifications as pre-start system messages', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          messages: [],
          chatState: 'idle',
          connectionState: 'connected',
          streamingText: '',
          streamingToolInput: '',
          activeToolUseId: null,
          activeToolName: null,
          activeThinkingId: null,
          pendingPermission: null,
          pendingComputerUsePermission: null,
          tokenUsage: { input_tokens: 0, output_tokens: 0 },
          elapsedSeconds: 0,
          statusVerb: '',
          slashCommands: [],
          agentTaskNotifications: {},
          elapsedTimer: null,
        }),
      },
    })

    const message = 'Workflow is ready. Tell me what you want to do to start the first phase.'
    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'workflow_welcome',
      message,
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toMatchObject([
      {
        type: 'system',
        content: message,
      },
    ])
  })

  it('renders memory saved notifications as chat memory events', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          messages: [],
          chatState: 'idle',
        }),
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'memory_saved',
      message: 'Saved 2 memories',
      data: {
        writtenPaths: [
          '/Users/test/.claude/projects/example/memory/preferences.md',
          '/Users/test/.claude/projects/example/memory/team/MEMORY.md',
        ],
        teamCount: 1,
      },
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toMatchObject([
      {
        type: 'memory_event',
        event: 'saved',
        message: 'Saved 2 memories',
        teamCount: 1,
        files: [
          { path: '/Users/test/.claude/projects/example/memory/preferences.md', action: 'saved' },
          { path: '/Users/test/.claude/projects/example/memory/team/MEMORY.md', action: 'saved' },
        ],
      },
    ])
  })

  it('renders live goal notifications as visible goal events', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          messages: [],
          chatState: 'idle',
        }),
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'goal_event',
      message: 'Goal set: ship the smoke test',
      data: {
        action: 'created',
        status: 'active',
        objective: 'ship the smoke test',
        budget: '0 / 2,000 tokens',
        continuations: '0',
      },
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toMatchObject([
      {
        type: 'goal_event',
        action: 'created',
        status: 'active',
        objective: 'ship the smoke test',
        budget: '0 / 2,000 tokens',
        continuations: '0',
      },
    ])
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.activeGoal).toMatchObject({
      action: 'created',
      status: 'active',
      objective: 'ship the smoke test',
      budget: '0 / 2,000 tokens',
      continuations: '0',
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'goal_event',
      message: 'Goal set: ship the replacement target',
      data: {
        action: 'created',
        status: 'active',
        objective: 'ship the replacement target',
        budget: '0 / unlimited tokens',
        continuations: '0',
      },
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.activeGoal).toMatchObject({
      action: 'created',
      status: 'active',
      objective: 'ship the replacement target',
      budget: '0 / unlimited tokens',
      continuations: '0',
    })
  })

  it('keeps the active goal panel state in sync with /goal lifecycle events', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          messages: [],
          activeGoal: {
            action: 'created',
            status: 'active',
            objective: 'ship the smoke test',
            budget: '0 / 2,000 tokens',
            continuations: '0',
            updatedAt: 1,
          },
        }),
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'goal_event',
      data: {
        action: 'paused',
        status: 'paused',
      },
    })
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.activeGoal).toMatchObject({
      action: 'paused',
      status: 'paused',
      objective: 'ship the smoke test',
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'goal_event',
      data: {
        action: 'completed',
        message: 'Goal marked complete.',
      },
    })
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.activeGoal).toMatchObject({
      action: 'completed',
      status: 'complete',
      objective: 'ship the smoke test',
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'goal_event',
      data: {
        action: 'cleared',
        message: 'Goal cleared.',
      },
    })
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.activeGoal).toBeNull()
  })

  it('queues a user message during streaming and sends it after the active turn completes', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: {
          messages: [],
          chatState: 'streaming',
          connectionState: 'connected',
          streamingText: '上一次分析结果 **还在流式区域**',
          streamingToolInput: '',
          activeToolUseId: null,
          activeToolName: null,
          activeThinkingId: null,
          pendingPermission: null,
          pendingComputerUsePermission: null,
          tokenUsage: { input_tokens: 0, output_tokens: 0 },
          elapsedSeconds: 0,
          statusVerb: '',
          slashCommands: [],
          agentTaskNotifications: {},
          elapsedTimer: null,
        },
      },
    })

    useChatStore.getState().sendMessage(TEST_SESSION_ID, '你是什么模型？')

    const queuedSession = useChatStore.getState().sessions[TEST_SESSION_ID]
    expect(sendMock).not.toHaveBeenCalled()
    expect(queuedSession?.streamingText).toBe('上一次分析结果 **还在流式区域**')
    expect(queuedSession?.messages).toMatchObject([
      {
        type: 'user_text',
        content: '你是什么模型？',
        pending: true,
        queued: true,
      },
    ])

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'message_complete',
      usage: { input_tokens: 1, output_tokens: 2 },
    })

    expect(sendMock).toHaveBeenCalledWith(TEST_SESSION_ID, {
      type: 'user_message',
      content: '你是什么模型？',
      attachments: undefined,
    })
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toMatchObject([
      {
        type: 'user_text',
        content: '你是什么模型？',
      },
      {
        type: 'assistant_text',
        content: '上一次分析结果 **还在流式区域**',
      },
    ])
  })

  it('queues a user message while the session is busy and sends it after the active turn completes', () => {
    vi.useFakeTimers()

    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          chatState: 'tool_executing',
          streamingToolInput: '{"command":"bun test"}',
          activeToolUseId: 'tool-1',
          activeToolName: 'Bash',
        }),
      },
    })

    useChatStore.getState().sendMessage(TEST_SESSION_ID, 'use the test result next')

    const queuedSession = useChatStore.getState().sessions[TEST_SESSION_ID]
    expect(sendMock).not.toHaveBeenCalled()
    expect(queuedSession?.chatState).toBe('tool_executing')
    expect(queuedSession?.streamingToolInput).toBe('{"command":"bun test"}')
    expect(queuedSession?.messages).toMatchObject([
      {
        type: 'user_text',
        content: 'use the test result next',
        pending: true,
        queued: true,
      },
    ])

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'message_complete',
      usage: { input_tokens: 3, output_tokens: 5 },
    })

    expect(sendMock).toHaveBeenCalledWith(TEST_SESSION_ID, {
      type: 'user_message',
      content: 'use the test result next',
      attachments: undefined,
    })
    const submittedMessage = useChatStore.getState().sessions[TEST_SESSION_ID]?.messages[0]
    expect(submittedMessage).toMatchObject({
      type: 'user_text',
      content: 'use the test result next',
    })
    expect(submittedMessage && 'pending' in submittedMessage ? submittedMessage.pending : false).toBe(false)
    expect(submittedMessage && 'queued' in submittedMessage ? submittedMessage.queued : false).toBe(false)

    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it('guides a queued message to run next without interrupting the active turn', () => {
    vi.useFakeTimers()

    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          chatState: 'streaming',
          streamingText: 'current answer is still running',
        }),
      },
    })

    useChatStore.getState().sendMessage(TEST_SESSION_ID, 'first queued')
    useChatStore.getState().sendMessage(TEST_SESSION_ID, 'guided queued')

    const queuedMessages = useChatStore.getState().sessions[TEST_SESSION_ID]?.messages ?? []
    const guidedMessage = queuedMessages.find(
      (message) => message.type === 'user_text' && message.content === 'guided queued',
    )
    expect(guidedMessage).toBeTruthy()

    useChatStore.getState().guideQueuedMessage(TEST_SESSION_ID, guidedMessage!.id)

    expect(sendMock).not.toHaveBeenCalled()

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'message_complete',
      usage: { input_tokens: 2, output_tokens: 4 },
    })

    expect(sendMock).toHaveBeenCalledTimes(1)
    expect(sendMock).toHaveBeenCalledWith(TEST_SESSION_ID, {
      type: 'user_message',
      content: 'guided queued',
      attachments: undefined,
    })
    const remainingQueued = useChatStore.getState().sessions[TEST_SESSION_ID]?.messages.find(
      (message) => message.type === 'user_text' && message.content === 'first queued',
    )
    expect(remainingQueued).toMatchObject({ pending: true, queued: true })

    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it('drains the guided queued message when a stopped session reports idle', () => {
    vi.useFakeTimers()

    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          chatState: 'streaming',
          streamingText: 'current answer is still running',
        }),
      },
    })

    useChatStore.getState().sendMessage(TEST_SESSION_ID, 'first queued')
    useChatStore.getState().sendMessage(TEST_SESSION_ID, 'guided queued')

    const guidedMessage = useChatStore.getState().sessions[TEST_SESSION_ID]?.messages.find(
      (message) => message.type === 'user_text' && message.content === 'guided queued',
    )
    expect(guidedMessage).toBeTruthy()

    useChatStore.getState().guideQueuedMessage(TEST_SESSION_ID, guidedMessage!.id)
    expect(sendMock).not.toHaveBeenCalled()

    useChatStore.getState().stopGeneration(TEST_SESSION_ID)
    expect(sendMock).toHaveBeenCalledTimes(1)
    expect(sendMock).toHaveBeenCalledWith(TEST_SESSION_ID, { type: 'stop_generation' })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'status',
      state: 'idle',
    })

    expect(sendMock).toHaveBeenCalledTimes(2)
    expect(sendMock).toHaveBeenLastCalledWith(TEST_SESSION_ID, {
      type: 'user_message',
      content: 'guided queued',
      attachments: undefined,
    })
    const remainingQueued = useChatStore.getState().sessions[TEST_SESSION_ID]?.messages.find(
      (message) => message.type === 'user_text' && message.content === 'first queued',
    )
    expect(remainingQueued).toMatchObject({ pending: true, queued: true })

    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it('deletes a queued message from both the visible list and outbound queue', () => {
    vi.useFakeTimers()

    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          chatState: 'streaming',
          streamingText: 'current answer is still running',
        }),
      },
    })

    useChatStore.getState().sendMessage(TEST_SESSION_ID, 'delete this queued turn')
    useChatStore.getState().sendMessage(TEST_SESSION_ID, 'keep this queued turn')

    const queuedMessages = useChatStore.getState().sessions[TEST_SESSION_ID]?.messages ?? []
    const deletedMessage = queuedMessages.find(
      (message) => message.type === 'user_text' && message.content === 'delete this queued turn',
    )
    expect(deletedMessage).toBeTruthy()

    useChatStore.getState().deleteQueuedMessage(TEST_SESSION_ID, deletedMessage!.id)

    const afterDelete = useChatStore.getState().sessions[TEST_SESSION_ID]?.messages ?? []
    expect(afterDelete.some(
      (message) => message.type === 'user_text' && message.content === 'delete this queued turn',
    )).toBe(false)
    expect(afterDelete.find(
      (message) => message.type === 'user_text' && message.content === 'keep this queued turn',
    )).toMatchObject({ pending: true, queued: true })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'message_complete',
      usage: { input_tokens: 2, output_tokens: 4 },
    })

    expect(sendMock).toHaveBeenCalledTimes(1)
    expect(sendMock).toHaveBeenCalledWith(TEST_SESSION_ID, {
      type: 'user_message',
      content: 'keep this queued turn',
      attachments: undefined,
    })

    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it('resets completed CLI tasks before continuing the next user turn', () => {
    cliTaskStoreSnapshot.sessionId = TEST_SESSION_ID
    cliTaskStoreSnapshot.tasks = [
      { id: '1', subject: 'Existing completed task', status: 'completed' },
      { id: '2', subject: 'Another completed task', status: 'completed' },
    ]

    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: {
          messages: [],
          chatState: 'idle',
          connectionState: 'connected',
          streamingText: '',
          streamingToolInput: '',
          activeToolUseId: null,
          activeToolName: null,
          activeThinkingId: null,
          pendingPermission: null,
          pendingComputerUsePermission: null,
          tokenUsage: { input_tokens: 0, output_tokens: 0 },
          elapsedSeconds: 0,
          statusVerb: '',
          slashCommands: [],
          agentTaskNotifications: {},
          elapsedTimer: null,
        },
      },
    })

    useChatStore.getState().sendMessage(TEST_SESSION_ID, '继续下一轮')

    expect(resetCompletedTasksMock).toHaveBeenCalledWith(TEST_SESSION_ID)
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toMatchObject([
      {
        type: 'task_summary',
        tasks: [
          { id: '1', subject: 'Existing completed task', status: 'completed' },
          { id: '2', subject: 'Another completed task', status: 'completed' },
        ],
      },
      {
        type: 'user_text',
        content: '继续下一轮',
      },
    ])
  })

  it('does not attach completed tasks from another tracked session to a new user turn', () => {
    cliTaskStoreSnapshot.sessionId = 'session-b'
    cliTaskStoreSnapshot.tasks = [
      { id: '1', subject: 'Session B completed task', status: 'completed' },
    ]

    useChatStore.setState({
      sessions: {
        'session-a': makeSession({ chatState: 'idle' }),
        'session-b': makeSession({ chatState: 'idle' }),
      },
    })

    useChatStore.getState().sendMessage('session-a', '继续 A 会话')

    expect(resetCompletedTasksMock).not.toHaveBeenCalled()
    expect(useChatStore.getState().sessions['session-a']?.messages).toMatchObject([
      {
        type: 'user_text',
        content: '继续 A 会话',
      },
    ])
  })

  it('tracks task tool results independently per session even when tool IDs collide', () => {
    useChatStore.setState({
      sessions: {
        'session-a': makeSession({
          activeToolUseId: 'tool-same',
          activeToolName: 'TaskCreate',
        }),
        'session-b': makeSession({
          activeToolUseId: 'tool-same',
          activeToolName: 'TaskCreate',
        }),
      },
    })

    for (const sessionId of ['session-a', 'session-b']) {
      useChatStore.getState().handleServerMessage(sessionId, {
        type: 'tool_use_complete',
        toolName: 'TaskCreate',
        toolUseId: 'tool-same',
        input: { subject: sessionId },
      })
    }

    useChatStore.getState().handleServerMessage('session-a', {
      type: 'tool_result',
      toolUseId: 'tool-same',
      content: 'created A',
      isError: false,
    })
    useChatStore.getState().handleServerMessage('session-b', {
      type: 'tool_result',
      toolUseId: 'tool-same',
      content: 'created B',
      isError: false,
    })

    expect(refreshTasksMock).toHaveBeenCalledTimes(2)
    expect(refreshTasksMock).toHaveBeenNthCalledWith(1, 'session-a')
    expect(refreshTasksMock).toHaveBeenNthCalledWith(2, 'session-b')
  })

  it('tracks Computer Use approval requests separately from generic tool permissions', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: {
          messages: [],
          chatState: 'idle',
          connectionState: 'connected',
          streamingText: '',
          streamingToolInput: '',
          activeToolUseId: null,
          activeToolName: null,
          activeThinkingId: null,
          pendingPermission: null,
          pendingComputerUsePermission: null,
          tokenUsage: { input_tokens: 0, output_tokens: 0 },
          elapsedSeconds: 0,
          statusVerb: '',
          slashCommands: [],
          agentTaskNotifications: {},
          elapsedTimer: null,
        },
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'computer_use_permission_request',
      requestId: 'cu-1',
      request: {
        requestId: 'cu-1',
        reason: 'Open Finder and inspect a file',
        apps: [
          {
            requestedName: 'Finder',
            resolved: {
              bundleId: 'com.apple.finder',
              displayName: 'Finder',
            },
            isSentinel: false,
            alreadyGranted: false,
            proposedTier: 'full',
          },
        ],
        requestedFlags: { clipboardRead: true },
        screenshotFiltering: 'native',
      },
    })

    expect(
      useChatStore.getState().sessions[TEST_SESSION_ID]?.pendingComputerUsePermission,
    ).toMatchObject({
      requestId: 'cu-1',
      request: {
        reason: 'Open Finder and inspect a file',
      },
    })
    expect(
      useChatStore.getState().sessions[TEST_SESSION_ID]?.chatState,
    ).toBe('permission_pending')
    expect(notifyDesktopMock).toHaveBeenCalledWith({
      dedupeKey: `session-lifecycle:${TEST_SESSION_ID}:computer-use:cu-1`,
      requestAttention: true,
      title: 'Claude Code Jiangxia',
      body: 'Open Finder and inspect a file',
      target: { type: 'session', sessionId: TEST_SESSION_ID },
    })
  })

  it('keeps delayed text blocks from one streamed assistant turn in a single message', () => {
    vi.useFakeTimers()

    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: {
          messages: [],
          chatState: 'idle',
          connectionState: 'connected',
          streamingText: '',
          streamingToolInput: '',
          activeToolUseId: null,
          activeToolName: null,
          activeThinkingId: null,
          pendingPermission: null,
          pendingComputerUsePermission: null,
          tokenUsage: { input_tokens: 0, output_tokens: 0 },
          elapsedSeconds: 0,
          statusVerb: '',
          slashCommands: [],
          agentTaskNotifications: {},
          elapsedTimer: null,
        },
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'content_start',
      blockType: 'text',
    })
    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'content_delta',
      text: '第一段：先到达。',
    })
    vi.advanceTimersByTime(60)

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'content_start',
      blockType: 'text',
    })
    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'content_delta',
      text: '\r\n第二段：稍后到达，但仍属于同一轮回复。',
    })
    vi.advanceTimersByTime(60)

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'message_complete',
      usage: { input_tokens: 1, output_tokens: 2 },
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toMatchObject([
      {
        type: 'assistant_text',
        content: '第一段：先到达。\r\n第二段：稍后到达，但仍属于同一轮回复。',
      },
    ])

    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it('keeps throttled streaming deltas isolated per session', () => {
    vi.useFakeTimers()

    useChatStore.setState({
      sessions: {
        'session-a': makeSession(),
        'session-b': makeSession(),
      },
    })

    useChatStore.getState().handleServerMessage('session-a', {
      type: 'content_start',
      blockType: 'text',
    })
    useChatStore.getState().handleServerMessage('session-a', {
      type: 'content_delta',
      text: 'A-only response',
    })
    useChatStore.getState().handleServerMessage('session-b', {
      type: 'content_start',
      blockType: 'text',
    })
    useChatStore.getState().handleServerMessage('session-b', {
      type: 'content_delta',
      text: 'B-only response',
    })

    useChatStore.getState().handleServerMessage('session-a', {
      type: 'message_complete',
      usage: { input_tokens: 1, output_tokens: 1 },
    })
    useChatStore.getState().handleServerMessage('session-b', {
      type: 'message_complete',
      usage: { input_tokens: 1, output_tokens: 1 },
    })

    expect(useChatStore.getState().sessions['session-a']?.messages).toMatchObject([
      { type: 'assistant_text', content: 'A-only response' },
    ])
    expect(useChatStore.getState().sessions['session-b']?.messages).toMatchObject([
      { type: 'assistant_text', content: 'B-only response' },
    ])

    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it('marks the tab idle when a message completes', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({ chatState: 'thinking' }),
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'message_complete',
      usage: { input_tokens: 1, output_tokens: 2 },
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.chatState).toBe('idle')
    expect(updateTabStatusMock).toHaveBeenCalledWith(TEST_SESSION_ID, 'idle')
  })

  it('restores a just-submitted prompt and ignores stale thinking status after immediate stop', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          messages: [
            { id: 'existing-message', type: 'assistant_text', content: 'ready', timestamp: 1 },
          ],
          chatState: 'idle',
        }),
      },
    })

    useChatStore.getState().sendMessage(TEST_SESSION_ID, '我想做个飞机大战于系')
    useChatStore.getState().stopGeneration(TEST_SESSION_ID)
    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'status',
      state: 'thinking',
      verb: 'Thinking',
    })

    const session = useChatStore.getState().sessions[TEST_SESSION_ID]
    expect(session?.messages).toMatchObject([
      { id: 'existing-message', type: 'assistant_text', content: 'ready' },
    ])
    expect(session?.composerPrefill).toMatchObject({
      text: '我想做个飞机大战于系',
    })
    expect(session?.chatState).toBe('idle')
    expect(session?.activeThinkingId).toBeNull()
    expect(session?.statusVerb).toBe('')
    expect(updateTabStatusMock).toHaveBeenLastCalledWith(TEST_SESSION_ID, 'idle')
    expect(sendMock).toHaveBeenCalledWith(TEST_SESSION_ID, { type: 'stop_generation' })
  })

  it('does not restore an older user message when stopping without an undoable submitted prompt', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          messages: [
            { id: 'old-user', type: 'user_text', content: 'older prompt', timestamp: 1 },
          ],
          chatState: 'thinking',
        }),
      },
    })

    useChatStore.getState().stopGeneration(TEST_SESSION_ID)

    const session = useChatStore.getState().sessions[TEST_SESSION_ID]
    expect(session?.messages).toMatchObject([
      { id: 'old-user', type: 'user_text', content: 'older prompt' },
    ])
    expect(session?.composerPrefill).toBeNull()
    expect(session?.chatState).toBe('idle')
  })

  it('keeps the immediate stop restore window open across initial thinking status', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({ chatState: 'idle' }),
      },
    })

    useChatStore.getState().sendMessage(TEST_SESSION_ID, 'restore after status')
    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'status',
      state: 'thinking',
      verb: 'Thinking',
    })
    useChatStore.getState().stopGeneration(TEST_SESSION_ID)

    const session = useChatStore.getState().sessions[TEST_SESSION_ID]
    expect(session?.messages).toEqual([])
    expect(session?.composerPrefill).toMatchObject({
      text: 'restore after status',
    })
    expect(session?.chatState).toBe('idle')
  })

  it('does not restore a submitted prompt after assistant content starts streaming', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({ chatState: 'idle' }),
      },
    })

    useChatStore.getState().sendMessage(TEST_SESSION_ID, 'keep submitted prompt')
    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'content_start',
      blockType: 'text',
    })
    useChatStore.getState().stopGeneration(TEST_SESSION_ID)

    const session = useChatStore.getState().sessions[TEST_SESSION_ID]
    expect(session?.messages).toMatchObject([
      { type: 'user_text', content: 'keep submitted prompt' },
    ])
    expect(session?.composerPrefill).toBeNull()
    expect(session?.chatState).toBe('idle')
  })

  it('flushes pending text before appending a thinking block', () => {
    vi.useFakeTimers()

    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({ chatState: 'streaming' }),
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'content_delta',
      text: 'visible answer before thinking',
    })
    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'thinking',
      text: 'internal note',
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toMatchObject([
      { type: 'assistant_text', content: 'visible answer before thinking' },
      { type: 'thinking', content: 'internal note' },
    ])

    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it('flushes pending text before appending an error message', () => {
    vi.useFakeTimers()

    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({ chatState: 'streaming' }),
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'content_delta',
      text: 'partial answer before error',
    })
    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'error',
      message: 'provider failed',
      code: 'provider_error',
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toMatchObject([
      { type: 'assistant_text', content: 'partial answer before error' },
      { type: 'error', message: 'provider failed' },
    ])

    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it('flushes throttled deltas only for the stopped session', () => {
    vi.useFakeTimers()

    useChatStore.setState({
      sessions: {
        'session-a': makeSession(),
        'session-b': makeSession(),
      },
    })

    useChatStore.getState().handleServerMessage('session-a', {
      type: 'content_delta',
      text: 'A-only response',
    })
    useChatStore.getState().handleServerMessage('session-b', {
      type: 'content_delta',
      text: 'B-only response',
    })

    useChatStore.getState().stopGeneration('session-a')

    expect(useChatStore.getState().sessions['session-a']?.streamingText).toBe('A-only response')
    expect(useChatStore.getState().sessions['session-b']?.streamingText).toBe('')

    useChatStore.getState().handleServerMessage('session-b', {
      type: 'message_complete',
      usage: { input_tokens: 1, output_tokens: 1 },
    })

    expect(useChatStore.getState().sessions['session-b']?.messages).toMatchObject([
      { type: 'assistant_text', content: 'B-only response' },
    ])

    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it('does not flush one session throttled delta into another disconnected session', () => {
    vi.useFakeTimers()

    useChatStore.setState({
      sessions: {
        'session-a': makeSession(),
        'session-b': makeSession(),
      },
    })

    useChatStore.getState().handleServerMessage('session-a', {
      type: 'content_delta',
      text: 'A-only response',
    })
    useChatStore.getState().handleServerMessage('session-b', {
      type: 'content_delta',
      text: 'B-only response',
    })

    useChatStore.getState().disconnectSession('session-a')

    expect(useChatStore.getState().sessions['session-a']).toBeUndefined()
    expect(useChatStore.getState().sessions['session-b']?.streamingText).toBe('')

    useChatStore.getState().handleServerMessage('session-b', {
      type: 'message_complete',
      usage: { input_tokens: 1, output_tokens: 1 },
    })

    expect(useChatStore.getState().sessions['session-b']?.messages).toMatchObject([
      { type: 'assistant_text', content: 'B-only response' },
    ])

    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it('ignores late throttled deltas after a session has disconnected', () => {
    vi.useFakeTimers()

    useChatStore.setState({
      sessions: {
        'session-a': makeSession(),
      },
    })

    useChatStore.getState().handleServerMessage('session-a', {
      type: 'content_delta',
      text: 'before disconnect',
    })
    useChatStore.getState().disconnectSession('session-a')

    useChatStore.getState().handleServerMessage('session-a', {
      type: 'content_delta',
      text: 'late stale delta',
    })
    useChatStore.setState({
      sessions: {
        'session-a': makeSession({ chatState: 'idle' }),
      },
    })

    useChatStore.getState().sendMessage('session-a', 'fresh turn')

    expect(useChatStore.getState().sessions['session-a']?.messages).toMatchObject([
      { type: 'user_text', content: 'fresh turn' },
    ])

    vi.runOnlyPendingTimers()
    expect(useChatStore.getState().sessions['session-a']?.streamingText).toBe('')
    vi.useRealTimers()
  })

  it('does not split one streamed markdown reply when task progress arrives mid-stream', () => {
    vi.useFakeTimers()

    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: {
          messages: [],
          chatState: 'idle',
          connectionState: 'connected',
          streamingText: '',
          streamingToolInput: '',
          activeToolUseId: null,
          activeToolName: null,
          activeThinkingId: null,
          pendingPermission: null,
          pendingComputerUsePermission: null,
          tokenUsage: { input_tokens: 0, output_tokens: 0 },
          elapsedSeconds: 0,
          statusVerb: '',
          slashCommands: [],
          agentTaskNotifications: {},
          elapsedTimer: null,
        },
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'content_start',
      blockType: 'text',
    })
    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'content_delta',
      text: '1. **`core/audio/waveform.py:19-31`** — 同步阻塞 I/O。',
    })
    vi.advanceTimersByTime(60)

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'status',
      state: 'tool_executing',
      verb: 'Task in progress',
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'content_delta',
      text: ' 建议直接用 `subprocess.PIPE` 流式处理。',
    })
    vi.advanceTimersByTime(60)

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'message_complete',
      usage: { input_tokens: 1, output_tokens: 2 },
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.messages).toMatchObject([
      {
        type: 'assistant_text',
        content:
          '1. **`core/audio/waveform.py:19-31`** — 同步阻塞 I/O。 建议直接用 `subprocess.PIPE` 流式处理。',
      },
    ])

    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it('clears transient worktree startup text when normal thinking resumes', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          chatState: 'idle',
        }),
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'status',
      state: 'thinking',
      verb: 'Creating worktree',
    })
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.statusVerb).toBe('Creating worktree')

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'status',
      state: 'thinking',
      verb: 'Thinking',
    })
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.statusVerb).toBe('')

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'status',
      state: 'thinking',
      verb: 'Creating worktree',
    })
    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'status',
      state: 'thinking',
    })
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.statusVerb).toBe('')
  })

  it('sends a desktop notification when the agent finishes a markdown reply', () => {
    vi.useFakeTimers()

    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: {
          messages: [
            { id: 'user-1', type: 'user_text', content: '总结一下', timestamp: Date.now() },
          ],
          chatState: 'streaming',
          connectionState: 'connected',
          streamingText: '',
          streamingToolInput: '',
          activeToolUseId: null,
          activeToolName: null,
          activeThinkingId: null,
          pendingPermission: null,
          pendingComputerUsePermission: null,
          tokenUsage: { input_tokens: 0, output_tokens: 0 },
          elapsedSeconds: 0,
          statusVerb: '',
          slashCommands: [],
          agentTaskNotifications: {},
          elapsedTimer: null,
        },
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'content_start',
      blockType: 'text',
    })
    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'content_delta',
      text: '## 结果\n\n- **修复完成**\n- `bun test` 已通过',
    })
    vi.advanceTimersByTime(60)
    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'message_complete',
      usage: { input_tokens: 1, output_tokens: 2 },
    })

    expect(notifyDesktopMock).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Claude Code Jiangxia',
      body: '本轮执行已结束。 结果 修复完成 bun test 已通过',
      target: { type: 'session', sessionId: TEST_SESSION_ID },
    }))
    expect(notifyDesktopMock.mock.calls[0]?.[0].dedupeKey).toMatch(
      /^session-lifecycle:test-session-1:msg-/,
    )

    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it('notifies when completion has no assistant text', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: {
          messages: [],
          chatState: 'thinking',
          connectionState: 'connected',
          streamingText: '',
          streamingToolInput: '',
          activeToolUseId: null,
          activeToolName: null,
          activeThinkingId: null,
          pendingPermission: null,
          pendingComputerUsePermission: null,
          tokenUsage: { input_tokens: 0, output_tokens: 0 },
          elapsedSeconds: 0,
          statusVerb: '',
          slashCommands: [],
          agentTaskNotifications: {},
          elapsedTimer: null,
        },
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'message_complete',
      usage: { input_tokens: 1, output_tokens: 0 },
    })

    expect(notifyDesktopMock).toHaveBeenCalledTimes(1)
  })

  it('does not notify when a completion arrives after the session is already idle', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: {
          messages: [],
          chatState: 'idle',
          connectionState: 'connected',
          streamingText: '用户已停止后的残余文本',
          streamingToolInput: '',
          activeToolUseId: null,
          activeToolName: null,
          activeThinkingId: null,
          pendingPermission: null,
          pendingComputerUsePermission: null,
          tokenUsage: { input_tokens: 0, output_tokens: 0 },
          elapsedSeconds: 0,
          statusVerb: '',
          slashCommands: [],
          agentTaskNotifications: {},
          elapsedTimer: null,
        },
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'message_complete',
      usage: { input_tokens: 1, output_tokens: 1 },
    })

    expect(notifyDesktopMock).not.toHaveBeenCalled()
  })

  it('sends Computer Use approval payloads back over websocket', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: {
          messages: [],
          chatState: 'permission_pending',
          connectionState: 'connected',
          streamingText: '',
          streamingToolInput: '',
          activeToolUseId: null,
          activeToolName: null,
          activeThinkingId: null,
          pendingPermission: null,
          pendingComputerUsePermission: {
            requestId: 'cu-1',
            request: {
              requestId: 'cu-1',
              reason: 'Open Finder',
              apps: [],
              requestedFlags: {},
              screenshotFiltering: 'native',
            },
          },
          tokenUsage: { input_tokens: 0, output_tokens: 0 },
          elapsedSeconds: 0,
          statusVerb: '',
          slashCommands: [],
          agentTaskNotifications: {},
          elapsedTimer: null,
        },
      },
    })

    useChatStore.getState().respondToComputerUsePermission(TEST_SESSION_ID, 'cu-1', {
      granted: [],
      denied: [],
      flags: {
        clipboardRead: true,
        clipboardWrite: false,
        systemKeyCombos: false,
      },
      userConsented: true,
    })

    expect(sendMock).toHaveBeenCalledWith(TEST_SESSION_ID, {
      type: 'computer_use_permission_response',
      requestId: 'cu-1',
      response: {
        granted: [],
        denied: [],
        flags: {
          clipboardRead: true,
          clipboardWrite: false,
          systemKeyCombos: false,
        },
        userConsented: true,
      },
    })
    expect(
      useChatStore.getState().sessions[TEST_SESSION_ID]?.pendingComputerUsePermission,
    ).toBeNull()
    expect(
      useChatStore.getState().sessions[TEST_SESSION_ID]?.chatState,
    ).toBe('tool_executing')
  })

  it('routes member-session messages through team mailbox delivery instead of websocket', async () => {
    const memberSessionId = 'team-member:security-reviewer@test-team'
    getMemberBySessionIdMock.mockReturnValue({
      agentId: 'security-reviewer@test-team',
      role: 'security-reviewer',
      status: 'running',
    })

    useChatStore.setState({
      sessions: {
        [memberSessionId]: {
          messages: [],
          chatState: 'idle',
          connectionState: 'connected',
          streamingText: '',
          streamingToolInput: '',
          activeToolUseId: null,
          activeToolName: null,
          activeThinkingId: null,
          pendingPermission: null,
          pendingComputerUsePermission: null,
          tokenUsage: { input_tokens: 0, output_tokens: 0 },
          elapsedSeconds: 0,
          statusVerb: '',
          slashCommands: [],
          agentTaskNotifications: {},
          elapsedTimer: null,
        },
      },
    })

    useChatStore.getState().sendMessage(memberSessionId, 'Check the latest regression')
    await Promise.resolve()

    expect(sendMessageToMemberMock).toHaveBeenCalledWith(
      memberSessionId,
      'Check the latest regression',
    )
    expect(sendMock).not.toHaveBeenCalled()
    const sessionMessages = useChatStore.getState().sessions[memberSessionId]?.messages ?? []

    expect(sessionMessages[sessionMessages.length - 1]).toMatchObject({
      type: 'user_text',
      content: 'Check the latest regression',
      pending: true,
    })
  })

  it('refreshes CLI tasks when switching to an already-connected session', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: {
          messages: [],
          chatState: 'idle',
          connectionState: 'connected',
          streamingText: '',
          streamingToolInput: '',
          activeToolUseId: null,
          activeToolName: null,
          activeThinkingId: null,
          pendingPermission: null,
          pendingComputerUsePermission: null,
          tokenUsage: { input_tokens: 0, output_tokens: 0 },
          elapsedSeconds: 0,
          statusVerb: '',
          slashCommands: [],
          agentTaskNotifications: {},
          elapsedTimer: null,
        },
      },
    })

    useChatStore.getState().connectToSession(TEST_SESSION_ID)

    expect(fetchSessionTasksMock).toHaveBeenCalledWith(TEST_SESSION_ID)
  })

  it('optimistically titles a new placeholder session from the first user message', () => {
    sessionStoreSnapshot.sessions = [{
      id: TEST_SESSION_ID,
      title: 'New Session',
      createdAt: '2026-05-07T00:00:00.000Z',
      modifiedAt: '2026-05-07T00:00:00.000Z',
      messageCount: 0,
      projectPath: '',
      workDir: '/workspace/project',
      workDirExists: true,
    }]

    useChatStore.getState().sendMessage(TEST_SESSION_ID, '开始优化UI')

    expect(updateSessionTitleMock).toHaveBeenCalledWith(TEST_SESSION_ID, '开始优化UI')
    expect(updateTabTitleMock).toHaveBeenCalledWith(TEST_SESSION_ID, '开始优化UI')
    expect(sendMock).toHaveBeenCalledWith(TEST_SESSION_ID, {
      type: 'user_message',
      content: '开始优化UI',
      attachments: undefined,
    })
  })

  it('keeps Expert browser activity ephemeral, validates it, and clears it with the session', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession(),
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'expert_browser_activity',
      data: {
        status: 'awaiting_verification',
        currentTarget: 'baidu.com/s',
        checkedTargets: ['typora.io/pricing', 'obsidian.md/pricing'],
        connectionKind: 'managed',
        updatedAt: '2026-08-07T08:00:00.000Z',
      },
    } as never)

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.expertBrowserActivity).toEqual({
      status: 'awaiting_verification',
      currentTarget: 'baidu.com/s',
      checkedTargets: ['typora.io/pricing', 'obsidian.md/pricing'],
      connectionKind: 'managed',
      updatedAt: '2026-08-07T08:00:00.000Z',
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'expert_browser_activity',
      data: { status: 'unknown', checkedTargets: [] },
    } as never)
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.expertBrowserActivity?.status).toBe('awaiting_verification')

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'system_notification',
      subtype: 'expert_browser_activity_cleared',
    } as never)
    expect(useChatStore.getState().sessions[TEST_SESSION_ID]?.expertBrowserActivity).toBeNull()
  })
  it('clears an automatically recovered Expert verification request when the server acknowledges it', () => {
    useChatStore.setState({
      sessions: {
        [TEST_SESSION_ID]: makeSession({
          chatState: 'permission_pending',
          pendingPermission: {
            requestId: 'expert-verification-auto',
            toolName: 'Playwright',
            input: {
              kind: 'expert-playwright-verification',
              verification: {
                url: 'https://www.google.com/sorry/index',
                engine: 'Google',
              },
              queue: { remaining: 0 },
            },
          },
        }),
      },
    })

    useChatStore.getState().handleServerMessage(TEST_SESSION_ID, {
      type: 'permission_response_ack',
      requestId: 'expert-verification-auto',
      status: 'accepted',
    })

    expect(useChatStore.getState().sessions[TEST_SESSION_ID]).toMatchObject({
      pendingPermission: null,
      permissionResponse: {
        requestId: 'expert-verification-auto',
        status: 'accepted',
      },
      chatState: 'tool_executing',
    })
  })

  it('does not restore loaded global Skill instructions or their Task descendants as chat content', () => {
    const messages: MessageEntry[] = [
      { id: 'request', type: 'user', content: '做一个原型图demo', timestamp: '2026-09-07T06:10:00.000Z' },
      {
        id: 'loaded-skill',
        parentUuid: 'request',
        type: 'user',
        content: 'Base directory for this skill: C:/Users/test/.claude/skills/brainstorming\n\n---\n\n# Brainstorming Ideas Into Designs\n\n<HARD-GATE>\nDo NOT write code before approval.\n</HARD-GATE>',
        timestamp: '2026-09-07T06:10:01.000Z',
      },
      {
        id: 'internal-task',
        parentUuid: 'loaded-skill',
        type: 'assistant',
        content: [{ type: 'tool_use', id: 'task-1', name: 'TaskCreate', input: { subject: '探索当前项目上下文' } }],
        timestamp: '2026-09-07T06:10:02.000Z',
      },
      {
        id: 'internal-prose',
        parentUuid: 'internal-task',
        type: 'assistant',
        content: [{ type: 'text', text: 'I need to explore the current project context.' }],
        timestamp: '2026-09-07T06:10:03.000Z',
      },
      { id: 'follow-up', parentUuid: 'internal-prose', type: 'user', content: '继续生成 HTML', timestamp: '2026-09-07T06:10:04.000Z' },
      {
        id: 'visible-answer',
        parentUuid: 'follow-up',
        type: 'assistant',
        content: [{ type: 'text', text: '我会生成三份 HTML。' }],
        timestamp: '2026-09-07T06:10:05.000Z',
      },
    ]

    const serialized = JSON.stringify(mapHistoryMessagesToUiMessages(messages))
    expect(serialized).not.toContain('Brainstorming Ideas Into Designs')
    expect(serialized).not.toContain('探索当前项目上下文')
    expect(serialized).not.toContain('I need to explore')
    expect(serialized).toContain('做一个原型图demo')
    expect(serialized).toContain('继续生成 HTML')
    expect(serialized).toContain('我会生成三份 HTML。')
  })

})


describe('chatStore concurrent permission queue', () => {
  const id = 'concurrent-questions'
  const request = (suffix: string, toolName = 'AskUserQuestion') => ({
    type: 'permission_request' as const,
    requestId: 'request-' + suffix,
    toolUseId: 'tool-' + suffix,
    toolName,
    input: { questions: [{ question: 'Question ' + suffix, options: [{ label: 'Yes' }, { label: 'No' }] }] },
  })
  const emit = (msg: Parameters<ReturnType<typeof useChatStore.getState>['handleServerMessage']>[1]) =>
    useChatStore.getState().handleServerMessage(id, msg)
  const state = () => useChatStore.getState().sessions[id]!
  const answer = (suffix: string) => useChatStore.getState().respondToPermission(id, 'request-' + suffix, true, {
    updatedInput: { answers: { ['Question ' + suffix]: 'Yes' } },
  })
  const ack = (suffix: string, status: 'accepted' | 'rejected' | 'stale' = 'accepted') =>
    emit({ type: 'permission_response_ack', requestId: 'request-' + suffix, status })

  beforeEach(() => {
    sendMock.mockClear()
    useChatStore.setState({ sessions: { [id]: makeSession() } })
  })

  it('retains both requests and presents the first until it has been answered', () => {
    emit(request('1'))
    emit(request('2'))
    expect(state().pendingPermission?.requestId).toBe('request-1')
    expect(state().pendingPermissions?.map(p => p.requestId)).toEqual(['request-1', 'request-2'])
    expect(state().messages.filter(m => m.type === 'tool_use')).toHaveLength(2)
    answer('1')
    ack('1')
    expect(state().pendingPermission?.requestId).toBe('request-2')
    expect(state().chatState).toBe('permission_pending')
    emit({ type: 'tool_result', toolUseId: 'tool-1', content: 'First answered', isError: false })
    expect(state().pendingPermission?.requestId).toBe('request-2')
    expect(state().chatState).toBe('permission_pending')
    answer('2')
    ack('2')
    expect(state().pendingPermission).toBeNull()
    expect(state().pendingPermissions).toEqual([])
    expect(sendMock.mock.calls.map(([, m]) => m.requestId)).toEqual(['request-1', 'request-2'])
  })

  it('matches an out-of-order answer to its own request, not the currently displayed card', () => {
    emit(request('1'))
    emit(request('2'))
    answer('2')
    expect(state().answeredAskUserQuestions?.['tool-2']?.requestId).toBe('request-2')
    expect(state().answeredAskUserQuestions?.['tool-1']).toBeUndefined()
    ack('2')
    expect(state().pendingPermission?.requestId).toBe('request-1')
    expect(state().chatState).toBe('permission_pending')
    ack('missing', 'stale')
    expect(state().pendingPermission?.requestId).toBe('request-1')
    expect(state().chatState).toBe('permission_pending')
  })

  it('keeps rejected requests answerable and advances only the acknowledged request', () => {
    emit(request('1'))
    emit(request('2'))
    answer('1')
    ack('1', 'rejected')
    expect(state().pendingPermission?.requestId).toBe('request-1')
    expect(state().answeredAskUserQuestions?.['tool-1']).toBeUndefined()
    answer('1')
    ack('1')
    expect(state().pendingPermission?.requestId).toBe('request-2')
    ack('1')
    expect(state().pendingPermission?.requestId).toBe('request-2')
    expect(state().chatState).toBe('permission_pending')
  })

  it('deduplicates reconnect replay and never revives an accepted question', () => {
    emit(request('1'))
    emit(request('2'))
    emit(request('1'))
    emit(request('2'))
    expect(state().pendingPermissions).toHaveLength(2)
    expect(state().messages.filter(m => m.type === 'tool_use')).toHaveLength(2)
    answer('1')
    ack('1')
    emit(request('1'))
    expect(state().pendingPermissions?.map(p => p.requestId)).toEqual(['request-2'])
    emit({ type: 'tool_result', toolUseId: 'tool-2', content: 'Answered in another window', isError: false })
    emit(request('2'))
    expect(state().pendingPermissions).toEqual([])
  })

  it('preserves the next request when a tool result arrives before its acknowledgement', () => {
    emit(request('1'))
    emit(request('2'))
    answer('1')
    emit({ type: 'tool_result', toolUseId: 'tool-1', content: 'Done', isError: false })
    expect(state().pendingPermission?.requestId).toBe('request-2')
    ack('1')
    expect(state().pendingPermission?.requestId).toBe('request-2')
    expect(state().chatState).toBe('permission_pending')
  })

  it('keeps ordinary permissions and question requests in the same non-destructive queue', () => {
    emit(request('bash', 'Bash'))
    emit(request('1'))
    expect(state().pendingPermission?.toolName).toBe('Bash')
    ack('bash')
    expect(state().pendingPermission?.toolName).toBe('AskUserQuestion')
    expect(state().chatState).toBe('permission_pending')
  })

  it('does not let a Computer Use approval erase pending questions or vice versa', () => {
    emit(request('1'))
    emit({ type: 'computer_use_permission_request', requestId: 'computer', request: { reason: 'Test', actions: [] } } as any)
    emit(request('2'))
    expect(state().pendingPermission?.requestId).toBe('request-1')
    expect(state().pendingComputerUsePermission?.requestId).toBe('computer')
    useChatStore.getState().respondToComputerUsePermission(id, 'computer', { userConsented: true } as any)
    expect(state().chatState).toBe('permission_pending')
    expect(state().pendingPermissions).toHaveLength(2)
  })

  it.each(['stop', 'error', 'clear', 'settle'] as const)('clears the entire queue on %s without reviving old requests', (action) => {
    emit(request('1'))
    emit(request('2'))
    if (action === 'stop') useChatStore.getState().stopGeneration(id)
    if (action === 'error') emit({ type: 'error', message: 'Terminated', code: 'CLI_ERROR' })
    if (action === 'clear') emit({ type: 'system_notification', subtype: 'session_cleared' })
    if (action === 'settle') useChatStore.getState().settleSessionIdle(id)
    expect(state().pendingPermission).toBeNull()
    expect(state().pendingPermissions).toEqual([])
  })
  it('keeps the tab waiting when another tool emits status while a question is pending', () => {
    emit(request('1'))
    emit(request('2'))
    emit({ type: 'status', state: 'idle' })
    expect(state().chatState).toBe('permission_pending')
    expect(updateTabStatusMock).toHaveBeenLastCalledWith(id, 'running')
  })

  it('rebuilds pending requests from reconnect replay rather than retaining a remotely answered head', () => {
    emit(request('1'))
    emit(request('2'))
    emit({ type: 'connected', sessionId: id })
    emit(request('2'))
    expect(state().pendingPermissions?.map(p => p.requestId)).toEqual(['request-2'])
    expect(state().pendingPermission?.requestId).toBe('request-2')
  })

  it('keeps queues isolated between sessions and supports legacy single-request state', () => {
    useChatStore.setState({ sessions: {
      [id]: makeSession({ pendingPermission: request('legacy') }),
      other: makeSession(),
    } })
    emit(request('2'))
    expect(state().pendingPermission?.requestId).toBe('request-legacy')
    useChatStore.getState().handleServerMessage('other', request('other'))
    ack('legacy')
    expect(state().pendingPermission?.requestId).toBe('request-2')
    expect(useChatStore.getState().sessions.other!.pendingPermission?.requestId).toBe('request-other')
  })

})

describe('session lifecycle notification regression', () => {
  const sid = 'background-lifecycle'
  const wf = (patch: Record<string, unknown> = {}) => ({
    mode: 'workflow', templateId: 'test', status: 'running', runStatus: 'active',
    activePhaseId: 'plan', activePhaseIndex: 0, phaseCount: 2, pendingConfirmation: false,
    ...patch,
  })
  beforeEach(() => {
    vi.useRealTimers()
    notifyDesktopMock.mockClear()
    sessionStoreSnapshot.sessions = [{ id: sid, title: '修复登录问题', messageCount: 1 } as any]
    useChatStore.setState({ sessions: { [sid]: makeSession({ chatState: 'thinking' }) } })
  })
  const emit = (message: any) => useChatStore.getState().handleServerMessage(sid, message)
  const snapshot = (patch: Record<string, unknown>) => emit({ type: 'system_notification', subtype: 'workflow_state', data: wf(patch) })

  it('notifies once after Expert continuation settles, not for internal rounds or late acknowledgements', () => {
    sessionStoreSnapshot.sessions[0] = { ...sessionStoreSnapshot.sessions[0], expert: { mode: 'expert', status: 'active' } } as any
    for (let round = 0; round < 6; round++) {
      emit({ type: 'status', state: 'thinking' })
      emit({ type: 'text_delta', text: `内部回合 ${round}` })
      emit({ type: 'message_complete', usage: { input_tokens: 0, output_tokens: 0 } })
      emit({ type: 'status', state: 'idle' })
    }
    expect(notifyDesktopMock).not.toHaveBeenCalled()
    const settled = { type: 'system_notification', subtype: 'expert_execution_settled' }
    emit(settled)
    expect(notifyDesktopMock).toHaveBeenCalledTimes(1)
    for (let round = 0; round < 3; round++) {
      emit({ type: 'status', state: 'thinking' })
      emit({ type: 'tool_result', toolUseId: `late-${round}`, result: '子任务已收到' })
      emit({ type: 'message_complete', usage: { input_tokens: 0, output_tokens: 0 } })
      emit(settled)
    }
    expect(notifyDesktopMock).toHaveBeenCalledTimes(1)
    expect(useChatStore.getState().sessions[sid]?.lifecycle?.status).toBe('ended')
    useChatStore.getState().sendMessage(sid, '继续处理下一项')
    emit({ type: 'message_complete', usage: { input_tokens: 0, output_tokens: 0 } })
    emit(settled)
    expect(notifyDesktopMock).toHaveBeenCalledTimes(2)
  })

  it('still notifies Expert questions and a terminal failure, without repeating after internal progress', () => {
    sessionStoreSnapshot.sessions[0] = { ...sessionStoreSnapshot.sessions[0], expert: { mode: 'expert', status: 'active' } } as any
    emit({ type: 'permission_request', requestId: 'expert-question', toolName: 'AskUserQuestion', input: {} })
    emit({ type: 'message_complete', usage: { input_tokens: 0, output_tokens: 0 } })
    expect(notifyDesktopMock).toHaveBeenCalledTimes(1)
    emit({ type: 'permission_response_ack', requestId: 'expert-question', status: 'accepted' })
    emit({ type: 'error', code: 'EXPERT_REPORT_DELIVERY_STALLED', message: '停止无进展的自动重试' })
    emit({ type: 'status', state: 'thinking' })
    emit({ type: 'message_complete', usage: { input_tokens: 0, output_tokens: 0 } })
    emit({ type: 'system_notification', subtype: 'expert_execution_settled' })
    expect(notifyDesktopMock).toHaveBeenCalledTimes(2)
    expect(useChatStore.getState().sessions[sid]?.lifecycle?.endReason).toBe('failed')
  })

  it('notifies an unmounted background question using its session title, once per request', () => {
    const frame = { type: 'permission_request', requestId: 'q1', toolName: 'AskUserQuestion', toolUseId: 'tool-q1', input: { questions: [{ question: '部署到哪里？' }] } }
    emit(frame)
    emit(frame)
    expect(notifyDesktopMock).toHaveBeenCalledTimes(1)
    expect(notifyDesktopMock).toHaveBeenCalledWith(expect.objectContaining({ title: '修复登录问题', body: expect.stringContaining('部署到哪里'), target: { type: 'session', sessionId: sid } }))
    emit({ ...frame, requestId: 'q2', toolUseId: 'tool-q2' })
    expect(notifyDesktopMock).toHaveBeenCalledTimes(2)
    expect(useChatStore.getState().sessions[sid]?.lifecycle?.status).toBe('waiting_for_user')
  })
  it('announces an empty completion and does not repeat on trailing idle', () => {
    emit({ type: 'message_complete', usage: { input_tokens: 0, output_tokens: 0 } })
    emit({ type: 'status', state: 'idle' })
    expect(notifyDesktopMock).toHaveBeenCalledTimes(1)
    expect(notifyDesktopMock).toHaveBeenCalledWith(expect.objectContaining({ title: '修复登录问题', body: expect.stringContaining('执行已结束') }))
    expect(useChatStore.getState().sessions[sid]?.lifecycle?.status).toBe('ended')
  })
  it('announces idle before completion even if text was already flushed', () => {
    emit({ type: 'status', state: 'idle' })
    emit({ type: 'message_complete', usage: { input_tokens: 0, output_tokens: 0 } })
    expect(notifyDesktopMock).toHaveBeenCalledTimes(1)
  })
  it('notifies a background workflow wait and final completion, not intermediate results', () => {
    snapshot({ pendingConfirmation: true, pendingConfirmationId: 'confirm1', status: 'pending-confirmation', runStatus: 'waiting_for_user' })
    emit({ type: 'message_complete', usage: { input_tokens: 0, output_tokens: 0 } })
    expect(notifyDesktopMock).toHaveBeenCalledTimes(1)
    snapshot({ runStatus: 'active', pendingConfirmation: false })
    emit({ type: 'message_complete', usage: { input_tokens: 0, output_tokens: 0 } })
    expect(notifyDesktopMock).toHaveBeenCalledTimes(1)
    snapshot({ status: 'completed', runStatus: 'completed', activePhaseId: null })
    emit({ type: 'message_complete', usage: { input_tokens: 0, output_tokens: 0 } })
    expect(notifyDesktopMock).toHaveBeenCalledTimes(2)
    expect(useChatStore.getState().sessions[sid]?.lifecycle?.status).toBe('ended')
  })
  it('does not confuse error and stop with successful completion', () => {
    emit({ type: 'error', code: 'CLI_ERROR', message: 'boom' })
    emit({ type: 'message_complete', usage: { input_tokens: 0, output_tokens: 0 } })
    expect(notifyDesktopMock).toHaveBeenCalledTimes(1)
    expect(useChatStore.getState().sessions[sid]?.lifecycle?.endReason).toBe('failed')
    useChatStore.setState({ sessions: { [sid]: makeSession({ chatState: 'thinking' }) } })
    notifyDesktopMock.mockClear()
    useChatStore.getState().stopGeneration(sid)
    emit({ type: 'message_complete', usage: { input_tokens: 0, output_tokens: 0 } })
    expect(notifyDesktopMock).toHaveBeenCalledTimes(1)
    expect(useChatStore.getState().sessions[sid]?.lifecycle?.endReason).toBe('stopped')
  })
  it('notifies when background automatic recovery expires, without rendering controls', () => {
    vi.useFakeTimers()
    snapshot({ runStatus: 'blocked', blockedReason: '请检查本地文件', autoRecovery: { expiresAt: new Date(Date.now() + 500).toISOString() } })
    expect(notifyDesktopMock).not.toHaveBeenCalled()
    vi.advanceTimersByTime(500)
    expect(notifyDesktopMock).toHaveBeenCalledTimes(1)
    expect(notifyDesktopMock).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringContaining('请检查本地文件') }))
    expect(useChatStore.getState().sessions[sid]?.lifecycle?.status).toBe('waiting_for_user')
    vi.useRealTimers()
  })
  it('does not prewarm CLI processes for restored background listeners', () => {
    sendMock.mockClear()
    onMessageMock.mockClear()
    useChatStore.getState().connectToSession(sid, { prewarm: false })
    onMessageMock.mock.calls.find(([id]) => id === sid)?.[1]({ type: 'connected', sessionId: sid })
    expect(sendMock).not.toHaveBeenCalledWith(sid, { type: 'prewarm_session' })
  })
  it('uses a fresh completion identity when a closed session is reopened', () => {
    emit({ type: 'message_complete', usage: { input_tokens: 0, output_tokens: 0 } })
    const first = notifyDesktopMock.mock.calls[0]?.[0].dedupeKey
    useChatStore.getState().disconnectSession(sid)
    useChatStore.setState({ sessions: { [sid]: makeSession({ chatState: 'thinking' }) } })
    emit({ type: 'message_complete', usage: { input_tokens: 0, output_tokens: 0 } })
    expect(notifyDesktopMock.mock.calls[1]?.[0].dedupeKey).not.toBe(first)
  })
  it('does not announce historical idle or replay an already announced finish on reconnect', () => {
    useChatStore.setState({ sessions: { [sid]: makeSession({ chatState: 'idle' }) } })
    emit({ type: 'system_notification', subtype: 'session_state', data: { state: 'idle', reconnected: true } })
    expect(notifyDesktopMock).not.toHaveBeenCalled()
    emit({ type: 'status', state: 'thinking' })
    emit({ type: 'status', state: 'idle' })
    emit({ type: 'system_notification', subtype: 'session_state', data: { state: 'idle', reconnected: true } })
    expect(notifyDesktopMock).toHaveBeenCalledTimes(1)
  })
  it('can retry a waiting notification after native delivery was denied', async () => {
    notifyDesktopMock.mockResolvedValueOnce(false).mockResolvedValue(true)
    const frame = { type: 'permission_request', requestId: 'denied-q', toolName: 'AskUserQuestion', toolUseId: 'denied-tool', input: {} }
    emit(frame)
    await Promise.resolve()
    emit(frame)
    expect(notifyDesktopMock).toHaveBeenCalledTimes(2)
  })
  it('retains a real user wait when an incidental result arrives', () => {
    emit({ type: 'permission_request', requestId: 'q3', toolName: 'AskUserQuestion', toolUseId: 'tool-q3', input: {} })
    emit({ type: 'message_complete', usage: { input_tokens: 0, output_tokens: 0 } })
    expect(useChatStore.getState().sessions[sid]?.pendingPermission?.requestId).toBe('q3')
    expect(useChatStore.getState().sessions[sid]?.lifecycle?.status).toBe('waiting_for_user')
    expect(notifyDesktopMock).toHaveBeenCalledTimes(1)
  })
})

describe('observed model request progress', () => {
  it('clears an old thinking indicator while observing a new request, and settles on terminal status', () => {
    useChatStore.setState({ sessions: { 'model-wait': makeSession({ activeThinkingId: 'previous' }) } })
    const handle = useChatStore.getState().handleServerMessage
    handle('model-wait', { type: 'status', state: 'thinking', modelRequest: { phase: 'retrying', observedAt: 100, attempt: 1, maxRetries: 10, retryDelayMs: 500 } })
    expect(useChatStore.getState().sessions['model-wait']?.activeThinkingId).toBeNull()
    expect(useChatStore.getState().sessions['model-wait']?.modelRequest?.attempt).toBe(1)
    handle('model-wait', { type: 'status', state: 'idle' })
    expect(useChatStore.getState().sessions['model-wait']?.modelRequest).toBeNull()
  })
  it('shows preparation for both initial and resumed requests, then clears on real output', () => {
    useChatStore.setState({ sessions: { 'model-wait': makeSession() } })
    const handle = useChatStore.getState().handleServerMessage
    for (const observedAt of [100, 200]) {
      handle('model-wait', { type: 'status', state: 'thinking', modelRequest: { phase: 'preparing', observedAt } })
      expect(useChatStore.getState().sessions['model-wait']?.modelRequest).toEqual({ phase: 'preparing', observedAt })
      handle('model-wait', { type: 'content_start', blockType: 'text' })
      expect(useChatStore.getState().sessions['model-wait']?.modelRequest).toBeNull()
    }
  })
  it('does not reactivate a stopped session from a late request event', () => {
    useChatStore.setState({ sessions: { 'model-wait': makeSession({ localStopNonce: 1, chatState: 'idle' }) } })
    useChatStore.getState().handleServerMessage('model-wait', { type: 'status', state: 'thinking', modelRequest: { phase: 'preparing', observedAt: 100 } })
    expect(useChatStore.getState().sessions['model-wait']?.chatState).toBe('idle')
    expect(useChatStore.getState().sessions['model-wait']?.modelRequest).toBeNull()
  })
  it('keeps an unresolved permission ahead of request progress', () => {
    useChatStore.setState({ sessions: { 'model-wait': makeSession({ pendingPermission: { requestId: 'other', toolName: 'Bash', input: {} } }) } })
    useChatStore.getState().handleServerMessage('model-wait', { type: 'status', state: 'thinking', modelRequest: { phase: 'retrying', observedAt: 100, attempt: 1, maxRetries: 10, retryDelayMs: 500 } })
    expect(useChatStore.getState().sessions['model-wait']?.chatState).toBe('permission_pending')
  })
})
