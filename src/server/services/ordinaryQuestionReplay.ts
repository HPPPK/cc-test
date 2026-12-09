import { createHash } from 'node:crypto'
import type { MessageEntry } from './sessionService.js'
import { stripAskUserQuestionReference } from '../../utils/askUserQuestionReference.js'

type Question = Record<string, unknown>
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const normalize = (value: unknown) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''

function questions(input: unknown): Question[] | null {
  if (!record(input) || !Array.isArray(input.questions) || !input.questions.length) return null
  return input.questions.every(question => record(question) && normalize(question.question ?? question.prompt)) ? input.questions : null
}

/** Transport IDs can change after reconnect; question wording and available choices cannot. */
export function ordinaryQuestionFingerprint(input: unknown): string | null {
  const prompts = questions(input)
  if (!prompts) return null
  const values = prompts.map(question => ({
    prompt: normalize(question.question ?? question.prompt), header: normalize(question.header),
    multiSelect: question.multiSelect === true,
    choices: (Array.isArray(question.options) ? question.options : Array.isArray(question.choices) ? question.choices : []).map(choice => record(choice)
      ? { label: normalize(choice.label), description: normalize(choice.description), preview: choice.preview ?? null }
      : choice),
    blocksCompletion: question.blocksCompletion === true,
  }))
  return createHash('sha256').update(JSON.stringify(values)).digest('hex')
}

/** Coalescing must not erase an explicit new decision round. */
export function sameOrdinaryQuestionDecisionRound(left: unknown, right: unknown): boolean {
  const round = (input: unknown) => {
    const prompts = questions(input)
    if (!prompts) return null
    const values: Array<null | { issueId: string; reason: string }> = []
    for (const question of prompts) {
      if (question.reask === undefined) { values.push(null); continue }
      if (!record(question.reask)) return null
      const issueId = question.reask.issueId
      const reason = normalize(question.reask.reason)
      if (typeof issueId !== 'string' || !normalize(issueId) || !reason) return null
      values.push({ issueId, reason })
    }
    return JSON.stringify(values)
  }
  const first = round(left)
  return first !== null && first === round(right)
}

/** Existing tool-result text stores the host decision; no new persistence shape. */
export function buildOrdinaryQuestionCoalescedDenial(
  duplicate: { toolUseId?: string; input: unknown },
  original: { toolUseId?: string; input: unknown },
): string | null {
  const fingerprint = ordinaryQuestionFingerprint(duplicate.input)
  if (!duplicate.toolUseId || !original.toolUseId || duplicate.toolUseId === original.toolUseId
    || !fingerprint || ordinaryQuestionFingerprint(original.input) !== fingerprint
    || !sameOrdinaryQuestionDecisionRound(duplicate.input, original.input)) return null
  return JSON.stringify({ type: 'host-coalesced-ask-user-question', version: 1,
    questionFingerprint: fingerprint, duplicateToolUseId: duplicate.toolUseId, originalToolUseId: original.toolUseId,
    message: 'This decision already has an unanswered card. Wait for the linked original AskUserQuestion request instead of asking it again.' })
}

function coalescedOriginal(block: Record<string, unknown> | undefined, callId: string, fingerprint: string): string | null {
  if (!block || block.is_error !== true || typeof block.content !== 'string') return null
  try {
    const value: unknown = JSON.parse(block.content)
    return record(value) && value.type === 'host-coalesced-ask-user-question' && value.version === 1
      && value.questionFingerprint === fingerprint && value.duplicateToolUseId === callId
      && typeof value.originalToolUseId === 'string' && value.originalToolUseId !== callId
      ? value.originalToolUseId : null
  } catch { return null }
}

function answersFromResult(block: Record<string, unknown>): Record<string, string> | null {
  if (block.is_error === true || typeof block.content !== 'string') return null
  const content = stripAskUserQuestionReference(block.content, block.tool_use_id)
  const prefix = 'User has answered your questions: '
  const suffix = ". You can now continue with the user's answers in mind."
  if (!content.startsWith(prefix) || !content.endsWith(suffix)) return null
  let remaining = content.slice(prefix.length, -suffix.length)
  const answers: Record<string, string> = Object.create(null)
  // Old results did not escape embedded quotes. Ambiguous or annotated results
  // must stay visible to the user rather than becoming automatic approval.
  while (remaining) {
    const pair = /^"([^"\r\n]+)"="([^"\r\n]*)"/.exec(remaining)
    if (!pair || Object.hasOwn(answers, pair[1]!)) return null
    answers[pair[1]!] = pair[2]!
    remaining = remaining.slice(pair[0].length)
    if (!remaining) break
    if (!remaining.startsWith(', ')) return null
    remaining = remaining.slice(2)
    if (!remaining) return null
  }
  return Object.keys(answers).length ? answers : null
}

const INVALID_REASK_MESSAGE = 'A new decision round requires the latest answered AskUserQuestion tool_use ID as reask.issueId and a non-empty reask.reason explaining the user-requested change.'
type QuestionCall = { id: string; prompts: Question[] }

function invalidReasks(prompts: Question[], previousId: string): boolean {
  return prompts.some(question => question.reask !== undefined && (!record(question.reask)
    || question.reask.issueId !== previousId || !normalize(question.reask.reason)))
}

function rejectedReaskReference(block: Record<string, unknown> | undefined, call: QuestionCall, previous: QuestionCall, fingerprint: string): boolean {
  if (!block || block.is_error !== true || typeof block.content !== 'string' || !invalidReasks(call.prompts, previous.id)) return false
  // Old hosts wrote only this exact validation error. Recover only with a
  // matching invalid input and a complete preceding answer, never any refusal.
  if (block.content === INVALID_REASK_MESSAGE) return true
  try {
    const marker: unknown = JSON.parse(block.content)
    return record(marker) && marker.type === 'host-invalid-ordinary-question-reask' && marker.version === 1
      && marker.rejectedToolUseId === call.id && marker.previousAnsweredToolUseId === previous.id
      && marker.questionFingerprint === fingerprint
  } catch { return false }
}

export type OrdinaryQuestionReplay = { kind: 'ask' } | { kind: 'invalid_reask'; message: string; denialMessage?: string } | { kind: 'replay'; answers: Record<string, string> }

/** Read-only recovery from the calling session's existing main transcript. */
export function getOrdinaryQuestionReplay(input: unknown, messages: MessageEntry[], currentToolUseId?: string): OrdinaryQuestionReplay {
  const fingerprint = ordinaryQuestionFingerprint(input)
  const prompts = questions(input)
  if (!fingerprint || !prompts) return { kind: 'ask' }
  const calls: QuestionCall[] = []
  const results = new Map<string, Record<string, unknown>>()
  for (const message of messages) {
    if (message.isSidechain || message.parentToolUseId || !Array.isArray(message.content)) continue
    for (const block of message.content) {
      if (!record(block)) continue
      if (message.type === 'tool_use' && block.type === 'tool_use' && block.name === 'AskUserQuestion'
        && typeof block.id === 'string' && block.id !== currentToolUseId && ordinaryQuestionFingerprint(block.input) === fingerprint) {
        calls.push({ id: block.id, prompts: questions(block.input)! })
      }
      if (message.type === 'tool_result' && block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
        results.set(block.tool_use_id, block)
      }
    }
  }
  let latest: typeof calls[number] | undefined
  for (const call of calls) {
    const previousResult = latest && results.get(latest.id)
    if (latest && previousResult && answersFromResult(previousResult)
      && rejectedReaskReference(results.get(call.id), call, latest, fingerprint)) continue
    // Only a correlated host merge may be skipped. Any real refusal, new round
    // or unresolved call becomes the latest boundary and masks earlier answers.
    const originalId = coalescedOriginal(results.get(call.id), call.id, fingerprint)
    if (latest && originalId === latest.id
      && sameOrdinaryQuestionDecisionRound({ questions: latest.prompts }, { questions: call.prompts })) continue
    latest = call
  }
  const result = latest && results.get(latest.id)
  const saved = result && answersFromResult(result)
  const reasks = prompts.flatMap(question => question.reask === undefined ? [] : [question.reask])
  if (reasks.length) {
    if (!latest || !saved || reasks.some(reask => !record(reask) || reask.issueId !== latest.id || !normalize(reask.reason))) {
      return { kind: 'invalid_reask', message: INVALID_REASK_MESSAGE,
        ...(latest && saved && currentToolUseId ? { denialMessage: JSON.stringify({
          type: 'host-invalid-ordinary-question-reask', version: 1, questionFingerprint: fingerprint,
          rejectedToolUseId: currentToolUseId, previousAnsweredToolUseId: latest.id,
          message: `${INVALID_REASK_MESSAGE} For this same question, copy ${JSON.stringify(latest.id)} as reask.issueId and keep the explicit user-requested reason. Do not infer or change an answer.`,
        }) } : {}),
      }
    }
    return { kind: 'ask' }
  }
  if (!latest || !saved) return { kind: 'ask' }
  const answers: Record<string, string> = Object.create(null)
  for (let index = 0; index < prompts.length; index++) {
    const source = latest.prompts[index]!
    const keys = [...new Set([source.id, source.question, source.prompt, source.header].filter((key): key is string => typeof key === 'string' && Boolean(key)))]
    const matches = keys.filter(key => Object.hasOwn(saved, key))
    if (matches.length !== 1 || !saved[matches[0]!] || Object.keys(saved).length !== prompts.length) return { kind: 'ask' }
    const target = prompts[index]!
    const key = target.id ?? target.question ?? target.prompt
    if (typeof key !== 'string' || Object.hasOwn(answers, key)) return { kind: 'ask' }
    answers[key] = saved[matches[0]!]!
  }
  return { kind: 'replay', answers }
}

/** Answers-only desktop payloads must preserve the CLI's original tool input. */
export function restoreQuestionAnswerInput(original: unknown, updated: unknown): unknown {
  if (!record(original) || !record(updated) || !record(updated.answers)) return updated
  return { ...original, ...updated, questions: original.questions }
}
