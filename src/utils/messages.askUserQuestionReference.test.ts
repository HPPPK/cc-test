import { expect, test } from 'bun:test'
import { createAssistantMessage, createUserMessage, normalizeMessagesForAPI } from './messages.js'
import { appendAskUserQuestionReference } from './askUserQuestionReference.js'

const answer = 'User has answered your questions: "Choice?"="Yes". You can now continue with the user\'s answers in mind.'
const call = (id = 'legacy-call', name = 'AskUserQuestion') => createAssistantMessage({ content: [{ type: 'tool_use', id, name, input: { questions: [{ question: 'Choice?' }] } }] })
const receipt = (content: any = answer, is_error = false, id = 'legacy-call') => createUserMessage({ content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] })

test('API preparation exposes a legacy answer reference without rewriting persisted history and stays idempotent', () => {
  const history = [call(), receipt()]
  const before = JSON.stringify(history)
  const prepared = normalizeMessagesForAPI(history)
  expect(JSON.stringify(prepared)).toContain('Question call reference:')
  expect((prepared[1]!.message.content as any[])[0].content).toBe(appendAskUserQuestionReference(answer, 'legacy-call'))
  expect(JSON.stringify(history)).toBe(before)
  expect(normalizeMessagesForAPI(prepared)).toEqual(prepared)
})

test('API preparation only adds references to successful correlated question results', () => {
  for (const history of [
    [receipt()], [call('legacy-call', 'Read'), receipt()], [call(), receipt(answer, true)],
    [call(), receipt('permission denied')], [call(), receipt(answer + ' unrelated note')],
    [call(), receipt(answer, false, 'unrelated')], [receipt(), call()],
    [call(), call('legacy-call', 'Read'), receipt()],
    [call(), receipt([{ type: 'text', text: answer }])],
    [{ ...call(), isVirtual: true as const }, receipt()],
    [call(), createUserMessage({ content: answer })],
  ]) {
    expect(JSON.stringify(normalizeMessagesForAPI(history))).not.toContain('Question call reference:')
  }
})
