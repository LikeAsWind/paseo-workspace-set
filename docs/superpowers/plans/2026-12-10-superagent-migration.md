# Official Superagent Migration Implementation Plan

> Execute inline using executing-plans; preserve official code, port platform boundaries only.

**Goal:** Replace prototype orchestration with DeepSeek Superagent commit 8c32a9dc5d72c033816c6a8110b37f40cf94fba4.
**Architecture:** Preserve the complete upstream source in vendor/dsh-superagent. Run its unchanged core, SQLite store, durable Effects, policy and Passes through a Paseo executor/source adapter. Workspace-set configuration is a Paseo extension in the upstream SQLite KV table; worker state is projected from Tickets.
**Tech Stack:** TypeScript, Paseo 0.20.2, Node SQLite, Zod, Vitest.

## Constraints
Preserve MIT copyright and revision. Preserve Chinese navigation. Replace old JSON orchestration, direct dispatch, unconditional completion reports and shell-prefix auto-approval. No DSH runtime alongside Paseo.

## Tasks
- [x] Copy official tests first; verify missing modules fail.
- [x] Copy core, Store, Effects, policy, health, Passes; adapt platform-only imports. Run upstream tests.
- [x] Test and implement Paseo boundaries: admission, follow-ups, per-ticket workers, queued delivery, stop/retry, recovery, report states, scope checks.
- [x] Replace old hooks/tools/persistence/RPC orchestration. Import legacy configuration once, clearing obsolete worker bindings.
- [x] Verify typecheck, upstream and integration tests, source hashes; review complete diff.

## Review focus
Cross-set authorization; stale worker events; stop during launch; reload recovery; delivery retry idempotency.

## Rulings
User explicitly requested copying twice: execute the selected migration without another approval round. Full upstream snapshot includes platform-specific source for provenance; only adapted modules execute in Paseo. Document unported channels. Keep current checkout to preserve the existing navigation edit.

## Execution ledger
Copied upstream tests before runtime modules and observed missing-module failures. Adapter regressions reproduced launch failure, shutdown race, old-report fallback, stop failures and stale authorization before fixes. Fresh-context review findings were fixed and verified with targeted tests. Native Paseo CLI was unavailable in this environment, so instance-level reload and live provider validation remain unverified.
