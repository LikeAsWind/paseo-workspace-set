/** Paseo tool registration around copied Superagent routing and worker tools. */
import { defineAgentTool, type AgentToolDefinition } from "@getpaseo/plugin/server";
import { z } from "zod";
import type { PaseoRuntime } from "./paseo/runtime";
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
    async execute(input, { agent, signal }) {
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

export function createOrchestratorTools(setId: string, runtime: PaseoRuntime): AgentToolDefinition[] {
  const native = routeTool({ checkAttach: (ticketId, triggerId) => {
    const ticket = runtime.store.tickets.get(ticketId), trigger = runtime.store.triggers.get(triggerId);
    if (!ticket || !trigger) return undefined;
    const origin = runtime.store.triggers.get(ticket.origin.triggerId)!;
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
    name: "dispatch_to_workspace", description: "向授权工作区提交明确任务，由官方 Engine 创建 Ticket 并排队执行。追问复用 threadId；重试同一消息复用 requestId。",
    schema: z.object({ targetWorkspaceId: z.string().min(1), taskPrompt: z.string().min(1), threadId: z.string().optional(), requestId: z.string().optional() }),
    execute: async args => runtime.dispatch(args.targetWorkspaceId, args.taskPrompt, args.threadId, args.requestId),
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
    execute: async () => ({ tickets: runtime.store.tickets.list(), threads: runtime.store.threads.list(), health: runtime.health.all }),
  }), tool({
    name: "sync_shared_contract", description: "保存跨工作区共享契约。", schema: z.object({ key: z.string().min(1), body: z.string().min(1) }),
    execute: async ({ key, body }) => mutatePluginState(state => {
      const set = state.sets.find(item => item.id === setId)!;
      const existing = set.contracts.find(item => item.key === key), now = new Date().toISOString();
      if (existing) { existing.body = body; existing.updatedAt = now; existing.updatedBy = "Superagent"; }
      else set.contracts.push({ id: crypto.randomUUID(), key, body, updatedAt: now, updatedBy: "Superagent" });
      return { saved: true };
    }),
  })];
  return tools.map(tool => wrap(setId, tool, runtime));
}
