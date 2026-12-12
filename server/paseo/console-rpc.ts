/** Console RPC registration: reads go through the store projections, actions through the Engine (EngineForPeople). */
import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { consoleSettingsSaveRpc, consolePolicyHistoryRpc, consolePromptsRpc, consolePromptsSaveRpc, consolePromptsPreviewRpc, consoleSourceLabelsRpc, consolePolicySyncRpc } from "../../shared/rpc";
import { SettingsSaveSchema } from "../../shared/management";
import { projectReadiness } from "./workspaces";
import { inspectDelivery, acceptDelivery } from "./delivery";
import { acceptDeliveryRpc, consoleDeliveryRpc, retryDelegationRpc, projectReadinessRpc, stopSessionRpc } from "../../shared/rpc";
import { agentInstructions } from "./agent-prompt";
import { settingsHistory, settingsRevision, teamPrompts, saveTeamPrompts } from "./management";
import {
  consoleDecisionDismissRpc,
  consoleDispatchRpc,
  consoleExecutorPauseRpc,
  blackboardListRpc,
  blackboardPostRpc,
  consoleEventsRpc,
  consoleOverviewRpc,
  consoleDecisionsRpc,
  consoleSearchRpc,
  consoleSettingsRpc,
  consoleSourcesRpc,
  consoleThreadRpc,
  consoleThreadsRpc,
  consoleTicketsRpc,
  consoleTicketRpc,
  consoleTicketRetryRpc,
  consoleTicketStopRpc,
  consoleThreadUnsubscribeRpc,
  consoleTriggerRequeueRpc,
} from "../../shared/rpc";
import { getSetById, mutatePluginState } from "../store";
import { sessionView } from "../../shared/sessions";
import { notifyMentions, hierarchyFor, blackboardFor, eventBusFor, runtimeFor, scopedRuntimes } from "./manager";
import type { ViewHost } from "./console-views";
import {
  page,
  decisionList,
  overviewView,
  search,
  settingsSummary,
  sourcesStatus,
  threadDetail,
  threadList,
  ticketDetail,
  ticketList,
} from "./console-views";

type Paseo = PluginHandlerContext["paseo"];
async function hostFor(paseo: Paseo, setId: string, sessionId?: string, projectId?: string): Promise<ViewHost> {
  const set = await getSetById(setId);
  if (!set) throw new Error("集合不存在");
  const runtime = await runtimeFor(paseo, setId, undefined, sessionId, projectId);
  return { store: runtime.store, runtime, set: sessionView(set, sessionId, projectId) };
}

async function ticketHosts(paseo: Paseo, setId: string, sessionId?: string, projectId?: string): Promise<ViewHost[]> {
  const root = await hostFor(paseo, setId, sessionId, projectId);
  if (!root.runtime.isControl) return [root];
  const runtimes = await scopedRuntimes(paseo, setId, sessionId);
  return runtimes.map(runtime => runtime === root.runtime ? root : {
    runtime, store: runtime.store, set: sessionView(root.set, runtime.sessionId, runtime.projectId),
  });
}

function projectOrigin(host: ViewHost) {
  return host.runtime.projectId ? { projectId: host.runtime.projectId, projectName: host.set.members[0]?.alias } : {};
}

async function ticketHost(paseo: Paseo, setId: string, sessionId: string | undefined, projectId: string | undefined, ticketId: string) {
  return (await ticketHosts(paseo, setId, sessionId, projectId)).find(host => host.store.tickets.get(ticketId));
}

export function registerConsoleRpc(server: PluginServerContext): void {
  server.handle(consoleSettingsSaveRpc, async (input, { paseo }) => {
    const value = SettingsSaveSchema.parse(input);
    const host = await hostFor(paseo, value.setId, value.sessionId, value.projectId);
    if (value.projectId && value.maxWorkers !== host.store.settings().executor.maxWorkers) throw new Error("并发上限由主协调器管理，请在主协调器视图修改");
    await mutatePluginState(state => {
      const set = state.sets.find(set => set.id === value.setId)!;
      const old = host.store.settings();
      host.runtime.saveManagement({ ...old, eval: { ...old.eval, mode: value.evalMode, timeoutSeconds: value.evalTimeoutSeconds },
        policy: { ...old.policy, rules: value.rules }, executor: { ...old.executor, maxWorkers: value.maxWorkers } }, value.revision);
      if (!value.sessionId) set.maxConcurrentWorkers = value.maxWorkers;
    });
    host.runtime.update(sessionView((await getSetById(value.setId))!, value.sessionId, value.projectId));
    return settingsSummary(host);
  });
  server.handle(consolePolicyHistoryRpc, async ({ sessionId, projectId, setId }, { paseo }) => ({ items: settingsHistory((await hostFor(paseo, setId, sessionId, projectId)).store) }));
  server.handle(consolePromptsRpc, async ({ sessionId, projectId, setId }, { paseo }) => teamPrompts((await hostFor(paseo, setId, sessionId, projectId)).store));
  server.handle(consolePromptsPreviewRpc, async ({ sessionId, projectId, setId, sections }, { paseo }) => {
    const host = await hostFor(paseo, setId, sessionId, projectId);
    return { orchestrator: agentInstructions(host.runtime, host.set, "orchestrator", undefined, sections),
      worker: agentInstructions(host.runtime, host.set, "worker", undefined, sections) };
  });
  server.handle(consolePromptsSaveRpc, async ({ sessionId, projectId, setId, revision, sections }, { paseo }) => {
    const host = await hostFor(paseo, setId, sessionId, projectId);
    const result = saveTeamPrompts(host.store, revision, sections);
    if (result.revision !== revision) {
      const ids = new Set([host.set.orchestratorAgentId, ...host.store.tickets.open().map(ticket => host.runtime.worker(ticket.id)?.agentId)].filter((id): id is string => !!id));
      const results = await Promise.allSettled([...ids].map(id => paseo.agents.ref(id).reload()));
      if (results.some(result => result.status === "rejected")) throw new Error("提示词已保存，但部分智能体重载失败；请手动重载这些智能体");
    }
    return result;
  });
  server.handle(consoleSourceLabelsRpc, async ({ sessionId, projectId, setId, sourceId }, { paseo }) => {
    const { runtime } = await hostFor(paseo, setId, sessionId, projectId);
    return { labels: await runtime.github.refreshLabels(sourceId) };
  });
  server.handle(consolePolicySyncRpc, async ({ sessionId, projectId, setId, sourceId }, { paseo }) => {
    const { runtime } = await hostFor(paseo, setId, sessionId, projectId);
    const source = runtime.github.get(sourceId);
    if (!source) throw new Error("GitHub 来源未启用");
    const set = (await getSetById(setId))!;
    const member = set.members.find(member => member.workspaceId === source.member.workspaceId)!;
    const old = runtime.store.settings();
    const allowed = member.github!.allowed;
    runtime.saveManagement({ ...old, policy: { ...old.policy, sources: { ...old.policy.sources,
      [sourceId]: { ...old.policy.sources[sourceId], allowed: allowed.map(id => ({ id })), admission: old.policy.sources[sourceId]?.admission ?? {} } } } }, settingsRevision(runtime.store), "sync");
    const syncedAt = new Date().toISOString();
    runtime.store.set(`paseo:policy-sync:${sourceId}`, { syncedAt, allowed });
    return { allowed, syncedAt };
  });
  server.handle(consoleEventsRpc, async (input, { paseo }) => (await eventBusFor(paseo, input.setId)).query(input));
  server.handle(consoleOverviewRpc, async ({ sessionId, projectId, setId }, { paseo }) => {
    const [root, ...children] = await ticketHosts(paseo, setId, sessionId, projectId);
    const main = overviewView(root);
    main.sessionPaused = !!projectId && root.runtime.sessionPaused();
    for (const host of children) {
      const child = overviewView(host);
      main.problems.push(...child.problems.filter(problem => problem.kind !== "source-error")
        .map(problem => ({ ...problem, ...projectOrigin(host) })));
      main.executor.running += child.executor.running;
      main.executor.queued += child.executor.queued;
      main.person.push(...child.person);
      for (const key of Object.keys(main.flow) as (keyof typeof main.flow)[]) main.flow[key] += child.flow[key];
    }
    return main;
  });
  server.handle(consoleSearchRpc, async ({ sessionId, projectId, setId, q }, { paseo }) => {
    const results = (await ticketHosts(paseo, setId, sessionId, projectId)).map(host => {
      const rows = search(host, q);
      const source = projectOrigin(host);
      return { tickets: rows.tickets.map(row => ({ ...row, ...source })), items: rows.items.map(row => ({ ...row, ...source })),
        threads: rows.threads.map(row => ({ ...row, ...source })) };
    });
    return { tickets: results.flatMap(r => r.tickets), items: results.flatMap(r => r.items), threads: results.flatMap(r => r.threads) };
  });
  server.handle(consoleThreadsRpc, async ({ sessionId, projectId, setId, filter, offset, limit }, { paseo }) => {
    const heads = (await ticketHosts(paseo, setId, sessionId, projectId)).map(host => {
      const rows = threadList(host, filter, 0, offset + limit);
      return { total: rows.total, items: rows.items.map(row => ({ ...row, ...projectOrigin(host) })) };
    });
    const total = heads.reduce((sum, head) => sum + head.total, 0);
    const items = heads.flatMap(head => head.items).sort((a, b) => b.lastAt.localeCompare(a.lastAt)).slice(offset, offset + limit);
    return { items, total, next_offset: total > offset + limit ? offset + limit : null };
  });
  server.handle(consoleThreadRpc, async ({ sessionId, projectId, setId, key, limit, before }, { paseo }) =>
    ({ thread: threadDetail(await hostFor(paseo, setId, sessionId, projectId), key, before, limit) ?? null }));
  server.handle(consoleTicketsRpc, async ({ sessionId, projectId, setId, state, offset, limit }, { paseo }) =>
    ticketList(await ticketHosts(paseo, setId, sessionId, projectId), state, offset, limit));
  server.handle(consoleTicketRpc, async ({ sessionId, projectId, setId, id }, { paseo }) => {
    const host = await ticketHost(paseo, setId, sessionId, projectId, id);
    const ticket = host && ticketDetail(host, id);
    if (host?.runtime.isControl && ticket) {
      const runtime = host.runtime;
      const parent = host.store.tickets.get(id)!;
      const plan = host.set.attentions.find(item => item.plan?.parentTicketId === id && item.plan.sessionId === runtime.sessionId);
      if (host.store.triggers.get(parent.origin.triggerId)?.meta.teamTask) ticket.planStatus = plan
        ? "计划 v" + plan.plan!.version + " · " + ({ pending: "等待审批", allow: "已批准", deny: "已退回" })[plan.status] + (plan.decisionMessage ? " · " + plan.decisionMessage : "")
        : "等待主协调器提交项目分工";
      ticket.delegations = await (await hierarchyFor(paseo, setId, sessionId)).view(id);
    }
    return { ticket: ticket ?? null };
  });
  server.handle(consoleDeliveryRpc, async ({ setId, sessionId, projectId, ticketId }, { paseo }) => {
    const hosts = await ticketHosts(paseo, setId, sessionId, projectId);
    const owner = hosts.find(host => host.store.tickets.get(ticketId));
    if (!owner) throw new Error("工单不存在");
    const items = [];
    for (const host of hosts) {
      if (host.runtime.isControl) continue;
      const tickets = owner.runtime.isControl
        ? host.store.tickets.list().filter(row => host.store.triggers.get(row.origin.triggerId)?.meta.parentTicketId === ticketId)
        : host === owner ? [owner.store.tickets.get(ticketId)!] : [];
      for (const ticket of tickets) items.push(await inspectDelivery(host, ticket));
    }
    return { items };
  });
  server.handle(acceptDeliveryRpc, async (input, { paseo }) => {
    const host = await ticketHost(paseo, input.setId, input.sessionId, input.projectId, input.ticketId);
    if (!host || host.runtime.isControl) throw new Error("请验收具体项目的工单");
    return acceptDelivery(host, input);
  });
  server.handle(retryDelegationRpc, async ({ setId, sessionId, projectId, ticketId, triggerId, note }, { paseo }) => {
    if (projectId) throw new Error("请在主协调器视图重新评估委派");
    return (await hierarchyFor(paseo, setId, sessionId)).retry(ticketId, triggerId, note);
  });
  server.handle(consoleDecisionsRpc, async ({ sessionId, projectId, setId, kinds, window24h, offset, limit }, { paseo }) => {
    const since = window24h ? new Date(Date.now() - 86_400_000).toISOString() : "";
    const rows = (await ticketHosts(paseo, setId, sessionId, projectId)).flatMap(host =>
      decisionList(host, kinds, 0, offset + limit + 1, since).items.map(row => ({ ...row, ...projectOrigin(host) })));
    const { items, next_offset } = page(rows.sort((a, b) => b.at.localeCompare(a.at)), offset, limit);
    return { items, next_offset };
  });
  server.handle(consoleSourcesRpc, async ({ sessionId, projectId, setId }, { paseo }) => {
    const host = await hostFor(paseo, setId, sessionId, projectId);
    return { items: sourcesStatus(host), settings: settingsSummary(host) };
  });
  server.handle(consoleSettingsRpc, async ({ sessionId, projectId, setId }, { paseo }) =>
    settingsSummary(await hostFor(paseo, setId, sessionId, projectId)));

  server.handle(consoleTicketRetryRpc, async ({ sessionId, projectId, setId, ticketId }, { paseo }) => {
    const host = await ticketHost(paseo, setId, sessionId, projectId, ticketId);
    if (!host) throw new Error("工单不存在");
    const { runtime } = host;
    runtime.engine.retryTicket(ticketId);
    runtime.passes.request();
    return { ok: true };
  });
  server.handle(consoleTicketStopRpc, async ({ sessionId, projectId, setId, ticketId }, { paseo }) => {
    const host = await ticketHost(paseo, setId, sessionId, projectId, ticketId);
    if (!host) throw new Error("工单不存在");
    const { runtime } = host;
    runtime.stop(ticketId);
    return { ok: true };
  });
  server.handle(consoleTriggerRequeueRpc, async ({ sessionId, projectId, setId, triggerId }, { paseo }) => {
    const { runtime } = await hostFor(paseo, setId, sessionId, projectId);
    if (runtime.store.get("paseo:replaced:" + triggerId)) throw new Error("此委派已被新的评估替代");
    return { queued: runtime.engine.reevaluate(triggerId) };
  });
  server.handle(consoleDecisionDismissRpc, async ({ sessionId, projectId, setId, decisionId }, { paseo }) => {
    const { runtime } = await hostFor(paseo, setId, sessionId, projectId);
    runtime.engine.dismiss(decisionId);
    return { ok: true };
  });
  server.handle(consoleThreadUnsubscribeRpc, async ({ sessionId, projectId, setId, key }, { paseo }) => {
    const { runtime } = await hostFor(paseo, setId, sessionId, projectId);
    return { removed: runtime.engine.unsubscribe(key) };
  });
  server.handle(consoleExecutorPauseRpc, async ({ sessionId, projectId, setId, paused }, { paseo }) => {
    const runtime = await runtimeFor(paseo, setId, undefined, sessionId, projectId);
    runtime.pause(paused);
    if (!projectId) for (const peer of await scopedRuntimes(paseo, setId, sessionId)) peer.passes.request();
    return { ok: true };
  });
  server.handle(stopSessionRpc, async ({ setId, sessionId, projectId, ticketIds }, { paseo }) => {
    const hosts = await ticketHosts(paseo, setId, sessionId, projectId);
    const pending = hosts.flatMap(({ runtime, store }) => store.tickets.open().map(ticket => ({ runtime, id: ticket.id })));
    const ids = new Set(ticketIds);
    if (pending.length !== ids.size || pending.some(row => !ids.has(row.id))) throw new Error("工单范围已变更，请刷新后重新确认");
    for (const { runtime, id } of pending) if (!runtime.store.tickets.get(id)?.ended) runtime.stop(id);
    await Promise.all(hosts.map(host => host.runtime.idle()));
    return { stopped: pending.length };
  });
  server.handle(projectReadinessRpc, ({ path }) => projectReadiness(path));
  server.handle(consoleDispatchRpc, async (input, { paseo }) => {
    const { sessionId, projectId, setId, target, requestId, text } = input;
    const { runtime } = await hostFor(paseo, setId, sessionId, projectId);
    if (projectId) throw new Error("请在主协调器视图创建总任务，再委派项目工作");
    if (target?.kind === "team" && !runtime.isControl) throw new Error("当前会话不支持自动拆分");
    const workspaceId = target ? (target.kind === "project" ? target.workspaceId : undefined) : input.workspaceId;
    if (workspaceId) {
      await runtime.checkProject(workspaceId);
      if (runtime.isControl && runtime.routingProjects().projects.some(p => p.workspaceId === workspaceId && p.coordinatorAgentId)) {
        const project = await runtimeFor(paseo, setId, undefined, sessionId, workspaceId);
        if (project.paused()) throw new Error("目标项目已暂停，请先恢复调度");
      }
    }
    return runtime.dispatch(workspaceId, text, requestId, requestId, undefined, { delegateToProject: !!workspaceId });
  });
  registerBlackboardRpcs(server);
}

export function registerBlackboardRpcs(server: PluginServerContext) {
  server.handle(blackboardListRpc, async ({ setId, sessionId, fromSeq, toSeq, workspaceId, limit }, { paseo }) => {
    const store = await blackboardFor(paseo, setId);
    const sid = sessionId || "default";
    return store.list({ setId, sessionId: sid, fromSeq, toSeq, workspaceId, limit });
  });

  server.handle(blackboardPostRpc, async (input, { paseo }) => {
    const store = await blackboardFor(paseo, input.setId);
    const sid = input.sessionId || "default";
    const post = store.post({
      setId: input.setId,
      sessionId: sid,
      author: input.author,
      authorRole: input.authorRole,
      workspaceId: input.workspaceId,
      type: input.type,
      title: input.title,
      body: input.body,
      mentions: input.mentions,
      replyTo: input.replyTo,
    });
    await notifyMentions(paseo, post);
    const bus = await eventBusFor(paseo, input.setId);
    bus.emit({
      eventType: "blackboard.posted",
      sessionId: sid,
      projectId: input.workspaceId,
      source: input.workspaceId || "hub",
      target: "blackboard",
      flowKind: "data",
      status: post.type === "blocker" || post.type === "issue" ? "warning" : "ok",
      summary: `团队黑板 · ${post.author} 发了帖子 #${post.seq}${post.title ? `：${post.title}` : ""}`,
      payload: { seq: post.seq, type: post.type, mentions: post.mentions },
    });
    return post;
  });
}
