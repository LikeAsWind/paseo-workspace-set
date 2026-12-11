# Collection coordination implementation plan

**Spec:** `docs/superpowers/specs/2026-12-10-collection-coordination-design.md` (approved).
**Goal:** Separate long-lived project collections from isolated coordinator sessions; retain upstream Engines for parent/project tasks and source delivery.

## Constraints and rulings

- Preserve the existing dirty workspace and installed local plugin path. No automatic commits, reset or checkout; existing migration changes belong to the user.
- Keep `vendor/` and unchanged `server/superagent` modules intact; add Paseo adapters and tests.
- Legacy default coordinator and `sets/<hash>/superagent.sqlite` stay recoverable. New session/project stores use distinct subdirectories.
- A session ID is its native root coordinator agent ID. Session membership/mode is fixed at creation; current collection access revocation always applies.
- Collection `orchestratorAgentId` remains a legacy/default pointer; selected session is explicit RPC input, never a global UI mutation.
- Ordinary collection creation saves configuration only. Session creation lazily ensures the collection coordinator Workspace, then adds a native root agent there.
- GitHub sources have one collection intake and explicit default receiving session; a thread has one persisted session owner, preserving old thread owners on default changes.

## Interfaces

`CoordinationSession`: `{ id, name, createdAt, mode: single|collection|legacy, workspaceIds, projects: Record<workspaceId, agentId> }`.
Collection adds optional `sessions`, `listenerSessionId`; projections add optional `selectedSessionId`, `defaultSessionId`, `projectWorkspaceId`, `runtimeWorkers` (actual ticket workers).
`runtimeFor(paseo, setId, origin?, sessionId?, projectId?)` returns an upstream-backed scoped `PaseoRuntime`.
Session RPCs: `workspace_set.session.create {setId,name}`, `workspace_set.session.listener {setId,sessionId}`; all console RPCs accept optional `sessionId` and `projectId`.
`listStateRpc` accepts optional `sessionId`; projects the matching session of each collection, otherwise the default.

## Tasks

- [x] Root: shared session model/compatibility helpers, scoped runtime manager, session creation/listener endpoints, hook/tool authorization, scoped console routing. Tests isolate two stores and retain legacy data.
- [x] Native provisioning: ensure one visible collection coordinator workspace; add multiple native sessions to it with distinct agent metadata and full provider/model, no initial prompt. Test retries and ordinary collection creation without native resources.
- [x] Hierarchy adapter: upstream-backed parent tasks in collection runtime; project runtimes and coordinator creation; root-only delegation, verified child reports and explicit parent completion; single-project direct upstream path. Test same-project parallel children, cross-project/cross-session rejection and recovery.
- [x] Intake adapter: one source watcher with upstream polling, shared cursor state, persisted unique thread ownership, delivery to owning scoped store, no default-switch redirection of old threads.
- [x] Frontend: scoped RPC context, session create/select/listener controls; all actions retain selected session scope; topology includes actual coordinators/workers, single project stays flat; no stale drafts across session changes.
- [x] Review each task and integration. Run typecheck, full tests sequentially when host contention makes parallel transforms time out, upstream integrity and native opt-in smoke. Reload exact installed ID once all checks pass.

## Review focus

Source thread ownership across defaults/restarts; worker authorization after membership changes; native creation response loss/activation failure; control agents excluded from business worker slot counts; legacy stores and branch names never collide across sessions.

## Progress ledger

Implementation starting from the approved spec. Prior automatic-single-coordinator work is retained as reusable native provisioning, not yet deployed as the new session model.


Continuation ledger:
- Implemented explicit scoped Stores/RPCs/hooks, native Workspace reuse, session creation/listener selection, parent/project delegation and real Worker lists.
- Ruling: project pages display the run's shared concurrency limit read-only; changes are made in the root view, because the run owns one WorkerSlots pool.
- Independent review found early parent completion, cross-parent attach, stale requester identity, orphan project dispatch, and legacy thread claim boundaries. Fixed each boundary and added focused regression coverage.
- Baseline integration before final review: 232 tests passed, one native smoke skipped. Final post-review verification is recorded below after execution.

- Final integration: `npm test -- --maxWorkers=1` passed 238 tests (one native smoke opt-in skipped), after review fixes. The opt-in real daemon smoke passed separately and confirmed two visible native agents reuse one coordination Workspace; resources archived afterward.
- `npm run verify:upstream` passed for all 216 snapshots and 28 unchanged runtime modules. Initial host-load timeouts were rerun; final full run is green without increasing business assertion timeouts.
- Rebinding a main coordinator preserves the logical session principal, retargets control bindings and queued internal messages, and sends recovery cards to the new agent.

- Final `npm run typecheck` passed. Reloaded installed `workspace-set`; CLI returned `running`, enabled `yes`, no error, and daemon log recorded `Plugin ready`.
- Desktop visual verification could not be completed: targeting the returned Paseo window failed with `failed to activate captured window` after recovery. No UI input was sent to a different application. This does not replace the successful native Workspace reuse smoke.


### Coordinator creation lifecycle regression
The native open-before hook was projecting a new coordinator session before its mapping had been saved. This caused the real creation RPC to fail with a session ownership error. Earlier creation doubles did not run native lifecycle hooks; isolated-home native smoke tests also lacked a matching installed collection, so they did not catch this boundary. Added three regressions that invoke the actual registered hook during first/second root creation and project creation, then verify tools appear only after persistence/reload; foreign identities receive no tools. Observed all three fail with the reported ownership errors before applying the lifecycle guard. Focused creation/authorization/deletion coverage then passed 25 tests.

Lifecycle fix final verification: 249 tests passed, two opt-in native smoke tests skipped by default; typecheck, upstream integrity and diff checks passed. Reloaded installed workspace-set and confirmed running/enabled with no load error.


### Visible project coordinator layer
The routing screen now renders a dedicated project-coordinator column between the collection coordinator and per-Workspace Worker groups. Every current member has a coordinator card, including an explicit pending-delegation placeholder before native creation; created coordinators expose native-chat and project-ticket actions. Single-project, project-scoped and legacy sessions retain direct coordinator-to-Worker layouts, including direct canvas connections. Session navigation uses explicit role names. Routing state polls without overlapping every five seconds while the view is idle, preserving local collection selection and discarding stale scope responses; manual refresh is also available.

Read-only verification of the current local collection found two members in a collection-mode session and no instantiated project coordinators, matching the need for visible pending placeholders. No user configuration was changed during that inspection. Native visual inspection was attempted but the Paseo window was minimized and activation failed; layout has typecheck/build verification, not a desktop screenshot claim. Existing 249-test integration suite passed; no backend task semantics changed.

Visible hierarchy final checks: typecheck and diff check passed after auto-refresh changes. Reloaded workspace-set successfully; daemon reports running/enabled with no load error.
