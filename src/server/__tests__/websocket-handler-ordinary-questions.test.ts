import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import type { ServerWebSocket } from 'bun'
import { handleWebSocket, __resetWebSocketHandlerStateForTests, type WebSocketData } from '../ws/handler.js'
import { conversationService } from '../services/conversationService.js'
import { sessionService, type MessageEntry } from '../services/sessionService.js'
import { WorkflowSessionStateService } from '../services/workflowSessionStateService.js'
import { getSessionChatState, setSessionChatState } from '../api/conversations.js'
import { expertRuntimeSessionStore } from '../services/expertRuntimeSessionStore.js'
import { computerUseApprovalService } from '../services/computerUseApprovalService.js'
import { expertHumanVerificationService } from '../services/expertHumanVerificationService.js'

const question = { question: 'Choose the conclusion?', header: 'Conclusion', options: [{ label: 'Complete', description: 'Materials checked' }, { label: 'Missing', description: 'Needs materials' }] }
const input = { questions: [question] }
const transcript: MessageEntry[] = [
  { id: 'assistant-1', type: 'tool_use', timestamp: '2026-12-07', content: [{ type: 'tool_use', id: 'original-tool', name: 'AskUserQuestion', input }] },
  { id: 'answer-1', type: 'tool_result', timestamp: '2026-12-07', content: [{ type: 'tool_result', tool_use_id: 'original-tool', content: 'User has answered your questions: "Choose the conclusion?"="Complete". You can now continue with the user\'s answers in mind.' }] },
]
let configDir: string
let previousConfigDir: string | undefined
beforeEach(async () => {
  previousConfigDir = process.env.CLAUDE_CONFIG_DIR
  configDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ordinary-question-regression-'))
  process.env.CLAUDE_CONFIG_DIR = configDir
})

async function fixture(messages = transcript) {
  const sessionId = `ordinary-replay-${crypto.randomUUID()}`
  const sent: any[] = []
  const ws = { data: { sessionId, connectedAt: Date.now(), channel: 'client', sdkToken: null, serverPort: 0, serverHost: '127.0.0.1' }, send: (payload: string) => { sent.push(JSON.parse(payload)); return 1 }, close: mock(() => {}) } as unknown as ServerWebSocket<WebSocketData>
  let output: (message: any) => void = () => { throw new Error('Missing CLI listener') }
  spyOn(conversationService, 'hasSession').mockReturnValue(true)
  spyOn(conversationService, 'onOutput').mockImplementation((_id, callback) => { output = callback })
  spyOn(conversationService, 'removeOutputCallback').mockImplementation(() => {})
  spyOn(conversationService, 'getPendingPermissionRequests').mockReturnValue([])
  spyOn(sessionService, 'getSession').mockResolvedValue(null)
  spyOn(expertRuntimeSessionStore, 'get').mockResolvedValue(undefined)
  spyOn(sessionService, 'getSessionRuntimeMessages').mockResolvedValue(messages)
  spyOn(WorkflowSessionStateService.prototype, 'readState').mockResolvedValue({ exists: false, state: null } as any)
  const respond = spyOn(conversationService, 'respondToPermission').mockReturnValue(true)
  handleWebSocket.open(ws)
  const issue = (questionInput: any = input, requestId = 'repeated-request', toolUseId = 'repeated-tool') => output({ type: 'control_request', request_id: requestId, request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', tool_use_id: toolUseId, input: questionInput } })
  return { sessionId, ws, sent, respond, issue }
}

async function settle() {
  for (let index = 0; index < 15; index++) await new Promise(resolve => setTimeout(resolve, 0))
}

afterEach(async () => {
  __resetWebSocketHandlerStateForTests()
  mock.restore()
  if (previousConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = previousConfigDir
  await fs.rm(configDir, { recursive: true, force: true })
})

test('ordinary duplicate question reuses a successful persisted answer instead of another card', async () => {
  const f = await fixture()
  f.issue()
  await settle()
  expect(f.respond).toHaveBeenCalledWith(f.sessionId, 'repeated-request', true, undefined, { ...input, answers: { 'Choose the conclusion?': 'Complete' } })
  expect(f.sent.some(message => message.type === 'permission_request')).toBe(false)
})

test('persisted invalid reask can be corrected and answered without changing the saved decision', async () => {
  const history = structuredClone(transcript)
  const f = await fixture(history)
  const invalid = { questions: [{ ...question, reask: { issueId: 'functions.AskUserQuestion:0', reason: 'User explicitly changed their mind' } }] }
  history.push({ id: 'bad', type: 'tool_use', timestamp: '2026-12-08', content: [{ type: 'tool_use', id: 'bad-tool', name: 'AskUserQuestion', input: invalid }] })
  f.respond.mockImplementation((_session, requestId, allowed, _rule, _updated, denial) => {
    if (requestId === 'bad-request' && !allowed) history.push({ id: 'bad-result', type: 'tool_result', timestamp: '2026-12-08',
      content: [{ type: 'tool_result', tool_use_id: 'bad-tool', is_error: true, content: denial! }] })
    return true
  })
  f.issue(invalid, 'bad-request', 'bad-tool')
  await settle()
  const rejected = f.respond.mock.calls.find(args => args[1] === 'bad-request')
  expect(rejected?.[2]).toBe(false)
  expect(JSON.parse(rejected![5]!)).toMatchObject({ rejectedToolUseId: 'bad-tool', previousAnsweredToolUseId: 'original-tool' })
  const corrected = { questions: [{ ...question, reask: { issueId: 'original-tool', reason: 'User explicitly changed their mind' } }] }
  f.issue(corrected, 'corrected-request', 'corrected-tool')
  await settle()
  expect(f.sent).toContainEqual(expect.objectContaining({ type: 'permission_request', requestId: 'corrected-request' }))
  expect(f.respond.mock.calls.some(args => args[1] === 'corrected-request')).toBe(false)
  spyOn(conversationService, 'getPendingPermissionRequests').mockReturnValue([{ requestId: 'corrected-request', toolName: 'AskUserQuestion', input: corrected }])
  f.respond.mockImplementation((_session, requestId, allowed, _rule, updated) => {
    if (requestId === 'corrected-request' && allowed) {
      expect(updated).toMatchObject({ ...corrected, answers: { 'Choose the conclusion?': 'Missing' } })
      history.push(
        { id: 'corrected', type: 'tool_use', timestamp: '2026-12-08', content: [{ type: 'tool_use', id: 'corrected-tool', name: 'AskUserQuestion', input: corrected }] },
        { id: 'corrected-result', type: 'tool_result', timestamp: '2026-12-08', content: [{ type: 'tool_result', tool_use_id: 'corrected-tool', content: 'User has answered your questions: "Choose the conclusion?"="Missing". You can now continue with the user\'s answers in mind.' }] },
      )
    }
    return true
  })
  handleWebSocket.message(f.ws, JSON.stringify({ type: 'permission_response', requestId: 'corrected-request', allowed: true, updatedInput: { answers: { 'Choose the conclusion?': 'Missing' } } }))
  await settle()
  expect(f.sent).toContainEqual(expect.objectContaining({ type: 'permission_response_ack', requestId: 'corrected-request', status: 'accepted' }))
  spyOn(conversationService, 'getPendingPermissionRequests').mockReturnValue([])
  f.respond.mockClear()
  f.issue(input, 'after-correction', 'after-correction-tool')
  await settle()
  expect(f.respond).toHaveBeenCalledWith(f.sessionId, 'after-correction', true, undefined, { ...input, answers: { 'Choose the conclusion?': 'Missing' } })
  expect((transcript[1]!.content as any[])[0].content).toContain('"Complete"')
})

test('ordinary answers-only response restores the original question input before CLI delivery', async () => {
  const f = await fixture([])
  spyOn(conversationService, 'getPendingPermissionRequests').mockReturnValue([{ requestId: 'answer-request', toolName: 'AskUserQuestion', input }])
  handleWebSocket.message(f.ws, JSON.stringify({ type: 'permission_response', requestId: 'answer-request', allowed: true, updatedInput: { answers: { 'Choose the conclusion?': 'Complete' } } }))
  await settle()
  expect(f.respond).toHaveBeenCalledWith(f.sessionId, 'answer-request', true, undefined, { ...input, answers: { 'Choose the conclusion?': 'Complete' } })
})

test('a delivered answer clears stale permission_pending without claiming provider progress', async () => {
  const f = await fixture([])
  let pending = [{ requestId: 'answer-request', toolName: 'AskUserQuestion', input }]
  spyOn(conversationService, 'getPendingPermissionRequests').mockImplementation(() => pending)
  f.respond.mockImplementation(() => { pending = []; return true })
  setSessionChatState(f.sessionId, 'permission_pending')
  handleWebSocket.message(f.ws, JSON.stringify({ type: 'permission_response', requestId: 'answer-request', allowed: true, updatedInput: { answers: { 'Choose the conclusion?': 'Complete' } } }))
  await settle()
  expect(getSessionChatState(f.sessionId)).toBe('thinking')
  expect(f.sent).toContainEqual(expect.objectContaining({ type: 'status', state: 'thinking' }))
})

test.each(['other-permission', 'computer-use', 'verification', 'paused', 'confirmation', 'stale-active-confirmation', 'stale-active-completed', 'offline', 'read-failure', 'failed-delivery'] as const)('answer preserves the %s execution boundary', async boundary => {
  const f = await fixture([])
  let pending: any[] = [{ requestId: 'answer-request', toolName: 'AskUserQuestion', input }]
  spyOn(conversationService, 'getPendingPermissionRequests').mockImplementation(() => pending)
  f.respond.mockImplementation(() => {
    pending = boundary === 'other-permission' ? [{ requestId: 'other', toolName: 'Write', input: {} }] : []
    return boundary !== 'failed-delivery'
  })
  if (boundary === 'computer-use') spyOn(computerUseApprovalService, 'hasPendingRequest').mockReturnValue(true)
  if (boundary === 'verification') spyOn(expertHumanVerificationService, 'getPendingRequest').mockReturnValue({ requestId: 'verification' } as any)
  if (boundary === 'offline') spyOn(conversationService, 'hasSession').mockReturnValue(false)
  // The answer path only needs absence of a workflow; the status transition is
  // separately tested against persisted controls after answer delivery.
  if (boundary === 'paused' || boundary === 'confirmation' || boundary === 'read-failure' || boundary.startsWith('stale-active')) f.respond.mockImplementation(() => {
    pending = []
    if (boundary === 'read-failure') spyOn(WorkflowSessionStateService.prototype, 'readState').mockRejectedValue(new Error('disk unavailable'))
    else spyOn(WorkflowSessionStateService.prototype, 'readState').mockResolvedValue({ exists: true, state: { mode: 'workflow', phases: [],
      runStatus: boundary.startsWith('stale-active') ? 'active' : boundary === 'paused' ? 'paused' : 'waiting_for_confirmation',
      pendingConfirmation: boundary === 'stale-active-confirmation' ? { confirmationId: 'real-confirmation' } : undefined,
      workflowStatus: boundary === 'stale-active-completed' ? 'completed' : 'running',
    } } as any)
    return true
  })
  setSessionChatState(f.sessionId, 'permission_pending')
  handleWebSocket.message(f.ws, JSON.stringify({ type: 'permission_response', requestId: 'answer-request', allowed: true, updatedInput: { answers: { 'Choose the conclusion?': 'Complete' } } }))
  await settle()
  expect(f.sent.some(message => message.type === 'status' && message.state === 'thinking')).toBe(false)
  expect(getSessionChatState(f.sessionId)).not.toBe('thinking')
})

test('unanswered ordinary duplicate retains the existing card', async () => {
  const f = await fixture([])
  spyOn(conversationService, 'getPendingPermissionRequests').mockReturnValue([{ requestId: 'original-request', toolUseId: 'original-tool', toolName: 'AskUserQuestion', input }])
  f.issue()
  await settle()
  expect(f.respond.mock.calls[0]?.slice(0, 3)).toEqual([f.sessionId, 'repeated-request', false])
  expect(JSON.parse(f.respond.mock.calls[0]![5]!)).toMatchObject({ type: 'host-coalesced-ask-user-question', duplicateToolUseId: 'repeated-tool', originalToolUseId: 'original-tool' })
  expect(f.sent.filter(message => message.type === 'permission_request').map(message => message.requestId)).toEqual(['original-request'])
})

test.each(['false', 'throw'] as const)('failed host-coalescing delivery reports recovery and preserves the original pending question: %s', async failure => {
  const f = await fixture([])
  let pending = [
    { requestId: 'original-request', toolUseId: 'original-tool', toolName: 'AskUserQuestion', input },
    { requestId: 'repeated-request', toolUseId: 'repeated-tool', toolName: 'AskUserQuestion', input },
  ]
  spyOn(conversationService, 'getPendingPermissionRequests').mockImplementation(() => pending)
  f.respond.mockImplementation((_session, requestId) => {
    // Match the real transport: it removes only the responding duplicate,
    // before SDK delivery. The original request remains independently pending.
    pending = pending.filter(request => request.requestId !== requestId)
    if (failure === 'throw') throw new Error('SDK socket disconnected')
    return false
  })
  f.issue()
  await settle()
  expect(f.sent).toContainEqual(expect.objectContaining({ type: 'error', code: 'QUESTION_COALESCING_DELIVERY_FAILED', retryable: true }))
  expect(f.sent.some(message => message.type === 'permission_request' || message.type === 'permission_response_ack')).toBe(false)
  expect(f.respond).toHaveBeenCalledTimes(1)
  expect(pending.map(request => request.requestId)).toEqual(['original-request'])
})

test('host-coalesced pending duplicate cannot hide the original saved answer from a later request', async () => {
  const history: MessageEntry[] = []
  const f = await fixture(history)
  let pending: any[] = [{ requestId: 'original-request', toolUseId: 'original-tool', toolName: 'AskUserQuestion', input }]
  const call = (id: string): MessageEntry => ({ id, timestamp: '2026-12-07', type: 'tool_use', content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input }] })
  const output = path.join(configDir, 'coalesced-decision.txt')
  let written: Promise<void> = Promise.resolve()
  spyOn(conversationService, 'getPendingPermissionRequests').mockImplementation(() => pending)
  f.respond.mockImplementation((_session, requestId, allowed, _rule, updated, denial) => {
    if (!allowed) history.push({ id: 'host-denial', timestamp: '2026-12-07', type: 'tool_result', content: [{ type: 'tool_result', tool_use_id: 'duplicate-tool', is_error: true, content: denial }] })
    else if (requestId === 'original-request') history.push(transcript[1]!)
    else if (requestId === 'third-request') written = fs.writeFile(output, String((updated?.answers as Record<string, string>)?.['Choose the conclusion?']))
    pending = pending.filter(request => request.requestId !== requestId)
    return true
  })
  history.push(call('original-tool'))
  f.issue(input, 'original-request', 'original-tool')
  await settle()
  history.push(call('duplicate-tool'))
  pending.push({ requestId: 'duplicate-request', toolUseId: 'duplicate-tool', toolName: 'AskUserQuestion', input })
  f.issue(input, 'duplicate-request', 'duplicate-tool')
  await settle()
  expect(f.respond.mock.calls.find(args => args[1] === 'duplicate-request')?.[2]).toBe(false)
  handleWebSocket.message(f.ws, JSON.stringify({ type: 'permission_response', requestId: 'original-request', allowed: true, updatedInput: { answers: { 'Choose the conclusion?': 'Complete' } } }))
  await settle()
  const previousCards = f.sent.filter(message => message.type === 'permission_request').length
  history.push(call('third-tool'))
  f.issue(input, 'third-request', 'third-tool')
  await settle()
  await written
  expect(f.respond.mock.calls.find(args => args[1] === 'third-request')?.[4]).toMatchObject({ answers: { 'Choose the conclusion?': 'Complete' } })
  expect(f.sent.filter(message => message.type === 'permission_request')).toHaveLength(previousCards)
  expect(await fs.readFile(output, 'utf8')).toBe('Complete')
})

test('unreadable ordinary history leaves the question visible and never invents approval', async () => {
  const f = await fixture()
  spyOn(sessionService, 'getSessionRuntimeMessages').mockRejectedValue(new Error('history read failed'))
  f.issue()
  await settle()
  expect(f.respond).not.toHaveBeenCalled()
  expect(f.sent).toContainEqual(expect.objectContaining({ type: 'permission_request', requestId: 'repeated-request' }))
})

test('failed replay delivery exposes a recoverable error without a successful answer receipt', async () => {
  const f = await fixture()
  f.respond.mockReturnValue(false)
  f.issue()
  await settle()
  expect(f.sent).toContainEqual(expect.objectContaining({ type: 'error', code: 'QUESTION_REPLAY_DELIVERY_FAILED' }))
  expect(f.sent.some(message => message.type === 'permission_response_ack' && message.status === 'accepted')).toBe(false)
})

test('an unreadable workflow binding is not treated as an ordinary saved approval', async () => {
  const f = await fixture()
  spyOn(WorkflowSessionStateService.prototype, 'readState').mockResolvedValue({ exists: true, state: null } as any)
  f.issue()
  await settle()
  expect(f.respond).not.toHaveBeenCalled()
  expect(f.sent).toContainEqual(expect.objectContaining({ type: 'permission_request', requestId: 'repeated-request' }))
})

test('a late answer cannot resume an explicitly stopped session', async () => {
  const f = await fixture([])
  let pending = [{ requestId: 'answer-request', toolName: 'AskUserQuestion', input }]
  spyOn(conversationService, 'getPendingPermissionRequests').mockImplementation(() => pending)
  spyOn(conversationService, 'stopSession').mockImplementation(() => {})
  f.respond.mockImplementation(() => { pending = []; return true })
  handleWebSocket.message(f.ws, JSON.stringify({ type: 'stop_generation' }))
  await settle()
  setSessionChatState(f.sessionId, 'permission_pending')
  handleWebSocket.message(f.ws, JSON.stringify({ type: 'permission_response', requestId: 'answer-request', allowed: true, updatedInput: { answers: { 'Choose the conclusion?': 'Complete' } } }))
  await settle()
  expect(f.sent.some(message => message.type === 'status' && message.state === 'thinking')).toBe(false)
  expect(getSessionChatState(f.sessionId)).not.toBe('thinking')
})

test('ordinary decisions never auto-answer an active expert contract', async () => {
  const f = await fixture()
  spyOn(expertRuntimeSessionStore, 'get').mockResolvedValue({ mode: 'expert', status: 'active' } as any)
  f.issue()
  await settle()
  expect(f.respond).not.toHaveBeenCalled()
  expect(f.sent).toContainEqual(expect.objectContaining({ type: 'permission_request', requestId: 'repeated-request' }))
})

test('ordinary reask validation rejects an unbound reset but permits a user-requested new round', async () => {
  const f = await fixture()
  f.issue({ questions: [{ ...question, reask: { issueId: 'unrelated', reason: 'Changed' } }] })
  await settle()
  expect(f.sent).toContainEqual(expect.objectContaining({ type: 'error', code: 'QUESTION_REASK_INVALID' }))
  f.respond.mockClear()
  f.issue({ questions: [{ ...question, reask: { issueId: 'original-tool', reason: 'The user explicitly changed the conclusion' } }] })
  await settle()
  expect(f.respond).not.toHaveBeenCalled()
  expect(f.sent).toContainEqual(expect.objectContaining({ type: 'permission_request', requestId: 'repeated-request' }))
})

test('answered question survives reconnect, replays to CLI, and allows the requested file write', async () => {
  const history: MessageEntry[] = []
  const f = await fixture(history)
  let pending: any[] = [{ requestId: 'repeated-request', toolName: 'AskUserQuestion', input, toolUseId: 'repeated-tool' }]
  spyOn(conversationService, 'getPendingPermissionRequests').mockImplementation(() => pending)
  f.issue()
  await settle()
  expect(f.sent).toContainEqual(expect.objectContaining({ type: 'permission_request', requestId: 'repeated-request' }))
  f.respond.mockImplementation((_session, _request, allowed, _rule, updated) => {
    if (allowed) {
      expect(updated).toMatchObject({ ...input, answers: { 'Choose the conclusion?': 'Complete' } })
      history.push(...transcript)
      pending = []
    }
    return true
  })
  handleWebSocket.message(f.ws, JSON.stringify({ type: 'permission_response', requestId: 'repeated-request', allowed: true, updatedInput: { answers: { 'Choose the conclusion?': 'Complete' } } }))
  await settle()
  expect(f.sent).toContainEqual(expect.objectContaining({ type: 'permission_response_ack', status: 'accepted' }))
  handleWebSocket.close(f.ws, 1006, 'network interruption')
  handleWebSocket.open(f.ws)
  const output = path.join(configDir, 'confirmed-decision.txt')
  let written: Promise<void> = Promise.resolve()
  f.respond.mockImplementation((_session, _request, allowed, _rule, updated) => {
    if (allowed) written = fs.writeFile(output, String((updated?.answers as Record<string, string>)?.['Choose the conclusion?']))
    return true
  })
  const previousCards = f.sent.filter(message => message.type === 'permission_request').length
  f.issue()
  await settle()
  await written
  expect(await fs.readFile(output, 'utf8')).toBe('Complete')
  expect(f.sent.filter(message => message.type === 'permission_request')).toHaveLength(previousCards)
})
