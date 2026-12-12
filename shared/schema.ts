import { z } from "zod";
import { GithubSettingsSchema } from "./github";

export const RoleEnum = z.enum(["worker", "frontend", "backend", "mobile", "agent", "shared"]);
export type WorkspaceRole = z.infer<typeof RoleEnum>;

export const MemberStatusEnum = z.enum(["idle", "working", "completed", "blocked"]);
export type MemberStatus = z.infer<typeof MemberStatusEnum>;

export const FlowDirectionEnum = z.enum(["idle", "outbound", "inbound"]);
export type FlowDirection = z.infer<typeof FlowDirectionEnum>;

export const DEFAULT_WORKER_RULE = "负责该工作区范围内的任务";

export const WORKER_RULE_TEMPLATE = `## 1. Project Overview
- 定位：<说明本项目是干嘛的、服务谁、核心模块>
- 协作边界：<本项目只负责什么；哪些能力由集合内其他项目提供>

## 2. Tech Stack
- 核心栈：<语言版本 / 框架 / 状态管理 / UI 或 ORM 选型>
- 包管理与工程化：<唯一包管理器、格式化与校验工具>
- 禁止引入：<禁止使用的库或反模式>

## 3. Commands
- 安装 / 初始化：<空仓库脚手架或依赖安装命令>
- 开发 / 构建：<启动与打包命令>
- 校验 / 测试：<Typecheck / Lint / 单测命令>

## 4. Structure & Boundaries
- 目录约定：<核心源码、API 层、测试目录>
- 禁改区域：<禁止修改的目录或生成文件>

## 5. Conventions
- <接口封装、错误处理、命名风格、文案语言等硬性约束>

## 6. Done Gate
- <上报 ready 前必须在本仓库跑通的检查项>`;

export const WorkspaceMemberSchema = z.object({
  github: GithubSettingsSchema.optional(),
  workspaceId: z.string().min(1),
  alias: z.string().min(1),
  cwd: z.string().min(1),
  branch: z.string().optional(),
  role: RoleEnum.default("worker"),
  intentRule: z.string().default(DEFAULT_WORKER_RULE),
  workerRule: z.string().default(""),
  archived: z.boolean().optional(),
  routingPaused: z.boolean().optional(),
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
  source: z.enum(["permission", "brief"]).optional(),
  workspaceId: z.string(),
  agentId: z.string(),
  requestId: z.string(),
  title: z.string(),
  detail: z.string(),
  plan: z.object({
    sessionId: z.string(), parentTicketId: z.string(), version: z.number().int(),
    projects: z.array(z.object({ workspaceId: z.string(), text: z.string() })),
  }).optional(),
  decisionMessage: z.string().optional(),
  inConversationOnly: z.boolean().optional(),
  status: z.enum(["pending", "allow", "deny"]).default("pending"),
  createdAt: z.string(),
});
export type AttentionItem = z.infer<typeof AttentionItemSchema>;

export const CoordinationSessionSchema = z.object({
  id: z.string(), name: z.string().min(1), createdAt: z.string(),
  agentId: z.string().optional(), workspaceId: z.string().optional(),
  mode: z.enum(["single", "collection", "legacy"]), workspaceIds: z.array(z.string()),
  disabledWorkspaceIds: z.array(z.string()).optional(),
  archivedMembers: z.array(WorkspaceMemberSchema).optional(),
  projects: z.record(z.string(), z.string()).default({}),
});
export type CoordinationSession = z.infer<typeof CoordinationSessionSchema>;

export const DelegationViewSchema = z.object({
  parentId: z.string(), workspaceId: z.string(), triggerId: z.string(), name: z.string(),
  phase: z.enum(["assessing", "rejected", "timed_out", "working", "ready", "preparing", "blocked"]),
  reason: z.string().optional(), attempt: z.number(), children: z.number(),
});
export type DelegationView = z.infer<typeof DelegationViewSchema>;

export const WorkspaceSetSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  orchestratorWorkspaceId: z.string(),
  orchestratorAgentId: z.string().nullable().default(null),
  coordinationWorkspaceId: z.string().optional(),
  coordinationWorkspaceName: z.string().optional(),
  deletion: z.object({ requestedAt: z.string(), archiveCoordinator: z.boolean(), error: z.string().optional() }).optional(),
  sessions: z.array(CoordinationSessionSchema).optional(),
  listenerSessionId: z.string().nullable().optional(),
  paused: z.boolean().optional(),
  sessionPaused: z.boolean().optional(),
  effectiveMaxWorkers: z.number().int().optional(),
  selectedSessionId: z.string().optional(),
  defaultSessionId: z.string().nullable().optional(),
  projectWorkspaceId: z.string().optional(),
  collectionMembers: z.array(WorkspaceMemberSchema).optional(),
  delegations: z.array(DelegationViewSchema).optional(),
  runtimeTickets: z.array(z.object({
    ticketId: z.string(),
    workspaceId: z.string(),
    coordinator: z.boolean(),
    agentId: z.string().optional(),
    title: z.string(),
    status: z.enum(["working", "queued", "waiting", "delivery", "answer", "review", "blocked", "failed", "completed", "merged", "closed", "dropped", "stopped"]),
  })).optional(),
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
