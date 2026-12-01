import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { changedFilesForLocalPrCheck } from './changed-files'

let originalCwd: string
let originalBaseRef: string | undefined
let tempDir: string

function runGit(args: string[]) {
  const result = Bun.spawnSync(['git', ...args], {
    cwd: tempDir,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (result.exitCode !== 0) {
    throw new Error(new TextDecoder().decode(result.stderr) || new TextDecoder().decode(result.stdout))
  }
}

function writeFile(relativePath: string, content: string) {
  const filePath = join(tempDir, relativePath)
  mkdirSync(join(filePath, '..'), { recursive: true })
  writeFileSync(filePath, content)
}

function commit(message: string) {
  runGit(['add', '.'])
  runGit(['commit', '-m', message])
}

describe('changedFilesForLocalPrCheck', () => {
  beforeEach(() => {
    originalCwd = process.cwd()
    originalBaseRef = process.env.PR_BASE_REF
    delete process.env.PR_BASE_REF
    tempDir = mkdtempSync(join(tmpdir(), 'cc-jiangxia-changed-files-'))
    process.chdir(tempDir)
    runGit(['init', '-b', 'main'])
    runGit(['config', 'user.email', 'test@example.com'])
    runGit(['config', 'user.name', 'Test User'])
    writeFile('README.md', '# test\n')
    commit('base')
  }, 30_000)

  afterEach(() => {
    process.chdir(originalCwd)
    if (originalBaseRef === undefined) {
      delete process.env.PR_BASE_REF
    } else {
      process.env.PR_BASE_REF = originalBaseRef
    }
    rmSync(tempDir, { recursive: true, force: true })
  }, 30_000)

  test('uses only local changes in a dirty detached worktree', async () => {
    writeFile('scripts/quality-gate/coverage-thresholds.json', '{}\n')
    commit('historical policy change')
    runGit(['checkout', '--detach', 'HEAD'])
    writeFile('src/server/current.ts', 'export const current = true\n')

    await expect(changedFilesForLocalPrCheck()).resolves.toEqual(['src/server/current.ts'])
  }, 30_000)

  test('local verification excludes old branch commits when the worktree has edits', async () => {
    runGit(['checkout', '-b', 'feature/test'])
    writeFile('src/server/committed.ts', 'export const committed = true\n')
    commit('feature change')
    writeFile('desktop/src/local.ts', 'export const local = true\n')

    await expect(changedFilesForLocalPrCheck()).resolves.toEqual([
      'desktop/src/local.ts',
    ])
  }, 30_000)

  test('merge scope retains branch commits as well as worktree edits', async () => {
    runGit(['checkout', '-b', 'feature/test'])
    writeFile('src/server/committed.ts', 'export const committed = true\n')
    commit('feature change')
    writeFile('desktop/src/local.ts', 'export const local = true\n')
    await expect(changedFilesForLocalPrCheck([], { scope: 'branch' })).resolves.toEqual([
      'src/server/committed.ts', 'desktop/src/local.ts',
    ])
  }, 30_000)

  test('clean release branches compare with their tracking branch instead of main', async () => {
    runGit(['checkout', '-b', 'release/test'])
    writeFile('historical-release.ts', 'export const old = true\n')
    commit('old release history')
    runGit(['branch', 'release-base'])
    runGit(['branch', '--set-upstream-to=release-base'])
    writeFile('current-commit.ts', 'export const current = true\n')
    commit('current release change')
    await expect(changedFilesForLocalPrCheck()).resolves.toEqual(['current-commit.ts'])
  }, 30_000)

  test('explicit bases include committed and uncommitted changes even for local verification', async () => {
    runGit(['checkout', '-b', 'feature/test'])
    writeFile('committed.ts', 'export const committed = true\n')
    commit('committed')
    writeFile('uncommitted.ts', 'export const current = true\n')
    process.env.PR_BASE_REF = 'main'
    await expect(changedFilesForLocalPrCheck()).resolves.toEqual(['committed.ts', 'uncommitted.ts'])
    process.env.PR_BASE_REF = 'missing-explicit-base'
    await expect(changedFilesForLocalPrCheck()).rejects.toThrow('missing-explicit-base')
  }, 30_000)

  test('keeps Unicode and whitespace paths unquoted across staged, unstaged and untracked changes', async () => {
    writeFile('已有 文件.ts', 'export const before = true\n')
    commit('Unicode file')
    writeFile('已有 文件.ts', 'export const after = true\n')
    writeFile('新建 文件.ts', 'export const added = true\n')
    runGit(['add', '新建 文件.ts'])
    writeFile('未跟踪 文件.ts', 'export const untracked = true\n')
    expect((await changedFilesForLocalPrCheck()).sort()).toEqual(['已有 文件.ts', '新建 文件.ts', '未跟踪 文件.ts'].sort())
  }, 30_000)

  test('clean detached worktrees require a base and clean main has no historical changes', async () => {
    await expect(changedFilesForLocalPrCheck()).resolves.toEqual([])
    runGit(['checkout', '--detach', 'HEAD'])
    await expect(changedFilesForLocalPrCheck()).rejects.toThrow('explicit PR_BASE_REF')
    process.env.PR_BASE_REF = 'main'
    await expect(changedFilesForLocalPrCheck()).resolves.toEqual([])
  }, 30_000)

  test('a configured but missing upstream fails instead of falling back to main', async () => {
    runGit(['checkout', '-b', 'release/test'])
    writeFile('historical.ts', 'export const old = true\n')
    commit('release history')
    runGit(['branch', 'release-base'])
    runGit(['branch', '--set-upstream-to=release-base'])
    runGit(['update-ref', '-d', 'refs/heads/release-base'])
    await expect(changedFilesForLocalPrCheck()).rejects.toThrow('release-base')
  }, 30_000)
})
