import { expect, test } from 'bun:test'
import { inspectDevelopmentReviewerOutcome } from './workflowDevelopmentBatchAgentPolicy.js'

const pass = { workflowReview: { reviewStatus: 'pass' as const, requiredFixes: [], readyForNextBatch: true } }
const fix = { workflowReview: { reviewStatus: 'needs-fix' as const, requiredFixes: ['Repair rollover persistence'], readyForNextBatch: false } }

test('accepts the observed report followed by one standalone final JSON receipt', () => {
  for (const receipt of [pass, fix]) {
    expect(inspectDevelopmentReviewerOutcome('检查已完成，证据见上文。\n\n' + JSON.stringify(receipt, null, 2)))
      .toEqual({ outcome: receipt.workflowReview, issue: null })
  }
})

test('does not accept examples, quoted receipts, or conflicts as final approval', () => {
  for (const report of [
    'Example:\n' + JSON.stringify(pass),
    '示例：\n' + JSON.stringify(pass),
    '> ' + JSON.stringify(pass),
    'Inline quote: ' + JSON.stringify(pass),
    JSON.stringify(pass) + '\nThis was only an example.',
    '```json\n' + JSON.stringify(fix) + '\n```\n\n' + JSON.stringify(pass),
    'Checks done.\n' + JSON.stringify({ workflowReview: { ...pass.workflowReview, readyForNextBatch: 'not-a-boolean' } }),
  ]) expect(inspectDevelopmentReviewerOutcome(report).outcome).toBeNull()
})
