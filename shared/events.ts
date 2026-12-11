import { z } from "zod";

export const FlowKindEnum = z.enum(["control", "data", "event", "dependency", "metric", "error"]);
export type FlowKind = z.infer<typeof FlowKindEnum>;

export const EventStatusEnum = z.enum(["ok", "pending", "warning", "error"]);
export type EventStatus = z.infer<typeof EventStatusEnum>;

export const RuntimeMetricsSchema = z.object({
  inputTokens: z.number().int().nonnegative().nullable(),
  outputTokens: z.number().int().nonnegative().nullable(),
  latencyMs: z.number().nonnegative().nullable(),
  costUsd: z.number().nonnegative().nullable(),
});
export type RuntimeMetrics = z.infer<typeof RuntimeMetricsSchema>;

export const RuntimeEventEnvelopeSchema = z.object({
  eventId: z.string().min(1),
  schemaVersion: z.literal(1),
  eventType: z.string().min(1),
  setId: z.string().min(1),
  sessionId: z.string().optional(),
  projectId: z.string().optional(),
  ticketId: z.string().optional(),
  agentId: z.string().optional(),
  coordinatorId: z.string().optional(),
  source: z.string().min(1),
  target: z.string().optional(),
  flowKind: FlowKindEnum,
  timestamp: z.string(),
  sequence: z.number().int().nonnegative(),
  traceId: z.string().min(1),
  spanId: z.string().min(1),
  parentSpanId: z.string().optional(),
  status: EventStatusEnum,
  summary: z.string(),
  payload: z.record(z.string(), z.unknown()).default({}),
  metrics: RuntimeMetricsSchema.optional(),
});
export type RuntimeEventEnvelope = z.infer<typeof RuntimeEventEnvelopeSchema>;

export const RuntimeEventsQuerySchema = z.object({
  setId: z.string().min(1),
  sessionId: z.string().optional(),
  projectId: z.string().optional(),
  sinceSeq: z.number().int().nonnegative().optional(),
  beforeSeq: z.number().int().positive().optional(),
  limit: z.number().int().min(1).max(200).default(60),
  order: z.enum(["asc", "desc"]).default("desc"),
  flowKinds: z.array(FlowKindEnum).optional(),
  statuses: z.array(EventStatusEnum).optional(),
  ticketId: z.string().optional(),
  agentId: z.string().optional(),
  nodeId: z.string().optional(),
});
export type RuntimeEventsQuery = z.infer<typeof RuntimeEventsQuerySchema>;

export const RuntimeEventsResponseSchema = z.object({
  items: z.array(RuntimeEventEnvelopeSchema),
  latestSeq: z.number().int().nonnegative(),
  hasMore: z.boolean(),
});
export type RuntimeEventsResponse = z.infer<typeof RuntimeEventsResponseSchema>;

export const BlackboardPostTypeEnum = z.enum([
  "question",
  "answer",
  "issue",
  "update",
  "finding",
  "decision",
  "blocker",
]);
export type BlackboardPostType = z.infer<typeof BlackboardPostTypeEnum>;

export const BlackboardAuthorRoleEnum = z.enum(["hub", "project", "worker", "human"]);
export type BlackboardAuthorRole = z.infer<typeof BlackboardAuthorRoleEnum>;

export const BlackboardPostSchema = z.object({
  id: z.string().min(1),
  setId: z.string().min(1),
  sessionId: z.string().min(1),
  seq: z.number().int().positive(),
  author: z.string().min(1),
  authorRole: BlackboardAuthorRoleEnum.default("worker"),
  workspaceId: z.string().optional(),
  type: BlackboardPostTypeEnum.default("update"),
  title: z.string().optional(),
  body: z.string().min(1),
  mentions: z.array(z.string()).default([]),
  readBy: z.array(z.string()).default([]),
  replyTo: z.number().int().positive().nullable().optional(),
  createdAt: z.string(),
});
export type BlackboardPost = z.infer<typeof BlackboardPostSchema>;

export const BlackboardListQuerySchema = z.object({
  setId: z.string().min(1),
  sessionId: z.string().optional(),
  fromSeq: z.number().int().positive().optional(),
  toSeq: z.number().int().positive().optional(),
  workspaceId: z.string().optional(),
  limit: z.number().int().min(1).max(100).default(50),
});

export const BlackboardListResponseSchema = z.object({
  items: z.array(BlackboardPostSchema),
  total: z.number().int().nonnegative(),
});
export type BlackboardListResponse = z.infer<typeof BlackboardListResponseSchema>;

export const BlackboardPostInputSchema = z.object({
  setId: z.string().min(1),
  sessionId: z.string().optional(),
  author: z.string().min(1).default("Developer"),
  authorRole: BlackboardAuthorRoleEnum.default("human"),
  workspaceId: z.string().optional(),
  type: BlackboardPostTypeEnum.default("update"),
  title: z.string().optional(),
  body: z.string().min(1),
  mentions: z.array(z.string()).default([]),
  replyTo: z.number().int().positive().nullable().optional(),
});
