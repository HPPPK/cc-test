import type { Message } from '../types/message.js'

function referenceText(toolUseId: string): string {
  return `\n\nQuestion call reference: ${JSON.stringify(toolUseId)}.\nIn an ordinary session, copy this exact value as reask.issueId only when the user explicitly requests a new decision. In a workflow, use the latest workflow issueId instead.`
}

/** Keep the legacy answer paragraph intact; expose the protocol ID to the model. */
export function appendAskUserQuestionReference(text: string, toolUseId: string): string {
  return toolUseId ? text + referenceText(toolUseId) : text
}

/** Only remove our exact suffix when it is bound to this result's protocol ID. */
export function stripAskUserQuestionReference(text: string, toolUseId: unknown): string {
  if (typeof toolUseId !== 'string' || !toolUseId) return text
  const suffix = referenceText(toolUseId)
  return text.endsWith(suffix) ? text.slice(0, -suffix.length) : text
}

/** Enrich old receipts for model input only. Never mutate stored transcripts. */
export function restoreAskUserQuestionReferences(messages: Message[]): Message[] {
  const names = new Map<string, string | null>()
  return messages.map(message => {
    if (message.type === 'assistant' && Array.isArray(message.message.content)) {
      for (const block of message.message.content) {
        if (block.type === 'tool_use') names.set(block.id, names.has(block.id) ? null : block.name)
      }
    }
    if (message.type !== 'user' || !Array.isArray(message.message.content)) return message
    let changed = false
    const content = message.message.content.map(block => {
      if (block.type !== 'tool_result' || block.is_error === true || names.get(block.tool_use_id) !== 'AskUserQuestion'
        || typeof block.content !== 'string' || !block.content.startsWith('User has answered your questions: ')
        || !block.content.endsWith(". You can now continue with the user's answers in mind.")) return block
      changed = true
      return { ...block, content: appendAskUserQuestionReference(block.content, block.tool_use_id) }
    })
    return changed ? { ...message, message: { ...message.message, content } } : message
  })
}
