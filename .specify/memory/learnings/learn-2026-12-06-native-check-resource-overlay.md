# Native checks must consume staged resources and retain them until Cargo exits

- Applies to: `scripts/check-native.ts`, sidecar resource staging, clean Linux CI and Windows live-app isolation.
- Evidence: PR #19 native job `146066974101` built the sidecar under `artifacts/native-checks/resources/...` but Tauri searched `src-tauri/binaries/claude-sidecar-x86_64-unknown-linux-gnu`. Existing Windows binaries masked the mismatch.
- Root causes: the build environment redirected sidecar output without redirecting Tauri's `bundle.externalBin` and `bundle.resources`; returning the Cargo promise from inside `try/finally` allowed cleanup before Cargo exited.
- Recovery: merge a check-only `TAURI_CONFIG` resource overlay into inherited overrides, preserving unrelated settings and resource destination mappings. Await Cargo inside the `try` before removing staging. Normal app/release resource layout remains unchanged.
- Regression anchors: `scripts/check-native.test.ts` exercises all three host platforms, inherited mappings, and a deferred Cargo exit proving resources remain available until completion. Real local native check plus clean Linux CI must pass before release.
