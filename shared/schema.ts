import { z } from "zod";
import { GithubSettingsSchema } from "./github";

export const RoleEnum = z.enum(["frontend", "backend", "mobile", "agent", "shared"]);
export type WorkspaceRole = z.infer<typeof RoleEnum>;

export const MemberStatusEnum = z.enum(["idle", "working", "completed", "blocked"]);
export type MemberStatus = z.infer<typeof MemberStatusEnum>;

export const FlowDirectionEnum = z.enum(["idle", "outbound", "inbound"]);
export type FlowDirection = z.infer<typeof FlowDirectionEnum>;

export const WorkspaceMemberSchema = z.object({
  github: GithubSettingsSchema.optional(),
  workspaceId: z.string().min(1),
  alias: z.string().min(1),
  cwd: z.string().min(1),
  branch: z.string().optional(),
  role: RoleEnum,
  intentRule: z.string().default("asks for domain task"),
  wireEnabled: z.boolean().default(true),
  manuallyStopped: z.boolean().default(false),
  workerAgentId: z.string().nullable().default(null),
  status: MemberStatusEnum.default("idle"),
  flowDirection: FlowDirectionEnum.default("idle"),
  lastReport: z.string().default(""),
  updatedAt: z.string().optional(),
});
export type WorkspaceMember = z.infer<typeof WorkspaceMemberSchema>;

export const SharedContractSchema = z.object({
  id: z.string(),
  key: z.string().min(1),
  updatedBy: z.string(),
  updatedAt: z.string(),
  body: z.string().min(1),
});
export type SharedContract = z.infer<typeof SharedContractSchema>;

export const AttentionItemSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  agentId: z.string(),
  requestId: z.string(),
  title: z.string(),
  detail: z.string(),
  status: z.enum(["pending", "allow", "deny"]).default("pending"),
  createdAt: z.string(),
});
export type AttentionItem = z.infer<typeof AttentionItemSchema>;

export const WorkspaceSetSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  orchestratorWorkspaceId: z.string(),
  orchestratorAgentId: z.string().nullable().default(null),
  backgroundWorkers: z.boolean().default(true),
  maxConcurrentWorkers: z.number().int().min(1).max(16).default(4),
  members: z.array(WorkspaceMemberSchema),
  contracts: z.array(SharedContractSchema).default([]),
  attentions: z.array(AttentionItemSchema).default([]),
});
export type WorkspaceSet = z.infer<typeof WorkspaceSetSchema>;

export const PluginStateSchema = z.object({
  activeSetId: z.string().nullable().default(null),
  sets: z.array(WorkspaceSetSchema).default([]),
});
export type PluginState = z.infer<typeof PluginStateSchema>;

export const ROLE_DEFAULT_RULES: Record<WorkspaceRole, string> = {
  frontend: "asks for UI / Web 卡片",
  backend: "asks for API / 状态机",
  mobile: "asks for App / RN 端",
  agent: "asks for Tool / 追问流",
  shared: "asks for 共享模块",
};
