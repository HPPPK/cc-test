# Read-only Batch scope approvals must agree with scheduling

Applies to: canonical development Stage 3/4, plan parsing, scope amendments and confirmations.

Live proof: artifacts/long-wait-20261206, session 8d4325a0-d2a1-4873-b4a3-4a5a8c84e525. B4 was accepted as execution_mode=read. Its integration test found 390px horizontal overflow from 120 continuous note characters. The Leader requested styles.css for B4; the user-facing formal approval accepted and persisted that addition, but workflowTaskScheduling correctly rejected the resulting read task with write scopes. The test run paused explicitly, preserving its plan, task receipts and timeline; it did not complete seven stages.

Root: prepareScopeAmendment and validateDevelopmentBatchPlanTasks checked paths/DAG/idle workers but omitted execution_mode/writeScopes mutual exclusion. Never relax the scheduler guard or silently convert read to write to repair this mismatch.

Fix: validate the same invariant at plan intake and scope request, and revalidate on confirmation (including older v1 approvals). Reject before offering impossible approval, with explicit delivery-plan/Stage 3 guidance for an authorized write repair and revalidation. Existing write-Batch approvals remain supported. No persisted shape changes, global settings mutations or silent plan rewrites. Existing files and evidence survive formal replanning; seven stages and confirmation authority stay unchanged.

Proof: 3 RED failures for request/old confirmation/plan intake; expanded server/route/scheduler/runtime regression 187 pass, 0 fail. Focused passing tests are not a final full-flow/gate result; read the latest artifact reports before claiming completion. Initial 62-file frozen run's live baseline 8/8 and interrupted verify are diagnostic history, not evidence for the later fix.
