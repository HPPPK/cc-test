import { getDefaultAppState } from '../../state/AppStateStore.js'
import type { Message } from '../../types/message.js'
import { withFetchPreconnect, requireFixtureValue } from '../../server/__tests__/fixtureAssertions.js'
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import type { ToolUseBlock } from '@anthropic-ai/sdk/resources/index.mjs'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { buildTool, getEmptyToolPermissionContext, type ToolUseContext } from '../../Tool.js'
import { z } from 'zod'
import type { CanUseToolFn } from '../../hooks/useCanUseTool.js'
import { FileEditTool } from '../../tools/FileEditTool/FileEditTool.js'
import { FileReadTool } from '../../tools/FileReadTool/FileReadTool.js'
import { FileWriteTool, getFileWriteToolForCurrentRuntime } from '../../tools/FileWriteTool/FileWriteTool.js'
import { AskUserQuestionTool } from '../../tools/AskUserQuestionTool/AskUserQuestionTool.js'
import { PlaywrightTool } from '../../tools/PlaywrightTool/PlaywrightTool.js'
import { SubmitPhaseCompletionTool } from '../../tools/SubmitPhaseCompletionTool/SubmitPhaseCompletionTool.js'
import { createFileStateCacheWithSizeLimit } from '../../utils/fileStateCache.js'
import { createAssistantMessage } from '../../utils/messages.js'
import { runToolUse } from './toolExecution.js'
import { toolObservableInput } from '../../utils/toolObservableInput.js'
import { asAgentId } from '../../types/ids.js'
import * as tokenEstimation from '../tokenEstimation.js'
import * as toolHooks from './toolHooks.js'
import * as intakeRuntime from './expertResearchIntakeRuntime.js'
import * as researchBudget from './expertResearchBudgetRuntime.js'
import * as browserVerification from './expertBrowserVerificationRuntime.js'
import * as searchPacingRuntime from './expertBrowserSearchPacingRuntime.js'
import { handleSessionsApi } from '../../server/api/sessions.js'
import { sessionService } from '../../server/services/sessionService.js'
import { ExpertSessionService } from '../../server/services/expertSessionService.js'
import { ExpertPackRegistryService, resetExpertPackRegistryForTests } from '../../server/services/expertPackRegistryService.js'
import { ZipPackAdapter } from '../../server/services/zipPackAdapter.js'
import { installNonLiveSubscriptionMetadataFixture } from '../../tools/__fixtures__/subscriptionMetadata.js'

installNonLiveSubscriptionMetadataFixture()

const templateFillAdapter = new ZipPackAdapter()

const AgentRunReceiptProbeTool = buildTool({maxResultSizeChars: 1000, renderToolUseMessage() { return null },
  name: 'AgentRunReceiptProbe',
  inputSchema: z.object({}).strict(),
  async description() { return 'Fast receipt probe' },
  async prompt() { return 'Fast receipt probe' },
  async call() {
    return { data: { screenshotPath: 'C:/workspace/output/receipt-proof.png' } }
  },
  mapToolResultToToolResultBlockParam(data, toolUseID) {
    return { type: 'tool_result', tool_use_id: toolUseID, content: JSON.stringify(data) }
  },
})
async function installInProcessTemplateFillExpert(configRoot: string) {
  process.env.CLAUDE_CONFIG_DIR = configRoot
  resetExpertPackRegistryForTests()
  await new ExpertPackRegistryService().importExpertPackZip(await templateFillAdapter.write({
    'manifest.json': JSON.stringify({
      packId: 'tool-execution-template-fill-pack',
      name: 'Tool Execution Template Fill Pack',
      version: '1.0.0',
      schemaVersion: 1,
      type: 'expert-pack',
      entrypoints: {
        experts: ['experts/template-fill/expert.json'],
        skills: ['session-skill'],
      },
    }),
    'experts/template-fill/expert.json': JSON.stringify({
      id: 'tool-execution-template-fill-expert',
      name: 'Tool Execution Template Fill Expert',
      description: 'In-process regression Expert for structured report delivery.',
      promptPaths: { system: 'experts/template-fill/system.md' },
      outputMode: 'template-fill',
      outputTemplatePath: 'experts/template-fill/templates/report.html',
      skillIds: ['session-skill'],
    }),
    'experts/template-fill/system.md': 'In-process template-fill regression prompt',
    'experts/template-fill/templates/report.html': '<html data-template-id="tool-execution-template-v1"><body><h1>{{REPORT_TITLE}}</h1><table><thead><tr><th>编号</th><th>链接（URL）</th></tr></thead><tbody><!-- SLOT: SOURCE_ROWS --></tbody></table></body></html>',
    'skills/session-skill/SKILL.md': 'In-process template-fill regression skill',
  }))
}

describe('runToolUse file edit recovery', () => {
  test('UIUX blocks unapproved browser research before Playwright.call', async () => {
    const previous = process.env.CC_JIANGXIA_UIUX_IMAGE_ONLY_DELIVERY
    process.env.CC_JIANGXIA_UIUX_IMAGE_ONLY_DELIVERY = '1'
    const called = spyOn(PlaywrightTool, 'call').mockImplementation(async () => { throw new Error('must not open browser') })
    try {
      const context = createContext()
      context.options.tools = [...context.options.tools, PlaywrightTool]
      const output = await runSingleToolUse({caller: { type: 'direct' }, type: 'tool_use', id: 'uiux-first-reference', name: 'Playwright', input: { actions: [{ type: 'navigate', url: 'https://example.com' }], include_screenshot: true } }, context)
      expect(JSON.stringify(output)).toContain('UIUX_INSPIRATION_REQUIRED')
      expect(called).not.toHaveBeenCalled()
    } finally {
      called.mockRestore()
      if (previous === undefined) delete process.env.CC_JIANGXIA_UIUX_IMAGE_ONLY_DELIVERY
      else process.env.CC_JIANGXIA_UIUX_IMAGE_ONLY_DELIVERY = previous
    }
  })

  test('UIUX blocks a paid image tool before tool.call, not at final delivery', async () => {
    const previous = process.env.CC_JIANGXIA_UIUX_IMAGE_ONLY_DELIVERY
    process.env.CC_JIANGXIA_UIUX_IMAGE_ONLY_DELIVERY = '1'
    const { ImageGenerationTool } = await import('../../tools/ImageGenerationTool/ImageGenerationTool.js')
    const called = spyOn(ImageGenerationTool, 'call').mockImplementation(async () => { throw new Error('must not call provider') })
    try {
      const context = createContext()
      context.options.tools = [...context.options.tools, ImageGenerationTool]
      const output = await runSingleToolUse({caller: { type: 'direct' }, type: 'tool_use', id: 'uiux-first-generate', name: 'image_generation', input: { operation: 'generate', prompt: 'test image' } }, context)
      expect(JSON.stringify(output)).toContain('UIUX_INSPIRATION_REQUIRED')
      expect(called).not.toHaveBeenCalled()
    } finally {
      called.mockRestore()
      if (previous === undefined) delete process.env.CC_JIANGXIA_UIUX_IMAGE_ONLY_DELIVERY
      else process.env.CC_JIANGXIA_UIUX_IMAGE_ONLY_DELIVERY = previous
    }
  })
  let tmpDir: string
  let restoreHooks: Array<() => void> = []

  beforeEach(async () => {
    // Exercise tool execution/renderer contracts, not the developer machine's
    // shell/network hooks. Hook behavior has its own focused test surface.
    const hooks = [
      spyOn(toolHooks, 'runPreToolUseHooks').mockImplementation(async function* () {}),
      spyOn(toolHooks, 'runPostToolUseHooks').mockImplementation(async function* () {}),
      spyOn(toolHooks, 'runPostToolUseFailureHooks').mockImplementation(async function* () {}),
    ]
    restoreHooks = hooks.map((hook) => () => hook.mockRestore())
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tool-execution-'))
  })

  afterEach(async () => {
    for (const restore of restoreHooks) restore()
    restoreHooks = []
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  test('auto-reads an existing file before retrying Write validation', async () => {
    const filePath = path.join(tmpDir, 'existing.txt')
    await fs.writeFile(filePath, 'old\n')
    const context = createContext()

    const messages = await runSingleToolUse(
      {
        type: 'tool_use',
        id: 'toolu_write',
        name: FileWriteTool.name,
        input: { file_path: filePath, content: 'new\n' },
      } as ToolUseBlock,
      context,
    )

    expect(await fs.readFile(filePath, 'utf8')).toBe('new\n')
    expect(context.readFileState.get(filePath)).toBeTruthy()
    expect(JSON.stringify(messages)).not.toContain('File has not been read yet')
    expect(JSON.stringify(messages)).not.toContain('<tool_use_error>')
  }, 20_000)

  test('keeps an observer path error recoverable at the real tool boundary without altering the invalid argument', async () => {
    const input = { file_path: path.join(tmpDir, 'invalid\0name.txt') }
    const before = JSON.stringify(input)
    expect(toolObservableInput(input, copy => FileReadTool.backfillObservableInput!(copy), () => {})).toBeUndefined()
    expect(JSON.stringify(input)).toBe(before)
    const context = createContext()
    const failed = await runSingleToolUse({ type: 'tool_use', id: 'invalid-observer-path', name: FileReadTool.name, input } as ToolUseBlock, context)
    expect(JSON.stringify(failed)).toContain('Path contains null bytes')
    expect(JSON.stringify(failed)).toContain('invalid-observer-path')
    expect(context.abortController.signal.aborted).toBe(false)
    expect(JSON.stringify(input)).toBe(before)
    const validPath = path.join(tmpDir, 'corrected.txt')
    await fs.writeFile(validPath, 'A corrected path can still be read.')
    const corrected = await runSingleToolUse({ type: 'tool_use', id: 'corrected-observer-path', name: FileReadTool.name, input: { file_path: validPath } } as ToolUseBlock, context)
    expect(JSON.stringify(corrected)).toContain('A corrected path can still be read.')
    expect(JSON.stringify(corrected)).not.toContain('<tool_use_error>')
  })

  test('rejects free-form HTML and temporary report JSON in a template-fill Expert session', async () => {
    const previous = {
      templateFillWrite: process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_WRITE,
      outputRoot: process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_OUTPUT_ROOT,
    }
    process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_WRITE = '1'
    process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_OUTPUT_ROOT = tmpDir

    try {
      const context = createContext()
      context.options.tools = [FileReadTool, getFileWriteToolForCurrentRuntime(), FileEditTool]
      const directHtml = await runSingleToolUse({
        type: 'tool_use',
        id: 'toolu_direct_html',
        name: FileWriteTool.name,
        input: {
          file_path: 'must-use-structured-write.html',
          content: '<!doctype html><html><body>Free-form report</body></html>',
        },
      } as ToolUseBlock, context)
      const temporaryJson = await runSingleToolUse({
        type: 'tool_use',
        id: 'toolu_fields_json',
        name: FileWriteTool.name,
        input: { file_path: 'report-fields.json', content: JSON.stringify({ templateId: 'classic-v1' }) },
      } as ToolUseBlock, context)

      expect(await fs.stat(path.join(tmpDir, 'must-use-structured-write.html')).catch(() => null)).toBeNull()
      expect(await fs.stat(path.join(tmpDir, 'report-fields.json')).catch(() => null)).toBeNull()
      expect(JSON.stringify(directHtml)).toContain('<tool_use_error>')
      expect(JSON.stringify(temporaryJson)).toContain('<tool_use_error>')
    } finally {
      if (previous.templateFillWrite === undefined) delete process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_WRITE
      else process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_WRITE = previous.templateFillWrite
      if (previous.outputRoot === undefined) delete process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_OUTPUT_ROOT
      else process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_OUTPUT_ROOT = previous.outputRoot
    }
  })

  test('returns repeated oversized Read errors as feedback without stopping continuation', async () => {
    // Keep this fixture in the workspace while exercising FileReadTool's token guard.
    const readDir = await fs.mkdtemp(path.join(process.cwd(), '.tmp-tool-execution-read-'))
    // This regression covers local Read error continuation, not a live token-count API.
    const tokenCount = spyOn(tokenEstimation, 'countTokensWithAPI').mockResolvedValue(40_000)
    try {
      const filePath = path.join(readDir, 'single-line-tool-result.json')
      await fs.writeFile(filePath, JSON.stringify({ payload: 'x'.repeat(160_000) }))
      const context = createContext()
      context.options.tools = [FileReadTool]
      const toolUse = { caller: { type: 'direct' },
        type: 'tool_use',
        name: FileReadTool.name,
        input: { file_path: filePath },
       } satisfies Omit<ToolUseBlock, 'id'>

      const first = await runSingleToolUse({ ...toolUse, id: 'toolu_oversized_read_first' }, context)
      expect(JSON.stringify(first)).toContain('exceeds maximum allowed tokens')
      expect(JSON.stringify(first)).not.toContain('hook_stopped_continuation')

      const second = await runSingleToolUse({ ...toolUse, id: 'toolu_oversized_read_second' }, context)
      expect(JSON.stringify(second)).toContain('exceeds maximum allowed tokens')
      expect(JSON.stringify(second)).not.toContain('hook_stopped_continuation')
    } finally {
      tokenCount.mockRestore()
      if (path.dirname(path.resolve(readDir)) !== path.resolve(process.cwd())) throw new Error('Unexpected test fixture directory')
      await fs.rm(readDir, { recursive: true, force: true })
    }
  })

  test('renders structured Expert fields server-side and writes only the final HTML', async () => {
    const previous = {
      templateFillWrite: process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_WRITE,
      outputRoot: process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_OUTPUT_ROOT,
      expertSessionId: process.env.CC_JIANGXIA_EXPERT_SESSION_ID,
      desktopServerUrl: process.env.CC_JIANGXIA_DESKTOP_SERVER_URL,
      fetch: globalThis.fetch,
    }
    process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_WRITE = '1'
    process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_OUTPUT_ROOT = tmpDir
    process.env.CC_JIANGXIA_EXPERT_SESSION_ID = 'template-fill-session'
    process.env.CC_JIANGXIA_DESKTOP_SERVER_URL = 'http://127.0.0.1:3456'
    globalThis.fetch = withFetchPreconnect(async (url, init) => {
      expect(String(url)).toContain('/api/sessions/template-fill-session/expert/template-fill')
      expect(init?.method).toBe('POST')
      expect(JSON.parse(String(init?.body))).toEqual({
        outputPath: path.join(tmpDir, 'commercialization-report.html'),
        payload: {
          templateId: 'classic-v1',
          fields: { REPORT_TITLE: 'AI 视频翻译' },
        },
      })
      return new Response(JSON.stringify({ content: '<html><body>Rendered report</body></html>', templateId: 'classic-v1' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    })

    try {
      const context = createContext()
      context.options.tools = [FileReadTool, getFileWriteToolForCurrentRuntime(), FileEditTool]
      const messages = await runSingleToolUse({
        type: 'tool_use',
        id: 'toolu_structured_report',
        name: FileWriteTool.name,
        input: {
          file_path: 'commercialization-report.html',
          content: '',
          expert_output: {
            templateId: 'classic-v1',
            fields: { REPORT_TITLE: 'AI 视频翻译' },
          },
        },
      } as ToolUseBlock, context)

      expect(JSON.stringify(messages)).not.toContain('EXPERT_TEMPLATE_FILL_REJECTED')
      expect(JSON.stringify(messages)).not.toContain('<tool_use_error>')
      expect(await fs.readFile(path.join(tmpDir, 'commercialization-report.html'), 'utf8')).toBe('<html><body>Rendered report</body></html>')
    } finally {
      if (previous.templateFillWrite === undefined) delete process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_WRITE
      else process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_WRITE = previous.templateFillWrite
      if (previous.outputRoot === undefined) delete process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_OUTPUT_ROOT
      else process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_OUTPUT_ROOT = previous.outputRoot
      if (previous.expertSessionId === undefined) delete process.env.CC_JIANGXIA_EXPERT_SESSION_ID
      else process.env.CC_JIANGXIA_EXPERT_SESSION_ID = previous.expertSessionId
      if (previous.desktopServerUrl === undefined) delete process.env.CC_JIANGXIA_DESKTOP_SERVER_URL
      else process.env.CC_JIANGXIA_DESKTOP_SERVER_URL = previous.desktopServerUrl
      globalThis.fetch = previous.fetch
    }
  }, 20_000)

  test('writes final HTML through the real structured Write -> session route -> renderer chain', async () => {
    const previous = {
      configDir: process.env.CLAUDE_CONFIG_DIR,
      templateFillWrite: process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_WRITE,
      outputRoot: process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_OUTPUT_ROOT,
      expertSessionId: process.env.CC_JIANGXIA_EXPERT_SESSION_ID,
      desktopServerUrl: process.env.CC_JIANGXIA_DESKTOP_SERVER_URL,
      fetch: globalThis.fetch,
    }
    const configRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'tool-execution-template-fill-config-'))
    const projectRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'tool-execution-template-fill-project-')))
    process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_WRITE = '1'
    process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_OUTPUT_ROOT = projectRoot
    process.env.CC_JIANGXIA_DESKTOP_SERVER_URL = 'http://127.0.0.1:3456'

    try {
      await installInProcessTemplateFillExpert(configRoot)
      const { sessionId } = await sessionService.createSession(projectRoot)
      await new ExpertSessionService().enterExpertMode(sessionId, 'tool-execution-template-fill-expert')
      process.env.CC_JIANGXIA_EXPERT_SESSION_ID = sessionId
      let acknowledgements = 0
      globalThis.fetch = withFetchPreconnect(async (url, init) => {
        const requestUrl = new URL(String(url))
        const response = await handleSessionsApi(
          new Request(requestUrl, init),
          requestUrl,
          ['api', 'sessions', sessionId, 'expert', requestUrl.pathname.split('/').at(-1)!],
        )
        if (requestUrl.pathname.endsWith('template-fill-commit')) {
          acknowledgements++
          if (acknowledgements === 1) throw new Error('response lost after server committed')
        }
        return response
      })

      const context = createContext()
      context.options.tools = [FileReadTool, getFileWriteToolForCurrentRuntime(), FileEditTool]
      const writeReport = () => runSingleToolUse({
        type: 'tool_use',
        id: 'toolu_in_process_structured_report',
        name: FileWriteTool.name,
        input: {
          file_path: 'commercialization-report.html',
          content: '',
          expert_output: {
            templateId: 'tool-execution-template-v1',
            fields: {
              REPORT_TITLE: 'AI 字幕翻译',
              SOURCE_ROWS: [['[1]', 'https://example.com/source']],
            },
          },
        },
      } as ToolUseBlock, context)

      const reportPath = path.join(projectRoot, 'commercialization-report.html')
      await fs.mkdir(reportPath)
      const failed = await writeReport()
      expect(JSON.stringify(failed)).toContain('is_error')
      expect(acknowledgements).toBe(0)
      expect((await sessionService.getSession(sessionId))?.expert?.templateFillDelivery).toBeUndefined()
      await fs.rmdir(reportPath)
      const messages = await writeReport()
      expect(acknowledgements, JSON.stringify(messages)).toBe(2)
      expect(JSON.stringify(messages)).not.toContain('<tool_use_error>')
      const html = await fs.readFile(path.join(projectRoot, 'commercialization-report.html'), 'utf8')
      expect(html).toContain('<h1>AI 字幕翻译</h1>')
      expect(html).toContain('href="https://example.com/source"')
      expect((await sessionService.getSession(sessionId))?.expert?.templateFillDelivery).toMatchObject({ reportPath: path.join(projectRoot, 'commercialization-report.html') })
    } finally {
      process.env.CLAUDE_CONFIG_DIR = previous.configDir
      resetExpertPackRegistryForTests()
      if (previous.templateFillWrite === undefined) delete process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_WRITE
      else process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_WRITE = previous.templateFillWrite
      if (previous.outputRoot === undefined) delete process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_OUTPUT_ROOT
      else process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_OUTPUT_ROOT = previous.outputRoot
      if (previous.expertSessionId === undefined) delete process.env.CC_JIANGXIA_EXPERT_SESSION_ID
      else process.env.CC_JIANGXIA_EXPERT_SESSION_ID = previous.expertSessionId
      if (previous.desktopServerUrl === undefined) delete process.env.CC_JIANGXIA_DESKTOP_SERVER_URL
      else process.env.CC_JIANGXIA_DESKTOP_SERVER_URL = previous.desktopServerUrl
      globalThis.fetch = previous.fetch
      await fs.rm(configRoot, { recursive: true, force: true })
      await fs.rm(projectRoot, { recursive: true, force: true })
    }
  })

  test('keeps structured template renderer errors available for another correction', async () => {
    const previous = {
      templateFillWrite: process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_WRITE,
      outputRoot: process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_OUTPUT_ROOT,
      expertSessionId: process.env.CC_JIANGXIA_EXPERT_SESSION_ID,
      desktopServerUrl: process.env.CC_JIANGXIA_DESKTOP_SERVER_URL,
      fetch: globalThis.fetch,
    }
    process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_WRITE = '1'
    process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_OUTPUT_ROOT = tmpDir
    process.env.CC_JIANGXIA_EXPERT_SESSION_ID = 'terminal-template-fill-session'
    process.env.CC_JIANGXIA_DESKTOP_SERVER_URL = 'http://127.0.0.1:3456'
    globalThis.fetch = withFetchPreconnect(async () => new Response(JSON.stringify({
      error: 'EXPERT_RESEARCH_EVIDENCE_ABSORPTION_REQUIRED',
      message: 'The cited source row needs a matching reviewed evidence record.',
    }), { status: 409, headers: { 'content-type': 'application/json' } }))

    try {
      const context = createContext()
      context.options.tools = [FileReadTool, getFileWriteToolForCurrentRuntime(), FileEditTool]
      const messages = await runSingleToolUse({
        type: 'tool_use',
        id: 'toolu_terminal_structured_report',
        name: FileWriteTool.name,
        input: {
          file_path: 'commercialization-report.html',
          content: '',
          expert_output: { templateId: 'classic-v1', fields: { REPORT_TITLE: 'AI 视频翻译' } },
        },
      } as ToolUseBlock, context)

      expect(await fs.stat(path.join(tmpDir, 'commercialization-report.html')).catch(() => null)).toBeNull()
      expect(JSON.stringify(messages)).toContain('EXPERT_RESEARCH_EVIDENCE_ABSORPTION_REQUIRED')
      expect(messages).toHaveLength(1)
      expect(JSON.stringify(messages)).not.toContain('hook_stopped_continuation')
      expect(context.abortController.signal.aborted).toBe(false)
    } finally {
      if (previous.templateFillWrite === undefined) delete process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_WRITE
      else process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_WRITE = previous.templateFillWrite
      if (previous.outputRoot === undefined) delete process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_OUTPUT_ROOT
      else process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_OUTPUT_ROOT = previous.outputRoot
      if (previous.expertSessionId === undefined) delete process.env.CC_JIANGXIA_EXPERT_SESSION_ID
      else process.env.CC_JIANGXIA_EXPERT_SESSION_ID = previous.expertSessionId
      if (previous.desktopServerUrl === undefined) delete process.env.CC_JIANGXIA_DESKTOP_SERVER_URL
      else process.env.CC_JIANGXIA_DESKTOP_SERVER_URL = previous.desktopServerUrl
      globalThis.fetch = previous.fetch
    }
  })

  test('returns a retryable contract error instead of sending an invalid scope-plan question card', async () => {
    const context = createContext()
    context.options.tools = [AskUserQuestionTool]
    context.getAppState = () => ({ ...getDefaultAppState(),
      toolPermissionContext: { ...getEmptyToolPermissionContext(), mode: 'acceptEdits' },
      workflow: {
        mode: 'workflow',
        activePhaseId: 'scope-plan',
        workflowStatus: 'running',
        status: 'running',
        templateIdentity: { id: 'skills-development', source: 'user', version: '13' },
        templateSnapshot: {
          schemaVersion: 1,
          id: 'skills-development',
          source: 'user',
          version: '13',
          displayName: 'Skills development',
          description: 'Question contract test',
          phases: [{
            id: 'scope-plan',
            label: 'Scope plan',
            instructions: 'Ask structured decision cards.',
            requestedModel: null,
            skillDeclarations: [],
            requiredArtifacts: [],
            completionCriteria: [],
            transitionAuthority: 'user-confirmation',
            runtimeContract: {
              questionPolicy: {
                exactQuestionCount: 1,
                minChoices: 2,
                maxChoices: 3,
                firstChoiceLabelIncludes: '(Recommended)',
                requireChoiceDescriptions: true,
                disallowComputerUse: true,
              },
            },
          }],
        },
      },
      tasks: {},
      effortValue: undefined,
      sessionHooks: new Map(),
     })

    const messages = await runSingleToolUse({
      type: 'tool_use',
      id: 'toolu_invalid_scope_plan_question',
      name: AskUserQuestionTool.name,
      input: {
        questions: [{
          prompt: 'Which scope should we choose?',
          choices: [
            { label: 'Focused MVP', description: 'Deliver the smallest validated user path first.' },
            { label: 'Broader MVP', description: 'Include a secondary flow.' },
            { label: 'Everything now', description: 'Include all requests.' },
            { label: 'Custom', description: 'Define a separate scope.' },
          ],
        }],
      },
    } as ToolUseBlock, context)

    expect(JSON.stringify(messages)).toContain('WORKFLOW_QUESTION_CONTRACT_VIOLATION')
    expect(JSON.stringify(messages)).toContain('decision cards require exactly 2–3 choices')
    expect(messages).toHaveLength(1)

    const repeated = await runSingleToolUse({
      type: 'tool_use',
      id: 'toolu_repeated_invalid_scope_plan_question',
      name: AskUserQuestionTool.name,
      input: {
        questions: [{
          prompt: 'Which scope should we choose?',
          choices: [
            { label: 'Focused MVP', description: 'Deliver the smallest validated user path first.' },
            { label: 'Broader MVP', description: 'Include a secondary flow.' },
            { label: 'Everything now', description: 'Include all requests.' },
            { label: 'Custom', description: 'Define a separate scope.' },
          ],
        }],
      },
    } as ToolUseBlock, context)

    expect(repeated).toHaveLength(1)
    expect(JSON.stringify(repeated)).toContain('WORKFLOW_QUESTION_CONTRACT_VIOLATION')
    expect(JSON.stringify(repeated)).not.toContain('hook_stopped_continuation')
  })

  test('returns a structured workflow violation instead of executing a write tool before implementation', async () => {
    const filePath = path.join(tmpDir, 'workflow-denied.txt')
    const context = createContext()
    context.getAppState = () => ({ ...getDefaultAppState(),
      toolPermissionContext: { ...getEmptyToolPermissionContext(), mode: 'acceptEdits' },
      workflow: {
        mode: 'workflow',
        activePhaseId: 'requirements-clarification',
        workflowStatus: 'running',
        status: 'running',
        templateSnapshot: {
          schemaVersion: 1,
          id: 'workflow-tool-test',
          source: 'user',
          version: '1',
          displayName: 'Workflow tool test',
          description: 'test',
          phases: [{
            id: 'requirements-clarification',
            label: 'Requirements',
            instructions: 'Clarify requirements.',
            requestedModel: null,
            skillDeclarations: [],
            requiredArtifacts: [],
            completionCriteria: [],
            transitionAuthority: 'user-confirmation',
          }],
        },
      },
      tasks: {},
      effortValue: undefined,
      sessionHooks: new Map(),
     })

    const messages = await runSingleToolUse({
      type: 'tool_use',
      id: 'toolu_workflow_denied_write',
      name: FileWriteTool.name,
      input: { file_path: filePath, content: 'must not write' },
    } as ToolUseBlock, context)

    expect(await fs.stat(filePath).catch(() => null)).toBeNull()
    expect(JSON.stringify(messages)).toContain('WORKFLOW_TOOL_FORBIDDEN')
  })

  test('denied workflow artifact Edit preserves the file and explains same-phase Write recovery', async () => {
    const filePath = path.join(tmpDir, '.workflow', 'work-order.md')
    await fs.mkdir(path.dirname(filePath), { recursive: true })
    await fs.writeFile(filePath, 'confirmed scope')
    const context = createContext()
    const appState = context.getAppState()
    context.getAppState = () => ({ ...appState,
      workflow: {
        mode: 'workflow', activePhaseId: 'scope-plan', status: 'running', workflowStatus: 'running',
        templateSnapshot: {
          schemaVersion: 1, id: 'workflow-tool-test', source: 'user', version: '1',
          displayName: 'Workflow tool test', description: 'test',
          phases: [{
            id: 'scope-plan', label: 'Scope', instructions: 'Record scope.', requestedModel: null,
            skillDeclarations: [], requiredArtifacts: [], completionCriteria: [],
            transitionAuthority: 'user-confirmation',
            toolPolicy: { allowedTools: ['Read', 'workflow_artifact_write'], disallowedTools: [] },
          }],
        },
      },
    })
    const messages = await runSingleToolUse({
      type: 'tool_use', id: 'denied-artifact-edit', name: FileEditTool.name,
      input: { file_path: filePath, old_string: 'confirmed scope', new_string: 'changed scope' },
    } as ToolUseBlock, context)
    expect(await fs.readFile(filePath, 'utf8')).toBe('confirmed scope')
    expect(JSON.stringify(messages)).toContain('Read the exact .workflow artifact')
    expect(JSON.stringify(messages)).toContain('same phase')
    expect(JSON.stringify(messages)).not.toContain('Complete or route')
  })

  test('final work-order incremental Edit preserves the body through real tool execution', async () => {
    const filePath = path.join(tmpDir, '.workflow', 'work-order.md')
    await fs.mkdir(path.dirname(filePath), { recursive: true })
    const original = '# Work Order\nstatus: active\n\n## Accepted scope\n- Keep the complete accepted requirement.\n'
    await fs.writeFile(filePath, original)
    const context = createContext()
    const app = context.getAppState()
    context.getAppState = () => ({ ...app, workflow: {
      mode: 'workflow', sessionId: 'final-work-order-edit-fixture', workspaceRoot: tmpDir,
      status: 'running', workflowStatus: 'running', runStatus: 'active', activePhaseId: 'finish-memory',
      templateIdentity: { id: 'efficient-constrained-dev-debug-workflow-v5', source: 'user', version: '1' },
      templateSnapshot: {
        schemaVersion: 1, id: 'efficient-constrained-dev-debug-workflow-v5', source: 'user', version: '1',
        displayName: 'Final work order fixture', description: 'test', phases: [{
          id: 'finish-memory', label: 'Finish', instructions: 'Preserve scope and append outcome.', requestedModel: null,
          skillDeclarations: [], requiredArtifacts: [], completionCriteria: [], transitionAuthority: 'user-confirmation',
          toolPolicy: { allowedTools: ['Read', 'workflow_artifact_write'], disallowedTools: [] },
        }],
      },
    } })
    await runSingleToolUse({ type: 'tool_use', id: 'read-final-work-order', name: 'Read', input: { file_path: filePath } } as ToolUseBlock, context)
    const anchor = '- Keep the complete accepted requirement.\n'
    const addition = '\n## Final outcome\nPassed $1 and $& checks.\n'
    const messages = await runSingleToolUse({ type: 'tool_use', id: 'append-final-work-order', name: 'Edit', input: {
      file_path: filePath, old_string: anchor, new_string: anchor + addition,
    } } as ToolUseBlock, context)
    expect(JSON.stringify(messages)).not.toContain('WORKFLOW_TOOL_FORBIDDEN')
    expect(await fs.readFile(filePath, 'utf8')).toBe(original + addition)
    const denied = await runSingleToolUse({ type: 'tool_use', id: 'rewrite-final-scope', name: 'Edit', input: {
      file_path: filePath, old_string: anchor, new_string: '- Rewrite the accepted requirement.\n',
    } } as ToolUseBlock, context)
    expect(JSON.stringify(denied)).toContain('WORKFLOW_WORK_ORDER_CONTEXT_LOSS')
    expect(await fs.readFile(filePath, 'utf8')).toBe(original + addition)
  })

  test('blocks default development Stage 4 Leader production writes before tool execution', async () => {
    const originalServerUrl = process.env.CC_JIANGXIA_DESKTOP_SERVER_URL
    const originalWorkflowSessionId = process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID
    delete process.env.CC_JIANGXIA_DESKTOP_SERVER_URL
    delete process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID

    const filePath = path.join(tmpDir, 'src', 'leader.ts')
    const context = createContext()
    context.options.tools = [FileWriteTool]
    context.getAppState = () => ({ ...getDefaultAppState(),
      toolPermissionContext: { ...getEmptyToolPermissionContext(), mode: 'acceptEdits' },
      workflow: {
        mode: 'workflow',
        activePhaseId: 'delegate-implement',
        workflowStatus: 'running',
        status: 'running',
        workspaceRoot: tmpDir,
        phases: [{ id: 'delegate-implement', status: 'running', artifactPointers: [] }],
        templateIdentity: {
          id: 'efficient-constrained-dev-debug-workflow-v5',
          source: 'user',
          version: '1',
        },
        templateSnapshot: {
          schemaVersion: 1,
          id: 'efficient-constrained-dev-debug-workflow-v5',
          source: 'user',
          version: '1',
          displayName: 'Workflow implementation guard',
          description: 'test',
          phases: [{
            id: 'delegate-implement',
            label: 'Implement',
            instructions: 'Implement the accepted delivery plan.',
            requestedModel: null,
            skillDeclarations: [],
            requiredArtifacts: [],
            completionCriteria: [],
            transitionAuthority: 'user-confirmation',
            toolPolicy: { allowedTools: ['Write'] },
          }],
        },
      },
      tasks: {},
      effortValue: undefined,
      sessionHooks: new Map(),
     })

    try {
      const messages = await runSingleToolUse({
        type: 'tool_use',
        id: 'toolu_development_leader_write',
        name: FileWriteTool.name,
        input: { file_path: filePath, content: 'leader must not implement' },
      } as ToolUseBlock, context)

      expect(await fs.stat(filePath).catch(() => null)).toBeNull()
      expect(JSON.stringify(messages)).toContain('WORKFLOW_DEVELOPMENT_LEADER_IMPLEMENTATION_FORBIDDEN')
    } finally {
      if (originalServerUrl === undefined) delete process.env.CC_JIANGXIA_DESKTOP_SERVER_URL
      else process.env.CC_JIANGXIA_DESKTOP_SERVER_URL = originalServerUrl
      if (originalWorkflowSessionId === undefined) delete process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID
      else process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID = originalWorkflowSessionId
    }
  })

  test('enforces live default-workflow worker scope, pause, and stale-phase contracts before a real Write', async () => {
    const context = createContext()
    context.agentId = asAgentId('workflow-worker')
    context.options.tools = [FileWriteTool]
    const appState = context.getAppState()
    let workflow = {
      mode: 'workflow', sessionId: 'worker-contract', activePhaseId: 'delegate-implement',
      workflowStatus: 'running', runStatus: 'active', workspaceRoot: tmpDir,
      templateIdentity: { id: 'efficient-constrained-dev-debug-workflow-v5' },
    }
    context.getAppState = () => ({ ...getDefaultAppState(),  ...appState, workflow  })
    context.workflowWorkerContract = {
      sessionId: 'worker-contract', phaseId: 'delegate-implement', role: 'coder',
      workspaceRoot: tmpDir, writeScopes: ['src/**'],
    }
    const allowed = path.join(tmpDir, 'src', 'allowed.ts')
    const forbidden = path.join(tmpDir, 'outside.ts')
    const write = (file_path: string) => runSingleToolUse({
      type: 'tool_use', id: crypto.randomUUID(), name: 'Write', input: { file_path, content: 'proof' },
    } as ToolUseBlock, context)
    const contract = context.workflowWorkerContract
    delete context.workflowWorkerContract
    expect(JSON.stringify(await write(forbidden))).toContain('WORKFLOW_WORKER_CONTRACT_REQUIRED')
    context.workflowWorkerContract = contract
    expect(JSON.stringify(await write(forbidden))).toContain('WORKFLOW_WRITE_SCOPE')
    expect(await fs.stat(forbidden).catch(() => null)).toBeNull()
    await write(allowed)
    expect(await fs.readFile(allowed, 'utf8')).toBe('proof')
    workflow = { ...workflow, runStatus: 'paused' }
    const pausedTarget = path.join(tmpDir, 'src', 'paused.ts')
    expect(JSON.stringify(await write(pausedTarget))).toContain('WORKFLOW_EXECUTION_SUSPENDED')
    expect(await fs.stat(pausedTarget).catch(() => null)).toBeNull()
    workflow = { ...workflow, runStatus: 'active', activePhaseId: 'scenario-review' }
    expect(JSON.stringify(await write(pausedTarget))).toContain('WORKFLOW_WORKER_STALE')
    context.workflowWorkerContract = { ...context.workflowWorkerContract, phaseId: 'scenario-review', role: 'qa' }
    expect(JSON.stringify(await write(pausedTarget))).toContain('WORKFLOW_WORKER_READ_ONLY')
    expect(await fs.stat(pausedTarget).catch(() => null)).toBeNull()
    workflow = { ...workflow, activePhaseId: 'delegate-implement' }
    context.workflowWorkerContract = { ...context.workflowWorkerContract, phaseId: 'delegate-implement', role: 'coder' }
    const delayed = { type: 'tool_use', id: 'approval-race', name: 'Write', input: { file_path: pausedTarget, content: 'must not write' } } as ToolUseBlock
    const executeWithPermission = async (permission: CanUseToolFn) => {
      const messages: Message[] = []
      for await (const result of runToolUse(delayed, createAssistantMessage({ content: 'write after approval' }), permission, context)) messages.push(result.message)
      return JSON.stringify(messages)
    }
    expect(await executeWithPermission((async () => {
      workflow = { ...workflow, runStatus: 'paused' }
      return { behavior: 'allow' }
    }) as CanUseToolFn)).toContain('WORKFLOW_EXECUTION_SUSPENDED')
    workflow = { ...workflow, runStatus: 'active' }
    expect(await executeWithPermission((async () => {
      workflow = { ...workflow, activePhaseId: 'scenario-review' }
      return { behavior: 'allow' }
    }) as CanUseToolFn)).toContain('WORKFLOW_EXECUTION_STALE')
    workflow = { ...workflow, activePhaseId: 'delegate-implement' }
    expect(await executeWithPermission((async () => ({
      behavior: 'allow', updatedInput: { file_path: forbidden, content: 'redirected outside Batch' },
    })) as CanUseToolFn)).toContain('WORKFLOW_WRITE_SCOPE')
    expect(await fs.stat(pausedTarget).catch(() => null)).toBeNull()
    expect(await fs.stat(forbidden).catch(() => null)).toBeNull()
  })

  test('returns discarded-field errors to the model and permits a corrected call without aborting', async () => {
    let calls = 0
    const tool = buildTool({maxResultSizeChars: 1000, renderToolUseMessage() { return null },
      name: 'WorkflowFieldRecoveryProbe', inputSchema: z.object({ pattern: z.string() }),
      async description() { return 'Regression probe' },
      async prompt() { return 'Regression probe' },
      async call() { calls += 1; return { data: 'matched' } },
      mapToolResultToToolResultBlockParam(data, toolUseID) {
        return { type: 'tool_result', tool_use_id: toolUseID, content: data }
      },
    })
    const context = createContext()
    context.options.tools = [tool]
    const app = context.getAppState()
    context.getAppState = () => ({ ...getDefaultAppState(),  ...app, workflow: {
      mode: 'workflow', sessionId: 'input-recovery', activePhaseId: 'delegate-implement',
      workflowStatus: 'running', templateIdentity: { id: 'efficient-constrained-dev-debug-workflow-v5' },
    }  })
    const call = { caller: { type: 'direct' },  type: 'tool_use', id: 'bad-field', name: tool.name, input: { pattern: 'test', invented_field: true }  } satisfies ToolUseBlock
    const rejected = JSON.stringify(await runSingleToolUse(call, context))
    expect(rejected).toContain('WORKFLOW_TOOL_FIELDS_INVALID')
    expect(rejected).toContain('invented_field')
    expect(calls).toBe(0)
    const corrected = JSON.stringify(await runSingleToolUse({ ...call, id: 'corrected-field', input: { pattern: 'test' } }, context))
    expect(corrected).not.toContain('<tool_use_error>')
    expect(calls).toBe(1)
    expect(context.abortController.signal.aborted).toBe(false)
  })

  test('uses the latest Desktop workflow phase instead of stale CLI state before a tool executes', async () => {
    const filePath = path.join(tmpDir, 'desktop-current-phase.txt')
    const context = createContext()
    const originalFetch = globalThis.fetch
    const originalServerUrl = process.env.CC_JIANGXIA_DESKTOP_SERVER_URL
    const originalSessionId = process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID
    const localWorkflow = {
      mode: 'workflow',
      activePhaseId: 'delegate-implement',
      workflowStatus: 'running',
      status: 'running',
      phases: [{ id: 'delegate-implement', status: 'running', artifactPointers: [] }],
      templateSnapshot: {
        schemaVersion: 1,
        id: 'desktop-state-guard',
        source: 'user',
        version: '1',
        displayName: 'Desktop state guard',
        description: 'test',
        phases: [
          {
            id: 'requirements-clarification',
            label: 'Requirements',
            instructions: 'Clarify requirements.',
            requestedModel: null,
            skillDeclarations: [],
            requiredArtifacts: [],
            completionCriteria: [],
            transitionAuthority: 'user-confirmation',
          },
          {
            id: 'delegate-implement',
            label: 'Implement',
            instructions: 'Implement the approved change.',
            requestedModel: null,
            skillDeclarations: [],
            requiredArtifacts: [],
            completionCriteria: [],
            transitionAuthority: 'user-confirmation',
            toolPolicy: { allowedTools: ['Write'] },
          },
        ],
      },
    }
    const currentDesktopWorkflow = {
      ...localWorkflow,
      activePhaseId: 'requirements-clarification',
      phases: [{ id: 'requirements-clarification', status: 'running', artifactPointers: [] }],
    }
    context.options.tools = [FileWriteTool]
    context.getAppState = () => ({ ...getDefaultAppState(),
      toolPermissionContext: { ...getEmptyToolPermissionContext(), mode: 'acceptEdits' },
      workflow: localWorkflow,
      tasks: {},
      effortValue: undefined,
      sessionHooks: new Map(),
     })
    process.env.CC_JIANGXIA_DESKTOP_SERVER_URL = 'http://127.0.0.1:4567/'
    process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID = 'workflow-current-phase'
    const calls: string[] = []
    globalThis.fetch = withFetchPreconnect(async (input: string | URL | Request) => {
      calls.push(String(input))
      return new Response(JSON.stringify({ state: currentDesktopWorkflow }), { status: 200 })
    })

    try {
      const messages = await runSingleToolUse({
        type: 'tool_use',
        id: 'toolu_desktop_current_phase',
        name: FileWriteTool.name,
        input: { file_path: filePath, content: 'must not write' },
      } as ToolUseBlock, context)

      expect(await fs.stat(filePath).catch(() => null)).toBeNull()
      expect(JSON.stringify(messages)).toContain('WORKFLOW_TOOL_FORBIDDEN')
      expect(calls).toEqual([
        'http://127.0.0.1:4567/api/sessions/workflow-current-phase/workflow',
      ])
    } finally {
      globalThis.fetch = originalFetch
      if (originalServerUrl === undefined) delete process.env.CC_JIANGXIA_DESKTOP_SERVER_URL
      else process.env.CC_JIANGXIA_DESKTOP_SERVER_URL = originalServerUrl
      if (originalSessionId === undefined) delete process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID
      else process.env.CC_JIANGXIA_WORKFLOW_SESSION_ID = originalSessionId
    }
  })

  test('allows one silent correction retry for the rejected unavailable completion status', async () => {
    let appState: any = {
      workflow: {
        mode: 'workflow',
        sessionId: 'workflow-unavailable-status-recovery',
        workflowStatus: 'running',
        status: 'running',
        runStatus: 'active',
        activePhaseId: 'requirements',
        stateVersion: 3,
        phases: [{ id: 'requirements', status: 'running', artifactPointers: [] }],
        transitionHistory: [],
        artifactIndex: {},
      },
      toolPermissionContext: { ...getEmptyToolPermissionContext(), mode: 'acceptEdits' },
      tasks: {},
      effortValue: undefined,
      sessionHooks: new Map(),
    }
    const context = createContext()
    context.options.tools = [FileReadTool, FileWriteTool, FileEditTool, SubmitPhaseCompletionTool]
    context.getAppState = () => appState
    context.setAppState = (updater) => { appState = updater(appState) }

    const messages = await runSingleToolUse({
      type: 'tool_use',
      id: 'toolu_submit_unavailable',
      name: 'submit_phase_completion',
      input: {
        phaseId: 'requirements',
        stateVersion: 3,
        status: 'unavailable',
        handoff: { summary: 'The phase is ready.' },
        rationale: 'The phase is ready for review.',
        evidence: [],
      },
    } as ToolUseBlock, context)

    expect(JSON.stringify(messages)).toContain('WORKFLOW_SUBMIT_RETRY_ALLOWED')
    expect(JSON.stringify(messages)).toContain('Use the allowed completion status unable, not unavailable')
    expect(JSON.stringify(messages)).not.toContain('WORKFLOW_SUBMIT_BLOCKED')
    expect(appState.workflow.runStatus).toBe('active')
  })

  test('keeps repeated submit schema errors in the current phase for correction', async () => {
    let appState: any = {
      workflow: {
        mode: 'workflow',
        sessionId: 'workflow-submit-recovery',
        workflowStatus: 'running',
        status: 'running',
        runStatus: 'active',
        activePhaseId: 'requirements',
        stateVersion: 3,
        phases: [{ id: 'requirements', status: 'running', artifactPointers: [] }],
        transitionHistory: [],
        artifactIndex: {},
      },
      toolPermissionContext: { ...getEmptyToolPermissionContext(), mode: 'acceptEdits' },
      tasks: {},
      effortValue: undefined,
      sessionHooks: new Map(),
    }
    const context = createContext()
    context.options.tools = [FileReadTool, FileWriteTool, FileEditTool, SubmitPhaseCompletionTool]
    context.getAppState = () => appState
    context.setAppState = (updater) => { appState = updater(appState) }
    const toolUse = { caller: { type: 'direct' },
      type: 'tool_use',
      name: 'submit_phase_completion',
      input: { status: 'ready' },
     } satisfies Omit<ToolUseBlock, 'id'>

    const first = await runSingleToolUse({ ...toolUse, id: 'toolu_submit_first' }, context)
    expect(JSON.stringify(first)).toContain('WORKFLOW_SUBMIT_RETRY_ALLOWED')
    expect(appState.workflow.runStatus).toBe('active')
    expect(first).toHaveLength(1)

    const second = await runSingleToolUse({ ...toolUse, id: 'toolu_submit_second' }, context)
    expect(JSON.stringify(second)).toContain('WORKFLOW_SUBMIT_RETRY_ALLOWED')
    expect(JSON.stringify(second)).not.toContain('WORKFLOW_SUBMIT_BLOCKED')
    expect(appState.workflow.runStatus).toBe('active')
    expect(second).toHaveLength(1)
    expect(JSON.stringify(second)).not.toContain('hook_stopped_continuation')
  })

  test('returns Playwright-specific recovery guidance when an action type is unsupported', async () => {
    const context = createContext()
    context.options.tools = [PlaywrightTool]

    const messages = await runSingleToolUse({
      type: 'tool_use',
      id: 'toolu_playwright_invalid_action',
      name: PlaywrightTool.name,
      input: {
        actions: [{ type: 'search', selector: '#kw', text: '坦克大战' }],
      },
    } as ToolUseBlock, context)

    const result = JSON.stringify(messages)
    const toolError = JSON.parse(result)[0].message.content[0].content as string
    expect(toolError).toContain('actions[0].type="search"')
    expect(toolError).toContain('Retry this Playwright call immediately')
    expect(toolError).toContain('a search first uses navigate')
    expect(toolError).toContain('Do not switch to Bash')
    expect(toolError).not.toContain('Invalid input for Playwright')
  })

  test('auto-reads an existing file before retrying Edit validation', async () => {
    const filePath = path.join(tmpDir, 'edit.txt')
    await fs.writeFile(filePath, 'hello world\n')

    const messages = await runSingleToolUse({
      type: 'tool_use',
      id: 'toolu_edit',
      name: FileEditTool.name,
      input: { file_path: filePath, old_string: 'hello', new_string: 'goodbye' },
    } as ToolUseBlock)

    expect(await fs.readFile(filePath, 'utf8')).toBe('goodbye world\n')
    expect(JSON.stringify(messages)).not.toContain('File has not been read yet')
    expect(JSON.stringify(messages)).not.toContain('<tool_use_error>')
  }, 20_000)
  test('emits fail-open generic agent-run receipts around a real tool call', async () => {
    const previousFetch = globalThis.fetch
    const previousServerUrl = process.env.CC_JIANGXIA_DESKTOP_SERVER_URL
    const previousEnabled = process.env.CC_JIANGXIA_AGENT_RUN_LEDGER_ENABLED
    const previousSessionId = process.env.CC_JIANGXIA_SESSION_ID
    const receipts: Array<Record<string, unknown>> = []
    try {
      process.env.CC_JIANGXIA_AGENT_RUN_LEDGER_ENABLED = '1'
      process.env.CC_JIANGXIA_DESKTOP_SERVER_URL = 'http://127.0.0.1:3456'
      process.env.CC_JIANGXIA_SESSION_ID = 'ledger-session'
      globalThis.fetch = withFetchPreconnect(async (_url, init) => {
        receipts.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
        return new Response('{}', { status: 200 })
      })
      const context = createContext()
      context.options.tools = [AgentRunReceiptProbeTool]
      context.queryTracking = { chainId: 'ledger-run', depth: 0 }
      await runSingleToolUse({
        type: 'tool_use', id: 'toolu_ledger_probe', name: AgentRunReceiptProbeTool.name, input: {},
      } as ToolUseBlock, context)

      expect(receipts.map((receipt) => receipt.eventType)).toEqual(['tool_started', 'tool_completed', 'artifact_recorded'])
      expect(receipts.every((receipt) => receipt.sessionId === 'ledger-session' && receipt.runId === 'ledger-run')).toBe(true)
      expect(receipts.every((receipt) => !('content' in receipt) && !('prompt' in receipt))).toBe(true)

      receipts.length = 0
      const fail = spyOn(AgentRunReceiptProbeTool, 'call').mockImplementation(async () => {
        throw new Error('correctable fixture tool error')
      })
      try {
        await runSingleToolUse({
          type: 'tool_use', id: 'toolu_ledger_failed_probe', name: AgentRunReceiptProbeTool.name, input: {},
        } as ToolUseBlock, context)
      } finally {
        fail.mockRestore()
      }
      expect(receipts.map((receipt) => receipt.eventType)).toEqual(['tool_started', 'tool_failed'])
      expect(receipts.at(-1)).toMatchObject({ status: 'running' })
    } finally {
      globalThis.fetch = previousFetch
      if (previousEnabled === undefined) delete process.env.CC_JIANGXIA_AGENT_RUN_LEDGER_ENABLED
      else process.env.CC_JIANGXIA_AGENT_RUN_LEDGER_ENABLED = previousEnabled
      if (previousServerUrl === undefined) delete process.env.CC_JIANGXIA_DESKTOP_SERVER_URL
      else process.env.CC_JIANGXIA_DESKTOP_SERVER_URL = previousServerUrl
      if (previousSessionId === undefined) delete process.env.CC_JIANGXIA_SESSION_ID
      else process.env.CC_JIANGXIA_SESSION_ID = previousSessionId
    }
  })
})

async function runSingleToolUse(
  toolUse: ToolUseBlock,
  context: ToolUseContext = createContext(),
) {
  const messages: Message[] = []
  const assistantMessage = createAssistantMessage({ content: 'run tool' })
  for await (const update of runToolUse(
    toolUse,
    assistantMessage,
    allowTool,
    context,
  )) {
    messages.push(update.message)
  }
  return messages
}

const allowTool = (async () => ({
  behavior: 'allow',
  decisionReason: { type: 'other', reason: 'test' },
})) as CanUseToolFn

function createContext(): ToolUseContext {
  return {
    options: {
      commands: [],
      debug: false,
      mainLoopModel: 'test-model',
      tools: [FileReadTool, FileWriteTool, FileEditTool],
      verbose: false,
      thinkingConfig: { type: 'disabled' },
      mcpClients: [],
      mcpResources: {},
      isNonInteractiveSession: true,
      agentDefinitions: {
        activeAgents: [],
        allAgents: [],
      },
    },
    abortController: new AbortController(),
    readFileState: createFileStateCacheWithSizeLimit(10),
    getAppState: () => ({ ...getDefaultAppState(),
      toolPermissionContext: {
        ...getEmptyToolPermissionContext(),
        mode: 'acceptEdits',
      },
      tasks: {},
      effortValue: undefined,
      sessionHooks: new Map(),
     }),
    setAppState: () => {},
    setInProgressToolUseIDs: () => {},
    setResponseLength: () => {},
    updateFileHistoryState: () => {},
    updateAttributionState: () => {},
    messages: [],
  }
}


test('malformed tool input produces an explicit paired error without executing even a permissive tool', async () => {
  const context = createContext()
  const raw = '{"file_path":"secret-path","content":"sensitive-unterminated'
  const messages = await runSingleToolUse({ type: 'tool_use', id: 'invalid-json-call', name: FileWriteTool.name, input: raw } as unknown as ToolUseBlock, context)
  const serialized = JSON.stringify(messages)
  expect(serialized).toContain('TOOL_INPUT_JSON_INVALID')
  expect(serialized).toContain('invalid-json-call')
  expect(serialized).not.toContain('sensitive-unterminated')
})

describe('CLI-only research report dispatch boundary', () => {
  for (const name of ['Write', 'Edit', 'MultiEdit']) {
    test(`rejects ${name} HTML before schema validation or tool execution`, async () => {
      const previousDelivery = process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_DELIVERY
      const previousWrite = process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_WRITE
      process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_DELIVERY = 'cli-only'
      process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_WRITE = '1'
      let executed = false
      const probe = buildTool({maxResultSizeChars: 1000, renderToolUseMessage() { return null },
        name,
        inputSchema: z.strictObject({ file_path: z.string(), required_probe: z.string() }),
        async description() { return 'Mutation probe' },
        async prompt() { return 'Mutation probe' },
        async call() { executed = true; return { data: {} } },
        mapToolResultToToolResultBlockParam(_data, toolUseID) {
          return { type: 'tool_result', tool_use_id: toolUseID, content: 'unexpected' }
        },
      })
      try {
        const context = createContext()
        context.options.tools = [probe]
        const result = await runSingleToolUse({caller: { type: 'direct' }, type: 'tool_use', id: `cli-deny-${name}`, name, input: { file_path: 'report.HTML' } }, context)
        expect(JSON.stringify(result)).toContain('EXPERT_TEMPLATE_FILL_CLI_REQUIRED')
        expect(JSON.stringify(result)).not.toContain('required_probe')
        expect(executed).toBe(false)
      } finally {
        if (previousDelivery === undefined) delete process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_DELIVERY
        else process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_DELIVERY = previousDelivery
        if (previousWrite === undefined) delete process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_WRITE
        else process.env.CC_JIANGXIA_EXPERT_TEMPLATE_FILL_WRITE = previousWrite
      }
    })
  }
})


test('budget denial prevents the actual public research call', async () => {
  let calls = 0
  const probe = buildTool({ name: 'WebFetch', maxResultSizeChars: 1000, renderToolUseMessage() { return null }, inputSchema: z.object({}).strict(), async description() { return 'probe' }, async prompt() { return 'probe' }, async call() { calls++; return { data: 'ok' } }, mapToolResultToToolResultBlockParam(data, id) { return { type: 'tool_result', tool_use_id: id, content: data } } })
  const context = createContext()
  context.options.tools = [probe]
  const guard = spyOn(researchBudget, 'guardExpertResearchToolCall').mockRejectedValue(new Error('EXPERT_RESEARCH_BUDGET_EXHAUSTED: save gaps and return'))
  try {
    const messages = await runSingleToolUse({ type: 'tool_use', id: 'budget-denied', name: probe.name, input: {} } as ToolUseBlock, context)
    expect(calls).toBe(0)
    expect(JSON.stringify(messages)).toContain('EXPERT_RESEARCH_BUDGET_EXHAUSTED')
  } finally { guard.mockRestore() }
})


test('verification resume reserves another browser call before a retry executes', async () => {
  let calls = 0
  const probe = buildTool({ name: 'WebFetch', maxResultSizeChars: 1000, renderToolUseMessage() { return null }, inputSchema: z.object({}).strict(), async description() { return 'probe' }, async prompt() { return 'probe' }, async call() { calls++; return { data: 'ok' } }, mapToolResultToToolResultBlockParam(data, id) { return { type: 'tool_result', tool_use_id: id, content: data } } })
  const context = createContext()
  context.options.tools = [probe]
  const guard = spyOn(researchBudget, 'guardExpertResearchToolCall').mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('EXPERT_RESEARCH_BUDGET_EXHAUSTED: retry denied'))
  const verification = spyOn(browserVerification, 'coordinateExpertBrowserVerification').mockImplementation(async (params) => await requireFixtureValue(params.resume)(params.input))
  try {
    const messages = await runSingleToolUse({ type: 'tool_use', id: 'verification-budget', name: probe.name, input: {} } as ToolUseBlock, context)
    expect(calls).toBe(1)
    expect(guard).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(messages)).toContain('retry denied')
  } finally { guard.mockRestore(); verification.mockRestore() }
})


test('unresolved Expert intake prevents the tool body and verification continuation from executing', async () => {
  let calls = 0
  const probe = buildTool({ name: 'WebFetch', maxResultSizeChars: 1000, renderToolUseMessage() { return null }, inputSchema: z.object({}).strict(), async description() { return 'probe' }, async prompt() { return 'probe' }, async call() { calls++; return { data: 'ok' } }, mapToolResultToToolResultBlockParam(data, id) { return { type: 'tool_result', tool_use_id: id, content: data } } })
  const context = createContext()
  context.options.tools = [probe]
  const guard = spyOn(intakeRuntime, 'guardExpertIntakeToolCall').mockRejectedValueOnce(new Error('EXPERT_INTAKE_REQUIRED: unresolved scope'))
  try {
    const denied = await runSingleToolUse({ type: 'tool_use', id: 'intake-denied', name: probe.name, input: {} } as ToolUseBlock, context)
    expect(calls).toBe(0)
    expect(JSON.stringify(denied)).toContain('EXPERT_INTAKE_REQUIRED')
    guard.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('EXPERT_INTAKE_REQUIRED: scope changed'))
    const verification = spyOn(browserVerification, 'coordinateExpertBrowserVerification').mockImplementation(async params => await requireFixtureValue(params.resume)(params.input))
    try {
      const resumed = await runSingleToolUse({ type: 'tool_use', id: 'intake-continuation', name: probe.name, input: {} } as ToolUseBlock, context)
      expect(calls).toBe(1)
      expect(JSON.stringify(resumed)).toContain('scope changed')
    } finally { verification.mockRestore() }
  } finally { guard.mockRestore() }
})

test('the saved Desktop answer reaches the model even when the redundant local admission route is offline', async () => {
  const originalGuard = intakeRuntime.guardExpertIntakeToolCall
  let requests = 0
  const guard = spyOn(intakeRuntime, 'guardExpertIntakeToolCall').mockImplementation(input => originalGuard({ ...input,
    env: { CC_JIANGXIA_EXPERT_TEMPLATE_FILL_DELIVERY: 'cli-only', CC_JIANGXIA_DESKTOP_SERVER_URL: 'http://127.0.0.1:3456', CC_JIANGXIA_EXPERT_SESSION_ID: 'saved-answer-session' },
    fetchImpl: async () => { requests++; throw new Error('offline admission route') },
  }))
  const context = createContext()
  context.options.tools = [AskUserQuestionTool]
  const questions = [{ id: 'coreTask', prompt: '产品方向？', choices: [{ id: 'new', label: '开发新品' }, { id: 'existing', label: '现有产品' }] }]
  const saved = { questions, answers: { coreTask: '开发新品', deliveryBoundary: 'Windows桌面' } }
  const messages: Message[] = []
  try {
    for await (const update of runToolUse({ caller: { type: 'direct' }, type: 'tool_use', id: 'answered-card', name: 'AskUserQuestion', input: { questions } }, createAssistantMessage({ content: 'Ask scope' }),
      (async () => ({ behavior: 'allow', updatedInput: saved, decisionReason: { type: 'other', reason: 'actual saved Desktop response' } })) as CanUseToolFn, context)) messages.push(update.message)
    expect(requests).toBe(0)
    expect(JSON.stringify(messages)).toContain('开发新品')
    expect(JSON.stringify(messages)).toContain('Windows桌面')
    expect(JSON.stringify(messages)).not.toContain('EXPERT_INTAKE_UNAVAILABLE')
  } finally { guard.mockRestore() }
})

test.each([{ input: null }, { input: [] }, { input: 42 }, { input: 'invalid' }])('verification rejects malformed continuation $input before another tool execution', async ({ input }) => {
  let calls = 0
  const probe = buildTool({ name: 'WebFetch', maxResultSizeChars: 1000, renderToolUseMessage() { return null }, inputSchema: z.object({}).strict(), async description() { return 'probe' }, async prompt() { return 'probe' }, async call() { calls++; return { data: 'ok' } }, mapToolResultToToolResultBlockParam(data, id) { return { type: 'tool_result', tool_use_id: id, content: data } } })
  const context = createContext()
  context.options.tools = [probe]
  const verification = spyOn(browserVerification, 'coordinateExpertBrowserVerification').mockImplementation(async params => await requireFixtureValue(params.resume)(input))
  try {
    const messages = await runSingleToolUse({ caller: { type: 'direct' }, type: 'tool_use', id: 'invalid-verification-continuation', name: probe.name, input: {} }, context)
    expect(calls).toBe(1)
    expect(JSON.stringify(messages)).toContain('TOOL_CONTINUATION_INPUT_INVALID')
  } finally { verification.mockRestore() }
})


test('passes the active tool cancellation signal into the suspended search lease', async () => {
  const context = createContext()
  const tool = buildTool({ name: 'SearchCancellationProbe', inputSchema: z.object({}), maxResultSizeChars: 1000,
    renderToolUseMessage() { return null }, async description() { return 'Probe' }, async prompt() { return 'Probe' },
    async call() { return { data: 'done' } }, mapToolResultToToolResultBlockParam(data, id) { return { type: 'tool_result', tool_use_id: id, content: data } },
  })
  context.options.tools = [tool]
  const lease = spyOn(searchPacingRuntime, 'coordinateExpertBrowserSearchPacing').mockResolvedValue({ async release() {} })
  try {
    await runSingleToolUse({ type: 'tool_use', id: 'wait-signal', name: tool.name, input: {} } as ToolUseBlock, context)
    expect(lease).toHaveBeenCalledWith(expect.objectContaining({ signal: context.abortController.signal }))
  } finally { lease.mockRestore() }
})
