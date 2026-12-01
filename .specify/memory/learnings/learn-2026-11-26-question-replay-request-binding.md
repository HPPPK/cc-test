# Reissued question identity can strand workflow execution

- Type: pitfall / state_surface_gap / verification_gap
- Applies to: managed workflow AskUserQuestion, state persistence, execution suspension, question replay and recovery.
- Status: repair implemented and targeted handler/Write regressions passed. Historical attribution to the mentor's experience-report session remains unverified. Full integration gate results are recorded in `.planning/debug/2026-11-26-consistency-implementation.md`.

On 2026-11-26, rebuilding and launching v0.2.67 from 39abb93f produced successful first-stage artifact writes with both the existing permission configuration and isolated default permission mode. Do not infer that all stage-one writes or permission prompts are inherently broken.

A deterministic test through the actual WebSocket handler and persisted state (only CLI transport mocked) exposed a separate defect: after answering request-1, reissuing the identical question as request-2 receives an accepted response but leaves runStatus=waiting_for_user. The question fingerprint deduplication preserves the original questionRequestId/status, while recordAskUserQuestionIssue still sets waiting_for_user. recordAskUserQuestionAnswer requires a matching open request and returns unchanged for request-2. The subsequent execution guard correctly returns WORKFLOW_EXECUTION_SUSPENDED. A different-question control becomes active and permits writes.

Original diagnosis source locations were workflowCompletionGate.ts:578-618 and :696-718; ws/handler.ts:1626 and :1483; developmentToolExecutionPolicy.ts:172 (before the implementation changed line positions). The original question-dedup test checked issue count/status without submitting the second answer or asserting executable state. Content identity, request identity and lifecycle must be tested together, including client acknowledgements and the next business tool.

Do not bypass the suspension guard to conceal this mismatch. Capture request IDs, fingerprints, open/answered issue status, pending confirmation/route, runStatus, workflowStatus and stateVersion before changing recovery semantics. An accepted answer is not proof that execution resumed.

Investigation: `.planning/debug/2026-11-26-harness-experience-review.md`. Local proof: `artifacts/harness-investigation-20261126/question-replay-server-proof.json` and the intentionally failing `question-replay-server.test.ts`. Artifacts are ignored and not committed; rerun or reconstruct the test from the recorded chain if absent.

## Implemented repair and reusable verification

The formal regressions now live in `src/server/__tests__/websocket-handler.test.ts` and `src/server/services/workflowCompletionGate.test.ts`. Saved answers are remapped to a repeated call's question IDs; an unanswered identical pending call keeps its original card. Explicit reasks reference the latest answered issue and retain the previous round. State save precedes CLI delivery and success acknowledgement. Genuine pause, stop, route and phase-confirmation boundaries remain protected. Old-data recovery requires matching persisted question evidence and audit history; an unexplained wait is not automatically cleared.

Test pitfalls discovered during implementation:

- On the installed Bun 1.3.14, `toMatchObject({field: expect.any(String)})` can replace that field in the actual object with the matcher. When the same state is reused for later transition assertions, this produces misleading identity/state failures. Assert `typeof field` separately and compare immutable values.
- A full root coverage run intentionally withholds merged LCOV after any individual test failure. The resulting zero/missing coverage for server/tools is not evidence that every changed line was untested. Fix the precise failed per-file test, then rerun the unmodified gate; diagnostic LCOV unions cannot certify a passing gate.
- In handler integration tests, a global `sendMessage` spy can receive another session's still-draining continuation. Assertions about absence of recovery must check the owning session ID, rather than a global call count. The coverage-instrumented run exposed this in the commercialization normal-turn test; its session-filtered assertion then passed with all 223 handler tests under coverage. Do not disable the current session's assertion or hide its callbacks.
- Conservative recovery also checks the latest control transition and active WorkflowRun. Historical pause/stop/cancel evidence may survive even when an old question bug overwrote runStatus with waiting_for_user. Do not infer permission to execute from that field alone; the new regression preserves the boundary until an explicit resume/retry. Final 22 completion-gate tests and all 223 handler tests passed; formal coverage covers the final guard.

Final implementation validation: the 2026-11-26T10-39-45-750Z quality run has 12 passed execution lanes and no failed/skipped lanes. The unified command still exits 1 because its impact report requires maintainer CLI-core approval; no override was added. Coverage run 2026-11-26T11-17-24-561Z passes all five suites and 95.65% changed lines. Do not describe this as PR approval or release readiness.

## Current verification contract (subsequent user-authorized fix)

The approval-blocked `verify` above is historical. The user explicitly requested separating local validation from merge approval. `verify` now delegates to `quality:verify` / `--mode local`; it runs the full non-live check set, reports approval separately and never grants merge readiness. `quality:pr`, pre-push and release keep approval enforcement. Missing same-area tests remain a local failure; no approval override is added to make local checks green.

Scope is shared by impact and changed-line coverage. Dirty local worktrees use staged/unstaged/untracked edits; clean local branches prefer their configured upstream or matching origin branch. Explicit comparison refs and configured-but-missing upstreams fail clearly rather than silently falling back. Branch/PR checks retain the complete comparison range. Git paths use NUL separators. See `.planning/debug/2026-11-26-verify-separation.md` for RED/GREEN, actual CLI exit-code tests and the final full-run evidence.

The subsequent full local run `2026-11-26T13-58-06-233Z` actually exited 0: validation passed, 11 lanes passed, no failures, one unaffected adapter lane skipped with a reason. Approval remained blocked with no labels and readyForMerge=false. Coverage `2026-11-26T14-36-37-749Z` passed all five suites and 97.04% changed lines, including untracked executable source. The maintained approval conditions and baseline/threshold files were not bypassed.
- Native desktop close hides the app in its tray. A rebuild must verify the exact repository PID before terminating it. Browser smoke can also hold the staged Chromium directory open; finish that smoke before sidecar rebuilds rather than treating Windows EACCES as a product regression.
- `AGENT_BROWSER_EXECUTABLE_PATH` can point the existing desktop smoke to the bundled Chromium when the default browser launcher times out. Preserve the initial failure and retry evidence separately.
