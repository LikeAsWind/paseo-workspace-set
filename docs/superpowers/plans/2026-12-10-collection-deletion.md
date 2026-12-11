# Collection deletion implementation plan

> Use superpowers:executing-plans to implement inline, with a final independent review.

**Goal:** Remove a collection safely while retaining project and historical data.
**Architecture:** A persisted deletion marker revokes runtime access; the Paseo manager drains only the target collection, reusing upstream Engine stop. Configuration snapshots and Stores are retained; optional native Workspace archival verifies plugin ownership.
**Tech stack:** Existing TypeScript, Zod RPC, SQLite Store, Paseo SDK and React Native UI.
**Spec:** docs/superpowers/specs/2026-12-10-collection-deletion.md (user approved proposed behavior).

## Constraints
- Continue the existing installed checkout without discarding or committing unrelated dirty changes.
- Do not modify vendor or copied domain core. Do not delete business directories or history Stores.
- Implement the feature; do not actually delete a user's collection during verification.

## Steps
- [x] Write and run failing integration tests for scoped cleanup, retained data, retry/restart, archival ownership and in-flight project creation.
- [x] Add deletion schema/preview/delete RPC and persisted snapshots; revoke all runtime tools and creation on deletion.
- [x] Add collection-specific stop/drain and retry-safe native cleanup, retaining Store/worktree data.
- [x] Add shared confirmation modal and delete/retry entries on screen and workspace panel.
- [x] Review race/failure paths, run tests/typecheck/upstream integrity, reload installed plugin and inspect logs.

## Review focus
- Deletion must not stop other collections or archive a manually bound business Workspace.
- Runtime shutdown errors must not be silently treated as success.
- In-flight project creation cannot escape cleanup, nor can stale cached tools create new work.
- Failed deletion remains revocable and retryable after process restart.
- Native resources and historical files are retained unless the user checks the owned coordination Workspace archive option.


## Verification ledger
- Observed initial tests fail on missing deletion RPCs; implemented the adapter and watched them pass.
- Eight deletion tests pass, including isolation/data retention, failed stop across restart, archival ownership, in-flight provisioning, cold queued work, historical chat preservation, and close-error retry.
- Full integration run passed 245 tests before adding the final close-error regression; opt-in live checks are run separately.
- Independent review confirmed lifecycle guards and cleanup scope; close-error cache eviction was fixed and tested.
- Upstream integrity remains 216 snapshots and 28 unchanged runtime modules.

- Final full run: 246 tests passed; two native opt-in tests skipped by default. This feature's native opt-in test passed separately using a temporary configuration and its own idle native Workspace/session; no installed user collection was deleted.
- Final typecheck and diff check passed. Live validation confirmed metadata detachment and coordinator Workspace archival; archived Workspaces are omitted by the public refresh API, so the smoke checks disappearance from that API rather than a nonexistent descriptor archivedAt field.

- Final full suite passed 246 tests with two opt-in smoke tests skipped by default. The deletion native smoke passed separately. Typecheck, diff check and upstream integrity passed.
- Reloaded installed workspace-set successfully: enabled, running, no error. Native daemon log recorded Plugin ready after reload.
