import { expect, spyOn, test } from 'bun:test'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { SessionService } from './sessionService.js'
import { AgentRunLedgerService } from './agentRunLedgerService.js'

const stamp = '2026-12-05T13:00:00.000Z'
const use = (id: string, name: string, input: object = {}) => ({ timestamp: stamp, message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } })
const result = (id: string, content: unknown) => ({ timestamp: stamp, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } })
const output = (status: string, taskId = 'agent-old') => `<retrieval_status>success</retrieval_status>\n<task_id>${taskId}</task_id>\n<task_type>local_agent</task_type>\n<status>${status}</status>\n<output>{"checked":true}</output>`
const launch = [use('launch', 'Agent', { description: '只读验收' }), result('launch', [{ type: 'text', text: 'Async agent launched successfully.\nagentId: agent-old\noutput_file: /tmp/agent.output' }])]

test('retains explicit public replies and tool exchanges after a background notice while hiding legacy acknowledgments', async () => {
  const entry = (uuid: string, role: 'user' | 'assistant', content: unknown, messageKind?: string) => ({
    uuid, type: role, timestamp: stamp, messageKind, message: { role, content },
  })
  await withTranscript([
    entry('notice', 'user', '<task-notification><task-id>agent-old</task-id><status>completed</status></task-notification>', 'internal_notification'),
    entry('legacy-ack', 'assistant', 'LEGACY_INTERNAL_ACK'),
    entry('public-tool', 'assistant', [{ type: 'tool_use', id: 'verify', name: 'Read', input: { file_path: '/tmp/report.md' } }], 'tool_exchange'),
    entry('public-result', 'user', [{ type: 'tool_result', tool_use_id: 'verify', content: 'checked report' }], 'tool_exchange'),
    entry('public-summary', 'assistant', 'PUBLIC_BACKGROUND_SUMMARY', 'assistant_response'),
    entry('legacy-tail', 'assistant', 'LEGACY_INTERNAL_TAIL'),
    entry('human', 'user', 'Continue', 'user_input'),
    entry('legacy-human-reply', 'assistant', 'LEGACY_HUMAN_REPLY'),
  ], async service => {
    const messages = await service.getSessionMessages('old-session')
    const serialized = JSON.stringify(messages)
    expect(serialized).toContain('PUBLIC_BACKGROUND_SUMMARY')
    expect(serialized).toContain('checked report')
    expect(serialized).toContain('public-tool')
    expect(serialized).toContain('LEGACY_HUMAN_REPLY')
    expect(serialized).not.toContain('LEGACY_INTERNAL_ACK')
    expect(serialized).not.toContain('LEGACY_INTERNAL_TAIL')
    expect(serialized).not.toContain('<task-notification>')
    const { handleSessionsApi } = await import('../api/sessions.js')
    const url = new URL('http://localhost/api/sessions/old-session/messages')
    const response = await handleSessionsApi(new Request(url), url, ['api', 'sessions', 'old-session', 'messages'])
    expect(response.status).toBe(200)
    expect(JSON.stringify(await response.json())).toContain('PUBLIC_BACKGROUND_SUMMARY')
  })
})

async function withTranscript(entries: unknown[], check: (service: SessionService) => Promise<void>) {
  const previous = process.env.CLAUDE_CONFIG_DIR
  const root = await mkdtemp(path.join(os.tmpdir(), 'task-notification-history-'))
  process.env.CLAUDE_CONFIG_DIR = root
  try {
    const dir = path.join(root, 'projects', 'fixture')
    await mkdir(dir, { recursive: true })
    const filename = path.join(dir, 'old-session.jsonl')
    const original = entries.map(entry => JSON.stringify(entry)).join('\n') + '\n'
    await writeFile(filename, original)
    await check(new SessionService())
    expect(await readFile(filename, 'utf8')).toBe(original)
  } finally {
    if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = previous
    expect(path.dirname(path.resolve(root))).toBe(path.resolve(os.tmpdir()))
    await rm(root, { recursive: true, force: true })
  }
}

test.each(['completed', 'failed', 'stopped'])('restores a consumed background Agent %s receipt from the old transcript', async status => {
  await withTranscript([...launch, use('poll', 'TaskOutput', { task_id: 'agent-old' }), result('poll', output(status))], async service => {
    expect(await service.getSessionTaskNotifications('old-session', { includeConsumedResults: true })).toEqual([expect.objectContaining({ taskId: 'agent-old', toolUseId: 'launch', status, result: '{"checked":true}' })])
  })
})

test('a later running poll supersedes inferred completion without inventing a terminal notification', async () => {
  await withTranscript([...launch, use('poll', 'TaskOutput'), result('poll', output('completed')), use('resume-poll', 'TaskOutput'), result('resume-poll', output('running'))], async service => {
    expect(await service.getSessionTaskNotifications('old-session', { includeConsumedResults: true })).toEqual([])
  })
})

test('does not infer Agent completion from unrelated, unknown or malformed tool results', async () => {
  await withTranscript([...launch, use('read', 'Read'), result('read', output('completed')), use('poll', 'TaskOutput'), result('poll', output('completed', 'unknown')), result('poll', '<status>completed</status>')], async service => {
    expect(await service.getSessionTaskNotifications('old-session', { includeConsumedResults: true })).toEqual([])
  })
})

test('preserves authoritative legacy XML notifications without adding a second inferred notification', async () => {
  await withTranscript([...launch, use('poll', 'TaskOutput'), result('poll', output('completed')), { timestamp: stamp, message: { role: 'user', content: '<task-notification><task-id>agent-old</task-id><tool-use-id>launch</tool-use-id><status>failed</status><summary>审查未通过</summary></task-notification>' } }], async service => {
    expect(await service.getSessionTaskNotifications('old-session', { includeConsumedResults: true })).toEqual([expect.objectContaining({ status: 'failed', summary: '审查未通过' })])
  })
})

test('a later consumed result restores completion after an explicitly failed agent was resumed', async () => {
  await withTranscript([...launch,
    { timestamp: stamp, message: { role: 'user', content: '<task-notification><task-id>agent-old</task-id><tool-use-id>launch</tool-use-id><status>failed</status></task-notification>' } },
    use('poll', 'TaskOutput'), { ...result('poll', output('completed')), timestamp: '2026-12-05T13:01:00.000Z' }], async service => {
    expect((await service.getSessionTaskNotifications('old-session', { includeConsumedResults: true })).map(notification => notification.status)).toEqual(['failed', 'completed'])
  })
})

test('consumed result restoration is opt-in for UI reads and does not change runtime notification consumers', async () => {
  await withTranscript([...launch, use('poll', 'TaskOutput'), result('poll', output('completed'))], async service => {
    expect(await service.getSessionTaskNotifications('old-session')).toEqual([])
    const { handleSessionsApi } = await import('../api/sessions.js')
    const url = new URL('http://localhost/api/sessions/old-session/messages')
    const response = await handleSessionsApi(new Request(url), url, ['api', 'sessions', 'old-session', 'messages'])
    expect(response.status).toBe(200)
    expect((await response.json()).taskNotifications).toEqual([expect.objectContaining({ toolUseId: 'launch', status: 'completed' })])
  })
})

test.each(['failed', 'completed'] as const)('restores explicit lifecycle %s after the last TaskOutput was still running', async status => {
  await withTranscript([...launch, use('poll', 'TaskOutput'), result('poll', output('running'))], async service => {
    const ledger = new AgentRunLedgerService({ now: () => new Date('2026-12-05T13:01:00.000Z') })
    await ledger.appendEvent({ sessionId: 'old-session', runId: 'agent-old', eventType: 'status_changed',
      toolUseId: `attempt:terminal-${status === 'completed' ? 'succeeded' : 'failed'}`, status })
    const ledgerPath = ledger.getRunPath('old-session', 'agent-old')
    const ledgerBefore = await readFile(ledgerPath, 'utf8')
    expect(await service.getSessionTaskNotifications('old-session')).toEqual([])
    expect(await service.getSessionTaskNotifications('old-session', { includeConsumedResults: true })).toEqual([
      expect.objectContaining({ taskId: 'agent-old', toolUseId: 'launch', status, timestamp: '2026-12-05T13:01:00.000Z' }),
    ])
    expect(await readFile(ledgerPath, 'utf8')).toBe(ledgerBefore)
  })
})

test.each(['tool-error', 'generic-completion', 'resumed', 'generic-resume', 'newer-poll', 'undated-poll', 'unknown-agent'] as const)('does not manufacture lifecycle completion for %s', async scenario => {
  const poll = scenario === 'newer-poll' || scenario === 'undated-poll'
    ? [use('poll', 'TaskOutput'), { ...result('poll', output('running')), timestamp: scenario === 'newer-poll' ? '2026-12-05T13:02:00.000Z' : undefined }]
    : []
  await withTranscript([...launch, ...poll], async service => {
    const ledger = new AgentRunLedgerService({ now: () => new Date('2026-12-05T13:01:00.000Z') })
    const common = { sessionId: 'old-session', runId: scenario === 'unknown-agent' ? 'another-agent' : 'agent-old' }
    if (scenario === 'tool-error') await ledger.appendEvent({ ...common, eventType: 'tool_failed', toolUseId: 'optional-tool', status: 'failed' })
    else if (scenario === 'generic-completion') await ledger.appendEvent({ ...common, eventType: 'status_changed', toolUseId: 'generic-query-complete', status: 'completed' })
    else await ledger.appendEvent({ ...common, eventType: 'status_changed', toolUseId: 'attempt:terminal-succeeded', status: 'completed' })
    if (scenario === 'resumed') await ledger.appendEvent({ ...common, eventType: 'status_changed', toolUseId: 'next-attempt:running', status: 'running' })
    if (scenario === 'generic-resume') await ledger.appendEvent({ ...common, eventType: 'status_changed', toolUseId: 'generic-query-start', status: 'running' })
    expect(await service.getSessionTaskNotifications('old-session', { includeConsumedResults: true })).toEqual([])
  })
})

test('restores an accepted typed workflow receipt without relying on generic model completion', async () => {
  await withTranscript(launch, async service => {
    const ledger = new AgentRunLedgerService({ now: () => new Date('2026-12-05T13:01:00.000Z') })
    await ledger.appendEvent({ sessionId: 'old-session', runId: 'agent-old', eventType: 'status_changed', toolUseId: 'launch:workflow-task-succeeded', status: 'completed' })
    expect(await service.getSessionTaskNotifications('old-session', { includeConsumedResults: true })).toEqual([
      expect.objectContaining({ taskId: 'agent-old', toolUseId: 'launch', status: 'completed' }),
    ])
  })
})

test('reads unresolved Agent ledgers with bounded concurrency and tolerates an unavailable ledger', async () => {
  const entries = Array.from({ length: 20 }, (_, i) => [use(`launch-${i}`, 'Agent'), result(`launch-${i}`, `Async agent launched successfully.\nagentId: agent-${i}`)]).flat()
  await withTranscript(entries, async service => {
    let active = 0, peak = 0
    const read = spyOn(AgentRunLedgerService.prototype, 'getRun').mockImplementation(async () => {
      active++; peak = Math.max(peak, active)
      await new Promise(resolve => setTimeout(resolve, 5))
      active--
      throw new Error('fixture unavailable ledger')
    })
    try {
      expect(await service.getSessionTaskNotifications('old-session', { includeConsumedResults: true })).toEqual([])
      expect(read).toHaveBeenCalledTimes(20)
      expect(peak).toBeGreaterThan(1)
      expect(peak).toBeLessThanOrEqual(8)
    } finally { read.mockRestore() }
  })
})

test.each(['missing-events', 'null-event', 'bad-id', 'bad-time'] as const)('preserves an incomplete old %s ledger without breaking history loading', async scenario => {
  await withTranscript(launch, async service => {
    const ledger = new AgentRunLedgerService()
    await ledger.appendEvent({ sessionId: 'old-session', runId: 'agent-old', eventType: 'status_changed', toolUseId: 'attempt:terminal-failed', status: 'failed' })
    const filename = ledger.getRunPath('old-session', 'agent-old')
    const stored = JSON.parse(await readFile(filename, 'utf8'))
    if (scenario === 'missing-events') delete stored.events
    else if (scenario === 'null-event') stored.events = [null]
    else if (scenario === 'bad-id') stored.events.at(-1).toolUseId = { toString: 1 }
    else stored.events.at(-1).recordedAt = { toString: 1 }
    const before = JSON.stringify(stored)
    await writeFile(filename, before)
    expect(await service.getSessionTaskNotifications('old-session', { includeConsumedResults: true })).toEqual([])
    expect(await readFile(filename, 'utf8')).toBe(before)
  })
})
