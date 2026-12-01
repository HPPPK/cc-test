# Public material rules must agree with runtime and model results

- Type: project_constraint / pitfall / verification_gap
- Applies to: default development workflow, public web tools, browser verification, Word Read, session template upgrade.
- Trigger: a prompt permits a tool that runtime rejects, a saved user decision is presented as unknown, or a material path is treated as understood content.
- Status: implemented on 2026-11-26; formal final gate results belong to `.planning/debug/2026-11-26-consistency-implementation.md`.

## Shared ownership boundaries

`src/server/services/publicWebCapability.ts` is the shared source for public tool declarations, runtime permission rules, prompt descriptions and package consistency validation. The canonical development workflow is `efficient-constrained-dev-debug-workflow-v5`, v36. Only foundation/context and scope stages gain public material checks; detailed game design stays in later stages. Do not independently edit one permissions mirror or prompt list and leave the others stale. The pack builder and validator reject inconsistent declarations. Feature/debug workflow packs remain separate.

Public discovery/dynamic interaction uses Playwright; known public page text uses WebFetch. This task path has no WebSearch or search Key requirement. A page opened, body extracted, access limited, no relevant evidence and unavailable runtime are separate outcomes. Visible candidate links are discovery leads, not source evidence until their actual destination is opened and checked.

## Verification decisions need early, explicit model-facing state

The common browser handoff supports the public workflow and existing expert. Preserve the original verification page and wait for the user's resolution; no automatic CAPTCHA solving. A skipped challenge remains unread/unverified, but the user's decision to skip is complete. `EXPERT_HUMAN_VERIFICATION_RECORDED_AS_GAP` must appear as `skipped; requiresUserAction=false` near the beginning of the model result, before a long URL and audit ledger, with a clear instruction not to ask completion/skip/pause again for that same gate. A genuinely new pending gate still requires handoff.

The first natural-input live test on 2026-11-26 automatically searched but reasked after a dedicated skip because the result header said `unknown`; this led to the explicit result mapping and regression in `src/tools/PlaywrightTool/PlaywrightTool.test.ts`. Do not treat a released wait as a verified website. Do not claim all parallel WebFetch calls are frozen merely because Playwright's shared gate is enforced.

## Word is one Read implementation

`src/tools/FileReadTool/docx.ts` parses OOXML, and `documentRead.ts` pages/budgets and transports image blocks through existing Read processing. Ordinary chat, workflows and experts share this path. Offset/limit count source document blocks, offset zero normalizes to one, and remaining blocks/images are explicit. Cache is regenerable temporary content-addressed data; the source file remains read-only. A cache path is not visual understanding.

Unknown model image capability differs from known false: unknown uses existing image transfer with an uncertainty warning, known false reports NOT READ. Do not infer nonvisual capability merely from unrelated model metadata such as tools support. Headers/footers/notes, external images and unsupported objects remain reported limitations. Legacy `.doc`, spreadsheets and presentations are out of this implementation.

## Existing sessions retain their contract

New sessions use v36; running sessions retain their snapshot. The explicit upgrade service accepts only trusted official v35 rule hashes, previews session/state/source/target bindings, revalidates paused/quiescent state at commit, preserves the full previous snapshot and stays paused. User-edited or unknown versions are not silently mapped. Adding a new supported version needs a reviewed mapping and old-fixture tests, not a relaxed trust check. Workspace projections and authoritative host state are separate writes; successful observed synchronization is not proof of crash-atomic filesystem transactions.

Evidence: formal same-area tests beside each module; native material chain, verification skip, and actual frontend upgrade evidence under ignored `artifacts/harness-investigation-20261126/`. These are new test sessions, not definitive attribution of the mentor's historical failures.
