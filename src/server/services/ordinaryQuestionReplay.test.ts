import { expect, test } from 'bun:test'
import { buildOrdinaryQuestionCoalescedDenial, getOrdinaryQuestionReplay, ordinaryQuestionFingerprint, restoreQuestionAnswerInput, sameOrdinaryQuestionDecisionRound } from './ordinaryQuestionReplay.js'
import type { MessageEntry } from './sessionService.js'
import { appendAskUserQuestionReference } from '../../utils/askUserQuestionReference.js'

const question = { question: 'Pick a conclusion?', header: 'Conclusion', options: [{ label: 'Complete', description: 'Done' }, { label: 'Missing' }] }
const input = { questions: [question] }
const entry = (type: MessageEntry['type'], content: unknown, extra = {}): MessageEntry => ({ id: crypto.randomUUID(), timestamp: '2026-12-07', type, content, ...extra })
const use = (id = 'old', original: unknown = input, extra = {}) => entry('tool_use', [{ type: 'tool_use', id, name: 'AskUserQuestion', input: original }], extra)
const result = (content = 'User has answered your questions: "Pick a conclusion?"="Complete". You can now continue with the user\'s answers in mind.', extra = {}) => entry('tool_result', [{ type: 'tool_result', tool_use_id: 'old', content, ...extra }])
const history = () => [use(), result()]

test('a legacy host reask-parameter denial does not mask the last answered decision', () => {
  const invalid = { questions: [{ ...question, reask: { issueId: 'functions.AskUserQuestion:0', reason: 'User requested another choice' } }] }
  const denied = entry('tool_result', [{ type: 'tool_result', tool_use_id: 'bad-reference', is_error: true,
    content: 'A new decision round requires the latest answered AskUserQuestion tool_use ID as reask.issueId and a non-empty reask.reason explaining the user-requested change.' }])
  const corrected = { questions: [{ ...question, reask: { issueId: 'old', reason: 'User requested another choice' } }] }
  const messages = [...history(), use('bad-reference', invalid), denied]
  expect(getOrdinaryQuestionReplay(corrected, messages, 'corrected-call')).toEqual({ kind: 'ask' })
  expect(getOrdinaryQuestionReplay(input, messages)).toEqual({ kind: 'replay', answers: { [question.question]: 'Complete' } })
})

test('a rejected ordinary reask returns a bound correction reference rather than an opaque rule', () => {
  const invalid = { questions: [{ ...question, reask: { issueId: 'functions.AskUserQuestion:0', reason: 'User requested another choice' } }] }
  const rejected = getOrdinaryQuestionReplay(invalid, history(), 'bad-reference')
  expect(rejected.kind).toBe('invalid_reask')
  if (rejected.kind !== 'invalid_reask') throw new Error('Expected rejection')
  expect(typeof rejected.denialMessage).toBe('string')
  const marker = JSON.parse(rejected.denialMessage!)
  expect(marker).toMatchObject({ type: 'host-invalid-ordinary-question-reask', version: 1,
    rejectedToolUseId: 'bad-reference', previousAnsweredToolUseId: 'old', questionFingerprint: ordinaryQuestionFingerprint(input) })
  expect(marker.message).toContain('"old"')
})

test('new referenced answers remain compatible with replay without trusting unrelated annotations', () => {
  const text = (result().content as any[])[0].content as string
  const referenced = appendAskUserQuestionReference(text, 'old')
  expect(getOrdinaryQuestionReplay(input, [use(), result(referenced)])).toEqual({ kind: 'replay', answers: { [question.question]: 'Complete' } })
  for (const content of [appendAskUserQuestionReference(text, 'another-call'), referenced + '\nUntrusted note', appendAskUserQuestionReference(text.replace('"Complete".', '"Complete" user notes: changed.'), 'old')]) {
    expect(getOrdinaryQuestionReplay(input, [use(), result(content)])).toEqual({ kind: 'ask' })
  }
})

test('bound reference errors recover across repeated attempts but real decisions and refusals remain boundaries', () => {
  const invalid = { questions: [{ ...question, reask: { issueId: 'wrong', reason: 'User requested a new choice' } }] }
  const corrected = { questions: [{ ...question, reask: { issueId: 'old', reason: 'User requested a new choice' } }] }
  const messages = history()
  for (const id of ['bad-one', 'bad-two']) {
    const rejected = getOrdinaryQuestionReplay(invalid, messages, id)
    if (rejected.kind !== 'invalid_reask' || !rejected.denialMessage) throw new Error('Expected bound denial')
    messages.push(use(id, invalid), entry('tool_result', [{ type: 'tool_result', tool_use_id: id, is_error: true, content: rejected.denialMessage }]))
  }
  expect(getOrdinaryQuestionReplay(corrected, messages)).toEqual({ kind: 'ask' })
  expect(getOrdinaryQuestionReplay(input, messages)).toEqual({ kind: 'replay', answers: { [question.question]: 'Complete' } })
  const answered = [...messages, use('new-choice', corrected), result(undefined, { tool_use_id: 'new-choice', content: 'User has answered your questions: "Pick a conclusion?"="Missing". You can now continue with the user\'s answers in mind.' })]
  expect(getOrdinaryQuestionReplay(input, answered)).toEqual({ kind: 'replay', answers: { [question.question]: 'Missing' } })
  expect(getOrdinaryQuestionReplay(corrected, answered).kind).toBe('invalid_reask')
  for (const content of ['User denied via UI', 'permission denied', 'unexpected tool error']) {
    const refused = [...messages, use('refused', corrected), result(content, { tool_use_id: 'refused', is_error: true })]
    expect(getOrdinaryQuestionReplay(corrected, refused).kind).toBe('invalid_reask')
    expect(getOrdinaryQuestionReplay(input, refused)).toEqual({ kind: 'ask' })
  }
})

test('unbound, malformed, successful or non-validation denials cannot erase a decision boundary', () => {
  const invalid = { questions: [{ ...question, reask: { issueId: 'wrong', reason: 'Changed' } }] }
  const correct = { questions: [{ ...question, reask: { issueId: 'old', reason: 'Changed' } }] }
  const denied = getOrdinaryQuestionReplay(invalid, history(), 'bad')
  if (denied.kind !== 'invalid_reask' || !denied.denialMessage) throw new Error('Expected bound denial')
  const marker = JSON.parse(denied.denialMessage)
  for (const content of ['not JSON', 'null', JSON.stringify({ ...marker, type: 'other' }), JSON.stringify({ ...marker, version: 2 }),
    JSON.stringify({ ...marker, rejectedToolUseId: 'other' }), JSON.stringify({ ...marker, previousAnsweredToolUseId: 'other' }),
    JSON.stringify({ ...marker, questionFingerprint: 'other' })]) {
    const messages = [...history(), use('bad', invalid), result(content, { tool_use_id: 'bad', is_error: true })]
    expect(getOrdinaryQuestionReplay(input, messages)).toEqual({ kind: 'ask' })
    expect(getOrdinaryQuestionReplay(correct, messages).kind).toBe('invalid_reask')
  }
  for (const call of [input, correct]) {
    const messages = [...history(), use('bad', call), result(denied.denialMessage, { tool_use_id: 'bad', is_error: true })]
    expect(getOrdinaryQuestionReplay(correct, messages).kind).toBe('invalid_reask')
  }
  for (const resultExtra of [{ is_error: false }, { is_error: true, tool_use_id: 'another' }]) {
    expect(getOrdinaryQuestionReplay(correct, [...history(), use('bad', invalid), result(denied.denialMessage, { tool_use_id: 'bad', ...resultExtra })]).kind).toBe('invalid_reask')
  }
  expect(getOrdinaryQuestionReplay(correct, [...history(), use('unanswered')]).kind).toBe('invalid_reask')
})

test('legacy persisted answers map to a new canonical question ID after reconnect', () => {
  expect(getOrdinaryQuestionReplay({ questions: [{ id: 'new-id', prompt: question.question, header: question.header, choices: question.options }] }, history())).toEqual({ kind: 'replay', answers: { 'new-id': 'Complete' } })
  expect(getOrdinaryQuestionReplay(input, [...history(), use('current')], 'current')).toEqual({ kind: 'replay', answers: { [question.question]: 'Complete' } })
})

test.each([
  { ...question, id: question.question },
  { ...question, prompt: question.question },
])('reuses a saved answer when multiple question aliases identify the same key: %j', source => {
  const repeated = { questions: [source] }
  expect(getOrdinaryQuestionReplay(repeated, [use('old', repeated), result()])).toEqual({ kind: 'replay', answers: { [question.question]: 'Complete' } })
})

test.each(['Complete', 'Missing'])('does not merge different saved answer keys into one approval: %s', secondAnswer => {
  const repeated = { questions: [{ ...question, id: 'decision-id' }] }
  const content = `User has answered your questions: "decision-id"="Complete", "${question.question}"="${secondAnswer}". You can now continue with the user's answers in mind.`
  expect(getOrdinaryQuestionReplay(repeated, [use('old', repeated), result(content)])).toEqual({ kind: 'ask' })
})

test.each([
  { ...question, question: 'Changed question?' },
  { ...question, options: [{ label: 'Complete', description: 'Different meaning' }, { label: 'Missing' }] },
  { ...question, options: [{ label: 'Complete', preview: 'different artifact' }, { label: 'Missing' }] },
  { ...question, multiSelect: true },
])('changed wording or choices requires another user decision: %j', changed => {
  expect(getOrdinaryQuestionReplay({ questions: [changed] }, history())).toEqual({ kind: 'ask' })
})

test('explicit redecision requires the latest answered call and a reason, then becomes the latest round', () => {
  const reask = { ...question, reask: { issueId: 'old', reason: 'User explicitly changed the conclusion' } }
  expect(getOrdinaryQuestionReplay({ questions: [reask] }, history())).toEqual({ kind: 'ask' })
  for (const invalid of [{ issueId: 'other', reason: 'Changed' }, { issueId: 'old', reason: '  ' }, null]) {
    expect(getOrdinaryQuestionReplay({ questions: [{ ...question, reask: invalid }] }, history()).kind).toBe('invalid_reask')
  }
  expect(getOrdinaryQuestionReplay({ questions: [reask] }, []).kind).toBe('invalid_reask')
  const newer = [use('new', { questions: [reask] }), entry('tool_result', [{ type: 'tool_result', tool_use_id: 'new', content: "User has answered your questions: \"Pick a conclusion?\"=\"Missing\". You can now continue with the user's answers in mind." }])]
  expect(getOrdinaryQuestionReplay(input, [...history(), ...newer])).toEqual({ kind: 'replay', answers: { [question.question]: 'Missing' } })
  expect(getOrdinaryQuestionReplay({ questions: [reask] }, [...history(), ...newer]).kind).toBe('invalid_reask')
})

test.each([
  'permission denied',
  'User has answered your questions: "Pick a conclusion?"="Complete"',
  'prefix User has answered your questions: "Pick a conclusion?"="Complete". You can now continue with the user\'s answers in mind.',
  'User has answered your questions: "Pick a conclusion?"="quoted "Complete"". You can now continue with the user\'s answers in mind.',
  'User has answered your questions: "Pick a conclusion?"="Complete" notes: user note. You can now continue with the user\'s answers in mind.',
  'User has answered your questions: "Other key"="Complete". You can now continue with the user\'s answers in mind.',
  'User has answered your questions: "Pick a conclusion?"="". You can now continue with the user\'s answers in mind.',
  'User has answered your questions: "Pick a conclusion?"="Complete", "Unexpected"="Missing". You can now continue with the user\'s answers in mind.',
  'User has answered your questions: "Pick a conclusion?"="Complete", "Pick a conclusion?"="Missing". You can now continue with the user\'s answers in mind.',
])('unsafe/partial/ambiguous legacy result is never approval: %s', text => {
  expect(getOrdinaryQuestionReplay(input, [use(), result(text)])).toEqual({ kind: 'ask' })
})

test('failed results and other agents cannot supply saved answers', () => {
  expect(getOrdinaryQuestionReplay(input, [use(), result(undefined, { is_error: true })])).toEqual({ kind: 'ask' })
  expect(getOrdinaryQuestionReplay(input, [use('old', input, { isSidechain: true }), result()])).toEqual({ kind: 'ask' })
  expect(getOrdinaryQuestionReplay(input, [use('old', input, { parentToolUseId: 'agent' }), result()])).toEqual({ kind: 'ask' })
  expect(getOrdinaryQuestionReplay(input, [use(), { ...result(), parentToolUseId: 'agent' }])).toEqual({ kind: 'ask' })
  expect(getOrdinaryQuestionReplay(input, [use(), result(undefined, { tool_use_id: 'another-call' })])).toEqual({ kind: 'ask' })
  expect(getOrdinaryQuestionReplay(input, [...history(), use('new')])).toEqual({ kind: 'ask' })
})

test('a host-coalesced duplicate retains the original card answer without treating a refusal as approval', () => {
  const fingerprint = ordinaryQuestionFingerprint(input)
  const marker = JSON.stringify({ type: 'host-coalesced-ask-user-question', version: 1,
    questionFingerprint: fingerprint, duplicateToolUseId: 'duplicate', originalToolUseId: 'old' })
  const duplicateResult = entry('tool_result', [{ type: 'tool_result', tool_use_id: 'duplicate', is_error: true, content: marker }])
  const messages = [use(), use('duplicate'), duplicateResult, result()]
  expect(getOrdinaryQuestionReplay(input, messages)).toEqual({ kind: 'replay', answers: { [question.question]: 'Complete' } })
  expect(getOrdinaryQuestionReplay(input, [use(), use('duplicate'), result(), entry('tool_result', [{ type: 'tool_result', tool_use_id: 'duplicate', is_error: true, content: 'User denied via UI' }])])).toEqual({ kind: 'ask' })
})

test('host merge proof must bind the exact calls, fingerprint, error receipt and original decision round', () => {
  const proof = { type: 'host-coalesced-ask-user-question', version: 1, questionFingerprint: ordinaryQuestionFingerprint(input), duplicateToolUseId: 'duplicate', originalToolUseId: 'old' }
  const denied = (marker: unknown, extra = {}) => entry('tool_result', [{ type: 'tool_result', tool_use_id: 'duplicate', is_error: true, content: JSON.stringify(marker), ...extra }])
  for (const changed of [{ ...proof, version: 2 }, { ...proof, type: 'user-denial' }, { ...proof, duplicateToolUseId: 'another-call' }, { ...proof, originalToolUseId: 'missing' }, { ...proof, originalToolUseId: 'duplicate' }, { ...proof, questionFingerprint: 'other-fingerprint' }]) {
    expect(getOrdinaryQuestionReplay(input, [...history(), use('duplicate'), denied(changed)])).toEqual({ kind: 'ask' })
  }
  expect(getOrdinaryQuestionReplay(input, [...history(), use('duplicate'), denied(proof, { is_error: false })])).toEqual({ kind: 'ask' })
  expect(getOrdinaryQuestionReplay(input, [use(), use('duplicate'), denied(proof)])).toEqual({ kind: 'ask' })
  const reaskInput = { questions: [{ ...question, reask: { issueId: 'old', reason: 'User chose to decide again' } }] }
  expect(getOrdinaryQuestionReplay(input, [...history(), use('new-round', reaskInput), use('duplicate'), denied(proof)])).toEqual({ kind: 'ask' })
  expect(getOrdinaryQuestionReplay(input, [...history(), use('refused'), entry('tool_result', [{ type: 'tool_result', tool_use_id: 'refused', is_error: true, content: 'User denied via UI' }]), use('duplicate'), denied(proof)])).toEqual({ kind: 'ask' })
  expect(getOrdinaryQuestionReplay(input, [use('old', reaskInput), result(), use('duplicate'), denied(proof)])).toEqual({ kind: 'ask' })
  const secondProof = { ...proof, duplicateToolUseId: 'second-duplicate' }
  expect(getOrdinaryQuestionReplay(input, [...history(), use('duplicate'), denied(proof), use('second-duplicate'), entry('tool_result', [{ type: 'tool_result', tool_use_id: 'second-duplicate', is_error: true, content: JSON.stringify(secondProof) }])])).toEqual({ kind: 'replay', answers: { [question.question]: 'Complete' } })
})

test('host marker generation preserves same-round compatibility and requires unambiguous correlation', () => {
  const duplicate = { toolUseId: 'duplicate', input }
  const original = { toolUseId: 'old', input }
  expect(JSON.parse(buildOrdinaryQuestionCoalescedDenial(duplicate, original)!)).toMatchObject({ type: 'host-coalesced-ask-user-question', version: 1, duplicateToolUseId: 'duplicate', originalToolUseId: 'old', questionFingerprint: ordinaryQuestionFingerprint(input) })
  expect(buildOrdinaryQuestionCoalescedDenial({ input }, original)).toBeNull()
  expect(buildOrdinaryQuestionCoalescedDenial(duplicate, { input })).toBeNull()
  expect(buildOrdinaryQuestionCoalescedDenial(original, original)).toBeNull()
  expect(buildOrdinaryQuestionCoalescedDenial({ ...duplicate, input: {} }, original)).toBeNull()
  expect(buildOrdinaryQuestionCoalescedDenial({ ...duplicate, input: { questions: [{ ...question, question: 'Other?' }] } }, original)).toBeNull()
  const round = { questions: [{ ...question, reask: { issueId: 'older-round', reason: 'User requested new choice' } }] }
  expect(sameOrdinaryQuestionDecisionRound(input, round)).toBe(false)
  expect(sameOrdinaryQuestionDecisionRound(round, round)).toBe(true)
  expect(buildOrdinaryQuestionCoalescedDenial({ ...duplicate, input: round }, original)).toBeNull()
  expect(sameOrdinaryQuestionDecisionRound({}, input)).toBe(false)
  expect(sameOrdinaryQuestionDecisionRound(input, {})).toBe(false)
  expect(sameOrdinaryQuestionDecisionRound({ questions: [{ ...question, reask: { issueId: 'old', reason: ' ' } }] }, input)).toBe(false)
})

test('complete multi-question batch is required and question IDs may change', () => {
  const original = { questions: [{ id: 'one', ...question }, { id: 'two', question: 'Second decision?' }] }
  const text = 'User has answered your questions: "one"="Complete", "two"="Other choice". You can now continue with the user\'s answers in mind.'
  const target = { questions: [{ ...original.questions[0], id: 'new-one' }, { ...original.questions[1], id: 'new-two' }] }
  expect(getOrdinaryQuestionReplay(target, [use('old', original), result(text)])).toEqual({ kind: 'replay', answers: { 'new-one': 'Complete', 'new-two': 'Other choice' } })
  expect(getOrdinaryQuestionReplay(original, [use('old', original), result()])).toEqual({ kind: 'ask' })
})

test('malformed payloads and ambiguous repeated output keys are never replayed', () => {
  for (const malformed of [null, [], {}, { questions: [] }, { questions: [null] }, { questions: [{ header: 'Only header' }] }]) {
    expect(ordinaryQuestionFingerprint(malformed)).toBeNull()
    expect(getOrdinaryQuestionReplay(malformed, history())).toEqual({ kind: 'ask' })
  }
  expect(restoreQuestionAnswerInput(input, { answers: { choice: 'Complete' } })).toEqual({ ...input, answers: { choice: 'Complete' } })
  expect(restoreQuestionAnswerInput(input, undefined)).toBeUndefined()
  expect(restoreQuestionAnswerInput(null, { answers: {} })).toEqual({ answers: {} })
  expect(restoreQuestionAnswerInput(input, { answers: [] })).toEqual({ answers: [] })
  expect(getOrdinaryQuestionReplay({ questions: [{ ...question, id: '__proto__' }] }, history())).toEqual({ kind: 'replay', answers: { ['__proto__']: 'Complete' } })
})
