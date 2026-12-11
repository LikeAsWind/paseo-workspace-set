# Shared contract visibility and Worker titles

**Goal:** Make saved contracts readable from the graph and both editing surfaces, explain save versus broadcast, and finish concise Worker title fallback.

**Architecture:** Keep the existing contract store and broadcast RPC. Reuse a small read-only/list component with independent expand and edit actions in the workspace panel, dashboard and graph dialog. Retain the existing optional dispatch title and project prefix.

- [x] Verify broadcast behavior against real RPC handlers: save persists without notifying; broadcast queues the saved snapshot for open tickets.
- [x] Add failing runtime tests for first-sentence fallback, explicit title, 32-code-point limit and unchanged original task text. Implement the minimal title change; describe optional title to the orchestrator.
- [x] Add a graph contract dialog with count and key previews. Add titled saved lists with explicit expand/collapse and edit controls on both surfaces. Reading must not overwrite the draft.
- [x] Correct broadcast labels to describe saved data and queued delivery, including that the existing response counts projects rather than individual workers.
- [x] Run typecheck, full tests and upstream integrity checks, review the diff and reload the installed local plugin.

Scope: no contract deletion, live shared-memory protocol, automatic AI summarization, or renaming existing sessions. Existing uncommitted work remains intact.

## Verification

- Before the title change, both new title tests failed on first-sentence extraction and broken Unicode truncation. After the change, targeted tests passed.
- Full suite: 211 tests passed across 12 files.
- Upstream check: 216 source files and 28 unchanged runtime files verified.
- Independent review found no important issues. Actual desktop layout and click-through remain unverified.
- Final TypeScript check passed.
