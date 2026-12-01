import { expect, test } from 'bun:test'
import { WorkflowWaitBudget } from './workflowWaitBudget.js'

test('bounds repeated unchanged timeouts without mistaking one long request for failure', () => {
  let now = 0
  const budget = new WorkflowWaitBudget(() => 'session', () => now)
  expect(budget.observe('task', 1, 'progress')).toBe(false)
  now = 60_000
  expect(budget.observe('task', 1, 'progress', true)).toBe(false)
  now = 120_000
  expect(budget.observe('task', 1, 'progress', true)).toBe(true)
  expect(budget.observe('task', 1, 'progress')).toBe(true)
  expect(budget.observe('task', 1, 'new progress')).toBe(false)
  expect(budget.observe('task', 2, 'progress')).toBe(false)
})

test('session changes and explicit forgetting cannot inherit an old wait budget', () => {
  let session = 'first'; let now = 0
  const budget = new WorkflowWaitBudget(() => session, () => now)
  budget.observe('task', 1, 'progress', true); now = 120_000
  expect(budget.observe('task', 1, 'progress', true)).toBe(true)
  session = 'second'
  expect(budget.observe('task', 1, 'progress')).toBe(false)
  budget.forget('task')
  expect(budget.observe('task', 1, 'progress')).toBe(false)
})
