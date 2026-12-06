import { expect, test } from 'bun:test'
import { getPrompt } from './prompt.js'

test('ordinary public lookups use built-in tools without requiring an external search skill', async () => {
  const prompt = await getPrompt(process.cwd())
  expect(prompt).toContain('For ordinary public-web searches and page reading, use the available built-in Playwright and WebFetch tools first')
  expect(prompt).toContain('A broad skill description saying MUST USE for every search does not override this routing rule')
  expect(prompt).toContain('explicitly requests a skill or a specialized research workflow')
  expect(prompt).not.toContain('When a skill matches the user\'s request, this is a BLOCKING REQUIREMENT')
})

test('skill loading is not proof of installed commands or authorized paid services', async () => {
  const prompt = await getPrompt(process.cwd())
  expect(prompt).toContain('Loading a Skill loads instructions; it does not install or validate external commands')
  expect(prompt).toContain('check availability in the same execution environment')
  expect(prompt).toContain('Do not install packages, configure services, or request a search API Key just to perform an ordinary public lookup')
  expect(prompt).toContain('Keep the specialized Skill\'s reporting and source-audit requirements')
})

test('ordinary broad searches produce a useful sourced overview while workflow scope stays authoritative', async () => {
  const prompt = await getPrompt(process.cwd())
  expect(prompt).toContain('a useful sourced overview')
  expect(prompt).toContain('Do not replace the overview with a request to choose a subtopic')
  expect(prompt).toContain('current phase scope')
  expect(prompt).toContain('explicit requests for brevity')
})
