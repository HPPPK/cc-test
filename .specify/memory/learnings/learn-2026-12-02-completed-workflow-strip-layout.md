# Completed workflow strip: verify geometry, not only button presence

- Type: verification_gap
- Recurrence key: desktop.completed-workflow-strip-flex-overflow
- Applies to: desktop chat, workflow status strips, responsive layout testing
- Trigger signals: long template or follow-up name; Debug/Feature/Development overlaps report or timeline; workspace panel narrows chat.

## Proven boundary

`CompletedWorkflowStrip` used a shrinking `min-w-0 flex-1` wrapper while its inner row contained non-shrinking names, follow-up badges and actions. The row did not wrap. Its content could overflow into sibling report/timeline controls even though the outer row used `flex-wrap`.

The repair is presentation-only: reserve a full row for the completed summary, allow its children/action group to wrap, bound and truncate long labels, and retain complete names in `title`. Keep all existing callbacks, conditions, disabled states, API calls and workflow semantics.

## Evidence and repeatable checks

- Before repair, browser geometry detected buttons outside the strip; the earlier 860px reproduction also detected Debug overlapping the timeline.
- Existing jsdom tests checked presence, report clicks and follow-up gating, but did not exercise browser layout.
- `desktop/src/pages/ActiveSession.test.tsx` now covers short/long follow-up tooltip names while retaining disabled-action assertions.
- Build the frontend, then run `node desktop/scripts/check-workflow-strip-layout.mjs` from the repository root. It extracts the actual strip/trigger JSX, uses built CSS and locally served fonts, and asserts button containment, non-overlap and absence of horizontal overflow at 320/420/560/700/860/960/1280px and 100/125/150% CSS zoom, for ordinary and very long names. Windows requires the bundled Chromium resources or `AGENT_BROWSER_EXECUTABLE_PATH`; other platforms need an installed Playwright browser or that override.
- All 42 layout cases passed after repair; the actual Tauri app was also checked with workspace expanded/collapsed after recompilation. Measurements/screenshots are under `artifacts/workflow-strip-layout/` (not committed).

## Operational note

Use Node for this Playwright geometry script on Windows. The initial Bun-hosted browser-pipe attempt did not complete; that runner issue is separate from the proven CSS overflow. Do not infer that functional test or coverage success establishes visual correctness, and do not claim this manual browser check is automatically part of CI.
