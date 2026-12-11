# Require coordinator binding when creating a collection

**Goal:** A new collection must have a selected, valid coordinator session as part of saving.

**Architecture:** Extend the existing save RPC with an optional agent ID for compatibility with updates. Require it for creation, verify workspace ownership before any configuration write, attach the existing coordinator metadata, persist the bound collection and reload the session. The create form lists sessions for the selected workspace and retains manual ID entry.

- [x] Write failing handler tests for missing coordinator, wrong workspace, metadata failure, successful binding and update preservation.
- [x] Add creation guards and binding to `saveSetRpc`; reject unknown update IDs rather than creating an unbound collection.
- [x] Add coordinator selection to `SetEditorModal`, clear it on workspace changes, and label creation as “创建并绑定”.
- [x] Verify tests, typecheck and upstream integrity, review the change and reload the installed plugin.

Existing unbound collections can still be edited; this requirement applies to new collections. No automatic agent creation or bulk rebinding.

## Verification

- The original implementation failed all four creation guard/binding tests before the changes.
- 217 tests passed across 13 files, including concurrent-create and task-worker rejection cases.
- Typecheck, upstream integrity and diff whitespace checks passed.
- Final review found no important issues; actual desktop interaction remains unverified.
