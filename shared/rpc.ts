import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import { SettingsSaveSchema, HistoryEntrySchema, TeamSectionsSchema, PromptStateSchema, PromptPreviewSchema, RepositoryLabelSchema } from "./management";
import {
  DeliverySchema,
  ConsoleDecisionSchema,
  ConsoleOverviewSchema,
  ConsoleSearchSchema,
  ConsoleSettingsSchema,
  ConsoleSourceStatusSchema,
  ConsoleThreadDetailSchema,
  ConsoleThreadSummarySchema,
  ConsoleTicketDetailSchema,
  ConsoleTicketRowSchema,
} from "./console";
import { GithubInputSchema, GithubSettingsSchema } from "./github";
import {
  BlackboardListQuerySchema,
  BlackboardListResponseSchema,
  BlackboardPostInputSchema,
  BlackboardPostSchema,
  RuntimeEventsQuerySchema,
  RuntimeEventsResponseSchema,
} from "./events";
import { PluginStateSchema, RoleEnum, WorkspaceSetSchema } from "./schema";

export const listStateRpc = defineRpc({
  name: "workspace_set.state.list",
  input: z.object({ sessionId: z.string().optional(), projectId: z.string().optional() }),
  output: PluginStateSchema,
});

export const saveSetRpc = defineRpc({
  name: "workspace_set.set.save",
  input: z.object({
    id: z.string().optional(),
    name: z.string().min(1),
    coordinationWorkspaceName: z.string().trim().max(120).optional(),
    orchestratorWorkspaceId: z.string().min(1).optional(),
    orchestratorAgentId: z.string().trim().min(1).optional(),
    backgroundWorkers: z.boolean().default(true),
    maxConcurrentWorkers: z.number().int().min(1).max(16).optional(),
    members: z.array(
      z.object({
        workspaceId: z.string().min(1).optional(),
        alias: z.string().min(1),
        cwd: z.string().min(1),
        branch: z.string().optional(),
        role: RoleEnum.default("worker"),
        intentRule: z.string().optional(),
        workerRule: z.string().optional(),
      })
    ).min(1),
  }).refine(value => !value.orchestratorAgentId || !!value.orchestratorWorkspaceId || !!value.id,
    { path: ["orchestratorWorkspaceId"], message: "手动绑定时必须指定协调者工作区" }),
  output: WorkspaceSetSchema.extend({ warning: z.string().optional() }),
});

export const projectDirectoryRpc = defineRpc({
  name: "workspace_set.project.directory",
  input: z.object({ path: z.string().trim().min(1).optional(), browse: z.boolean().default(false) }),
  output: z.object({
    path: z.string(),
    name: z.string(),
    parent: z.string().nullable(),
    directories: z.array(z.object({ name: z.string(), path: z.string() })),
    roots: z.array(z.string()),
  }),
});

const projectDirectoryChoice = z.object({ path: z.string(), name: z.string(), parent: z.string().nullable() });
const projectLocation = z.string().trim().min(1);

export const suggestProjectDirectoriesRpc = defineRpc({
  name: "workspace_set.project.directory.search",
  input: z.object({ query: z.string().trim().min(1) }),
  output: z.array(projectDirectoryChoice.pick({ name: true, path: true })),
});

export const searchProjectRepositoriesRpc = defineRpc({
  name: "workspace_set.project.repository.search",
  input: z.object({ query: z.string().trim().max(256) }),
  output: z.array(z.object({ name: z.string(), path: z.string(), detail: z.string() })),
});

export const createProjectDirectoryRpc = defineRpc({
  name: "workspace_set.project.directory.create",
  input: z.object({ location: projectLocation, name: z.string().trim().min(1) }),
  output: projectDirectoryChoice,
});

export const cloneProjectDirectory = defineSubscription({
  name: "workspace_set.project.directory.clone",
  input: z.object({ location: projectLocation, repository: z.string().trim().min(1) }),
  event: projectDirectoryChoice,
});

export const consoleSettingsSaveRpc = defineRpc({ name: "workspace_set.console.settings.save", input: SettingsSaveSchema, output: ConsoleSettingsSchema });
export const consolePolicyHistoryRpc = defineRpc({ name: "workspace_set.console.policy.history", input: z.object({ sessionId: z.string().optional(), projectId: z.string().optional(), setId: z.string() }), output: z.object({ items: z.array(HistoryEntrySchema) }) });
export const consolePromptsRpc = defineRpc({ name: "workspace_set.console.prompts", input: z.object({ sessionId: z.string().optional(), projectId: z.string().optional(), setId: z.string() }), output: PromptStateSchema });
export const consolePromptsSaveRpc = defineRpc({ name: "workspace_set.console.prompts.save", input: z.object({ sessionId: z.string().optional(), projectId: z.string().optional(), setId: z.string(), revision: z.number().int().nonnegative(), sections: TeamSectionsSchema }), output: PromptStateSchema });
export const consolePromptsPreviewRpc = defineRpc({ name: "workspace_set.console.prompts.preview", input: z.object({ sessionId: z.string().optional(), projectId: z.string().optional(), setId: z.string(), sections: TeamSectionsSchema }), output: PromptPreviewSchema });
export const consoleSourceLabelsRpc = defineRpc({ name: "workspace_set.console.source.labels", input: z.object({ sessionId: z.string().optional(), projectId: z.string().optional(), setId: z.string(), sourceId: z.string() }), output: z.object({ labels: z.array(RepositoryLabelSchema) }) });
export const consolePolicySyncRpc = defineRpc({ name: "workspace_set.console.policy.sync", input: z.object({ sessionId: z.string().optional(), projectId: z.string().optional(), setId: z.string(), sourceId: z.string() }), output: z.object({ allowed: z.array(z.string()), syncedAt: z.string() }) });

export const setActiveSetRpc = defineRpc({
  name: "workspace_set.set.activate",
  input: z.object({ sessionId: z.string().optional(), projectId: z.string().optional(), setId: z.string().min(1) }),
  output: PluginStateSchema,
});

export const toggleWireRpc = defineRpc({
  name: "workspace_set.wire.toggle",
  input: z.object({
    setId: z.string().min(1),
    sessionId: z.string().optional(),
    projectId: z.string().optional(),
    workspaceId: z.string().min(1),
    enabled: z.boolean(),
  }),
  output: WorkspaceSetSchema,
});

export const upsertContractRpc = defineRpc({
  name: "workspace_set.contract.upsert",
  input: z.object({
    setId: z.string().min(1),
    sessionId: z.string().optional(),
    projectId: z.string().optional(),
    key: z.string().min(1),
    body: z.string().min(1),
    updatedBy: z.string().default("Developer"),
  }),
  output: WorkspaceSetSchema,
});

export const resolveAttentionRpc = defineRpc({
  name: "workspace_set.attention.resolve",
  input: z.object({
    setId: z.string().min(1),
    sessionId: z.string().optional(),
    projectId: z.string().optional(),
    attentionId: z.string().min(1),
    decision: z.enum(["allow", "deny"]),
    message: z.string().optional(),
  }),
  output: WorkspaceSetSchema,
});

export const consoleEventsRpc = defineRpc({
  name: "workspace_set.console.events",
  input: RuntimeEventsQuerySchema,
  output: RuntimeEventsResponseSchema,
});

export const bindOrchestratorRpc = defineRpc({
  name: "workspace_set.orchestrator.bind",
  input: z.object({
    setId: z.string().min(1),
    sessionId: z.string().optional(),
    projectId: z.string().optional(),
    agentId: z.string().min(1),
    workspaceId: z.string().min(1),
  }),
  output: WorkspaceSetSchema,
});

export const pauseSetWorkersRpc = defineRpc({
  name: "workspace_set.workers.pause",
  input: z.object({
    setId: z.string().min(1),
    sessionId: z.string().optional(),
    projectId: z.string().optional(),
  }),
  output: WorkspaceSetSchema,
});

export const syncSetContractsRpc = defineRpc({
  name: "workspace_set.contracts.sync",
  input: z.object({
    setId: z.string().min(1),
    sessionId: z.string().optional(),
    projectId: z.string().optional(),
  }),
  output: z.object({
    notifiedWorkers: z.number().int(),
    queuedTickets: z.number().int(),
  }),
});

export const discoverGithubRpc = defineRpc({ name: "workspace_set.github.discover", input: z.object({ sessionId: z.string().optional(), projectId: z.string().optional(), setId: z.string(), workspaceId: z.string() }), output: z.object({ repository: z.string().nullable() }) });
export const checkGithubRpc = defineRpc({ name: "workspace_set.github.check", input: z.object({ sessionId: z.string().optional(), projectId: z.string().optional(), setId: z.string(), workspaceId: z.string(), config: GithubInputSchema }), output: GithubSettingsSchema });
export const saveGithubRpc = defineRpc({ name: "workspace_set.github.save", input: z.object({ sessionId: z.string().optional(), projectId: z.string().optional(), setId: z.string(), workspaceId: z.string(), config: GithubInputSchema }), output: WorkspaceSetSchema });
export const githubStatusRpc = defineRpc({ name: "workspace_set.github.status", input: z.object({ sessionId: z.string().optional(), projectId: z.string().optional(), setId: z.string() }), output: z.array(z.object({ workspaceId: z.string(), repository: z.string(), sourceId: z.string(), enabled: z.boolean(), login: z.string(), status: z.string(), detail: z.string() })) });

const listOutput = <T extends z.ZodTypeAny>(items: T) =>
  z.object({ items: z.array(items), total: z.number().int(), next_offset: z.number().int().nullable() });
const setIdInput = z.object({ sessionId: z.string().optional(), projectId: z.string().optional(), setId: z.string().min(1) });

// Console views adapted from the upstream panel API (vendor src/app/api.ts).
export const consoleOverviewRpc = defineRpc({ name: "workspace_set.console.overview", input: setIdInput, output: ConsoleOverviewSchema });
export const consoleSearchRpc = defineRpc({
  name: "workspace_set.console.search",
  input: setIdInput.extend({ q: z.string().max(200) }),
  output: ConsoleSearchSchema,
});
export const consoleThreadsRpc = defineRpc({
  name: "workspace_set.console.threads",
  input: setIdInput.extend({
    filter: z.enum(["subscribed", "evaluating", "recent", "all"]).default("subscribed"),
    offset: z.number().int().min(0).default(0),
    limit: z.number().int().min(1).max(200).default(20),
  }),
  output: listOutput(ConsoleThreadSummarySchema),
});
export const consoleThreadRpc = defineRpc({
  name: "workspace_set.console.thread",
  input: setIdInput.extend({ key: z.string().min(1), limit: z.number().int().min(1).max(100).default(50), before: z.string().optional() }),
  output: z.object({ thread: ConsoleThreadDetailSchema.nullable() }),
});
export const consoleTicketsRpc = defineRpc({
  name: "workspace_set.console.tickets",
  input: setIdInput.extend({
    state: z.enum(["open", "person", "working", "idle", "ended"]).default("open"),
    offset: z.number().int().min(0).default(0),
    limit: z.number().int().min(1).max(200).default(20),
  }),
  output: listOutput(ConsoleTicketRowSchema),
});
export const consoleDeliveryRpc = defineRpc({
  name: "workspace_set.console.delivery",
  input: setIdInput.extend({ ticketId: z.string().min(1) }),
  output: z.object({ items: z.array(DeliverySchema) }),
});
export const acceptDeliveryRpc = defineRpc({
  name: "workspace_set.console.delivery.accept",
  input: setIdInput.extend({ ticketId: z.string().min(1), head: z.string().min(1),
    verification: z.string().trim().min(1).max(2000), noChangeReason: z.string().trim().max(1000).optional() }),
  output: z.object({ ok: z.boolean() }),
});
export const retryDelegationRpc = defineRpc({
  name: "workspace_set.console.delegation.retry",
  input: setIdInput.extend({ ticketId: z.string(), triggerId: z.string(), note: z.string().trim().max(2000).optional() }),
  output: z.object({ triggerId: z.string() }),
});
export const consoleTicketRpc = defineRpc({
  name: "workspace_set.console.ticket",
  input: setIdInput.extend({ id: z.string().min(1) }),
  output: z.object({ ticket: ConsoleTicketDetailSchema.nullable() }),
});
export const consoleDecisionsRpc = defineRpc({
  name: "workspace_set.console.decisions",
  input: setIdInput.extend({
    kinds: z.array(z.enum(["work", "stop", "ignore", "unavailable"])).default([]),
    window24h: z.boolean().default(true),
    offset: z.number().int().min(0).default(0),
    limit: z.number().int().min(1).max(200).default(30),
  }),
  output: z.object({ items: z.array(ConsoleDecisionSchema), next_offset: z.number().int().nullable() }),
});
export const consoleSourcesRpc = defineRpc({
  name: "workspace_set.console.sources",
  input: setIdInput,
  output: z.object({ items: z.array(ConsoleSourceStatusSchema), settings: ConsoleSettingsSchema }),
});
export const consoleSettingsRpc = defineRpc({
  name: "workspace_set.console.settings",
  input: setIdInput,
  output: ConsoleSettingsSchema,
});

// Console actions mirroring the upstream EngineForPeople surface.
export const consoleTicketRetryRpc = defineRpc({ name: "workspace_set.console.ticket.retry", input: setIdInput.extend({ ticketId: z.string() }), output: z.object({ ok: z.boolean() }) });
export const consoleTicketStopRpc = defineRpc({ name: "workspace_set.console.ticket.stop", input: setIdInput.extend({ ticketId: z.string() }), output: z.object({ ok: z.boolean() }) });
export const consoleTriggerRequeueRpc = defineRpc({ name: "workspace_set.console.trigger.requeue", input: setIdInput.extend({ triggerId: z.string() }), output: z.object({ queued: z.boolean() }) });
export const consoleDecisionDismissRpc = defineRpc({ name: "workspace_set.console.decision.dismiss", input: setIdInput.extend({ decisionId: z.string() }), output: z.object({ ok: z.boolean() }) });
export const consoleThreadUnsubscribeRpc = defineRpc({ name: "workspace_set.console.thread.unsubscribe", input: setIdInput.extend({ key: z.string() }), output: z.object({ removed: z.boolean() }) });
export const consoleExecutorPauseRpc = defineRpc({ name: "workspace_set.console.executor.pause", input: setIdInput.extend({ paused: z.boolean() }), output: z.object({ ok: z.boolean() }) });
export const projectReadinessRpc = defineRpc({
  name: "workspace_set.project.readiness",
  input: z.object({ path: z.string().min(1) }),
  output: z.object({ ready: z.boolean(), message: z.string() }),
});
export const stopSessionRpc = defineRpc({
  name: "workspace_set.session.stop",
  input: setIdInput.extend({ sessionId: z.string().min(1), ticketIds: z.array(z.string()).min(1) }),
  output: z.object({ stopped: z.number() }),
});
export const consoleDispatchRpc = defineRpc({
  name: "workspace_set.console.dispatch",
  input: setIdInput.extend({
    target: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("team") }),
      z.object({ kind: z.literal("project"), workspaceId: z.string().min(1) }),
    ]),
    requestId: z.string().min(1).max(128), text: z.string().trim().min(1).max(8000),
  }).or(setIdInput.extend({
    workspaceId: z.string().min(1), text: z.string().trim().min(1).max(8000),
    target: z.never().optional(), requestId: z.string().min(1).max(128).optional(),
  })),
  output: z.object({ ticketId: z.string(), triggerId: z.string() }),
});

export const createSessionRpc = defineRpc({ name: "workspace_set.session.create", input: z.object({ setId: z.string(), name: z.string().trim().min(1).max(100) }), output: WorkspaceSetSchema.extend({ warning: z.string().optional() }) });
export const setListenerSessionRpc = defineRpc({ name: "workspace_set.session.listener", input: z.object({ setId: z.string(), sessionId: z.string().nullable() }), output: WorkspaceSetSchema });

export const deleteSetInfoRpc = defineRpc({ name: "workspace_set.set.delete.info", input: z.object({ setId: z.string().min(1) }), output: z.object({ sessions: z.number().int(), openTickets: z.number().int(), canArchiveCoordinator: z.boolean() }) });
export const deleteSetRpc = defineRpc({ name: "workspace_set.set.delete", input: z.object({ setId: z.string().min(1), archiveCoordinator: z.boolean().default(false) }), output: PluginStateSchema });

export const blackboardListRpc = defineRpc({
  name: "workspace_set.blackboard.list",
  input: BlackboardListQuerySchema,
  output: BlackboardListResponseSchema,
});

export const blackboardPostRpc = defineRpc({
  name: "workspace_set.blackboard.post",
  input: BlackboardPostInputSchema,
  output: BlackboardPostSchema,
});
