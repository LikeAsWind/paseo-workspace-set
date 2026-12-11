# Console management implementation plan

**Goal:** Complete the four management capabilities requested for the Paseo port.

**Architecture:** Keep configuration in the existing Store and workspace-set configuration. Use schema-validated console RPCs and React Native forms. Preserve vendored runtime files and all existing local changes.

**Scope:** Eval mode, timeout (30–600), policy rules, concurrency (1–16), versioned settings history, three team prompt sections and preview, GitHub label read and saved allowlist synchronization. No model, Feishu or setup migration.

## Tasks

- [x] Settings: add revision-checked save RPC, use Store snapshots for history, preserve concurrency through set saves/restarts, notify Engine on policy changes. Verify invalid ranges, stale revisions, no-op saves, pause origins and restart persistence in console RPC tests.
- [x] Prompts: store three team overrides with a revision, share composition between hooks and preview, reload bound agents on save. Verify preview has no writes, stale saves fail, defaults can be restored and hooks use saved text.
- [x] Sources: list and cache repository labels through the source's configured gh, preserve cached labels on failures, reapply saved allowlist with audit/health. Verify repository isolation, disabled sources, malformed responses and CLI failures.
- [x] UI: edit settings and prompts, show history, add source actions with visible results/errors; preserve unsaved drafts during polling. Verify typecheck and existing client audits.
- [x] Review changed code and run full tests, typecheck and upstream integrity verification.

## Decisions

- Rules belong to `policy.rules`, despite the request's shorthand `eval.rules`.
- Upstream GitHub implements neither generic label refresh nor external policy sync: labels here mean repository issue labels; synchronization reapplies the saved Paseo GitHub allowlist.
- History identifies caller origin (`panel`, `sync`, `internal`); Paseo RPC context supplies no verified human identity, so do not invent one.
- Prompt changes reload configured agents; preview describes the plugin's appended instructions, not the provider's private system prompt.

## Verification and review

- Full suite: 208 tests passed across 12 files.
- Upstream integrity: 216 source files and 28 unchanged runtime files verified.
- A deliberate inversion of the prompt revision guard failed the prompt save test; implementation restored.
- Review fixes: polling errors preserve mounted drafts; Sources is keyed by collection in both screen callers to prevent cross-collection draft seeding.
- Existing invalid Modal composition and unsupported info pill tones were minimally corrected to unblock typecheck.
- Desktop automation could capture the Paseo window but could not activate it; actual wide/compact/dark-mode interaction remains unverified.
