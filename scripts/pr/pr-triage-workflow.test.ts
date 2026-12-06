import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'

const DOSU_PROMPT = '@dosubot review this PR for changed-area risk, missing tests, docs impact, desktop startup risk, and CLI core impact.'

function extractCommentBodyEntries(workflow: string) {
  const match = workflow.match(/const body = \[([\s\S]*?)\n\s*\]\.join\('\\n'\)/)
  if (!match) {
    throw new Error('Could not find PR triage comment body array')
  }

  return match[1]
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith("'") || line.startsWith('`'))
}

describe('PR triage workflow comment', () => {
  async function runTriage(headRepository: string, labels: string[] = []) {
    const workflow = parse(readFileSync('.github/workflows/pr-triage.yml', 'utf8'))
    const writes: string[] = []
    const summaries: string[] = []
    const write = (name: string) => async () => { writes.push(name) }
    const github = {
      rest: {
        pulls: { listFiles: async () => [{ filename: 'src/tools/AgentTool/AgentTool.tsx' }, { filename: 'src/tools/AgentTool/agentToolUtils.test.ts' }] },
        issues: {
          createLabel: write('createLabel'), addLabels: write('addLabels'), removeLabel: write('removeLabel'),
          listComments: async () => [], createComment: write('createComment'), updateComment: write('updateComment'),
        },
      },
      paginate: async (fn: (args: unknown) => unknown, args: unknown) => fn(args),
    }
    const context = { repo: { owner: 'HPPPK', repo: 'cc-test' }, payload: { pull_request: {
      number: 19, head: { repo: { full_name: headRepository } }, labels: labels.map(name => ({ name })),
    } } }
    const summary = { addHeading: (_value: string) => summary, addRaw: (value: string) => { summaries.push(value); return summary }, write: async () => {} }
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
    await new AsyncFunction('github', 'context', 'core', workflow.jobs.triage.steps[0].with.script)(github, context, { summary })
    return { workflow, writes, summaries }
  }

  test('uses an ordinary PR event without checking out or executing PR code', () => {
    const workflow = parse(readFileSync('.github/workflows/pr-triage.yml', 'utf8'))
    expect(Object.keys(workflow.on)).toEqual(['pull_request'])
    expect(workflow.jobs.triage.steps).toHaveLength(1)
    expect(workflow.jobs.triage.steps[0].uses).toBe('actions/github-script@v7')
  })

  test('fork PRs produce the complete policy summary without attempting writes', async () => {
    const result = await runTriage('contributor/cc-test')
    expect(result.writes).toEqual([])
    expect(result.summaries.join('\n')).toContain('Blocked by policy until a maintainer applies')
    expect(result.summaries.join('\n')).toContain('coverage-checks')
  })

  test('same-repository PRs keep label and comment triage after explicit approval', async () => {
    const result = await runTriage('HPPPK/cc-test', ['allow-cli-core-change'])
    expect(result.writes).toContain('createLabel')
    expect(result.writes).toContain('addLabels')
    expect(result.writes).toContain('createComment')
    expect(result.summaries).toEqual([])
  })

  test('missing head repository identity defaults to read-only reporting', async () => {
    const result = await runTriage('')
    expect(result.writes).toEqual([])
    expect(result.summaries).toHaveLength(1)
  })

  test('ends with a plain-text Dosu mention so the bot is triggered', () => {
    const workflow = readFileSync('.github/workflows/pr-triage.yml', 'utf8')
    const entries = extractCommentBodyEntries(workflow)
    const nonEmptyEntries = entries.filter((entry) => !/^['`]['`],?$/.test(entry))
    const lastEntry = nonEmptyEntries.at(-1)

    expect(lastEntry).toBe(`'${DOSU_PROMPT}',`)
    expect(workflow).not.toContain(`\`${DOSU_PROMPT}\``)
  })

  test('surfaces missing-test, coverage-check, and coverage-baseline policy branches', () => {
    const workflow = readFileSync('.github/workflows/pr-triage.yml', 'utf8')

    expect(workflow).toContain("'allow-missing-tests': 'c2e0c6'")
    expect(workflow).toContain("'allow-coverage-baseline-change': 'c2e0c6'")
    expect(workflow).toContain("requiredChecks.push('coverage-checks')")
    expect(workflow).toContain('Coverage baseline policy')
    expect(workflow).toContain('coveragePolicyFiles')
    expect(workflow).toContain('BLOCKING unless \\`allow-missing-tests\\` is applied')
  })
})
