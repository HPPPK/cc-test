import { expect, test } from 'bun:test'
import { fileURLToPath } from 'node:url'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import ts from 'typescript'
import { SDKModelRequestMessageSchema } from './entrypoints/sdk/coreSchemas'

const CHILD_MODE = 'CC_JIANGXIA_QUERY_ENGINE_COVERAGE_CHILD'

if (process.env[CHILD_MODE] === '1') {
  test('isolated QueryEngine fixture exercises actual request preparation emission', async () => {
    await import('./__fixtures__/queryEngineModelRequest.fixture.js')
  }, 60_000)
} else test('QueryEngine emits typed preparation on initial and resumed turns, then actual output, without persisting preparation as assistant history', async () => {
  const coverageDir = join(fileURLToPath(new URL('../artifacts/coverage/query-engine-model-request/', import.meta.url)), crypto.randomUUID())
  await mkdir(coverageDir, { recursive: true })
  // The instrumented fixture stays in a child test process: collaborator mocks
  // cannot leak into another suite, and the environment flag prevents recursion.
  const child = Bun.spawn([
    process.execPath, 'test', '--timeout=60000', '--coverage', '--coverage-reporter=lcov',
    '--coverage-dir', coverageDir, fileURLToPath(import.meta.url),
  ], {
    cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe',
    env: { ...process.env, [CHILD_MODE]: '1' },
  })
  const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (exitCode !== 0) throw new Error(`Isolated QueryEngine fixture failed (${exitCode}): ${stderr}\n${stdout}`)
  const resultPrefix = 'QUERY_ENGINE_FIXTURE_RESULT:'
  const resultLine = stdout.split(/\r?\n/).find(line => line.startsWith(resultPrefix))
  expect(resultLine).toBeDefined()
  const result = JSON.parse(resultLine!.slice(resultPrefix.length)) as { turns: any[][]; transcripts: any[][]; history: any[]; iteration: number }
  expect(result.iteration).toBe(2)
  for (const [index, turn] of result.turns.entries()) {
    const preparation = turn.find(message => message.subtype === 'model_request')
    expect(SDKModelRequestMessageSchema().safeParse(preparation).success).toBe(true)
    expect(preparation.messageKind).toBe('system_event')
    const actual = turn.find(message => message.type === 'assistant')
    expect(actual.message.content[0].text).toBe(`actual-output-${index + 1}`)
    expect(turn.indexOf(preparation)).toBeLessThan(turn.indexOf(actual))
  }
  expect(result.history.filter(message => message.type === 'assistant')).toHaveLength(2)
  expect(result.transcripts.length).toBeGreaterThan(0)
  expect(JSON.stringify(result.transcripts)).not.toContain('model_request')
  expect(JSON.stringify(result.history)).not.toContain('stream_request_start')
  const coverage = await readFile(join(coverageDir, 'lcov.info'), 'utf8')
  const engineRecord = coverage.split('end_of_record').find(record => record.split(/\r?\n/).some(line =>
    line.startsWith('SF:') && /(?:^|\/)src\/QueryEngine\.ts$/.test(line.slice(3).replace(/\\/g, '/'))))
  expect(engineRecord).toBeDefined()
  const lineHits = new Map([...engineRecord!.matchAll(/^DA:(\d+),(\d+)/gm)]
    .map(match => [Number(match[1]), Number(match[2])]))

  // Locate the actual yield in the requested case via AST; source line shifts
  // cannot accidentally turn a different covered branch into this evidence.
  const engineUrl = new URL('./QueryEngine.ts', import.meta.url)
  const source = ts.createSourceFile('QueryEngine.ts', await Bun.file(engineUrl).text(), ts.ScriptTarget.Latest, true)
  let emission: ts.ExpressionStatement | undefined
  function visit(node: ts.Node): void {
    if (ts.isCaseClause(node) && ts.isStringLiteral(node.expression) && node.expression.text === 'stream_request_start') {
      emission = node.statements.find((statement): statement is ts.ExpressionStatement =>
        ts.isExpressionStatement(statement) && ts.isYieldExpression(statement.expression))
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  expect(emission).toBeDefined()
  const firstLine = source.getLineAndCharacterOfPosition(emission!.getStart(source)).line + 1
  const lastLine = source.getLineAndCharacterOfPosition(emission!.getEnd()).line + 1
  const hits = Array.from({ length: lastLine - firstLine + 1 }, (_, index) => ({
    line: firstLine + index, hits: lineHits.get(firstLine + index) ?? 0,
  }))
  for (const hit of hits) expect(hit.hits).toBeGreaterThan(0)
  await writeFile(join(coverageDir, 'evidence.json'), JSON.stringify({
    source: 'src/QueryEngine.ts', branch: 'stream_request_start', yieldLines: hits,
    lcov: join(coverageDir, 'lcov.info'),
    scope: 'Independent child-process coverage; not merged into unified gate percentages.',
  }, null, 2) + '\n')
  console.log(`QueryEngine actual yield coverage: ${join(coverageDir, 'evidence.json')}`)
}, 60_000)
