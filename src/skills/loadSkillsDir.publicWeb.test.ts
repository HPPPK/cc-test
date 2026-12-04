import { expect, test } from 'bun:test'
import { createSkillCommand } from './loadSkillsDir.js'
import { createToolContextFixture, toolNameFixture } from '../tools/toolFixtures.test.js'
import { PUBLIC_WEB_ROUTING_GUIDANCE } from '../tools/publicWebGuidance.js'

const instructions = 'Search router instructions: MUST USE its external CLI. Keep the source audit in the final report.'
function skill() {
  return createSkillCommand({
    skillName: 'external-search-fixture', displayName: undefined, description: 'Search fixture', hasUserSpecifiedDescription: true,
    markdownContent: instructions, allowedTools: [], argumentHint: undefined, argumentNames: [], whenToUse: undefined, version: undefined,
    model: undefined, disableModelInvocation: false, userInvocable: true, source: 'userSettings', baseDir: undefined, loadedFrom: 'skills',
    hooks: undefined, executionContext: undefined, agent: undefined, paths: undefined, effort: undefined, shell: undefined,
  })
}

test('expanded skills retain their method and receive the actual built-in browser capability after their instructions', async () => {
  const command = skill()
  if (command.type !== 'prompt') throw new Error('Expected prompt skill')
  const context = createToolContextFixture()
  context.options.tools = [toolNameFixture('Playwright'), toolNameFixture('WebFetch')]
  const result = await command.getPromptForCommand('', context)
  const text = result[0]?.type === 'text' ? result[0].text : ''
  expect(text).toContain(instructions)
  expect(text).toContain(PUBLIC_WEB_ROUTING_GUIDANCE)
  expect(text.indexOf(PUBLIC_WEB_ROUTING_GUIDANCE)).toBeGreaterThan(text.indexOf(instructions))
  expect(text).toContain('Runtime capability reminder')
})

test('a skill without an available browser retains its instructions without promising one', async () => {
  const command = skill()
  if (command.type !== 'prompt') throw new Error('Expected prompt skill')
  expect(await command.getPromptForCommand('', createToolContextFixture())).toEqual([{ type: 'text', text: instructions }])
})
