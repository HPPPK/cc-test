#!/usr/bin/env bun

import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import ts from 'typescript'
import { loadQuarantineManifest, quarantinedPathSet } from './quarantine'
import { resolveChangedFiles, type ChangeScope } from '../pr/changed-files'

type CoverageMetric = {
  total: number
  covered: number
  pct: number
}

type CoverageSummary = {
  lines: CoverageMetric
  functions: CoverageMetric
  branches: CoverageMetric
  statements: CoverageMetric
}

type CoverageScope = {
  id: string
  title: string
  includePrefixes: string[]
  excludePrefixes?: string[]
  excludeSuffixes?: string[]
}

type SuiteCoverage = {
  id: string
  title: string
  status: 'passed' | 'failed'
  command: string[]
  durationMs: number
  summary?: CoverageSummary
  logPath: string
  error?: string
}

type CoverageThresholds = {
  schemaVersion: 1
  minimums: Record<string, Partial<Record<keyof CoverageSummary, number>>>
  targets?: Record<string, Partial<Record<keyof CoverageSummary, number>>>
  changedLines?: {
    minimumPercent: number
  }
  ratchet?: {
    baselinePath: string
    allowedDropPercent: number
  }
}

type BaselineFile = {
  schemaVersion: 1
  generatedAt?: string
  suites: Record<string, CoverageSummary>
}

type CoverageReport = {
  schemaVersion: 1
  runId: string
  startedAt: string
  finishedAt: string
  outputDir: string
  baselineRef?: string
  suites: SuiteCoverage[]
  changedLines?: ChangedLineCoverage
  targetGaps: string[]
  failures: string[]
}

type LcovRecord = {
  file: string
  linesTotal: number
  linesCovered: number
  functionsTotal: number
  functionsCovered: number
  branchesTotal: number
  branchesCovered: number
  lineHits: Map<number, number>
  functionHits: Map<string, number>
  branchHits: Map<string, number>
}

type FileLineCoverage = {
  suiteId: string
  executableLines: Set<number>
  coveredLines: Set<number>
}

type ChangedLineCoverage = {
  minimumPercent: number
  covered: number
  total: number
  pct: number
  files: Array<{
    file: string
    suiteId: string
    covered: number
    total: number
    pct: number
    reason?: string
  }>
  failures: string[]
}

const ROOT_DIR = process.cwd()
const DEFAULT_THRESHOLDS_PATH = join(ROOT_DIR, 'scripts', 'quality-gate', 'coverage-thresholds.json')

const ROOT_COVERAGE_SCOPES: CoverageScope[] = [
  {
    id: 'server-api',
    title: 'Server/API',
    includePrefixes: ['src/server/'],
    excludeSuffixes: ['.test.ts', '.test.tsx'],
  },
  {
    id: 'agent-tools',
    title: 'Agent tools',
    includePrefixes: ['src/tools/'],
    excludeSuffixes: ['.test.ts', '.test.tsx'],
  },
  {
    id: 'agent-utils',
    title: 'Agent utils',
    includePrefixes: ['src/utils/'],
    excludeSuffixes: ['.test.ts', '.test.tsx'],
  },
]

const ADAPTERS_SCOPE: CoverageScope = {
  id: 'adapters',
  title: 'IM adapters',
  includePrefixes: ['adapters/'],
  excludePrefixes: ['adapters/node_modules/'],
  excludeSuffixes: ['.test.ts', '.test.tsx', '.d.ts'],
}

const DESKTOP_SCOPE: CoverageScope = {
  id: 'desktop',
  title: 'Desktop React',
  includePrefixes: ['desktop/src/'],
  excludePrefixes: [
    'desktop/src/mocks/',
    'desktop/src/types/',
  ],
  excludeSuffixes: ['.test.ts', '.test.tsx', '.d.ts', 'vite-env.d.ts', '.css'],
}

const CHANGED_LINE_SCOPES = [
  ...ROOT_COVERAGE_SCOPES,
  ADAPTERS_SCOPE,
  DESKTOP_SCOPE,
]

function nowId() {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

function parseArgs(argv: string[]) {
  const args = new Map<string, string | boolean>()
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (!arg.startsWith('--')) continue
    const next = argv[index + 1]
    if (next && !next.startsWith('--')) {
      args.set(arg, next)
      index += 1
    } else {
      args.set(arg, true)
    }
  }
  return args
}

function pct(covered: number, total: number) {
  return total === 0 ? 100 : Number(((covered / total) * 100).toFixed(2))
}

function metric(covered: number, total: number): CoverageMetric {
  return { covered, total, pct: pct(covered, total) }
}

function normalize(path: string, rootDir = ROOT_DIR) {
  return relative(rootDir, path).split(sep).join('/')
}

function normalizeCoveragePath(path: string, rootDir = ROOT_DIR) {
  const normalized = path.replace(/\\/g, '/')
  if (normalized.startsWith('/')) {
    return relative(rootDir, normalized).split(sep).join('/')
  }
  return normalized.replace(/^\.\//, '')
}

export function prefixRelativeLcovSourcePaths(content: string, prefix: string) {
  const normalizedPrefix = prefix.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  return content.replace(/^SF:(.+)$/gm, (line, sourcePath: string) => {
    const normalizedSourcePath = String(sourcePath).replace(/\\/g, '/').replace(/^\.\//, '')
    if (
      normalizedSourcePath.startsWith('/') ||
      /^[A-Za-z]:\//.test(normalizedSourcePath) ||
      normalizedSourcePath.startsWith(`${normalizedPrefix}/`)
    ) {
      return line
    }
    return `SF:${normalizedPrefix}/${normalizedSourcePath}`
  })
}

function matchesScope(file: string, scope: CoverageScope) {
  const normalized = file.replace(/\\/g, '/')
  if (!scope.includePrefixes.some((prefix) => normalized.startsWith(prefix))) {
    return false
  }
  if (scope.excludePrefixes?.some((prefix) => normalized.startsWith(prefix))) {
    return false
  }
  if (scope.excludeSuffixes?.some((suffix) => normalized.endsWith(suffix))) {
    return false
  }
  return true
}

function walkTestFiles(path: string, files: string[], excluded: ReadonlySet<string>, rootDir = ROOT_DIR) {
  const stat = statSync(path)
  if (stat.isDirectory()) {
    for (const entry of readdirSync(path)) {
      walkTestFiles(join(path, entry), files, excluded, rootDir)
    }
    return
  }
  if (!stat.isFile()) return

  const normalized = normalize(path, rootDir)
  if (/\.test\.tsx?$/.test(normalized) && !excluded.has(normalized)) {
    files.push(normalized)
  }
}

export function collectServerTestFiles(
  rootDir = ROOT_DIR,
  excluded: ReadonlySet<string> = quarantinedPathSet(loadQuarantineManifest(undefined, { enforceReviewDate: true })),
) {
  const files: string[] = []
  // Coverage must observe the same core/UI contract suites as the verification
  // runners; limiting this to server/tools/utils silently drops their evidence.
  walkTestFiles(join(rootDir, 'src'), files, excluded, rootDir)
  return files.sort()
}

function parseLcovRecords(content: string, options: {
  rootDir?: string
  scope?: CoverageScope
} = {}) {
  const records: LcovRecord[] = []
  let current: LcovRecord | null = null

  function flush() {
    if (!current) return
    if (!options.scope || matchesScope(current.file, options.scope)) {
      records.push(current)
    }
    current = null
  }

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === 'end_of_record') {
      flush()
      continue
    }
    if (line.startsWith('SF:')) {
      flush()
      current = {
        file: normalizeCoveragePath(line.slice(3), options.rootDir),
        linesTotal: 0,
        linesCovered: 0,
        functionsTotal: 0,
        functionsCovered: 0,
        branchesTotal: 0,
        branchesCovered: 0,
        lineHits: new Map(),
        functionHits: new Map(),
        branchHits: new Map(),
      }
      continue
    }
    if (!current) continue
    if (line.startsWith('LF:')) current.linesTotal += Number(line.slice(3)) || 0
    if (line.startsWith('LH:')) current.linesCovered += Number(line.slice(3)) || 0
    if (line.startsWith('FNF:')) current.functionsTotal += Number(line.slice(4)) || 0
    if (line.startsWith('FNH:')) current.functionsCovered += Number(line.slice(4)) || 0
    if (line.startsWith('BRF:')) current.branchesTotal += Number(line.slice(4)) || 0
    if (line.startsWith('BRH:')) current.branchesCovered += Number(line.slice(4)) || 0
    if (line.startsWith('FNDA:')) {
      const [hits, ...nameParts] = line.slice(5).split(',')
      const name = nameParts.join(',').trim()
      if (name) {
        current.functionHits.set(name, (current.functionHits.get(name) ?? 0) + (Number(hits) || 0))
      }
    }
    if (line.startsWith('BRDA:')) {
      const parts = line.slice(5).split(',')
      if (parts.length >= 4) {
        const hits = parts[3] === '-' ? 0 : Number(parts[3]) || 0
        const key = parts.slice(0, 3).join(',')
        current.branchHits.set(key, (current.branchHits.get(key) ?? 0) + hits)
      }
    }
    if (line.startsWith('DA:')) {
      const [lineNumber, hits] = line.slice(3).split(',')
      const parsedLine = Number(lineNumber)
      if (Number.isFinite(parsedLine)) {
        current.lineHits.set(parsedLine, (current.lineHits.get(parsedLine) ?? 0) + (Number(hits) || 0))
      }
    }
  }

  flush()
  return records
}

function summarizeLcovRecords(records: LcovRecord[]): CoverageSummary {
  let linesTotal = 0
  let linesCovered = 0
  let functionsTotal = 0
  let functionsCovered = 0
  let branchesTotal = 0
  let branchesCovered = 0

  for (const record of records) {
    linesTotal += record.linesTotal || record.lineHits.size
    linesCovered += record.linesCovered || [...record.lineHits.values()].filter((hits) => hits > 0).length
    functionsTotal += record.functionsTotal || record.functionHits.size
    functionsCovered += record.functionsCovered || [...record.functionHits.values()].filter((hits) => hits > 0).length
    branchesTotal += record.branchesTotal || record.branchHits.size
    branchesCovered += record.branchesCovered || [...record.branchHits.values()].filter((hits) => hits > 0).length
  }

  return {
    lines: metric(linesCovered, linesTotal),
    functions: metric(functionsCovered, functionsTotal),
    branches: metric(branchesCovered, branchesTotal),
    statements: metric(linesCovered, linesTotal),
  }
}

export function parseLcov(content: string, options: {
  rootDir?: string
  scope?: CoverageScope
} = {}): CoverageSummary {
  return summarizeLcovRecords(parseLcovRecords(content, options))
}

function lcovLineCoverage(content: string, suiteId: string, scope: CoverageScope, rootDir = ROOT_DIR) {
  const coverage = new Map<string, FileLineCoverage>()
  for (const record of parseLcovRecords(content, { rootDir, scope })) {
    const current = coverage.get(record.file)
    const executableLines = current?.executableLines ?? new Set<number>()
    const coveredLines = current?.coveredLines ?? new Set<number>()
    for (const [line, hits] of record.lineHits) {
      executableLines.add(line)
      if (hits > 0) {
        coveredLines.add(line)
      }
    }
    coverage.set(record.file, { suiteId, executableLines, coveredLines })
  }
  return coverage
}

function parseVitestSummary(path: string): CoverageSummary {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as {
    total: Record<string, { total: number; covered: number; pct: number }>
  }
  const total = raw.total
  return {
    lines: metric(total.lines.covered, total.lines.total),
    functions: metric(total.functions.covered, total.functions.total),
    branches: metric(total.branches.covered, total.branches.total),
    statements: metric(total.statements.covered, total.statements.total),
  }
}

async function runCommand(command: string[], cwd: string, logPath: string) {
  const started = Date.now()
  mkdirSync(dirname(logPath), { recursive: true })
  const logFd = openSync(logPath, 'w')
  try {
    writeSync(logFd, `$ ${command.join(' ')}\n`)
    // Bun's synchronous coverage text reporter must not write to nonblocking
    // pipes. Share a regular log file for both streams without buffering them.
    const proc = Bun.spawn(command, { cwd, stdout: logFd, stderr: logFd })
    const exitCode = await proc.exited
    return { exitCode, durationMs: Date.now() - started }
  } finally {
    closeSync(logFd)
  }
}

async function runSuite(
  id: string,
  title: string,
  command: string[],
  cwd: string,
  suiteDir: string,
  readSummary: () => CoverageSummary,
): Promise<SuiteCoverage> {
  mkdirSync(suiteDir, { recursive: true })
  const logPath = join(suiteDir, 'coverage.log')
  const result = await runCommand(command, cwd, logPath)
  if (result.exitCode !== 0) {
    return {
      id,
      title,
      status: 'failed',
      command,
      durationMs: result.durationMs,
      logPath,
      error: `coverage command exited with ${result.exitCode}`,
    }
  }

  try {
    return {
      id,
      title,
      status: 'passed',
      command,
      durationMs: result.durationMs,
      logPath,
      summary: readSummary(),
    }
  } catch (error) {
    return {
      id,
      title,
      status: 'failed',
      command,
      durationMs: result.durationMs,
      logPath,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

export function mergeLcovFiles(paths: string[], rootDir: string) {
  const recordsByFile = new Map<string, LcovRecord>()

  for (const coveragePath of paths) {
    if (!existsSync(coveragePath)) continue
    const content = readFileSync(coveragePath, 'utf8')
    for (const record of parseLcovRecords(content, { rootDir })) {
      const current = recordsByFile.get(record.file)
      if (!current) {
        recordsByFile.set(record.file, {
          ...record,
          lineHits: new Map(record.lineHits),
          functionHits: new Map(record.functionHits),
          branchHits: new Map(record.branchHits),
        })
        continue
      }

      for (const [line, hits] of record.lineHits) {
        current.lineHits.set(line, (current.lineHits.get(line) ?? 0) + hits)
      }
      for (const [name, hits] of record.functionHits) {
        current.functionHits.set(name, (current.functionHits.get(name) ?? 0) + hits)
      }
      for (const [branch, hits] of record.branchHits) {
        current.branchHits.set(branch, (current.branchHits.get(branch) ?? 0) + hits)
      }
      // Bun's LCOV output currently exposes aggregate FNF/FNH and BRF/BRH counts
      // without individual FNDA/BRDA identifiers. Retain the best per-file run
      // rather than summing duplicate full-file inventories from isolated runs.
      current.functionsTotal = Math.max(current.functionsTotal, record.functionsTotal)
      current.functionsCovered = Math.max(current.functionsCovered, record.functionsCovered)
      current.branchesTotal = Math.max(current.branchesTotal, record.branchesTotal)
      current.branchesCovered = Math.max(current.branchesCovered, record.branchesCovered)
    }
  }

  return [...recordsByFile.values()]
    .sort((a, b) => a.file.localeCompare(b.file))
    .map((record) => {
      const lines = [
        'TN:',
        `SF:${record.file}`,
        ...[...record.functionHits.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, hits]) => `FNDA:${hits},${name}`),
        `FNF:${record.functionsTotal || record.functionHits.size}`,
        `FNH:${record.functionsCovered || [...record.functionHits.values()].filter((hits) => hits > 0).length}`,
        ...[...record.branchHits.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([branch, hits]) => `BRDA:${branch},${hits}`),
        `BRF:${record.branchesTotal || record.branchHits.size}`,
        `BRH:${record.branchesCovered || [...record.branchHits.values()].filter((hits) => hits > 0).length}`,
        ...[...record.lineHits.entries()].sort(([a], [b]) => a - b).map(([line, hits]) => `DA:${line},${hits}`),
        `LF:${record.lineHits.size}`,
        `LH:${[...record.lineHits.values()].filter((hits) => hits > 0).length}`,
        'end_of_record',
      ]
      return lines.join('\n')
    })
    .join('\n') + (recordsByFile.size > 0 ? '\n' : '')
}

/**
 * Some Windows filesystem/Git worktree tests legitimately exceed Bun's default
 * 20-second limit under coverage instrumentation. Keep the gate finite, but do
 * not convert a healthy slow test into a missing-coverage failure.
 */
export const ROOT_COVERAGE_TIMEOUT_MS = 60_000

/**
 * Match check:server's process-per-file isolation. Bun --isolate resets module
 * scopes, but native process state such as cwd can still leak between files.
 */
export async function runRootCoverage(testFiles: string[], rootDir: string, outputDir: string) {
  const started = Date.now()
  const rootDirPath = join(outputDir, 'root-server')
  const perFileDir = join(rootDirPath, 'per-file')
  const logPath = join(rootDirPath, 'coverage.log')
  mkdirSync(perFileDir, { recursive: true })

  const lcovPaths: string[] = []
  const logParts: string[] = []
  let exitCode = 0
  const commandPrefix = ['bun', 'test', `--timeout=${ROOT_COVERAGE_TIMEOUT_MS}`, '--coverage', '--coverage-reporter=lcov', '--coverage-reporter=text']

  for (const [index, testFile] of testFiles.entries()) {
    const fileCoverageDir = join(perFileDir, String(index).padStart(3, '0'))
    const command = [...commandPrefix, '--coverage-dir', fileCoverageDir, resolve(rootDir, testFile)]
    const fileLogPath = join(fileCoverageDir, 'coverage.log')
    const result = await runCommand(command, rootDir, fileLogPath)
    lcovPaths.push(join(fileCoverageDir, 'lcov.info'))
    const log = readFileSync(fileLogPath, 'utf8')
    logParts.push(`\n# ${testFile}\n${log}`)
    if (result.exitCode !== 0) {
      exitCode = result.exitCode
    }
  }

  writeFileSync(logPath, logParts.join('\n'))
  const lcovPath = join(rootDirPath, 'lcov.info')
  if (exitCode === 0) {
    writeFileSync(lcovPath, mergeLcovFiles(lcovPaths, rootDir))
  }

  // The exact executed commands are in each file's log; preserve an explicit
  // per-file description in the existing report command field.
  const command = [...commandPrefix, ...testFiles.map((file) => `<separate:${file}>`)]
  return { exitCode, durationMs: Date.now() - started, logPath, lcovPath, command }
}

function loadThresholds(path = DEFAULT_THRESHOLDS_PATH): CoverageThresholds {
  if (!existsSync(path)) {
    return { schemaVersion: 1, minimums: {} }
  }
  return JSON.parse(readFileSync(path, 'utf8')) as CoverageThresholds
}

function readGitFile(rootDir: string, ref: string, filePath: string) {
  const gitPath = filePath.startsWith('/')
    ? relative(rootDir, filePath).split(sep).join('/')
    : filePath.replace(/\\/g, '/').replace(/^\.\//, '')
  const proc = Bun.spawnSync(['git', 'show', `${ref}:${gitPath}`], {
    cwd: rootDir,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (proc.exitCode !== 0) {
    return null
  }
  return new TextDecoder().decode(proc.stdout)
}

export function parseChangedLinesFromDiff(diff: string) {
  const changed = new Map<string, Set<number>>()
  let currentFile: string | null = null
  let nextLine = 0

  for (const rawLine of diff.split(/\r?\n/)) {
    if (rawLine.startsWith('+++ ')) {
      const file = rawLine.slice(4).trim()
      currentFile = file === '/dev/null' ? null : file.replace(/^b\//, '')
      continue
    }

    const hunk = rawLine.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/)
    if (hunk) {
      nextLine = Number(hunk[1])
      continue
    }

    if (!currentFile || nextLine === 0) continue
    if (rawLine.startsWith('+++')) continue
    if (rawLine.startsWith('+')) {
      let lines = changed.get(currentFile)
      if (!lines) {
        lines = new Set()
        changed.set(currentFile, lines)
      }
      lines.add(nextLine)
      nextLine += 1
      continue
    }
    if (rawLine.startsWith('-')) continue
    if (rawLine.length > 0) {
      nextLine += 1
    }
  }

  return changed
}

function gitOutput(rootDir: string, args: string[]) {
  const proc = Bun.spawnSync(['git', '-c', 'core.quotepath=false', ...args], {
    cwd: rootDir,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (proc.exitCode !== 0) return null
  return new TextDecoder().decode(proc.stdout)
}

export async function collectChangedLines(rootDir: string, baseRef?: string, scope: ChangeScope = process.env.QUALITY_GATE_CHANGE_SCOPE === 'branch' ? 'branch' : 'local') {
  const selection = await resolveChangedFiles([], { rootDir, baseRef, scope })
  const hasHead = Boolean(gitOutput(rootDir, ['rev-parse', '--verify', 'HEAD']))
  const base = selection.source === 'working-tree' ? 'HEAD'
    : gitOutput(rootDir, ['merge-base', selection.baseRef!, 'HEAD'])?.trim()
  if (hasHead && !base) throw new Error(`Cannot resolve coverage comparison base: ${selection.baseRef}`)
  // One diff against the merge base accounts for local insertions shifting
  // committed lines. Merging base...HEAD counters with HEAD edits cannot.
  const diff = hasHead ? gitOutput(rootDir, ['diff', '--unified=0', '--no-ext-diff', base!, '--']) : ''
  if (diff === null) throw new Error(`Cannot read coverage diff against ${base}`)
  const changed = parseChangedLinesFromDiff(diff)
  for (const file of hasHead ? selection.untrackedFiles : selection.files) {
    if (!/\.[cm]?[jt]sx?$/.test(file)) continue
    const absolute = join(rootDir, file)
    if (!existsSync(absolute) || !statSync(absolute).isFile()) continue
    changed.set(file, new Set(readFileSync(absolute, 'utf8').split(/\r?\n/).map((_, index) => index + 1)))
  }
  return changed
}

/**
 * LCOV can assign DA counters to erased types and comment-only lines. Use the
 * parsed source tokens to rule those out, without discarding runtime tokens
 * that share their line with a comment or type annotation.
 */
export function runtimeSourceLines(source: string, file: string): Set<number> | null {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : file.endsWith('.jsx') ? ts.ScriptKind.JSX : ts.ScriptKind.TS)
  // Failed parsing must not make changed runtime code disappear from the gate.
  if ((ast as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics.length > 0) return null
  const lines = new Set<number>()
  if (ast.isDeclarationFile) return lines

  function visit(node: ts.Node): void {
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isIndexSignatureDeclaration(node)) return
    if (ts.canHaveModifiers(node) && ts.getModifiers(node)?.some(modifier => modifier.kind === ts.SyntaxKind.DeclareKeyword)) return
    if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node)) && !node.body) return
    if (ts.isImportEqualsDeclaration(node) && node.isTypeOnly) return
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause
      const bindings = clause?.namedBindings
      if (clause?.isTypeOnly || (clause && !clause.name && bindings && ts.isNamedImports(bindings) && bindings.elements.length > 0 && bindings.elements.every(item => item.isTypeOnly))) return
    }
    if (ts.isExportDeclaration(node)) {
      const clause = node.exportClause
      if (node.isTypeOnly || (clause && ts.isNamedExports(clause) && clause.elements.length > 0 && clause.elements.every(item => item.isTypeOnly))) return
    }
    if ((ts.isImportSpecifier(node) || ts.isExportSpecifier(node)) && node.isTypeOnly) return
    if (node.kind === ts.SyntaxKind.CommaToken && (ts.isNamedImports(node.parent) || ts.isNamedExports(node.parent))) return
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return
    // A block's closing delimiter has no runtime operation. Bun can still emit
    // a zero-hit DA entry for it after an awaited catch/loop continuation.
    if (node.kind === ts.SyntaxKind.CloseBraceToken && ts.isBlock(node.parent)) return
    if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isTypeAssertionExpression(node) || ts.isNonNullExpression(node)) {
      visit(node.expression)
      return
    }
    // extends Base executes at runtime; its generic arguments and implements
    // clauses are erased, even though both use ExpressionWithTypeArguments.
    if (ts.isExpressionWithTypeArguments(node)) {
      if (ts.isHeritageClause(node.parent) && node.parent.token === ts.SyntaxKind.ExtendsKeyword) visit(node.expression)
      return
    }
    if (ts.isTypeNode(node)) return
    const children = node.getChildren(ast)
    if (children.length > 0) {
      for (const child of children) visit(child)
      return
    }
    const start = node.getStart(ast)
    const end = node.getEnd()
    if (start >= end || node.kind === ts.SyntaxKind.EndOfFileToken) return
    const firstLine = ast.getLineAndCharacterOfPosition(start).line
    const lastLine = ast.getLineAndCharacterOfPosition(end - 1).line
    // Multiline template/string tokens are runtime content, including lines
    // whose text happens to resemble a comment.
    for (let line = firstLine; line <= lastLine; line += 1) lines.add(line + 1)
  }

  visit(ast)
  return lines
}

export function evaluateChangedLineCoverage(
  changedLines: Map<string, Set<number>>,
  coverageByFile: Map<string, FileLineCoverage>,
  scopes: CoverageScope[],
  minimumPercent: number,
  options: { rootDir?: string; readSource?: (file: string) => string | null } = {},
): ChangedLineCoverage {
  const files: ChangedLineCoverage['files'] = []
  let total = 0
  let covered = 0

  for (const [file, lines] of [...changedLines.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    // Static fixtures/config are data; malformed executable source is still
    // counted below and cannot disappear merely because parsing fails.
    if (!/\.[cm]?[jt]sx?$/.test(file)) continue
    const scope = scopes.find((candidate) => matchesScope(file, candidate))
    if (!scope) continue

    let source: string | null = null
    try {
      source = options.readSource
        ? options.readSource(file)
        : readFileSync(join(options.rootDir ?? ROOT_DIR, file), 'utf8')
    } catch {
      // Missing source is not grounds to waive its coverage requirement.
    }
    const runtimeLines = source === null ? null : runtimeSourceLines(source, file)
    const candidateLines = [...lines].filter(line => runtimeLines === null || runtimeLines.has(line))
    if (candidateLines.length === 0) continue
    const fileCoverage = coverageByFile.get(file)
    if (!fileCoverage) {
      const lineCount = candidateLines.length
      total += lineCount
      files.push({
        file,
        suiteId: scope.id,
        covered: 0,
        total: lineCount,
        pct: 0,
        reason: 'no coverage data for changed source file',
      })
      continue
    }

    const executableChangedLines = candidateLines.filter((line) => fileCoverage.executableLines.has(line))
    if (executableChangedLines.length === 0) continue
    const fileCovered = executableChangedLines.filter((line) => fileCoverage.coveredLines.has(line)).length
    total += executableChangedLines.length
    covered += fileCovered
    files.push({
      file,
      suiteId: fileCoverage.suiteId,
      covered: fileCovered,
      total: executableChangedLines.length,
      pct: pct(fileCovered, executableChangedLines.length),
    })
  }

  const coverage = pct(covered, total)
  const failures = total > 0 && coverage + Number.EPSILON < minimumPercent
    ? [`changed-lines: coverage ${coverage}% is below minimum ${minimumPercent}%`]
    : []

  return {
    minimumPercent,
    covered,
    total,
    pct: coverage,
    files,
    failures,
  }
}

function loadBaseline(path: string, rootDir = ROOT_DIR, baselineRef?: string): BaselineFile | null {
  if (baselineRef) {
    const raw = readGitFile(rootDir, baselineRef, path)
    return raw ? JSON.parse(raw) as BaselineFile : null
  }

  const resolved = path.startsWith('/') ? path : join(rootDir, path)
  if (!existsSync(resolved)) return null
  return JSON.parse(readFileSync(resolved, 'utf8')) as BaselineFile
}

export function evaluateThresholds(
  suites: SuiteCoverage[],
  thresholds: CoverageThresholds,
  rootDir = ROOT_DIR,
  baselineRef?: string,
) {
  const failures: string[] = []
  const baseline = thresholds.ratchet?.baselinePath
    ? loadBaseline(thresholds.ratchet.baselinePath, rootDir, baselineRef)
    : null
  const allowedDrop = thresholds.ratchet?.allowedDropPercent ?? 0

  for (const suite of suites) {
    if (suite.status !== 'passed' || !suite.summary) {
      failures.push(`${suite.id}: ${suite.error ?? 'coverage suite failed'}`)
      continue
    }

    const minimums = thresholds.minimums[suite.id] ?? {}
    for (const [metricName, minimum] of Object.entries(minimums)) {
      const actual = suite.summary[metricName as keyof CoverageSummary].pct
      if (actual + Number.EPSILON < minimum) {
        failures.push(`${suite.id}: ${metricName} coverage ${actual}% is below minimum ${minimum}%`)
      }
    }

    const baselineSummary = baseline?.suites[suite.id]
    if (!baselineSummary) continue
    for (const metricName of ['lines', 'functions', 'branches', 'statements'] as const) {
      const actual = suite.summary[metricName].pct
      const expected = baselineSummary[metricName].pct - allowedDrop
      if (actual + Number.EPSILON < expected) {
        failures.push(`${suite.id}: ${metricName} coverage ${actual}% dropped below baseline ${baselineSummary[metricName].pct}%`)
      }
    }
  }

  return failures
}

function evaluateTargetGaps(suites: SuiteCoverage[], thresholds: CoverageThresholds) {
  const gaps: string[] = []
  for (const suite of suites) {
    if (suite.status !== 'passed' || !suite.summary) continue
    const targets = thresholds.targets?.[suite.id] ?? {}
    for (const [metricName, target] of Object.entries(targets)) {
      const actual = suite.summary[metricName as keyof CoverageSummary].pct
      if (actual + Number.EPSILON < target) {
        gaps.push(`${suite.id}: ${metricName} coverage ${actual}% is below target ${target}%`)
      }
    }
  }
  return gaps
}

function renderReport(report: CoverageReport) {
  const lines = [
    '# Coverage Report',
    '',
    `- Run: ${report.runId}`,
    `- Started: ${report.startedAt}`,
    `- Finished: ${report.finishedAt}`,
    `- Output: ${report.outputDir}`,
    ...(report.baselineRef ? [`- Baseline ref: ${report.baselineRef}`] : []),
    '',
    '| Suite | Status | Lines | Functions | Branches | Statements |',
    '| --- | --- | ---: | ---: | ---: | ---: |',
  ]

  for (const suite of report.suites) {
    const summary = suite.summary
    lines.push(`| ${[
      suite.title,
      suite.status,
      summary ? `${summary.lines.pct}%` : '-',
      summary ? `${summary.functions.pct}%` : '-',
      summary ? `${summary.branches.pct}%` : '-',
      summary ? `${summary.statements.pct}%` : '-',
    ].join(' | ')} |`)
  }

  lines.push('', '## Changed Lines', '')
  if (!report.changedLines) {
    lines.push('- not evaluated')
  } else if (report.changedLines.total === 0) {
    lines.push(`- No changed executable production lines matched the coverage scopes. Minimum: ${report.changedLines.minimumPercent}%`)
  } else {
    lines.push(
      `- Coverage: ${report.changedLines.pct}% (${report.changedLines.covered}/${report.changedLines.total})`,
      `- Minimum: ${report.changedLines.minimumPercent}%`,
      '',
      '| File | Suite | Lines | Reason |',
      '| --- | --- | ---: | --- |',
    )
    for (const file of report.changedLines.files) {
      lines.push(`| ${file.file} | ${file.suiteId} | ${file.pct}% (${file.covered}/${file.total}) | ${file.reason ?? '-'} |`)
    }
  }

  lines.push('', '## Target Gaps', '')
  if (report.targetGaps.length === 0) {
    lines.push('- none')
  } else {
    for (const gap of report.targetGaps) {
      lines.push(`- ${gap}`)
    }
  }

  lines.push('', '## Failures', '')
  if (report.failures.length === 0) {
    lines.push('- none')
  } else {
    for (const failure of report.failures) {
      lines.push(`- ${failure}`)
    }
  }

  return lines.join('\n') + '\n'
}

export async function runCoverageGate(options: {
  rootDir?: string
  artifactsDir?: string
  runId?: string
  thresholdsPath?: string
  baselineRef?: string
  changedBaseRef?: string
} = {}) {
  const rootDir = options.rootDir ?? ROOT_DIR
  const runId = options.runId ?? nowId()
  const outputDir = join(options.artifactsDir ?? join(rootDir, 'artifacts', 'coverage'), runId)
  const startedAt = new Date().toISOString()
  const baselineRef = options.baselineRef ?? process.env.COVERAGE_BASE_REF
  mkdirSync(outputDir, { recursive: true })

  const serverFiles = collectServerTestFiles(rootDir)
  const suites: SuiteCoverage[] = []
  const coverageByFile = new Map<string, FileLineCoverage>()

  const rootResult = await runRootCoverage(serverFiles, rootDir, outputDir)
  const rootCommand = rootResult.command
  const rootLogPath = rootResult.logPath
  const rootLcovPath = rootResult.lcovPath
  const rootLcov = rootResult.exitCode === 0 && existsSync(rootLcovPath)
    ? readFileSync(rootLcovPath, 'utf8')
    : ''
  for (const scope of ROOT_COVERAGE_SCOPES) {
    const summary = rootResult.exitCode === 0
      ? parseLcov(rootLcov, { rootDir, scope })
      : undefined
    suites.push({
      id: scope.id,
      title: scope.title,
      status: rootResult.exitCode === 0 ? 'passed' : 'failed',
      command: rootCommand,
      durationMs: rootResult.durationMs,
      logPath: rootLogPath,
      ...(summary ? { summary } : {}),
      ...(rootResult.exitCode !== 0 ? { error: `coverage command exited with ${rootResult.exitCode}` } : {}),
    })
    if (rootResult.exitCode === 0) {
      for (const [file, coverage] of lcovLineCoverage(rootLcov, scope.id, scope, rootDir)) {
        coverageByFile.set(file, coverage)
      }
    }
  }

  const adapters = await runSuite(
    'adapters',
    'IM adapters',
    ['bun', 'test', '--coverage', '--coverage-reporter=lcov', '--coverage-reporter=text', '--coverage-dir', join(outputDir, 'adapters')],
    join(rootDir, 'adapters'),
    join(outputDir, 'adapters'),
    () => parseLcov(readFileSync(join(outputDir, 'adapters', 'lcov.info'), 'utf8')),
  )
  suites.push(adapters)
  const adaptersLcovPath = join(outputDir, 'adapters', 'lcov.info')
  if (adapters.status === 'passed' && existsSync(adaptersLcovPath)) {
    const adaptersLcov = prefixRelativeLcovSourcePaths(readFileSync(adaptersLcovPath, 'utf8'), 'adapters')
    for (const [file, coverage] of lcovLineCoverage(adaptersLcov, 'adapters', ADAPTERS_SCOPE, rootDir)) {
      coverageByFile.set(file, coverage)
    }
  }

  const desktop = await runSuite(
    'desktop',
    'Desktop React',
    [
      'bun',
      'run',
      'test',
      '--',
      '--run',
      '--coverage',
      '--coverage.reporter=json-summary',
      '--coverage.reporter=lcov',
      `--coverage.reportsDirectory=${join(outputDir, 'desktop')}`,
      '--testTimeout=20000',
    ],
    join(rootDir, 'desktop'),
    join(outputDir, 'desktop'),
    () => parseVitestSummary(join(outputDir, 'desktop', 'coverage-summary.json')),
  )
  suites.push(desktop)
  const desktopLcovPath = join(outputDir, 'desktop', 'lcov.info')
  if (desktop.status === 'passed' && existsSync(desktopLcovPath)) {
    const desktopLcov = prefixRelativeLcovSourcePaths(readFileSync(desktopLcovPath, 'utf8'), 'desktop')
    for (const [file, coverage] of lcovLineCoverage(desktopLcov, 'desktop', DESKTOP_SCOPE, rootDir)) {
      coverageByFile.set(file, coverage)
    }
  }

  const thresholds = loadThresholds(options.thresholdsPath ?? join(rootDir, 'scripts', 'quality-gate', 'coverage-thresholds.json'))
  const failures = evaluateThresholds(suites, thresholds, rootDir, baselineRef)
  const changedLineMinimum = thresholds.changedLines?.minimumPercent
  const changedLines = typeof changedLineMinimum === 'number'
    ? evaluateChangedLineCoverage(
      await collectChangedLines(rootDir, options.changedBaseRef ?? process.env.COVERAGE_BASE_REF),
      coverageByFile,
      CHANGED_LINE_SCOPES,
      changedLineMinimum,
      { rootDir },
    )
    : undefined
  if (changedLines) {
    failures.push(...changedLines.failures)
  }
  const targetGaps = evaluateTargetGaps(suites, thresholds)
  const report: CoverageReport = {
    schemaVersion: 1,
    runId,
    startedAt,
    finishedAt: new Date().toISOString(),
    outputDir,
    ...(baselineRef ? { baselineRef } : {}),
    suites,
    ...(changedLines ? { changedLines } : {}),
    targetGaps,
    failures,
  }

  writeFileSync(join(outputDir, 'coverage-report.json'), JSON.stringify(report, null, 2) + '\n')
  writeFileSync(join(outputDir, 'coverage-report.md'), renderReport(report))
  return report
}

if (import.meta.main) {
  const args = parseArgs(process.argv.slice(2))
  const report = await runCoverageGate({
    artifactsDir: typeof args.get('--artifacts-dir') === 'string' ? String(args.get('--artifacts-dir')) : undefined,
    runId: typeof args.get('--run-id') === 'string' ? String(args.get('--run-id')) : undefined,
    thresholdsPath: typeof args.get('--thresholds') === 'string' ? String(args.get('--thresholds')) : undefined,
    baselineRef: typeof args.get('--baseline-ref') === 'string' ? String(args.get('--baseline-ref')) : undefined,
    changedBaseRef: typeof args.get('--changed-base') === 'string' ? String(args.get('--changed-base')) : undefined,
  })
  console.log(`Coverage report: ${report.outputDir}/coverage-report.md`)
  console.log(`Summary: passed=${report.suites.filter((suite) => suite.status === 'passed').length} failed=${report.failures.length}`)
  if (report.failures.length > 0) {
    process.exit(1)
  }
}
