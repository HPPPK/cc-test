import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lanesForMode } from './modes'
import { determineReadyForMerge, runQualityGateLanes } from './runner'
import { renderMarkdownReport } from './reporter'

describe('local verification and merge approval', () => {
  test('local mode runs the full non-live PR check set without claiming merge readiness', () => {
    expect(lanesForMode('local').map(lane => lane.id)).toEqual(lanesForMode('pr').map(lane => lane.id))
    expect(determineReadyForMerge('local', { passed: 12, failed: 0, skipped: 0 }, {
      blocked: false, areas: [], labels: [], requiredChecks: [], testCoverageSignals: [], riskNotes: [],
    })).toBe(false)
  })

  test('verify is local while PR, pre-push and release remain approval gates', () => {
    const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts
    expect(scripts.verify).toBe('bun run quality:verify')
    expect(scripts['quality:verify']).toBe('bun run quality:gate --mode local')
    expect(scripts['quality:pr']).toBe('bun run quality:gate --mode pr')
    expect(scripts['quality:push']).toBe('bun run quality:gate --mode pr --skip coverage')
    expect(readFileSync('.github/workflows/release-desktop.yml', 'utf8')).toContain('bun run quality:gate --mode pr')
  })

  test('local reports separate passed checks from outstanding approval', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'local-quality-report-'))
    try {
      const { report } = await runQualityGateLanes({ mode: 'local', dryRun: false, allowLive: false,
        baselineTargets: [], rootDir: process.cwd(), artifactsDir: dir }, [{
        id: 'impact-report', title: 'Impact', description: 'fixture', kind: 'command', requiredForModes: ['local'],
        command: [process.execPath, '-e', 'console.log("Changed files: 1\\nAreas: cli-core\\nLabels: none\\nBlocked: yes\\n## Approval requirements\\n- CLI core review required\\n")'],
      }])
      expect(report.validationStatus).toBe('passed')
      expect(report.readyForMerge).toBe(false)
      expect(report.impact?.approvalRequirements).toEqual(['CLI core review required'])
      const markdown = renderMarkdownReport(report)
      expect(markdown).toContain('LOCAL VALIDATION: PASSED')
      expect(markdown).toContain('Merge approval is separate')
      expect(markdown).not.toContain('Some checks failed or were skipped')
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  test('local impact still fails missing tests and does not grant itself approval', () => {
    const run = (files: string) => Bun.spawnSync([process.execPath, 'scripts/pr/impact-report.ts', '--files', files], {
      env: { ...process.env, QUALITY_GATE_CHANGE_SCOPE: 'local', PR_LABELS: '', ALLOW_CLI_CORE_CHANGE: '', ALLOW_MISSING_TESTS: '' },
      stdout: 'pipe', stderr: 'pipe',
    })
    expect(run('src/tools/Example/Example.ts,src/tools/Example/Example.test.ts').exitCode).toBe(0)
    const missing = run('src/server/no-tests.ts')
    expect(missing.exitCode).toBe(1)
    expect(missing.stdout.toString()).toContain('## Validation failures')
  })

  test('unaffected area skips are valid locally, while dry runs are never a pass', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'local-quality-skip-'))
    const lane = { id: 'desktop-checks', title: 'Desktop', description: 'fixture', kind: 'command' as const, requiredForModes: ['local' as const] }
    try {
      const options = { mode: 'local' as const, dryRun: false, allowLive: false, baselineTargets: [], rootDir: process.cwd(), artifactsDir: dir }
      const { report } = await runQualityGateLanes(options, [lane], async () => ({
        id: lane.id, title: lane.title, status: 'skipped', durationMs: 0,
        skipReason: 'bun run check:desktop not required by impact report',
      }))
      expect(report.validationStatus).toBe('passed')
      expect(report.readyForMerge).toBe(false)
      const preview = await runQualityGateLanes({ ...options, dryRun: true }, [lane])
      expect(preview.report.validationStatus).toBe('incomplete')
      expect(renderMarkdownReport(preview.report)).toContain('LOCAL VALIDATION: INCOMPLETE')
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  test('real CLI exits successfully for local checks but rejects the same unapproved merge', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'local-quality-cli-'))
    const repo = process.cwd()
    const git = (...args: string[]) => {
      const p = Bun.spawnSync(['git', ...args], { cwd: dir, stdout: 'pipe', stderr: 'pipe' })
      if (p.exitCode) throw new Error(p.stderr.toString())
    }
    try {
      git('init', '-b', 'main')
      git('config', 'user.email', 'test@example.com')
      git('config', 'user.name', 'Test User')
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: {
        'check:impact': `bun "${join(repo, 'scripts/pr/impact-report.ts').replaceAll('\\', '/')}"`,
      } }))
      git('add', '.')
      git('commit', '-m', 'base')
      mkdirSync(join(dir, 'src/tools/Example'), { recursive: true })
      writeFileSync(join(dir, 'src/tools/Example/Example.ts'), 'export const value = true\n')
      writeFileSync(join(dir, 'src/tools/Example/Example.test.ts'), '// regression fixture\n')
      const execute = async (mode: string) => {
        const p = Bun.spawn([process.execPath, join(repo, 'scripts/quality-gate/index.ts'), '--mode', mode,
          '--only', 'impact-report', '--artifacts-dir', join(dir, 'artifacts')], {
          cwd: dir, env: { ...process.env, PR_BASE_REF: 'main', PR_LABELS: '', ALLOW_CLI_CORE_CHANGE: '', ALLOW_MISSING_TESTS: '',
            ALLOW_COVERAGE_BASELINE_CHANGE: '', QUALITY_GATE_CHANGE_SCOPE: 'local' }, stdout: 'pipe', stderr: 'pipe',
        })
        const [stdout, stderr, exitCode] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
        return { stdout, stderr, exitCode }
      }
      const local = await execute('local')
      expect(local.exitCode).toBe(0)
      expect(local.stdout).toContain('passed=1 failed=0 skipped=0')
      const merge = await execute('pr')
      expect(merge.exitCode).toBe(1)
      expect(merge.stdout).toContain('passed=1 failed=0 skipped=0')
      const release = await execute('release')
      expect(release.exitCode).toBe(1)
      rmSync(join(dir, 'src/tools/Example/Example.test.ts'))
      const missingTests = await execute('local')
      expect(missingTests.exitCode).toBe(1)
      expect(missingTests.stdout).toContain('passed=0 failed=1 skipped=0')
    } finally { rmSync(dir, { recursive: true, force: true }) }
  }, 30_000)
})
