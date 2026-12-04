# Public lookup instructions must survive Skill expansion

- Applies to: ordinary public lookup, Skill loading, Playwright result reporting.
- Trigger: a search Skill is present but its external CLI returns command-not-found, or a concrete verification page is reported as no verification.

## Verified boundaries

The 2026-12-04 ordinary Doubao session loaded the user-owned Agent Reach instructions, then failed to run `mcporter` and `agent-reach`, then obtained Baidu snippets through built-in Playwright. A Skill being loadable proves instruction availability, not executable availability, API access, or backend readiness. This was not a missing search API Key error.

Changing only tool descriptions, then adding system-level guidance, still reproduced the external command attempt with the configured model. Captured outbound request metadata proved both guidance blocks were present. The loaded Skill's later imperative instructions remained influential. `PUBLIC_WEB_ROUTING_GUIDANCE` is now shared by the system prompt, Skill tool guidance and the runtime reminder appended after expanded Skill instructions when Playwright is actually available. Preserve specialized methods and report/source-audit obligations. Do not edit user-owned Skills, install packages, purchase/configure search services, or disable specialized workflows as a workaround.

The completed natural-input live rerun loaded Skill instructions then used four Playwright calls, opened Doubao's official site and cited it. No shell or WebSearch call was used. Instruction-only Skill loading is permitted; the regression criterion is usable built-in acquisition without unavailable external commands or paid search setup. Do not weaken this to a transcript merely containing the word Playwright: inspect actual tool-start events.

## Verification reporting

Ordinary chat can observe a verification surface without an active host handoff. Report `detected`, retaining `requiresUserAction=false` for the absence of a host waiting task, and explicitly say this is not verification success. A plain denial is `access_limited`; existing hosted `pending`, explicit `skipped`, failures and released history keep their precedence. Both restricted states remain unread/unverified. Do not create a fake pending lock from a 403/429 alone.

## Evidence and operational limits

Focused tests live beside `SkillTool/prompt`, `loadSkillsDir`, the system prompt and `PlaywrightTool`. Local evidence is under ignored `artifacts/free-public-web-20261204/`: initial failed live routing attempts, request-presence metadata (no credentials or request bodies), successful `live-loaded-skill-routing`, and real offline Chromium challenge results mapped through the updated tool.

Direct Bun-to-Chromium optional browser fixtures timed out on this Windows host; the actual Node runner's two offline cases passed. Keep this distinction explicit instead of declaring a product browser regression or hiding the failed attempt. Doubao's download promotion dialog intercepted an About click and exhausted a normal action timeout; the final answer used the already readable official page. This remaining website interaction delay is not a missing API problem.

For a new branch in this fork checkout, select the verified `backup/main` base explicitly for local verification when no branch tracking ref exists. The unrelated `origin/main` can expand scope to thousands of historical files. Preserve merge approval rules; do not add override labels to repair a comparison-base mistake. Final gate results belong in the task's verification report, not assumptions in this lesson.

## Prompt data and changed-line coverage

Bun LCOV marks interior prose lines of a multiline template literal as zero-hit even when tests consume the full resulting prompt. The first complete verification passed all five coverage suites but failed changed-line coverage at 8/11. Keep shared routing/evidence text in exported constants and compose it at executed declarations/returns; do not weaken thresholds or hide failures. The focused coverage rerun using the unchanged official evaluator then recorded 11/11 changed lines. Check narrow coverage before launching another complete gate. Tracking this local fix branch to the verified `backup/main` also makes default local scope correctly select 12 files without a base-ref override.
