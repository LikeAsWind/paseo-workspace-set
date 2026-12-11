# Automatic visible coordinator workspace

**Goal:** New collections automatically receive a dedicated coordinator workspace and session, visible in Paseo's normal Workspaces sidebar.

**Architecture:** Use the public SDK `workspaces.create` with an ordinary directory and its first agent in the same creation job. Set `background: false`, friendly titles, coordinator metadata and the host-discovered default model. Persist the resulting IDs in the existing collection fields, then reload the coordinator to install collection tools. Existing collections and explicit legacy bindings remain compatible.

- [ ] Tests: auto creation, visible workspace/agent options, default-model selection, provider failure, native creation failure and ordinary updates not creating duplicate resources.
- [ ] Add native provisioning in `server/paseo/coordinator.ts`; relax creation RPC inputs to support automatic provisioning and keep explicit ownership guards.
- [ ] Simplify the creation/edit form to collection name, members and execution settings; remove Workspace/Agent-ID selection from this form. Exclude owned coordinator workspaces from business-project choices using workspace metadata.
- [ ] Run full tests, typecheck and upstream integrity; review and reload the plugin. Verify a real creation through the installed plugin if the host API can be reached.

Names: `<集合名> · 协调中心` for the workspace and `<集合名> · 总协调者` for the session. No initial task prompt is sent. Automatic model discovery chooses the first ready provider with models and that provider's default model. Existing collections are not migrated or rebound automatically.
