# Upstream migration map

Source: deepseek-ai/dsh-superagent-prototype, commit 8c32a9dc5d72c033816c6a8110b37f40cf94fba4 (MIT).

## Executed without changes
core/*.ts, admission.ts, limits.ts, infra/text.ts, app/effects.ts, app/passes.ts, app/versions.ts, app/store-read.ts.

## Copied with boundary adaptations
- app/store.ts: fresh Paseo SQLite database; reject legacy DSH database schemas rather than importing DSH credentials/session state.
- policy.ts: inline upstream WORKER_COMMANDS constant to remove the DSH subprocess import.
- kv.ts: reserve upstream KV families, replacing two platform-only type imports with structural type definitions.
- infra/health.ts: inline the upstream Health shape rather than loading DSH SourceHost.
- app/outbox.ts: replace DSH Commands/SourceRegistry type dependencies with the narrow Paseo channel port. Delivery/receipt/retry implementation remains upstream.
- executor/messages.ts: extract upstream trigger/input formatting, WorkerSlots and transient error classification from executor/dsh.ts.
- app/ticket-card.ts: copy the upstream ticket projection, omitting GitHub PR lookup when no GitHub Source exists.
- app/report-relay.ts: extract upstream resultRelay/reportRelay; progress suppression stays upstream.
- tools/routes.ts: copy routing schemas, validation, route and routeTool; replace DSH host dependencies with Paseo.
- tools/executor.ts: copy worker tools; replace resource reads and session relays. PR verification/claiming is enabled through the current repository SourceContext; pr_number is exposed only when that binding is active.
- tools/tool.ts: copy tool primitives and acknowledgement validation; list only implemented resource paths.
- ../paseo/prompts.ts: embed original Markdown prompts verbatim; hooks append explicit Paseo platform overrides.

## Paseo boundaries
Runtime/executor replaces DSH Cordis sessions with Paseo agents, uses one Git worktree per Ticket, durable upstream launch/delivery/relay queues, native permission approval and source-message IDs. Collection roles/contracts and provider approval cards are Paseo extensions stored in upstream SQLite KV. Task state is projected from the official domain, not independently updated member flags.

## Not executable in Paseo
The original DSH runtime, web console, Feishu polling, deployment credential shims and historical database migration are preserved in vendor/dsh-superagent and are not loaded by this plugin. GitHub polling is now connected through the Paseo adapter described below. No DSH runtime is installed alongside Paseo.

## Verification
Run npm test, npm run typecheck and npm run verify:upstream. Upstream Engine, stage, Effects and Passes suites are copied under tests/upstream with import paths adapted. Adapter regression tests exercise queuing, follow-up ownership, stop/recovery, native tool authorization and real Git worktrees. Running the original DSH-only integration/UI suites requires the original DSH dependency graph and is not part of npm test.

## GitHub source integration

GitHub source modules are now executable through one RepositorySource per member repository. github-read.ts, github-trigger.ts, github-pull.ts, github-channel.ts, poll.ts and setup.ts are copied unchanged. github.ts retains official polling, stream/notification cursors, retry and PR/CI processing; its Cordis entry is removed, watch is exported, and a beforePoll hook checks the configured account every round. host.ts/kind.ts/deployment.ts retain narrow source contracts without DSH platform packages. Commands keeps upstream repository scoping/error sanitization, adds Windows hidden-process support and a type cast for React Native's incomplete AbortSignal.any declaration.

Paseo GithubSources maps each repository's source/thread/trigger/channel/KV namespace separately. Native PR reporting and orchestrator_reply are connected again; the official report/PR claim/reply logic remains in server/superagent. The original vendor checkout remains unchanged. GithubSources and the UI never persist access tokens.

GitHub is no longer in the unported-channel list above; Feishu and the original DSH web console remain unported.

The multi-repository route adapter adds a checkAttach boundary before the copied single-repository attach operation. Worker follow/read operations likewise stay inside their assigned repository.
