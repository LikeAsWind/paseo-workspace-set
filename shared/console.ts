/** Zod contracts and shared types for the console views, adapted from the upstream panel API (vendor src/app/api.ts). */
import { z } from "zod";
import { DelegationViewSchema } from "./schema";

export const ConsoleActorSchema = z.object({ source: z.string(), id: z.string(), name: z.string().optional() });
export type ConsoleActor = z.infer<typeof ConsoleActorSchema>;

export const ConsoleTriggerSchema = z.object({
  id: z.string(),
  source: z.string(),
  actor: ConsoleActorSchema,
  human: z.boolean(),
  at: z.string(),
  text: z.string(),
  preview: z.string(),
  url: z.string().optional(),
  threads: z.array(z.string()),
  actions: z.object({ requeue: z.boolean() }),
  disposition: z.object({
    queued: z.boolean(),
    evaluating: z.boolean(),
    delivered: z.boolean(),
    filtered: z.string().optional(),
    fanout: z.array(z.string()),
    handbacks: z.array(z.object({ ticketId: z.string(), reason: z.string(), at: z.string(), title: z.string() })),
    decision: z.object({ id: z.string(), outcome: z.string(), reason: z.string(), ticketId: z.string().optional() }).optional(),
  }),
});
export type ConsoleTrigger = z.infer<typeof ConsoleTriggerSchema>;

export const ConsoleTicketStageSchema = z.object({
  stage: z.enum(["person", "working", "idle", "ended"]),
  action: z.enum(["delivery", "answer", "review", "blocked", "failed", "queued"]).optional(),
});
export type ConsoleTicketStage = z.infer<typeof ConsoleTicketStageSchema>;

export const ConsoleThreadFactsSchema = z.record(
  z.string(),
  z.object({ label: z.string().optional(), value: z.string(), problem: z.boolean().optional() }),
);
export type ConsoleThreadFacts = z.infer<typeof ConsoleThreadFactsSchema>;

export const ConsoleTicketSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  state: z.enum(["open", "ended"]),
  stage: ConsoleTicketStageSchema,
  note: z.object({ text: z.string(), error: z.boolean() }).optional(),
  actions: z.object({ retry: z.boolean(), stop: z.boolean() }),
  strength: z.enum(["explicit", "inferred"]),
  ended: z.object({
    at: z.string(),
    by: z.enum(["executor", "human"]),
    outcome: z.enum(["completed", "merged", "closed", "dropped", "stopped"]),
    reason: z.string().optional(),
  }).optional(),
  attention: z.object({ id: z.string(), question: z.string(), triggerId: z.string().optional() }).optional(),
  assignments: z.number().int(),
  inputs: z.number().int(),
  undelivered: z.number().int(),
  deliveryError: z.string().optional(),
  agentId: z.string(),
  directory: z.string().optional(),
  summary: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ConsoleTicketSummary = z.infer<typeof ConsoleTicketSummarySchema>;

const searchOrigin = { projectId: z.string().optional(), projectName: z.string().optional() };
export const ConsoleThreadSummarySchema = z.object({
  ...searchOrigin,
  key: z.string(),
  source: z.string(),
  title: z.string(),
  stage: z.enum(["error", "evaluating", "queued", "subscribed", "dormant", "unsubscribed"]),
  latest: z.object({ actor: ConsoleActorSchema, human: z.boolean(), at: z.string(), preview: z.string() }).optional(),
  lastAt: z.string(),
  createdAt: z.string(),
  subscriptions: z.number().int(),
  tickets: z.array(z.object({ id: z.string(), title: z.string(), state: z.string() })),
  evaluating: z.object({
    id: z.string(),
    strength: z.enum(["explicit", "inferred"]),
    triggers: z.number().int(),
    startedAt: z.string(),
    deadline: z.string(),
  }).optional(),
  pending: z.number().int(),
  pollError: z.string().optional(),
  url: z.string().optional(),
  facts: ConsoleThreadFactsSchema,
});
export type ConsoleThreadSummary = z.infer<typeof ConsoleThreadSummarySchema>;

export const ConsoleDecisionSchema = z.object({
  ...searchOrigin,
  id: z.string(),
  kind: z.enum(["ignore", "accept", "reopen", "stop", "unavailable"]),
  outcome: z.enum(["ignore", "accept", "reopen", "stop", "unavailable", "wouldAccept"]),
  reason: z.string(),
  at: z.string(),
  strength: z.enum(["explicit", "inferred"]),
  ticketId: z.string().optional(),
  triggerIds: z.array(z.string()),
  thread: z.string(),
  rules: z.array(z.object({ id: z.string(), name: z.string(), matched: z.boolean(), reason: z.string() })),
  direction: z.object({
    implementation_requested: z.boolean(),
    target_basis: z.string(),
    requires_design_decision: z.boolean(),
    evidence: z.string(),
  }).optional(),
  threadTitle: z.string().optional(),
  preview: z.string(),
  ticketTitle: z.string().optional(),
});
export type ConsoleDecision = z.infer<typeof ConsoleDecisionSchema>;

export const ConsoleChannelLinkSchema = z.object({ source: z.string(), url: z.string().optional(), label: z.string() });
export type ConsoleChannelLink = z.infer<typeof ConsoleChannelLinkSchema>;

export const ConsoleTicketRowSchema = ConsoleTicketSummarySchema.extend({
  scopeLabel: z.string().optional(),
  projectId: z.string().optional(),
  threads: z.array(z.object({
    key: z.string(),
    source: z.string(),
    title: z.string(),
    url: z.string().optional(),
    facts: ConsoleThreadFactsSchema,
  })),
  reply: ConsoleChannelLinkSchema.optional(),
});
export type ConsoleTicketRow = z.infer<typeof ConsoleTicketRowSchema>;

export const ConsoleAssignmentSchema = z.object({
  id: z.string(),
  state: z.enum(["pending", "running", "ended"]),
  createdAt: z.string(),
  startedAt: z.string().optional(),
  endedAt: z.string().optional(),
  endedReason: z.string().optional(),
  report: z.object({ state: z.enum(["progress", "waiting", "ready", "blocked", "failed", "dropped"]), summary: z.string(), at: z.string() }).optional(),
  deliveredAt: z.string().optional(),
  idleAt: z.string().optional(),
  agentId: z.string().optional(),
  turnEndedAt: z.string().optional(),
});
export type ConsoleAssignment = z.infer<typeof ConsoleAssignmentSchema>;

export const DeliverySchema = z.object({
  ticketId: z.string(), title: z.string(), project: z.string(), directory: z.string().optional(), error: z.string().optional(),
  branch: z.string().optional(), base: z.string().optional(), head: z.string().optional(),
  files: z.array(z.string()), totalFiles: z.number(), dirty: z.boolean(), reported: z.boolean(),
  integrated: z.boolean().optional(), targetBranch: z.string().optional(), summary: z.string(),
  acceptance: z.object({ head: z.string(), verification: z.string(), noChangeReason: z.string().optional(), at: z.string() }).optional(),
});
export type Delivery = z.infer<typeof DeliverySchema>;

export const ConsoleTicketDetailSchema = ConsoleTicketRowSchema.extend({
  delegations: z.array(DelegationViewSchema).optional(),
  planStatus: z.string().optional(),
  mandate: z.object({
    strength: z.enum(["explicit", "inferred"]),
    policyVersion: z.string(),
    actor: ConsoleActorSchema,
    scope: z.string(),
  }),
  basis: z.object({
    facts: z.array(z.object({ name: z.string(), value: z.unknown().optional() })),
    legacy: z.boolean(),
  }),
  paused: z.boolean(),
  channels: z.array(ConsoleChannelLinkSchema),
  decision: ConsoleDecisionSchema.optional(),
  assignments: z.array(ConsoleAssignmentSchema),
  inputs: z.array(z.object({
    id: z.string(),
    kind: z.enum(["trigger", "policy-changed", "reopen", "resumed", "text", "note"]),
    at: z.string().optional(),
    delivered: z.boolean(),
    text: z.string().optional(),
    trigger: z.object({
      id: z.string(),
      actor: ConsoleActorSchema,
      human: z.boolean(),
      preview: z.string(),
      thread: z.string(),
      handback: z.object({ reason: z.string(), at: z.string() }).optional(),
    }).optional(),
  })),
  threadViews: z.array(ConsoleThreadSummarySchema.extend({ context: z.boolean().optional() })),
});
export type ConsoleTicketDetail = z.infer<typeof ConsoleTicketDetailSchema>;

export const ConsoleThreadDetailSchema = ConsoleThreadSummarySchema.extend({
  url: z.string().optional(),
  context: z.array(z.string()),
  correlated: z.array(z.object({ key: z.string(), title: z.string() })),
  tickets: z.array(ConsoleTicketRowSchema),
  decisions: z.array(ConsoleDecisionSchema),
  timeline: z.array(ConsoleTriggerSchema),
  earlier: z.string().nullable(),
});
export type ConsoleThreadDetail = z.infer<typeof ConsoleThreadDetailSchema>;

export const ConsoleProblemSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("no-orchestrator") }),
  z.object({ kind: z.literal("no-allowed") }),
  z.object({ kind: z.literal("source-error"), source: z.object({ id: z.string(), title: z.string(), state: z.string(), detail: z.string() }) }),
  z.object({ kind: z.literal("executor-paused") }),
  z.object({ kind: z.literal("runtime-error"), name: z.string(), detail: z.string() }),
  z.object({ kind: z.literal("eval-overdue"), thread: ConsoleThreadSummarySchema }),
  z.object({
    kind: z.literal("eval-unavailable"),
    decisionId: z.string(),
    thread: ConsoleThreadSummarySchema,
    reason: z.string(),
    triggerId: z.string(),
  }),
  z.object({
    kind: z.literal("outgoing"),
    outgoing: z.object({
      id: z.string(),
      channel: z.any(),
      text: z.string(),
      attempts: z.number().int(),
      error: z.string(),
    }),
  }),
]).and(z.object(searchOrigin));
export type ConsoleProblem = z.infer<typeof ConsoleProblemSchema>;

export const ConsoleOverviewSchema = z.object({
  sessionPaused: z.boolean().optional(),
  problems: z.array(ConsoleProblemSchema),
  person: z.array(ConsoleTicketRowSchema),
  executor: z.object({ running: z.number().int(), queued: z.number().int(), maxWorkers: z.number().int(), idle: z.number().int() }),
  flow: z.object({
    received: z.number().int(),
    filtered: z.number().int(),
    triggers: z.number().int(),
    judged: z.number().int(),
    accepted: z.number().int(),
    evaluating: z.number().int(),
    dropped: z.number().int(),
  }),
  policyVersion: z.string(),
});
export type ConsoleOverview = z.infer<typeof ConsoleOverviewSchema>;

export const ConsoleSearchSchema = z.object({
  tickets: z.array(ConsoleTicketSummarySchema.extend(searchOrigin)),
  items: z.array(ConsoleTriggerSchema.extend({ ...searchOrigin, threadTitle: z.string().optional(), filtered: z.string().optional() })),
  threads: z.array(ConsoleThreadSummarySchema),
});
export type ConsoleSearch = z.infer<typeof ConsoleSearchSchema>;

export const ConsoleSourceStatusSchema = z.object({
  id: z.string(),
  title: z.string(),
  workspaceId: z.string(),
  repository: z.string(),
  login: z.string(),
  enabled: z.boolean(),
  state: z.enum(["off", "error", "paused", "starting", "ready"]),
  health: z.array(z.object({ state: z.enum(["starting", "ready", "paused", "error"]), detail: z.string(), at: z.string().optional() })),
  stats: z.object({ received: z.number().int(), filtered: z.number().int(), lastAt: z.string() }),
  filtered: z.array(z.object({
    id: z.string(),
    at: z.string(),
    actor: ConsoleActorSchema,
    preview: z.string(),
    reason: z.string().optional(),
  })),
  dropped: z.array(z.object({
    id: z.string(),
    preview: z.string(),
    dropped: z.object({ at: z.string(), reason: z.string() }),
    ticket: z.object({ id: z.string(), title: z.string() }).optional(),
    thread: z.string().optional(),
  })),
});
export type ConsoleSourceStatus = z.infer<typeof ConsoleSourceStatusSchema>;

export const ConsoleSettingsSchema = z.object({
  revision: z.number().int(),
  paused: z.boolean(),
  evalMode: z.enum(["off", "observe", "auto"]),
  evalTimeoutSeconds: z.number().int(),
  maxWorkers: z.number().int(),
  rules: z.array(z.object({ id: z.string(), name: z.string(), enabled: z.boolean(), instruction: z.string() })),
  policyVersion: z.string(),
});
export type ConsoleSettings = z.infer<typeof ConsoleSettingsSchema>;
