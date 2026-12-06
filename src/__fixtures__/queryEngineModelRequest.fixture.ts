// Run in a child process: module mocks must never leak into other Bun suites.
import { mock } from 'bun:test'
import ts from 'typescript'
import { fileURLToPath } from 'node:url'

const engineUrl = new URL('../QueryEngine.ts', import.meta.url)
const source = ts.createSourceFile('QueryEngine.ts', await Bun.file(engineUrl).text(), ts.ScriptTarget.Latest, true)
const transcripts: unknown[][] = []
let iteration = 0
const overrides: Record<string, unknown> = {
  getSessionId: () => 'request-fixture',
  isSessionPersistenceDisabled: () => false,
  EMPTY_USAGE: {},
  SYNTHETIC_MESSAGES: new Set(),
  getGlobalConfig: () => ({}),
  getInMemoryErrors: () => [],
  getSlashCommandToolSkills: async () => [],
  loadAllPluginsCacheOnly: async () => ({ enabled: [] }),
  getMainLoopModel: () => 'fixture-model',
  fetchSystemPromptParts: async () => ({ defaultSystemPrompt: [], userContext: {}, systemContext: {} }),
  asSystemPrompt: (value: unknown) => value,
  processUserInput: async () => ({ messages: [], shouldQuery: true, allowedTools: [] }),
  recordTranscript: async (messages: unknown[]) => { transcripts.push(structuredClone(messages)) },
  buildSystemInitMessage: () => ({ type: 'system', subtype: 'init' }),
  isResultSuccessful: () => true,
  normalizeMessage: function* (message: any) {
    yield { type: 'assistant', message: message.message, uuid: message.uuid, session_id: 'request-fixture', parent_tool_use_id: null }
  },
  query: async function* () {
    iteration++
    yield { type: 'stream_request_start' }
    yield {
      type: 'assistant', uuid: crypto.randomUUID(), timestamp: new Date().toISOString(),
      message: { role: 'assistant', content: [{ type: 'text', text: `actual-output-${iteration}` }], stop_reason: 'end_turn' },
    }
  },
}

// Stub only QueryEngine's imported collaborators; execute its actual class and
// generator, including transcript selection and the model_request yield branch.
for (const statement of source.statements) {
  if (!ts.isImportDeclaration(statement) || !statement.importClause || statement.importClause.isTypeOnly) continue
  const specifier = (statement.moduleSpecifier as ts.StringLiteral).text
  if (!specifier.startsWith('.') && !specifier.startsWith('src/')) continue
  if (specifier === './utils/messageKind.js') continue
  const exports: Record<string, unknown> = {}
  const clause = statement.importClause
  if (clause.name) exports.default = () => undefined
  if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
    for (const binding of clause.namedBindings.elements) {
      if (binding.isTypeOnly) continue
      const name = binding.propertyName?.text ?? binding.name.text
      exports[name] = overrides[name] ?? (() => undefined)
    }
  }
  mock.module(fileURLToPath(new URL(specifier.startsWith('src/') ? './' + specifier.slice(4) : specifier, engineUrl)), () => exports)
}

const { QueryEngine } = await import('../QueryEngine.js')
let appState: any = { toolPermissionContext: { additionalWorkingDirectories: new Map(), alwaysAllowRules: {}, mode: 'default' } }
const engine = new QueryEngine({
  cwd: process.cwd(), tools: [], commands: [], mcpClients: [], agents: [],
  canUseTool: async () => ({ behavior: 'allow', updatedInput: {} }),
  getAppState: () => appState, setAppState: updater => { appState = updater(appState) },
  readFileCache: {} as never,
})
const turns: unknown[][] = []
for (const input of ['initial request', 'resume after answer']) {
  const turn: unknown[] = []
  for await (const message of engine.submitMessage(input)) turn.push(message)
  turns.push(turn)
}
// A stable marker separates fixture data from Bun's test/coverage reporters.
console.log('QUERY_ENGINE_FIXTURE_RESULT:' + JSON.stringify({ turns, transcripts, history: engine.getMessages(), iteration }))
