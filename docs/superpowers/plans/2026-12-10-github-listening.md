# GitHub Listening Implementation Plan

> Execute inline with executing-plans; review the complete change with a fresh reviewer at the end.

**Goal:** Enable one official GitHub poller per configured repository in a multi-workspace collection.
**Architecture:** Preserve upstream pollers, normalization, reads, PR ownership and channel delivery. A per-repository SourceContext maps local upstream github identities into unique Engine source/thread/trigger/KV namespaces. Runtime mediates policy, outbox and executor selection; workspace-level UI/RPC validates configuration.
**Tech Stack:** Existing TypeScript, Paseo, gh CLI, SQLite, Zod, Vitest; no new packages.
**Spec:** ../specs/2026-12-10-github-listening-design.md (approved by user).

## Global constraints
Keep vendor snapshot unchanged. Poll >=60 seconds and honor GitHub backoff. No tokens persisted. Disabled by default. One enabled binding per remote repository across all collections. No live GitHub writes or real worker execution during verification.

## Review focus
Cross-repository same issue numbers; stale replies after reconfiguration; concurrent duplicate enable saves; aborted polling/cursor updates; unauthenticated/wrong local remote.

## Tasks
- [x] Copy official GitHub read tests first, observe missing modules, then migrate Github modules and narrow DSH platform types.
- [x] Write failing namespacing/admission/poll tests, implement repository SourceContext and loop adapter with persistent cursor isolation and shutdown.
- [x] Integrate sources into Runtime scope/settings/outbox, expose candidate context/PR reporting/result reply tools; test routing and disabled/reconfigured source behavior.
- [x] Add tested configuration validation/discovery/save/status RPCs and GitHub panel; default disabled, global duplicate check in SQLite transaction.
- [x] Run full tests, typecheck and source verification, review whole change and fix regressions, document usage and remaining live-instance verification.

## Execution rulings
User confirmed one watcher per repository rather than a single watcher per set. Keep the existing checkout and all prior uncommitted migration/navigation changes. Source ID is stable for normalized repository plus workspace binding; never reassign queued replies to another repo. Read-only identity/remote checks only; user enables real listening through the new UI.

## Execution ledger
Copied official GitHub tests before modules and observed missing-module failures. Namespacing, scope, source lifecycle, PR report/reconfiguration and cross-repository attach regressions were reproduced and tested. Independent review found and prompted fixes for per-source cancellation, retry of identity probes, configured Worker identity and stale source contexts. Real GitHub smoke verification was GET-only: CLI identity, push permission, and notifications HTTP 200 / X-Poll-Interval 60. No live comments, PRs or Workers were created. Paseo instance reload/UI/provider integration remains unverified because the local CLI executable was unavailable earlier in this chat.
