# Project Learning Index

- Accepted features lack an implementer, repair evidence gets lost, or final delivery describes only the last edit: [responsibility, evidence and request-status consistency](./learn-2026-12-07-acceptance-handoff-consistency.md). Bind accepted prose to real write/validation owners, carry bounded browser and failed-review evidence through spawn/resume, preserve detailed work orders, and distinguish observed model waits from a proven upstream root cause.

- Clean Linux native check cannot find a freshly staged sidecar, or cleanup races Cargo: [check-only Tauri resource overlay and awaited cleanup](./learn-2026-12-06-native-check-resource-overlay.md).

- Scope approval accepted but scheduler rejected a read-only Batch with new write scopes: [read-only approval and plan validation invariant](./learn-2026-12-06-readonly-scope-approval.md). Reject before approval and revalidate old pending confirmations; preserve the scheduler guard, avoid implicit mode changes, and use formal Stage 3 replanning for structural repair.

- Long child generation mistaken for unchanged task progress: [actual stream deltas and compact repeated browser inputs](./learn-2026-12-06-agent-stream-progress.md). Distinguish unfinished parameter generation from browser execution; wire real progress through initial/resumed workers, preserve terminal fences and the existing wait guard, and never replace evidence with timer heartbeats or automatic retry.

- Public lookup tries unavailable external search commands before the built-in browser: [Skill expansion and runtime capability reminders](./learn-2026-12-04-public-web-skill-routing.md). Instruction availability is not backend readiness. Keep ordinary detected challenges separate from an active host handoff, and inspect actual tool calls in live proof.

- Completed workflow header overlaps report/timeline buttons: [flex overflow and browser geometry checks](./learn-2026-12-02-completed-workflow-strip-layout.md). Bound long labels, wrap the inner controls, and verify actual rectangles with fonts/zoom and a narrowed chat pane; presence/click tests alone do not establish visual correctness.

- Seven-stage runtime repair: [shell, wait, receipt, method identity, local browser and preview boundaries](./learn-2026-11-27-seven-stage-runtime-boundaries.md). Preserve literal eval programs, distinguish timeout from failure and PID from HTTP readiness, and keep declared local validation separate from public-web access.
- Workflow answered but still suspended after an identical question is reissued: [question replay request binding defect](./learn-2026-11-26-question-replay-request-binding.md). Implemented persisted-answer replay and explicit decision rounds, with handler/Write regression coverage. Distinguish content identity, request IDs, accepted acknowledgements and executable state; historical mentor-session attribution remains unverified.
- Public material checks, browser verification skips, Word images and old workflow snapshots: [shared capability and model-result boundaries](./learn-2026-11-26-public-material-capability.md). Keep declarations/runtime/prompts aligned; a skipped challenge is a completed user decision but not source evidence; image submission is not image understanding.
- Local verification versus merge approval, and worktree versus branch scope: [current verification contract](./learn-2026-11-26-question-replay-request-binding.md#current-verification-contract-subsequent-user-authorized-fix). `verify` validates locally; `quality:pr` retains approval. Do not use exemptions or silently fall back from invalid comparison refs.

- Workflow Agent queued forever after a failure notification: [pending task failure and Reviewer contract boundaries](./learn-2026-11-16-workflow-pending-agent-failure.md). Applies to background dispatch, TaskOutput, batch reset, Reviewer results and desktop status.
- Windows native verification while the desktop app is running: [locked native target and isolated checks](./learn-2026-06-15-runtime-switch-rollback-and-locked-native-target-a91d4b2c7.md). `check:native` defaults to a separate Cargo target on Windows; preserve explicit overrides and do not interrupt the user's app.

Thin first-read index of reusable engineering lessons for later `sp-xxx` workflows.

Read this file after `.specify/memory/project-rules.md` and before command-local
context. Open only the linked detail documents whose `applies_to` or
`trigger_signals` match the current work.

---

<!-- SPECKIT_LEARNING_DATA_BEGIN -->
[
  {
    "id": "learn-2026-05-28-tool-api-schema-object-root-a243dccf96",
    "problem": "API-bound tool schemas must expose a top-level object root even when runtime Zod validation uses a discriminated union.",
    "lesson": "workflow_template_authoring caused provider 400 because z.discriminatedUnion converted to top-level oneOf with no type object; fix added explicit inputJSONSchema and regression through toolToAPISchema.",
    "learning_type": "recovery_path",
    "source_command": "sp-debug",
    "recurrence_key": "tool-api-schema-object-root",
    "applies_to": [
      "sp-debug",
      "sp-implement"
    ],
    "trigger_signals": [
      "high",
      "provider-tool-schema-contract",
      "recovery_path",
      "toolToAPISchema output lacked input_schema.type before fix; focused test passed after explicit inputJSONSchema."
    ],
    "detail": "./learn-2026-05-28-tool-api-schema-object-root-a243dccf96.md",
    "first_seen": "2026-05-28T03:48:26Z",
    "last_seen": "2026-05-28T03:48:26Z",
    "occurrence_count": 1,
    "signal_strength": "high"
  },
  {
    "id": "learn-2026-05-28-desktop-workflow-pending-confirmation-over-running-statu-b45c8345ca",
    "problem": "Desktop workflow controls should let pendingConfirmation override stale running lifecycle status.",
    "lesson": "In .planning/debug/workflow-phase-completion-confirmation-missing.md, a repeated submit returned Workflow already has a pending completion while the UI showed Complete Phase. RED test showed pendingConfirmation true plus status running rendered Complete Phase; moving the pending branch before manual completion fixed it and user verified the issue resolved.",
    "learning_type": "recovery_path",
    "source_command": "sp-debug",
    "recurrence_key": "desktop-workflow-pending-confirmation-over-running-status",
    "applies_to": [
      "sp-debug,desktop workflow ui"
    ],
    "trigger_signals": [
      "Initial interpretation focused on missing confirmation prompt placement; live evidence showed the component had confirm controls but branch priority hid them when lifecycle status was stale.",
      "RED component test rendered only Complete Phase for pendingConfirmation true with status running.",
      "high",
      "observation-state-priority",
      "recovery_path"
    ],
    "detail": "./learn-2026-05-28-desktop-workflow-pending-confirmation-over-running-statu-b45c8345ca.md",
    "first_seen": "2026-05-28T07:23:20Z",
    "last_seen": "2026-05-28T07:23:20Z",
    "occurrence_count": 1,
    "signal_strength": "high"
  },
  {
    "id": "learn-2026-05-28-desktop-askuserquestion-persisted-tool-result-text-2c908b1efc",
    "problem": "Desktop AskUserQuestion resume must parse persisted tool_result text, not only live structured answers.",
    "lesson": "In .planning/debug/structured-question-selection-resume.md, AskUserQuestionTool persists answers as text (User has answered your questions...), chat history passes tool_result content to the renderer, and AskUserQuestion originally restored state only from result.answers. Regression test added at desktop/src/components/chat/AskUserQuestion.test.tsx.",
    "learning_type": "pitfall",
    "source_command": "sp-debug",
    "recurrence_key": "desktop-askuserquestion-persisted-tool-result-text",
    "applies_to": [
      "sp-debug,sp-implement"
    ],
    "trigger_signals": [
      "Focused RED test using persisted tool_result text rendered the unanswered prompt before the fix and passed after result-text normalization.",
      "Initial suspicion included ephemeral component state, but live evidence showed answers were already persisted as text.",
      "medium",
      "persistence-shape-mismatch",
      "pitfall"
    ],
    "detail": "./learn-2026-05-28-desktop-askuserquestion-persisted-tool-result-text-2c908b1efc.md",
    "first_seen": "2026-05-28T07:48:35Z",
    "last_seen": "2026-05-28T07:48:35Z",
    "occurrence_count": 1,
    "signal_strength": "medium"
  },
  {
    "id": "learn-2026-06-02-recovery-path-workspace-changed-files-status-should-retr-4fa233566f",
    "problem": "Workspace changed-files status should retry top-level untracked scanning when recursive git status cannot traverse a broad Windows profile repo.",
    "lesson": "Debug session .planning/debug/changed-files-git-status-home-permission.md: live C:\\Users\\11034 repo reproduced AppData permission warnings with --untracked-files=all; WorkspaceService regression now retries --untracked-files=normal for traversal-style failures and workspace-service tests pass.",
    "learning_type": "recovery_path",
    "source_command": "sp-debug",
    "recurrence_key": "recovery_path.workspace-changed-files-status-should-retry-top-level-untracked-scanning-when-recursive-git-status-cannot-traverse-a-broad-windows-profile-repo",
    "applies_to": [
      "sp-debug",
      "sp-implement",
      "sp-quick"
    ],
    "trigger_signals": [
      "medium",
      "recovery_path"
    ],
    "detail": "./learn-2026-06-02-recovery-path-workspace-changed-files-status-should-retr-4fa233566f.md",
    "first_seen": "2026-06-02T12:16:04Z",
    "last_seen": "2026-06-02T12:16:04Z",
    "occurrence_count": 1,
    "signal_strength": "medium"
  },
  {
    "id": "learn-2026-06-03-workflow-authoring-skill-create-catalog-visibility-7d1a6f0c2b",
    "problem": "Workflow authoring skill creation must be visible through the same authoring tool, guide, policy, and installed skill catalog used by agents and the client.",
    "lesson": "A server skill file write is not enough: workflow_template_authoring must expose skill_create in the API-bound schema and prompt, guide agents to run skill_catalog first, validate generated SKILL.md, reject overwrites, confirm catalog visibility, and keep skill_create phase-policy gated.",
    "learning_type": "pitfall",
    "source_command": "sp-quick",
    "recurrence_key": "workflow-authoring-skill-create-catalog-visibility",
    "applies_to": [
      "sp-quick",
      "sp-implement",
      "sp-workflow_template_authoring",
      "sp-server workflow api"
    ],
    "trigger_signals": [
      "workflow phase skills",
      "skill_create",
      "installed skill catalog",
      "agent-facing tool schema",
      "phase-policy gated mutation",
      "medium",
      "pitfall"
    ],
    "detail": "./learn-2026-06-03-workflow-authoring-skill-create-catalog-visibility-7d1a6f0c2b.md",
    "first_seen": "2026-06-03T07:55:00Z",
    "last_seen": "2026-06-03T07:55:00Z",
    "occurrence_count": 1,
    "signal_strength": "medium"
  },
  {
    "id": "learn-2026-06-04-quick-retry-recovery-step-before-resolve-51ac9dc626",
    "problem": "Retry the smallest recorded recovery step and rerun scoped checks before resolving a quick task",
    "lesson": "Observed auto-capture evidence from quick STATUS.md",
    "learning_type": "recovery_path",
    "source_command": "sp-quick",
    "recurrence_key": "quick.retry-recovery-step-before-resolve",
    "applies_to": [
      "sp-debug",
      "sp-implement",
      "sp-quick"
    ],
    "trigger_signals": [
      "medium",
      "recovery_path"
    ],
    "detail": "./learn-2026-06-04-quick-retry-recovery-step-before-resolve-51ac9dc626.md",
    "first_seen": "2026-06-04T03:10:12Z",
    "last_seen": "2026-06-04T03:10:12Z",
    "occurrence_count": 1,
    "signal_strength": "medium"
  },
  {
    "id": "learn-2026-06-04-workflow-linked-source-terminal-status-74f4db59dd",
    "problem": "Completed workflow sessions need terminal-source handling in linked workflow validation",
    "lesson": "A desktop plus-menu continuation exposed completed workflow sessions, but WorkflowSessionLinkService rejected every source with workflow.mode == workflow. RED server test received 400; fix allowed status completed while guard tests preserved non-completed rejection.",
    "learning_type": "state_surface_gap",
    "source_command": "sp-debug",
    "recurrence_key": "workflow-linked-source-terminal-status",
    "applies_to": [
      "sp-debug"
    ],
    "trigger_signals": [
      "Checking only the desktop launcher made the Workflows entry visible but left the server source-session guard unchanged.",
      "POST /api/sessions/:id/workflow/start returned WORKFLOW_SOURCE_INVALID for a session whose workflow metadata was completed.",
      "cross-layer-state-contract-drift",
      "high",
      "state_surface_gap"
    ],
    "detail": "./learn-2026-06-04-workflow-linked-source-terminal-status-74f4db59dd.md",
    "first_seen": "2026-06-04T03:37:58Z",
    "last_seen": "2026-06-04T03:37:58Z",
    "occurrence_count": 1,
    "signal_strength": "high"
  },
  {
    "id": "learn-2026-06-10-implement-failed-tasks-keep-recovery-active-until-valida-1633451b90",
    "problem": "Failed implementation tasks should keep execution in recovery until validation turns green",
    "lesson": "Observed auto-capture evidence from implement-tracker.md",
    "learning_type": "pitfall",
    "source_command": "sp-implement",
    "recurrence_key": "implement.failed-tasks-keep-recovery-active-until-validation",
    "applies_to": [
      "sp-debug",
      "sp-implement",
      "sp-quick"
    ],
    "trigger_signals": [
      "medium",
      "pitfall"
    ],
    "detail": "./learn-2026-06-10-implement-failed-tasks-keep-recovery-active-until-valida-1633451b90.md",
    "first_seen": "2026-06-10T08:42:42Z",
    "last_seen": "2026-06-10T08:42:42Z",
    "occurrence_count": 1,
    "signal_strength": "medium"
  },
  {
    "id": "learn-2026-06-10-desktop-export-save-picker-fallback-a8f3c2d1",
    "problem": "Desktop export save-file UX should confirm an available write path before replacing it with a plain download.",
    "lesson": "Provider export modals need copyable JSON plus a save-file path. Tauri dialog save permission alone is not enough without a file write API; use an available browser File System Access picker when present and keep a download fallback, with same-area tests for the picker branch.",
    "learning_type": "pitfall",
    "source_command": "sp-quick",
    "recurrence_key": "desktop-export-save-picker-fallback",
    "applies_to": [
      "sp-quick",
      "sp-implement",
      "desktop settings ui"
    ],
    "trigger_signals": [
      "desktop export UI",
      "save file",
      "download fallback",
      "Tauri dialog save",
      "File System Access",
      "medium",
      "pitfall"
    ],
    "detail": "./learn-2026-06-10-desktop-export-save-picker-fallback-a8f3c2d1.md",
    "first_seen": "2026-06-10T12:03:00Z",
    "last_seen": "2026-06-10T12:03:00Z",
    "occurrence_count": 1,
    "signal_strength": "medium"
  },
  {
    "id": "learn-2026-06-15-runtime-switch-rollback-and-locked-native-target-a91d4b2c7",
    "problem": "Runtime provider/model switch failures must roll back both server override state and desktop optimistic persistence; Windows native checks can be blocked by a locked default Tauri target.",
    "lesson": "A failed CLI restart left runtimeOverrides as next-startup truth while desktop replayed the failed selection. Fix both layers. If Stop is clicked immediately before model switch, bind delayed force-kill to the original CLI process generation so it cannot kill the newer runtime-switch process. When check:native hits Windows PermissionDenied in tauri-build sidecar copy, use an isolated CARGO_TARGET_DIR if running desktop processes should not be interrupted. Windows check:native now defaults to artifacts/native-checks/target, preserving explicit overrides; file locks are separate from Developer Mode symlink permission.",
    "learning_type": "recovery_path",
    "source_command": "sp-debug",
    "recurrence_key": "runtime-switch-rollback-and-locked-native-target",
    "applies_to": [
      "sp-debug",
      "sp-implement",
      "desktop runtime",
      "server websocket",
      "native verification"
    ],
    "trigger_signals": [
      "Failed to switch provider/model",
      "CLI exited during startup with code 143",
      "runtimeOverride.providerId",
      "desktop runtime selection replay",
      "Stop then switch provider/model",
      "Force-killing CLI subprocess after runtime override restart",
      "check:native PermissionDenied",
      "tauri-build sidecar copy",
      "high",
      "recovery_path"
    ],
    "detail": "./learn-2026-06-15-runtime-switch-rollback-and-locked-native-target-a91d4b2c7.md",
    "first_seen": "2026-06-15T09:45:00Z",
    "last_seen": "2026-11-18T12:45:31Z",
    "occurrence_count": 3,
    "signal_strength": "high"
  },
  {
    "id": "learn-2026-06-16-workflow-implement-phase-tool-gating-alias-4d8a2c1b",
    "problem": "Custom workflow implementation phase ids can hide Write/Edit/Bash when tool gating only recognizes builtin phase names.",
    "lesson": "The SuperSpec template used activePhaseId sp-implement, but workflow tool policy only treated implementation/implement as implementation phases. The server therefore launched the CLI with mutating tools disallowed in phase 5. Normalize phase ids and cover skill-style implementation aliases with server and WebSocket launch regressions.",
    "learning_type": "recovery_path",
    "source_command": "sp-debug",
    "recurrence_key": "workflow-implement-phase-tool-gating-alias",
    "applies_to": [
      "sp-debug",
      "sp-implement",
      "server workflow runtime",
      "workflow tool policy"
    ],
    "trigger_signals": [
      "Sp Implement phase 5",
      "Write/Edit/Bash unavailable",
      "disallowedTools",
      "sp-implement",
      "workflow tool policy",
      "high",
      "recovery_path"
    ],
    "detail": "./learn-2026-06-16-workflow-implement-phase-tool-gating-alias-4d8a2c1b.md",
    "first_seen": "2026-06-16T08:55:00Z",
    "last_seen": "2026-06-16T08:55:00Z",
    "occurrence_count": 1,
    "signal_strength": "high"
  },
  {
    "id": "learn-2026-11-11-image-stream-idle-reset",
    "problem": "Image generation can reset during a long wait despite a successful model-catalog preflight.",
    "lesson": "On the investigated network, final-only and one-preview requests reset; three previews allowed Bun and curl to complete. Request progressive previews, parse SSE incrementally, accept only the completed event, and catch failures while reading the response body. A catalog hit does not prove generation succeeds.",
    "learning_type": "recovery_path",
    "source_command": "direct-debug",
    "recurrence_key": "image-stream-idle-reset",
    "applies_to": [
      "image generation",
      "server provider networking"
    ],
    "trigger_signals": [
      "IMAGE_PROVIDER_NETWORK_ERROR",
      "ECONNRESET",
      "partial_images",
      "image_generation.completed"
    ],
    "detail": "./learn-2026-11-11-image-stream-idle-reset.md",
    "first_seen": "2026-11-11T07:20:00Z",
    "last_seen": "2026-11-11T07:20:00Z",
    "occurrence_count": 1,
    "signal_strength": "high"
  },
  {
    "id": "learn-2026-11-15-expert-report-transport-recovery",
    "problem": "Windows长报告命令EOF、来源表局部替换与F网络失败会诱发压缩内容和重复任务。",
    "lesson": "保留原字节走stdin，按已保存引用和审计身份恢复来源，复用原F而非重建；不以门禁或网络假设代替实测。",
    "learning_type": "recovery_path",
    "source_command": "authorized expert repair",
    "recurrence_key": "expert-report-transport-and-recovery",
    "applies_to": [
      "Windows Bash",
      "expert report rendering",
      "source table patch",
      "output review recovery"
    ],
    "trigger_signals": [
      "unexpected EOF",
      "SOURCE_ROWS partial patch",
      "08 ENOENT after API 502"
    ],
    "detail": "./learn-2026-11-15-expert-report-transport-recovery.md",
    "first_seen": "2026-11-15",
    "last_seen": "2026-11-15",
    "occurrence_count": 1,
    "signal_strength": "high"
  }
]
<!-- SPECKIT_LEARNING_DATA_END -->

## Managed Entries

### learn-2026-05-28-tool-api-schema-object-root-a243dccf96 - API-bound tool schemas must expose a top-level object root even when runtime Zod validation uses a discriminated union.

- Type: `recovery_path`
- Source Command: `sp-debug`
- Recurrence Key: `tool-api-schema-object-root`
- Applies To: sp-debug, sp-implement
- Trigger Signals: high, provider-tool-schema-contract, recovery_path, toolToAPISchema output lacked input_schema.type before fix; focused test passed after explicit inputJSONSchema.
- Signal: `high`
- Occurrence Count: 1
- First Seen: `2026-05-28T03:48:26Z`
- Last Seen: `2026-05-28T03:48:26Z`
- Detail: `./learn-2026-05-28-tool-api-schema-object-root-a243dccf96.md`

#### Lesson

workflow_template_authoring caused provider 400 because z.discriminatedUnion converted to top-level oneOf with no type object; fix added explicit inputJSONSchema and regression through toolToAPISchema.


---

### learn-2026-05-28-desktop-workflow-pending-confirmation-over-running-statu-b45c8345ca - Desktop workflow controls should let pendingConfirmation override stale running lifecycle status.

- Type: `recovery_path`
- Source Command: `sp-debug`
- Recurrence Key: `desktop-workflow-pending-confirmation-over-running-status`
- Applies To: sp-debug,desktop workflow ui
- Trigger Signals: Initial interpretation focused on missing confirmation prompt placement; live evidence showed the component had confirm controls but branch priority hid them when lifecycle status was stale., RED component test rendered only Complete Phase for pendingConfirmation true with status running., high, observation-state-priority, recovery_path
- Signal: `high`
- Occurrence Count: 1
- First Seen: `2026-05-28T07:23:20Z`
- Last Seen: `2026-05-28T07:23:20Z`
- Detail: `./learn-2026-05-28-desktop-workflow-pending-confirmation-over-running-statu-b45c8345ca.md`

#### Lesson

In .planning/debug/workflow-phase-completion-confirmation-missing.md, a repeated submit returned Workflow already has a pending completion while the UI showed Complete Phase. RED test showed pendingConfirmation true plus status running rendered Complete Phase; moving the pending branch before manual completion fixed it and user verified the issue resolved.


---

### learn-2026-05-28-desktop-askuserquestion-persisted-tool-result-text-2c908b1efc - Desktop AskUserQuestion resume must parse persisted tool_result text, not only live structured answers.

- Type: `pitfall`
- Source Command: `sp-debug`
- Recurrence Key: `desktop-askuserquestion-persisted-tool-result-text`
- Applies To: sp-debug,sp-implement
- Trigger Signals: Focused RED test using persisted tool_result text rendered the unanswered prompt before the fix and passed after result-text normalization., Initial suspicion included ephemeral component state, but live evidence showed answers were already persisted as text., medium, persistence-shape-mismatch, pitfall
- Signal: `medium`
- Occurrence Count: 1
- First Seen: `2026-05-28T07:48:35Z`
- Last Seen: `2026-05-28T07:48:35Z`
- Detail: `./learn-2026-05-28-desktop-askuserquestion-persisted-tool-result-text-2c908b1efc.md`

#### Lesson

In .planning/debug/structured-question-selection-resume.md, AskUserQuestionTool persists answers as text (User has answered your questions...), chat history passes tool_result content to the renderer, and AskUserQuestion originally restored state only from result.answers. Regression test added at desktop/src/components/chat/AskUserQuestion.test.tsx.


---

### learn-2026-06-02-recovery-path-workspace-changed-files-status-should-retr-4fa233566f - Workspace changed-files status should retry top-level untracked scanning when recursive git status cannot traverse a broad Windows profile repo.

- Type: `recovery_path`
- Source Command: `sp-debug`
- Recurrence Key: `recovery_path.workspace-changed-files-status-should-retry-top-level-untracked-scanning-when-recursive-git-status-cannot-traverse-a-broad-windows-profile-repo`
- Applies To: sp-debug, sp-implement, sp-quick
- Trigger Signals: medium, recovery_path
- Signal: `medium`
- Occurrence Count: 1
- First Seen: `2026-06-02T12:16:04Z`
- Last Seen: `2026-06-02T12:16:04Z`
- Detail: `./learn-2026-06-02-recovery-path-workspace-changed-files-status-should-retr-4fa233566f.md`

#### Lesson

Debug session .planning/debug/changed-files-git-status-home-permission.md: live C:\Users\11034 repo reproduced AppData permission warnings with --untracked-files=all; WorkspaceService regression now retries --untracked-files=normal for traversal-style failures and workspace-service tests pass.


---

### learn-2026-06-03-workflow-authoring-skill-create-catalog-visibility-7d1a6f0c2b - Workflow authoring skill creation must be visible through the same authoring tool, guide, policy, and installed skill catalog used by agents and the client.

- Type: `pitfall`
- Source Command: `sp-quick`
- Recurrence Key: `workflow-authoring-skill-create-catalog-visibility`
- Applies To: sp-quick, sp-implement, sp-workflow_template_authoring, sp-server workflow api
- Trigger Signals: workflow phase skills, skill_create, installed skill catalog, agent-facing tool schema, phase-policy gated mutation, medium, pitfall
- Signal: `medium`
- Occurrence Count: 1
- First Seen: `2026-06-03T07:55:00Z`
- Last Seen: `2026-06-03T07:55:00Z`
- Detail: `./learn-2026-06-03-workflow-authoring-skill-create-catalog-visibility-7d1a6f0c2b.md`

#### Lesson

A server skill file write is not enough: workflow_template_authoring must expose skill_create in the API-bound schema and prompt, guide agents to run skill_catalog first, validate generated SKILL.md, reject overwrites, confirm catalog visibility, and keep skill_create phase-policy gated.


---

### learn-2026-06-04-quick-retry-recovery-step-before-resolve-51ac9dc626 - Retry the smallest recorded recovery step and rerun scoped checks before resolving a quick task

- Type: `recovery_path`
- Source Command: `sp-quick`
- Recurrence Key: `quick.retry-recovery-step-before-resolve`
- Applies To: sp-debug, sp-implement, sp-quick
- Trigger Signals: medium, recovery_path
- Signal: `medium`
- Occurrence Count: 1
- First Seen: `2026-06-04T03:10:12Z`
- Last Seen: `2026-06-04T03:10:12Z`
- Detail: `./learn-2026-06-04-quick-retry-recovery-step-before-resolve-51ac9dc626.md`

#### Lesson

Observed auto-capture evidence from quick STATUS.md


---

### learn-2026-06-04-workflow-linked-source-terminal-status-74f4db59dd - Completed workflow sessions need terminal-source handling in linked workflow validation

- Type: `state_surface_gap`
- Source Command: `sp-debug`
- Recurrence Key: `workflow-linked-source-terminal-status`
- Applies To: sp-debug
- Trigger Signals: Checking only the desktop launcher made the Workflows entry visible but left the server source-session guard unchanged., POST /api/sessions/:id/workflow/start returned WORKFLOW_SOURCE_INVALID for a session whose workflow metadata was completed., cross-layer-state-contract-drift, high, state_surface_gap
- Signal: `high`
- Occurrence Count: 1
- First Seen: `2026-06-04T03:37:58Z`
- Last Seen: `2026-06-04T03:37:58Z`
- Detail: `./learn-2026-06-04-workflow-linked-source-terminal-status-74f4db59dd.md`

#### Lesson

A desktop plus-menu continuation exposed completed workflow sessions, but WorkflowSessionLinkService rejected every source with workflow.mode == workflow. RED server test received 400; fix allowed status completed while guard tests preserved non-completed rejection.


---

### learn-2026-06-10-implement-failed-tasks-keep-recovery-active-until-valida-1633451b90 - Failed implementation tasks should keep execution in recovery until validation turns green

- Type: `pitfall`
- Source Command: `sp-implement`
- Recurrence Key: `implement.failed-tasks-keep-recovery-active-until-validation`
- Applies To: sp-debug, sp-implement, sp-quick
- Trigger Signals: medium, pitfall
- Signal: `medium`
- Occurrence Count: 1
- First Seen: `2026-06-10T08:42:42Z`
- Last Seen: `2026-06-10T08:42:42Z`
- Detail: `./learn-2026-06-10-implement-failed-tasks-keep-recovery-active-until-valida-1633451b90.md`

#### Lesson

Observed auto-capture evidence from implement-tracker.md


---

### learn-2026-06-10-desktop-export-save-picker-fallback-a8f3c2d1 - Desktop export save-file UX should confirm an available write path before replacing it with a plain download.

- Type: `pitfall`
- Source Command: `sp-quick`
- Recurrence Key: `desktop-export-save-picker-fallback`
- Applies To: sp-quick, sp-implement, desktop settings ui
- Trigger Signals: desktop export UI, save file, download fallback, Tauri dialog save, File System Access, medium, pitfall
- Signal: `medium`
- Occurrence Count: 1
- First Seen: `2026-06-10T12:03:00Z`
- Last Seen: `2026-06-10T12:03:00Z`
- Detail: `./learn-2026-06-10-desktop-export-save-picker-fallback-a8f3c2d1.md`

#### Lesson

Provider export modals need copyable JSON plus a save-file path. Tauri dialog save permission alone is not enough without a file write API; use an available browser File System Access picker when present and keep a download fallback, with same-area tests for the picker branch.


---

### learn-2026-06-15-runtime-switch-rollback-and-locked-native-target-a91d4b2c7 - Runtime provider/model switch failures must roll back both server override state and desktop optimistic persistence; Windows native checks can be blocked by a locked default Tauri target.

- Type: `recovery_path`
- Source Command: `sp-debug`
- Recurrence Key: `runtime-switch-rollback-and-locked-native-target`
- Applies To: sp-debug, sp-implement, desktop runtime, server websocket, native verification
- Trigger Signals: Failed to switch provider/model, CLI exited during startup with code 143, runtimeOverride.providerId, desktop runtime selection replay, Stop then switch provider/model, Force-killing CLI subprocess after runtime override restart, check:native PermissionDenied, tauri-build sidecar copy, high, recovery_path
- Signal: `high`
- Occurrence Count: 3
- First Seen: `2026-06-15T09:45:00Z`
- Last Seen: `2026-11-18T12:45:31Z`
- Detail: `./learn-2026-06-15-runtime-switch-rollback-and-locked-native-target-a91d4b2c7.md`

#### Lesson

A failed CLI restart left runtimeOverrides as next-startup truth while desktop replayed the failed selection. Fix both layers. If Stop is clicked immediately before model switch, bind delayed force-kill to the original CLI process generation so it cannot kill the newer runtime-switch process. When check:native hits Windows PermissionDenied in tauri-build sidecar copy, use an isolated CARGO_TARGET_DIR if running desktop processes should not be interrupted. Windows check:native now defaults to artifacts/native-checks/target, preserving explicit overrides; file locks are separate from Developer Mode symlink permission.


---

### learn-2026-06-16-workflow-implement-phase-tool-gating-alias-4d8a2c1b - Custom workflow implementation phase ids can hide Write/Edit/Bash when tool gating only recognizes builtin phase names.

- Type: `recovery_path`
- Source Command: `sp-debug`
- Recurrence Key: `workflow-implement-phase-tool-gating-alias`
- Applies To: sp-debug, sp-implement, server workflow runtime, workflow tool policy
- Trigger Signals: Sp Implement phase 5, Write/Edit/Bash unavailable, disallowedTools, sp-implement, workflow tool policy, high, recovery_path
- Signal: `high`
- Occurrence Count: 1
- First Seen: `2026-06-16T08:55:00Z`
- Last Seen: `2026-06-16T08:55:00Z`
- Detail: `./learn-2026-06-16-workflow-implement-phase-tool-gating-alias-4d8a2c1b.md`

#### Lesson

The SuperSpec template used activePhaseId sp-implement, but workflow tool policy only treated implementation/implement as implementation phases. The server therefore launched the CLI with mutating tools disallowed in phase 5. Normalize phase ids and cover skill-style implementation aliases with server and WebSocket launch regressions.


### Image stream idle resets

- Applies to image generation, provider networking, and SSE parsing.
- Trigger: `IMAGE_PROVIDER_NETWORK_ERROR`, `ECONNRESET`, or preflight success followed by generation failure.
- [Evidence and recovery](./learn-2026-11-11-image-stream-idle-reset.md).

### Development workflow question batches

- Applies to: canonical development workflow, AskUserQuestion batching, prompt injection and reconnect.
- Trigger: serial clarification overload, optional questions lost on reconnect, preferences incorrectly marked blocking.
- [Policy and cross-layer evidence](./learn-2026-11-11-development-question-batches.md).

### Expert ended-worker recovery

- Applies to: expert evidence handoff, SendMessage availability, audit failure and same-worker resume.
- Trigger: evidence fence rejected, failed worker incorrectly treated as pending, replacement worker denied reading the original part.
- [Root cause and recovery contract](./learn-2026-11-16-expert-worker-recovery.md).

### Expert saved-answer handoff

- Applies to: Desktop question answers, client/server intake admission and resumed Expert prompts.
- Trigger: an answered card is green while the model claims the question was not delivered.
- [Persistence versus tool-result delivery](./learn-2026-11-16-expert-intake-answer-handoff.md).

### Research result links and slow local activity

- Applies to: Expert link follow-through, persisted browser previews and report synthesis.
- Trigger: relevant search result followed by unrelated topics, or a successful browser call taking several minutes.
- [Observed causes, bounded reporting and guidance](./learn-2026-11-16-research-link-preview.md).

### Local workflow browser and same-phase recovery

- Applies to: local module validation, automatic rework receipts, Agent terminal restoration, native check resource isolation and streamed chat completion.
- Trigger: file-entry CORS, reopened phase refusing accepted tasks, timeout-triggered rework while an Agent is running, completed/failed cards staying active, live-browser EACCES during verification, or CSU/B1 paragraphs repeating in the next turn.
- [Root causes and regression anchors](./learn-2026-12-05-workflow-browser-rework.md).

### Native controls in isolated workflow validation

- Applies to: WorkflowBrowser select, confirmation dialogs, bounded DOM observations and synthetic new-tab navigation.
- Trigger: an implemented product works but read-only QA cannot prove the required native controls.
- [Evidence and regression boundaries](./learn-2026-12-06-browser-native-controls.md).

### Retained SSE and desktop preview ownership

- Applies to: translated provider streams, cancellation and workflow planning capability guidance.
- Trigger: roughly 60-second socket close followed by SDK fallback, or a worker promised desktop-only preview controls.
- [Root mechanisms and regression proof](./learn-2026-12-06-proxy-sse-lifetime.md).

### Isolated storage acceptance scenarios

- Applies to: WorkflowBrowser capacity fixtures, simulated storage failures and recovery evidence.
- Trigger: a fresh30-action browser cannot seed100 entries or exercise write-failure recovery promised by a plan.
- [Bounded setup and evidence contract](./learn-2026-12-06-isolated-storage-validation.md).
