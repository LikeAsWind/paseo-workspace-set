/** Paseo tool registration around copied Superagent routing and worker tools. */
import { defineAgentTool, type AgentToolDefinition } from "@getpaseo/plugin/server";
import { z } from "zod";
import { sessionView } from "../shared/sessions";
import type { PaseoRuntime } from "./paseo/runtime";
import { notifyMentions, scopedRuntimes, blackboardFor, eventBusFor, runtimeFor } from "./paseo/manager";
import type { SessionHierarchy } from "./paseo/hierarchy";
import { mutatePluginState } from "./store";
import { replyTool } from "./superagent/tools/reply.ts";
import { readGithub, githubThreadContext } from "./superagent/sources/github-read.ts";
import { routeTool } from "./superagent/tools/routes.ts";
import { executorTools } from "./superagent/tools/executor.ts";
import { tool, type Tool } from "./superagent/tools/tool.ts";
import { latestReport, reached } from "./superagent/core/index.ts";

export async function readResource(runtime: PaseoRuntime, resource: string, offset = 0, limit = 4000, ownTicket?: string): Promise<unknown> {
  const [kind, id, part] = resource.split("/");
  const ticket = id && kind === "ticket" ? runtime.store.tickets.get(id) : undefined;
  if (ownTicket && (kind === "tickets" || (kind === "ticket" && id !== ownTicket))) throw new Error("只能读取当前 Ticket");
  let value: unknown;
  if (kind === "github" && id) {
    const own = ownTicket ? runtime.store.tickets.get(ownTicket) : undefined;
    const source = own ? runtime.github.forTicket(own) : runtime.github.get(id);
    if (!source || (ownTicket && source.id !== id)) throw new Error("GitHub 资源不在授权仓库内");
    const path = resource.split("/").slice(2).join("/");
    value = await readGithub(source.commands, "github/" + path);
    if (value && typeof value === "object" && "next_resource" in value && typeof value.next_resource === "string") {
      value.next_resource = value.next_resource.replace(/^github\//, "github/" + source.id + "/");
    }
  } else if (kind === "discussion" && id) {
    const trigger = runtime.store.triggers.get(id);
    const own = ownTicket && runtime.store.tickets.get(ownTicket);
    if (!trigger || (ownTicket && (!own || !reached(own, trigger, key => runtime.store.threads.get(key))))) throw new Error("讨论不在当前 Ticket 范围内");
    const source = runtime.github.get(trigger.source);
    if (!source) throw new Error("GitHub 来源已停用");
    if (own && runtime.github.forTicket(own)?.id !== source.id) throw new Error("禁止读取其他仓库的讨论");
    const page = await githubThreadContext.read(source.commands, trigger, "thread", String(offset || 1), {});
    const next = page.body.next_resource;
    return { resource, ...page.body, ...(typeof next === "string" ? { next_resource: next.replace(/^github\//, "github/" + source.id + "/") } : {}) };
  } else if (kind === "tickets" && !ownTicket) value = runtime.store.tickets.list();
  else if (ticket) value = part === "result" ? latestReport(ticket)?.summary || "" : part === "assignment" ? ticket.execution?.assignment || "" : part === "inputs" ? ticket.inputs : ticket;
  else if (kind === "trigger" && id) {
    const trigger = runtime.store.triggers.get(id);
    const own = ownTicket && runtime.store.tickets.get(ownTicket);
    if (!trigger || (ownTicket && (!own || !reached(own, trigger, key => runtime.store.threads.get(key))))) throw new Error("消息不在当前 Ticket 范围内");
    value = trigger;
  } else throw new Error("未知资源");
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  const end = Math.min(text.length, offset + Math.min(limit, 8000));
  return { resource, text: text.slice(offset, end), total_chars: text.length, next_offset: end < text.length ? end : null };
}

function wrap(setId: string, definition: Tool, runtime: PaseoRuntime, ticketId?: string, assignmentId?: string): AgentToolDefinition {
  return defineAgentTool({ name: definition.name, description: definition.description, input: definition.schema,
    async execute(input, { agent, signal, paseo }) {
      if (paseo) await runtimeFor(paseo, setId, undefined, runtime.sessionId, runtime.projectId);
      if (!ticketId && paseo && !agent.metadata?.["workspace-set.sessionId"]) { const current = await runtimeFor(paseo, setId); if (current.coordinatorAgentId !== agent.id) throw new Error("Agent 不在当前授权范围内"); }
      if (runtime.coordinatorAgentId && !ticketId && runtime.coordinatorAgentId !== agent.id) throw new Error("协调者不属于当前会话");
      const binding = ticketId ? runtime.worker(ticketId) : undefined;
      if (ticketId ? binding?.agentId !== agent.id || binding.assignmentId !== assignmentId
        || runtime.store.tickets.get(ticketId)?.ended || runtime.store.tickets.get(ticketId)?.assignments.at(-1)?.id !== assignmentId
        : agent.id !== runtime.store.settings().policy.sources.paseo?.allowed[0]?.id) throw new Error("Agent 不在当前授权范围内");
      if (ticketId && (definition.name === "orchestrator_thread_follow" || definition.name === "orchestrator_thread_unrelated")) {
        const args = input as { thread: string };
        const ticket = runtime.store.tickets.get(ticketId)!;
        const origin = runtime.store.triggers.get(ticket.origin.triggerId)!;
        const github = runtime.github.forTicket(ticket);
        if (args.thread.startsWith("github:") && github) args.thread = github.id + args.thread.slice(6);
        const allowed = args.thread.startsWith("paseo:" + origin.meta.workspaceId + ":") || (!!github && args.thread.startsWith(github.id + ":"));
        if (!allowed) throw new Error("禁止订阅其他仓库或工作区的讨论");
      }
      if (definition.name === "orchestrator_route") {
        for (const item of (input as { decisions?: { kind: string; trigger_id: string }[] }).decisions ?? []) {
          if (["accept", "attach"].includes(item.kind)) {
            const trigger = runtime.store.triggers.get(item.trigger_id);
            if (runtime.store.get("paseo:replaced:" + item.trigger_id)) throw new Error("委派已被新的评估替代");
            if (runtime.paused()) throw new Error("当前调度已暂停");
            if (trigger && (!runtime.canContinue(String(trigger.meta.workspaceId)) || !runtime.parentAllowed(trigger.meta))) throw new Error("项目已停用或总任务已结束");
          }
        }
      }
      if (ticketId) {
        const ticket = runtime.store.tickets.get(ticketId)!;
        const trigger = runtime.store.triggers.get(ticket.origin.triggerId)!;
        if (!runtime.canContinue(String(trigger.meta.workspaceId)) || !runtime.parentAllowed(trigger.meta)) throw new Error("项目已停用或总任务已结束");
      }
      const result = await definition.execute(input, signal);
      runtime.passes.request();
      return { text: JSON.stringify(result), structuredContent: result };
    },
  });
}

export function createWorkerTools(setId: string, runtime: PaseoRuntime, ticketId: string, assignmentId: string): AgentToolDefinition[] {
  const ticket = runtime.store.tickets.get(ticketId);
  if (!ticket || ticket.ended) return [];
  return executorTools({ get github() { return runtime.github.forTicket(ticket)?.context; }, engine: runtime.engine, store: runtime.store,
    read: (resource, offset, limit, own) => readResource(runtime, resource, offset, limit, own),
    sessions: { notify: () => {}, relay: (id, text) => runtime.effects.enqueue("relay", id, { text }) },
    sendReplies: () => runtime.effects.idle("reply"),
  }, ticket).map(tool => wrap(setId, tool, runtime, ticketId, assignmentId));
}

export function createOrchestratorTools(setId: string, runtime: PaseoRuntime, hierarchy?: () => Promise<SessionHierarchy>): AgentToolDefinition[] {
  const native = routeTool({ checkAttach: (ticketId, triggerId) => {
    const ticket = runtime.store.tickets.get(ticketId), trigger = runtime.store.triggers.get(triggerId);
    if (!ticket || !trigger) return undefined;
    const origin = runtime.store.triggers.get(ticket.origin.triggerId)!;
    if (runtime.projectId && origin.meta.parentTicketId !== trigger.meta.parentTicketId) return "禁止关联不同总任务的委派";
    if (origin.meta.workspaceId !== trigger.meta.workspaceId || origin.meta.cwd !== trigger.meta.cwd) return "禁止将其他仓库或工作区的讨论关联到当前 Ticket";
    if (trigger.source.startsWith("github-") && runtime.github.forTicket(ticket)?.id !== trigger.source) return "GitHub 讨论不属于此 Ticket 的仓库绑定";
    if (runtime.store.triggers.disposition(triggerId)?.filtered) return "来源已被过滤，不能关联此消息";
    return undefined;
  }, engine: runtime.engine, store: runtime.store, requestPass: () => runtime.passes.request(),
    quietly: run => run(), context: { logger: { warn: (...args) => console.warn(...args) } } });
  const tools: Tool[] = [native, replyTool({ engine: runtime.engine, store: runtime.store, sendReplies: () => runtime.effects.idle("reply") }), tool({
    name: "orchestrator_read", description: "读取 Ticket、trigger/<id>、discussion/<trigger_id> 或 github/<source_id>/issues/<number>；按返回值翻页。",
    schema: z.object({ resource: z.string(), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(8000).optional() }),
    execute: async args => readResource(runtime, args.resource, args.offset, args.limit),
  }), tool({
    name: "list_team_projects", description: "列出当前协调会话内的项目、路由职责、项目协调器和启用状态。用于回答团队项目范围或选择委派对象。",
    schema: z.object({}),
    execute: async () => runtime.routingProjects(),
  }), tool({
    name: "dispatch_to_workspace", description: "向授权工作区提交明确任务，由官方 Engine 创建 Ticket 并排队执行。请用 title 提供概括工作目标的简短任务名，不要照抄开场白；Worker 会话自动加项目别名前缀。追问复用 threadId；重试同一消息复用 requestId。",
    schema: z.object({ targetWorkspaceId: z.string().min(1), taskPrompt: z.string().min(1), title: z.string().optional().describe("建议 10–20 字的任务名，例如：新增订单分页接口。省略时从任务首句提取，最多 32 字。"), parent_ticket_id: z.string().optional().describe("项目协调器拆分子工单时必须填写原总任务 ID"), threadId: z.string().optional(), requestId: z.string().optional() }),
    execute: async args => {
      if (runtime.projectId && !args.parent_ticket_id) throw new Error("项目任务必须指定总任务 ID");
      if (runtime.isControl && args.parent_ticket_id) throw new Error("请用 collection_delegate 委派已有总任务");
      if (!runtime.allowedWorkspace(args.targetWorkspaceId)) throw new Error("工作区不在可调度范围内");
      await runtime.checkProject(args.targetWorkspaceId);
      return runtime.dispatch(args.targetWorkspaceId, args.taskPrompt, args.threadId, args.requestId, args.title,
        { parentTicketId: args.parent_ticket_id, delegateToProject: runtime.isControl });
    },
  }), tool({
    name: "orchestrator_ticket_retry", description: "按人工要求重试阻塞或失败的 Ticket。", schema: z.object({ ticket_id: z.string() }),
    execute: async args => runtime.engine.retryTicket(args.ticket_id),
  }), tool({
    name: "orchestrator_ticket_stop", description: "按人工要求停止 Ticket 并中断其 Worker。", schema: z.object({ ticket_id: z.string() }),
    execute: async args => { runtime.stop(args.ticket_id); return { stopped: true }; },
  }), tool({
    name: "orchestrator_ticket_note", description: "向 Ticket 补充上下文；不增加任务授权。", schema: z.object({ ticket_id: z.string(), text: z.string().min(1) }),
    execute: async args => runtime.engine.note(args.ticket_id, args.text),
  }), tool({
    name: "orchestrator_ticket_request_status", description: "请求空闲 Worker 报告状态。", schema: z.object({ ticket_id: z.string() }),
    execute: async args => ({ asked: runtime.engine.requestStatus(args.ticket_id) }),
  }), tool({
    name: "get_set_topology", description: "读取本集合的 Ticket、线程、队列和组件健康状态。", schema: z.object({}),
    execute: async () => {
      const hosts = runtime.isControl ? await scopedRuntimes(runtime.paseo, setId, runtime.sessionId) : [runtime];
      return { tickets: hosts.flatMap(host => host.store.tickets.list().map(ticket => ({ ...ticket, projectId: host.projectId }))),
        threads: hosts.flatMap(host => host.store.threads.list().map(thread => ({ ...thread, projectId: host.projectId }))),
        health: runtime.health.all, projects: hosts.filter(host => host.projectId).map(host => ({ projectId: host.projectId, health: host.health.all })) };
    },
  }), tool({
    name: "sync_shared_contract", description: "保存跨工作区共享契约。", schema: z.object({ key: z.string().min(1), body: z.string().min(1) }),
    execute: async ({ key, body }) => mutatePluginState(state => {
      const set = state.sets.find(item => item.id === setId)!;
      const existing = set.contracts.find(item => item.key === key), now = new Date().toISOString();
      if (existing) { existing.body = body; existing.updatedAt = now; existing.updatedBy = "Superagent"; }
      else set.contracts.push({ id: crypto.randomUUID(), key, body, updatedAt: now, updatedBy: "Superagent" });
      return { saved: true };
    }),
  }), tool({
    name: "update_member_worker_rule", description: "仅在用户明确要求或确认 [Rule Drift] 后，更新指定工作区成员的项目执行规范（workerRule）。",
    schema: z.object({ targetWorkspaceId: z.string().min(1), workerRule: z.string() }),
    execute: async ({ targetWorkspaceId, workerRule }) => mutatePluginState(state => {
      const set = state.sets.find(item => item.id === setId)!;
      const member = set.members.find(item => item.workspaceId === targetWorkspaceId);
      if (!member || !runtime.allowedWorkspace(targetWorkspaceId)) throw new Error(`Member ${targetWorkspaceId} not authorized`);
      member.workerRule = workerRule;
      return { saved: true, workspaceId: member.workspaceId, alias: member.alias };
    }),
  })];
  if (runtime.isControl) tools.push(tool({
    name: "collection_delegate", description: "将总任务拆分给项目协调器评估；项目协调器自行创建多个 Ticket Worker。同一委派重试复用 request_id。",
    schema: z.object({ parent_ticket_id: z.string(), workspace_id: z.string(), text: z.string().min(1), request_id: z.string().optional() }),
    execute: async args => (await hierarchy!()).delegate(args.parent_ticket_id, args.workspace_id, args.text, args.request_id),
  }), tool({
    name: "collection_retry", description: "仅在项目拒接或超时后，按原项目重新评估委派。传入原 trigger_id。",
    schema: z.object({ parent_ticket_id: z.string(), trigger_id: z.string(), note: z.string().optional() }),
    execute: async args => (await hierarchy!()).retry(args.parent_ticket_id, args.trigger_id, args.note),
  }), tool({
    name: "collection_status", description: "读取总任务的全部项目委派、子工单及结果。", schema: z.object({ parent_ticket_id: z.string() }),
    execute: async args => (await hierarchy!()).status(args.parent_ticket_id),
  }), tool({
    name: "collection_finish", description: "所有项目委派验证完成后结束总任务；未完成时拒绝结束。", schema: z.object({ parent_ticket_id: z.string(), summary: z.string().min(1) }),
    execute: async args => (await hierarchy!()).finish(args.parent_ticket_id, args.summary),
  }));
  tools.push(
    tool({
      name: "blackboard_post",
      description: "在团队黑板发布只追加的阶段成果、接口约定、问题或阻塞说明（返回递增编号 #seq），同时向 @mentions 成员非抢占式同步。",
      schema: z.object({
        type: z.enum(["question", "answer", "issue", "update", "finding", "decision", "blocker"]).default("update"),
        title: z.string().optional(),
        body: z.string().min(1),
        workspaceId: z.string().optional(),
        mentions: z.array(z.string()).default([]),
        replyTo: z.number().int().positive().nullable().optional(),
      }),
      execute: async (args) => {
        const store = await blackboardFor(runtime.paseo, setId);
        const sid = runtime.sessionId || "default";
        const author = runtime.projectId || (runtime.isControl ? "team-coordinator" : "coordinator");
        const post = store.post({
          setId,
          sessionId: sid,
          author,
          authorRole: runtime.projectId ? "project" : "hub",
          workspaceId: args.workspaceId || runtime.projectId,
          type: args.type,
          title: args.title,
          body: args.body,
          mentions: args.mentions,
          replyTo: args.replyTo,
        });
        await notifyMentions(runtime.paseo, post);
        const bus = await eventBusFor(runtime.paseo, setId);
        bus.emit({
          eventType: "blackboard.posted",
          sessionId: sid,
          projectId: post.workspaceId,
          source: post.workspaceId || "hub",
          target: "blackboard",
          flowKind: "data",
          status: post.type === "blocker" || post.type === "issue" ? "warning" : "ok",
          summary: `团队黑板 · ${author} 发了帖子 #${post.seq}${post.title ? `：${post.title}` : ""}`,
          payload: { seq: post.seq, type: post.type, mentions: post.mentions },
        });
        const unread = store.unreadFor(setId, sid, author);
        return {
          posted: post,
          unreadMentions: unread.map((u) => ({ seq: u.seq, author: u.author, type: u.type, title: u.title })),
        };
      },
    }),
    tool({
      name: "blackboard_list",
      description: "读取团队黑板最近帖子目录（仅返回 #seq、类型、作者、标题及未读计数，节省上下文）。",
      schema: z.object({
        limit: z.number().int().min(1).max(50).default(20),
        workspaceId: z.string().optional(),
      }),
      execute: async (args) => {
        const store = await blackboardFor(runtime.paseo, setId);
        const sid = runtime.sessionId || "default";
        const reader = runtime.projectId || "team-coordinator";
        const res = store.list({ setId, sessionId: sid, workspaceId: args.workspaceId, limit: args.limit });
        const unread = store.unreadFor(setId, sid, reader);
        return {
          total: res.total,
          unreadCount: unread.length,
          items: res.items.map((p) => ({
            seq: p.seq,
            type: p.type,
            author: p.author,
            workspaceId: p.workspaceId,
            title: p.title,
            preview: p.body.slice(0, 120),
            mentions: p.mentions,
            readCount: p.readBy.length,
          })),
        };
      },
    }),
    tool({
      name: "blackboard_read",
      description: "按编号区间读取团队黑板完整正文并标记已读，触发数据流可观测记录。",
      schema: z.object({
        fromSeq: z.number().int().positive().optional(),
        toSeq: z.number().int().positive().optional(),
        workspaceId: z.string().optional(),
      }),
      execute: async (args) => {
        const store = await blackboardFor(runtime.paseo, setId);
        const sid = runtime.sessionId || "default";
        const reader = runtime.projectId || "team-coordinator";
        const res = store.list({ setId, sessionId: sid, fromSeq: args.fromSeq, toSeq: args.toSeq, workspaceId: args.workspaceId, limit: 40 });
        store.markRead(setId, sid, res.items.map((p) => p.seq), reader);
        if (res.items.length > 0) {
          const first = res.items[0]!.seq;
          const last = res.items[res.items.length - 1]!.seq;
          const rangeLabel = first === last ? `#${first}` : `#${first}–#${last}`;
          const bus = await eventBusFor(runtime.paseo, setId);
          bus.emit({
            eventType: "blackboard.read",
            sessionId: sid,
            projectId: runtime.projectId,
            source: "blackboard",
            target: runtime.projectId || "hub",
            flowKind: "data",
            status: "ok",
            summary: `团队黑板 · ${reader} 读取了 ${rangeLabel}`,
            payload: { fromSeq: first, toSeq: last, count: res.items.length },
          });
        }
        return res;
      },
    }),
    tool({
      name: "brief_submit",
      description: "团队自动拆分任务必须提供 parent_ticket_id 和 projects，审批后按各项目 text 原文委派。省略关联工单仅征求意见。",
      schema: z.object({
        title: z.string().min(1),
        detail: z.string().min(1),
        parent_ticket_id: z.string().min(1).optional(),
        projects: z.array(z.object({ workspace_id: z.string().min(1), text: z.string().trim().min(1).max(8000) })).min(1).optional(),
      }),
      execute: async (args) => {
        const parentId = args.parent_ticket_id;
        const projects = args.projects?.map(p => ({ workspaceId: p.workspace_id, text: p.text }));
        if (!!projects !== !!parentId) throw new Error("请同时提供总工单和项目分工");
        if (projects) {
          if (new Set(projects.map(p => p.workspaceId)).size !== projects.length) throw new Error("每个项目只能提交一条分工");
          for (const project of projects) await runtime.checkProject(project.workspaceId);
        }
        const attentionId = crypto.randomUUID();
        const now = new Date().toISOString();
        await mutatePluginState((state) => {
          const set = state.sets.find((item) => item.id === setId && !item.deletion);
          if (!set) throw new Error("团队不存在或正在删除");
          const view = sessionView(set, runtime.sessionId, runtime.projectId);
          if (!view.orchestratorAgentId || view.orchestratorAgentId !== runtime.coordinatorAgentId) throw new Error("协调器不属于当前会话");
          let plan;
          if (parentId && projects) {
            const parent = runtime.store.tickets.get(parentId);
            if (!runtime.isControl || !parent || parent.ended || !runtime.store.triggers.get(parent.origin.triggerId)?.meta.teamTask)
              throw new Error("只能为本会话未结束的自动拆分任务提交计划");
            if (runtime.store.get<unknown[]>("paseo:delegations:" + parentId)?.length) throw new Error("已有委派的计划不可覆盖，请先处理原任务");
            const previous = set.attentions.find(a => a.plan?.parentTicketId === parentId && a.plan.sessionId === runtime.sessionId);
            if (previous?.status === "pending") { previous.status = "deny"; previous.decisionMessage = "已被新版本替代"; }
            plan = { sessionId: runtime.sessionId!, parentTicketId: parentId, version: (previous?.plan?.version ?? 0) + 1, projects };
          }
          set.attentions.unshift({
            id: attentionId,
            source: "brief",
            workspaceId: runtime.projectId || view.orchestratorWorkspaceId,
            agentId: view.orchestratorAgentId,
            requestId: attentionId,
            plan,
            title: plan ? "计划 v" + plan.version + " · " + args.title : "征求意见 · " + args.title,
            detail: plan ? [args.detail, ...plan.projects.map(p => (view.members.find(m => m.workspaceId === p.workspaceId)?.alias ?? p.workspaceId) + " · " + p.text)].join("\n\n") : args.detail,
            status: "pending",
            createdAt: now,
          });
        });
        const bus = await eventBusFor(runtime.paseo, setId);
        bus.emit({
          eventType: "brief.submitted",
          sessionId: runtime.sessionId || "default",
          projectId: runtime.projectId,
          agentId: runtime.coordinatorAgentId ?? undefined,
          source: "hub",
          target: "attentions",
          flowKind: "control",
          status: "pending",
          summary: `需求简报已提交待确认：${args.title}`,
          payload: { attentionId },
        });
        return { submitted: true, attentionId, status: "pending" };
      },
    }),
  );
  return tools.map(tool => wrap(setId, tool, runtime));
}
