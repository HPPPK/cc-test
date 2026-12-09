import { expect, test } from 'bun:test'
import { appendAskUserQuestionReference, stripAskUserQuestionReference } from './askUserQuestionReference'

test('question references round-trip only for the exact protocol identity', () => {
  const text = 'User has answered your questions: "Choice?"="Yes". You can now continue with the user\'s answers in mind.'
  for (const id of ['call-current', '含"引号\n与换行']) {
    const referenced = appendAskUserQuestionReference(text, id)
    expect(referenced).toContain(JSON.stringify(id))
    expect(referenced).toContain('workflow issueId')
    expect(stripAskUserQuestionReference(referenced, id)).toBe(text)
    expect(stripAskUserQuestionReference(referenced, 'different')).toBe(referenced)
    expect(stripAskUserQuestionReference(referenced + 'untrusted annotation', id)).toBe(referenced + 'untrusted annotation')
    for (const missing of [undefined, null, '', 12]) expect(stripAskUserQuestionReference(referenced, missing)).toBe(referenced)
  }
  expect(appendAskUserQuestionReference(text, '')).toBe(text)
  expect(stripAskUserQuestionReference(text, 'old-call')).toBe(text)
})
