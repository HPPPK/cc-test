import { afterEach, expect, test } from 'bun:test'
import { closePlaywrightBrowserSession, resolvePlaywrightNodeBridge, runPlaywrightWithNodeBridge, shutdownPlaywrightNodeBridgeForTests } from './nodeBridge.js'

let sessionKey: string | undefined
afterEach(async () => {
  try { if (sessionKey) await closePlaywrightBrowserSession(sessionKey) }
  finally { sessionKey = undefined; await shutdownPlaywrightNodeBridgeForTests() }
})
const executablePath = process.env.PLAYWRIGHT_DIAGNOSTIC_FIXTURE_EXECUTABLE

for (const driver of ['patchright', 'playwright'] as const) {
  test.skipIf(!executablePath)(`real managed Node ${driver} captures a routed offline sorry fixture and keeps the human pause`, async () => {
    // Match the actual desktop transport: Bun controls the Node runner, not
    // Chromium's remote-debugging pipe directly. No provider or user config is used.
    const env = { ...process.env, CC_JIANGXIA_BROWSER_DRIVER: driver }
    expect(resolvePlaywrightNodeBridge(env)).not.toBeNull()
    sessionKey = 'offline-fixture-' + driver
    // All requests are fulfilled/aborted locally. No CAPTCHA or external server is contacted.
    const request: any = {
      executablePath, visible: false, slowMoMs: 0, pageTimeoutMs: 3_000, networkIdleTimeoutMs: 50, maxLinks: 10,
      preserveHumanVerificationPage: true, verificationOwnerId: 'offline-fixture',
      actions: [{ type: 'script', script: `
        await context.route('**/*', async route => {
          if (route.request().url().includes('/captcha/')) return route.abort('blockedbyclient')
          return route.fulfill({ status: 429, contentType: 'text/html', body: '<html><head><title>Unusual traffic</title></head><body>Verify you are human<script src="https://fixture.invalid/captcha/widget.js?secret=private"></script><script>setTimeout(() => { throw new Error("private secret value") }, 0)</script></body></html>' })
        })
        await page.goto('https://fixture.invalid/sorry/index?token=private', { waitUntil: 'load' })
        await page.waitForTimeout(50)
        return 'offline fixture'
      ` }, { type: 'navigate', url: 'https://fixture.invalid/should-not-run' }],
    }
    const result = await runPlaywrightWithNodeBridge(sessionKey, request, env)
    expect(result.error).toContain('EXPERT_HUMAN_VERIFICATION_REQUIRED')
    expect(result.steps).toHaveLength(1)
    expect(result.browserDiagnostics).toMatchObject({ observation: 'unactionable', widgetCount: 0, visibleControlCount: 0, mainDocumentStatus: 429, inspectedFrames: 1, inspectionIncomplete: false })
    expect(result.browserDiagnostics?.events).toContainEqual({ kind: 'requestfailed', resource: 'verification', code: 'ERR_BLOCKED_BY_CLIENT' })
    // Patchright deliberately avoids Runtime.enable, so absence of this event is
    // not evidence of an error-free page. The explicit Playwright control must
    // still capture the real thrown exception; both drivers keep all common checks.
    if (driver === 'playwright') expect(result.browserDiagnostics?.events).toContainEqual({ kind: 'pageerror' })
    expect(JSON.stringify(result.browserDiagnostics)).not.toMatch(/private|secret|https:/)
    const pending = await runPlaywrightWithNodeBridge(sessionKey, { ...request, actions: [{ type: 'extract' }] }, env)
    expect(pending.error).toContain('EXPERT_HUMAN_VERIFICATION_PENDING')
    expect(pending.verificationGateId).toBe(result.verificationGateId)
  }, 15_000)
}
