import { afterEach, beforeEach, expect, test } from 'bun:test'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { computerUseApprovalService } from './computerUseApprovalService.js'
import { handleWebSocket, __resetWebSocketHandlerStateForTests, type WebSocketData } from '../ws/handler.js'
import type { ServerWebSocket } from 'bun'

let configDir: string
let previousConfigDir: string | undefined
beforeEach(async () => {
  previousConfigDir = process.env.CLAUDE_CONFIG_DIR
  configDir = await fs.mkdtemp(path.join(os.tmpdir(), 'native-approval-regression-'))
  process.env.CLAUDE_CONFIG_DIR = configDir
})
afterEach(async () => {
  computerUseApprovalService.cancelSession('native-approval-test')
  __resetWebSocketHandlerStateForTests()
  await fs.rm(configDir, { recursive: true, force: true })
  if (previousConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = previousConfigDir
})

test('pending approval query is session-scoped and read-only until explicit resolution', async () => {
  const ws = { data: { sessionId: 'native-approval-test', connectedAt: Date.now(), channel: 'client' }, send: () => 1, close: () => {} } as unknown as ServerWebSocket<WebSocketData>
  // Register only the UI client; no CLI process or user settings are needed.
  handleWebSocket.open(ws)
  const completion = computerUseApprovalService.requestApproval('native-approval-test', { requestId: 'native-approval' } as any)
  expect(computerUseApprovalService.hasPendingRequest('native-approval-test')).toBe(true)
  expect(computerUseApprovalService.hasPendingRequest('other-session')).toBe(false)
  expect(computerUseApprovalService.hasPendingRequest('native-approval-test')).toBe(true)
  const response = { granted: [], denied: [], flags: { clipboardRead: false, clipboardWrite: false, systemKeyCombos: false } }
  expect(computerUseApprovalService.resolveApproval('native-approval', response)).toBe(true)
  await expect(completion).resolves.toEqual(response)
  expect(computerUseApprovalService.hasPendingRequest('native-approval-test')).toBe(false)
})
