import { EXIT_PLAN_MODE_TOOL_NAME } from '../ExitPlanModeTool/constants.js'

export const ASK_USER_QUESTION_TOOL_NAME = 'AskUserQuestion'

export const ASK_USER_QUESTION_TOOL_CHIP_WIDTH = 12

export const DESCRIPTION =
  'Asks the user multiple choice questions to gather information, clarify ambiguity, understand preferences, make decisions or offer them choices.'

export const PREVIEW_FEATURE_PROMPT = {
  markdown: `
Preview feature:
Use the optional \`preview\` field on options when presenting concrete artifacts that users need to visually compare:
- ASCII mockups of UI layouts or components
- Code snippets showing different implementations
- Diagram variations
- Configuration examples

Preview content is rendered as markdown in a monospace box. Multi-line text with newlines is supported. When any option has a preview, the UI switches to a side-by-side layout with a vertical option list on the left and preview on the right. Do not use previews for simple preference questions where labels and descriptions suffice. Note: previews are only supported for single-select questions (not multiSelect).
`,
  html: `
Preview feature:
Use the optional \`preview\` field on options when presenting concrete artifacts that users need to visually compare:
- HTML mockups of UI layouts or components
- Formatted code snippets showing different implementations
- Visual comparisons or diagrams

Preview content must be a self-contained HTML fragment (no <html>/<body> wrapper, no <script> or <style> tags — use inline style attributes instead). Do not use previews for simple preference questions where labels and descriptions suffice. Note: previews are only supported for single-select questions (not multiSelect).
`,
} as const

export const ASK_USER_QUESTION_TOOL_PROMPT = `Use this tool when you need to ask the user questions during execution. This allows you to:
1. Gather user preferences or requirements
2. Clarify ambiguous instructions
3. Get decisions on implementation choices as you work
4. Offer choices to the user about what direction to take.

Usage notes:
- Group independent questions in one call (up to 8); defer questions whose relevance or options depend on an earlier answer. Follow the active workflow policy when it is stricter.
- Users will always be able to select "Other" to provide custom text input
- In ordinary sessions, an identical answered question can reuse its saved answer; an unanswered duplicate keeps the existing card. When the user explicitly asks to decide again, add reask with issueId set to the latest answered AskUserQuestion tool_use ID and reason explaining the user's request. In workflows use the latest workflow issueId instead. Never invent a reask to bypass a saved decision. Ordinary replay requires a complete matching persisted answer; if history is incomplete or ambiguous, the card stays available for the user.
- For an ordinary reask, copy the exact Question call reference from the latest answered tool result; do not guess a function name, index, or earlier round ID. If an old result lacks that reference and the host returns a bound correction, use its previousAnsweredToolUseId for the same question and preserve the user's reason. A rejected reference is not a new user answer. Workflow reasks still use the workflow issueId from their runtime context.
- Repeat/reuse is not redecision: when asked to reuse the saved answer, repeat the same question without choosing again, or continue with the existing decision, omit reask entirely. A reference in a result is not an instruction to add reask. For example, “再次调用同一问题、使用保存的答案、不重选” means the identical questions with no reask; “我要重新选择，让我改选” means a new card with reask. Never describe a request to keep the answer as a reason to reset it.
- Set multiSelect inside the specific question object (never at the top level) to allow multiple answers for that question. Omit it for normal single-choice questions.
- If you recommend a specific option, make that the first option in the list and add "(Recommended)" at the end of the label
- In an active workflow, use this tool to collect current-phase information, consequential preferences permitted by its exploration policy, or an explicit authorization that is needed to continue. A submitted answer always returns to the same active phase; it never confirms, pauses, resumes, advances, returns, jumps, or routes the workflow.
- In an active workflow, set blocksCompletion: true only when the answer must be incorporated into current-phase work before submit_phase_completion. After such an answer, update the relevant phase output before submitting completion. Set blocksCompletion: false for an informational status check or acknowledgement that must not add a completion blocker. Never rely on the question text to infer this.
- Never add action, targetPhaseId, route, pause, resume, or workflow command fields to a question option. If the user answer means the workflow should change course, first receive the answer here; then separately call request_workflow_route and wait for its user confirmation.

Plan mode note: In plan mode, use this tool to clarify requirements or choose between approaches BEFORE finalizing your plan. Do NOT use this tool to ask "Is my plan ready?" or "Should I proceed?" - use ${EXIT_PLAN_MODE_TOOL_NAME} for plan approval. IMPORTANT: Do not reference "the plan" in your questions (e.g., "Do you have feedback about the plan?", "Does the plan look good?") because the user cannot see the plan in the UI until you call ${EXIT_PLAN_MODE_TOOL_NAME}. If you need plan approval, use ${EXIT_PLAN_MODE_TOOL_NAME} instead.
`
