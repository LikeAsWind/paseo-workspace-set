import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { randomUUID } from "node:crypto";
import { registerOrchestrationHooks } from "./server/hooks";
import { mutatePluginState, readPluginState } from "./server/store";
import {
  bindOrchestratorRpc,
  deleteSetInfoRpc,
  deleteSetRpc,
  listStateRpc,
  pauseSetWorkersRpc,
  projectDirectoryRpc,
  cloneProjectDirectory,
  createProjectDirectoryRpc,
  searchProjectRepositoriesRpc,
  suggestProjectDirectoriesRpc,
  resolveAttentionRpc,
  saveSetRpc,
  setActiveSetRpc,
  syncSetContractsRpc,
  createSessionRpc,
  setListenerSessionRpc,
  toggleWireRpc,
  upsertContractRpc,
} from "./shared/rpc";
import { currentState, runtimeFor, closeRuntimes, scopedRuntimes, collectionDeleteInfo, deleteCollection } from "./server/paseo/manager";
import { registerGithubRpc } from "./server/paseo/github-rpc";
import { registerConsoleRpc } from "./server/paseo/console-rpc";
import { createCoordinator } from "./server/paseo/coordinator";
import { bindProjectPaths, readProjectDirectory, suggestProjectDirectories } from "./server/paseo/project-paths";
import { prepareProjectDirectory, searchProjectRepositories } from "./server/paseo/project-import";
import { selectedSession, sessionsOf, sessionView } from "./shared/sessions";

async function attachCoordinator(paseo: PluginHandlerContext["paseo"], setId: string, agentId: string, workspaceId: string, sessionId?: string): Promise<void> {
  const ref = paseo.agents.ref(agentId);
  const snapshot = await ref.refresh();
  if (!snapshot || snapshot.agent.workspaceId !== workspaceId) throw new Error("协调者不属于指定工作区");
  if (snapshot.agent.metadata?.["workspace-set/role"] === "worker") throw new Error("执行任务的 Worker 不能绑定为协调者，请选择其他会话");
  const state = await readPluginState();
  if (state.sets.some(set => sessionsOf(set).some(session =>
    ((session.agentId || session.id) === agentId && (set.id !== setId || (!!sessionId && session.id !== sessionId))) || Object.values(session.projects).includes(agentId)))) throw new Error("该会话已绑定为其他集合或会话的协调者");
  await ref.setMetadata({ "workspace-set/role": "orchestrator", "workspace-set.setId": setId });
}

export default function contribute(server: PluginServerContext) {
  const unbindHooks = registerOrchestrationHooks(server);
  registerGithubRpc(server);
  registerConsoleRpc(server);
  // Host metadata and collection persistence must agree even when two clients bind at once.
  let coordinatorWork = Promise.resolve();
  const serializeCoordinator = <T>(work: () => Promise<T>): Promise<T> => {
    const result = coordinatorWork.then(work);
    coordinatorWork = result.then(() => {}, () => {});
    return result;
  };

  server.handle(deleteSetInfoRpc, ({ setId }, { paseo }) => collectionDeleteInfo(paseo, setId));
  server.handle(deleteSetRpc, ({ setId, archiveCoordinator }, { paseo }) => serializeCoordinator(() => deleteCollection(paseo, setId, archiveCoordinator)));

  server.handle(listStateRpc, async (input, { paseo }) => currentState(paseo, input));
  server.handle(projectDirectoryRpc, ({ path, browse }) => readProjectDirectory(path, browse));
  server.handle(suggestProjectDirectoriesRpc, ({ query }) => suggestProjectDirectories(query));
  server.handle(searchProjectRepositoriesRpc, ({ query }) => searchProjectRepositories(query));
  server.handle(createProjectDirectoryRpc, input => prepareProjectDirectory({ mode: "create", ...input }));
  server.handle(cloneProjectDirectory, async (input, { push, signal }) => {
    await push(await prepareProjectDirectory({ mode: "clone", ...input }, signal));
  });

  server.handle(saveSetRpc, async ({ id, name, coordinationWorkspaceName, orchestratorWorkspaceId: requestedWorkspaceId, orchestratorAgentId, backgroundWorkers, maxConcurrentWorkers, members: inputMembers }, { paseo }) => serializeCoordinator(async () => {
    const previous = id ? (await readPluginState()).sets.find(set => set.id === id) : undefined;
    if (id && !previous) throw new Error("集合不存在");
    if (previous?.deletion) throw new Error("集合正在删除，请重试删除");
    const members = await bindProjectPaths(inputMembers, previous?.members);
    let coordinator = orchestratorAgentId?.trim() || previous?.orchestratorAgentId || null;
    let orchestratorWorkspaceId = requestedWorkspaceId || previous?.orchestratorWorkspaceId;
    const setId = previous?.id ?? `set-${randomUUID()}`;
    if (coordinator && !orchestratorWorkspaceId) throw new Error("请选择协调者工作区");
    orchestratorWorkspaceId ||= "";
    const bindingChanged = !!coordinator && (!previous || coordinator !== previous.orchestratorAgentId || orchestratorWorkspaceId !== previous.orchestratorWorkspaceId);
    if (bindingChanged) await attachCoordinator(paseo, setId, coordinator!, orchestratorWorkspaceId);
    const updated = await mutatePluginState((state) => {
      const existing = id ? state.sets.find((s) => s.id === id) : undefined;
      if (existing) {
        existing.sessions = sessionsOf(existing);
        for (const session of existing.sessions) {
          for (const previous of existing.members) {
            if (!session.workspaceIds.includes(previous.workspaceId) || members.some(m => m.workspaceId === previous.workspaceId)) continue;
            session.archivedMembers ??= [];
            if (!session.archivedMembers.some(m => m.workspaceId === previous.workspaceId)) session.archivedMembers.push(previous);
          }
        }
        existing.name = name;
        if (!existing.coordinationWorkspaceId && coordinationWorkspaceName !== undefined) {
          existing.coordinationWorkspaceName = coordinationWorkspaceName || undefined;
        }
        existing.orchestratorWorkspaceId = orchestratorWorkspaceId;
        existing.orchestratorAgentId = coordinator;
        existing.backgroundWorkers = backgroundWorkers;
        if (maxConcurrentWorkers !== undefined) existing.maxConcurrentWorkers = maxConcurrentWorkers;
        existing.members = members.map((m) => {
          const prev = existing.members.find((x) => x.workspaceId === m.workspaceId);
          return prev
            ? { ...prev, role: m.role, alias: m.alias, cwd: m.cwd, branch: m.branch, intentRule: m.intentRule || prev.intentRule, workerRule: m.workerRule !== undefined ? m.workerRule : prev.workerRule }
            : {
                workspaceId: m.workspaceId,
                alias: m.alias,
                cwd: m.cwd,
                branch: m.branch,
                role: m.role,
                intentRule: m.intentRule?.trim() || m.alias,
                workerRule: m.workerRule ?? "",
                wireEnabled: true,
                manuallyStopped: false,
                workerAgentId: null,
                status: "idle",
                flowDirection: "idle",
                lastReport: "等待 Super-agent 派发任务",
              };
        });
        state.activeSetId = existing.id;
        return existing;
      }

      const created = {
        id: setId,
        name,
        coordinationWorkspaceName: coordinationWorkspaceName || undefined,
        orchestratorWorkspaceId,
        orchestratorAgentId: coordinator,
        ...(!coordinator ? { sessions: [], defaultSessionId: null, listenerSessionId: null } : {}),
        backgroundWorkers,
        maxConcurrentWorkers: maxConcurrentWorkers ?? 4,
        members: members.map((m) => ({
          workspaceId: m.workspaceId,
          alias: m.alias,
          cwd: m.cwd,
          branch: m.branch,
          role: m.role,
          intentRule: m.intentRule?.trim() || m.alias,
          workerRule: m.workerRule ?? "",
          wireEnabled: true,
          manuallyStopped: false,
          workerAgentId: null,
          status: "idle" as const,
          flowDirection: "idle" as const,
          lastReport: "等待 Super-agent 派发任务",
        })),
        contracts: [],
        attentions: [],
      };
      state.sets.unshift(created);
      state.activeSetId = created.id;
      return created;
    });
    if (!sessionsOf(updated).length) return updated;
    try {
      const runtime = await runtimeFor(paseo, updated.id, "panel");
      if (bindingChanged) await paseo.agents.ref(coordinator!).reload();
      await runtime.idle();
      return runtime.project(updated);
    } catch (error) {
      return { ...updated, warning: "集合已保存，协调者暂未完成加载，请在其会话中重新加载：" + String(error) };
    }
  }));

  server.handle(createSessionRpc, async ({ setId, name }, { paseo }) => serializeCoordinator(async () => {
    const set = (await readPluginState()).sets.find(set => set.id === setId);
    if (!set || set.deletion) throw new Error("集合不存在或正在删除");
    const created = await createCoordinator(paseo, setId, set.name, { workspaceId: set.coordinationWorkspaceId,
      workspaceName: set.coordinationWorkspaceName, title: `${set.name} · ${name}` });
    await mutatePluginState(state => {
      const current = state.sets.find(item => item.id === setId)!;
      current.sessions = sessionsOf(current);
      current.sessions.push({ id: created.agentId, agentId: created.agentId, workspaceId: created.workspaceId, name, createdAt: new Date().toISOString(),
        mode: current.members.length > 1 ? "collection" : "single", workspaceIds: current.members.map(member => member.workspaceId), projects: {} });
      current.coordinationWorkspaceId = created.workspaceId;
      if (!current.defaultSessionId && !current.orchestratorAgentId) {
        current.defaultSessionId = created.agentId; current.orchestratorAgentId = created.agentId; current.orchestratorWorkspaceId = created.workspaceId;
      }
      state.activeSetId = setId;
    });
    let warning: string | undefined;
    try { await runtimeFor(paseo, setId, undefined, created.agentId); await paseo.agents.ref(created.agentId).reload(); }
    catch (error) { warning = "会话已保存，协调者加载失败，请在会话中重新加载：" + String(error); }
    const updated = (await readPluginState()).sets.find(item => item.id === setId)!;
    return { ...sessionView(updated, created.agentId), ...(warning ? { warning } : {}) };
  }));
  server.handle(setListenerSessionRpc, async ({ setId, sessionId }, { paseo }) => {
    const updated = await mutatePluginState(state => {
      const set = state.sets.find(item => item.id === setId);
      if (!set || set.deletion || (sessionId && !selectedSession(set, sessionId))) throw new Error("协调会话不属于当前集合");
      set.listenerSessionId = sessionId;
      return set;
    });
    await runtimeFor(paseo, setId);
    return sessionView(updated, sessionId || undefined);
  });

  server.handle(setActiveSetRpc, async ({ setId }) => {
    return mutatePluginState((state) => {
      state.activeSetId = setId;
      return state;
    });
  });

  server.handle(toggleWireRpc, async ({ setId, sessionId, projectId, workspaceId, enabled }, { paseo }) => {
    const updated = await mutatePluginState(state => {
      const set = state.sets.find(item => item.id === setId);
      if (!set || set.deletion) throw new Error("团队不存在或正在删除");
      set.sessions = sessionsOf(set);
      const session = selectedSession(set, sessionId);
      if (!session || (projectId && projectId !== workspaceId) || !session.workspaceIds.includes(workspaceId)
        || session.archivedMembers?.some(member => member.workspaceId === workspaceId)) throw new Error("项目不属于本会话或已移出团队");
      const member = set.members.find(m => m.workspaceId === workspaceId);
      if (!member) throw new Error("项目已移出团队");
      // Split old team-wide disconnects into individual session preferences once.
      if (!member.wireEnabled || member.manuallyStopped) {
        for (const peer of set.sessions) if (peer.workspaceIds.includes(workspaceId)) {
          peer.disabledWorkspaceIds = [...new Set([...(peer.disabledWorkspaceIds ?? []), workspaceId])];
        }
        member.wireEnabled = true;
        member.manuallyStopped = false;
      }
      const disabled = new Set(session.disabledWorkspaceIds);
      if (enabled) disabled.delete(workspaceId);
      else disabled.add(workspaceId);
      session.disabledWorkspaceIds = [...disabled];
      return sessionView(set, session.id, projectId);
    });
    const runtime = await runtimeFor(paseo, setId, undefined, updated.selectedSessionId, projectId);
    runtime.events?.emit({
      eventType: "wire.toggled", sessionId: updated.selectedSessionId, projectId: workspaceId,
      source: updated.orchestratorAgentId || setId, target: workspaceId, flowKind: "control",
      status: enabled ? "ok" : "warning",
      summary: (enabled ? "恢复接收新任务 · " : "暂停接收新任务 · ") + updated.members.find(m => m.workspaceId === workspaceId)?.alias,
      payload: { workspaceId, enabled },
    });
    return runtime.project(updated);
  });

  server.handle(upsertContractRpc, async ({ setId, key, body, updatedBy }) => {
    return mutatePluginState((state) => {
      const set = state.sets.find((s) => s.id === setId);
      if (!set || set.deletion) throw new Error(`Set ${setId} not found or deleting`);
      const now = new Date().toISOString();
      const existing = set.contracts.find((c) => c.key === key);
      if (existing) {
        existing.body = body;
        existing.updatedBy = updatedBy;
        existing.updatedAt = now;
      } else {
        set.contracts.unshift({ id: `c-${Date.now()}`, key, body, updatedBy, updatedAt: now });
      }
      return set;
    });
  });

  server.handle(resolveAttentionRpc, ({ setId, sessionId, projectId, attentionId, decision, message }, { paseo }) => serializeCoordinator(async () => {
    const state = await readPluginState(), set = state.sets.find(item => item.id === setId);
    const attention = set?.attentions.find(item => item.id === attentionId);
    const runtimes = await scopedRuntimes(paseo, setId, sessionId);
    if (!attention || attention.status !== "pending" || !runtimes.some(runtime =>
      (!projectId || runtime.projectId === projectId) && (runtime.coordinatorAgentId === attention.agentId
        || runtime.store.tickets.list().some(ticket => runtime.worker(ticket.id)?.agentId === attention.agentId)))) {
      throw new Error("审批项不存在、已处理或不属于当前会话");
    }
    if (attention.inConversationOnly) throw new Error("请在原对话中选择此请求的处理选项");
    const agent = paseo.agents.ref(attention.agentId);
    if (attention.plan) {
      const plan = attention.plan;
      const root = runtimes.find(r => r.isControl && r.sessionId === plan.sessionId);
      const parent = root?.store.tickets.get(plan.parentTicketId);
      if (!root || !parent || parent.ended) throw new Error("总任务已结束或不属于当前会话");
      const updated = await mutatePluginState(current => {
        const team = current.sets.find(item => item.id === setId)!;
        const row = team.attentions.find(item => item.id === attentionId);
        if (!row || row.status !== "pending") throw new Error("计划已更新，请刷新后确认");
        row.status = decision;
        row.decisionMessage = message;
        return team;
      });
      root.effects.enqueue("notice", attentionId, { value: { kind: "brief_decision", attentionId, decision, message,
        parent_ticket_id: plan.parentTicketId, version: plan.version, projects: plan.projects }, summary: attention.title });
      return updated;
    }
    if (attention.source === "brief") {
      await agent.send(JSON.stringify({ kind: "brief_decision", attentionId, title: attention.title, decision, message }),
        { messageId: attentionId, activeTurnBehavior: "queue" });
    } else {
      await agent.respondToPermission({ requestId: attention.requestId,
        response: decision === "allow" ? { behavior: "allow" } : { behavior: "deny", message: message || "人工拒绝" } });
    }
    return mutatePluginState(current => {
      const updated = current.sets.find(item => item.id === setId)!;
      updated.attentions.find(item => item.id === attentionId)!.status = decision;
      return updated;
    });
  }));

  server.handle(bindOrchestratorRpc, async ({ setId, sessionId, agentId, workspaceId }, { paseo }) => serializeCoordinator(async () => {
    const currentSet = (await readPluginState()).sets.find(set => set.id === setId);
    if (!currentSet || currentSet.deletion) throw new Error("集合不存在或正在删除");
    sessionId ||= selectedSession(currentSet)?.id;
    if (!sessionId) throw new Error("请先创建协调会话，再更换主协调器");
    if (!selectedSession(currentSet, sessionId)) throw new Error("协调会话不属于当前集合");
    await attachCoordinator(paseo, setId, agentId, workspaceId, sessionId);

    const updated = await mutatePluginState((state) => {
      const set = state.sets.find((s) => s.id === setId);
      if (!set || set.deletion) throw new Error(`Set ${setId} not found or deleting`);
      set.sessions = sessionsOf(set);
      const session = selectedSession(set, sessionId);
      if (!session) throw new Error("协调会话不存在");
      for (const item of set.attentions) {
        if (item.source === "brief" && item.agentId === (session.agentId || session.id) && item.status === "pending") item.agentId = agentId;
      }
      session.agentId = agentId; session.workspaceId = workspaceId;
      if ((set.defaultSessionId || set.orchestratorAgentId) === sessionId) { set.defaultSessionId = sessionId; set.orchestratorAgentId = agentId; set.orchestratorWorkspaceId = workspaceId; }
      return set;
    });
    await paseo.agents.ref(agentId).setMetadata({ "workspace-set.sessionId": sessionId });
    const runtime = await runtimeFor(paseo, updated.id, undefined, sessionId);
    await paseo.agents.ref(agentId).reload();
    await runtime.idle();
    return runtime.project(updated);
  }));

  server.handle(pauseSetWorkersRpc, async ({ setId, sessionId }, { paseo }) => {
    const runtimes = await scopedRuntimes(paseo, setId, sessionId);
    const runtime = runtimes[0];
    runtime.pause(true);
    for (const peer of runtimes) peer.passes.request();
    await Promise.all(runtimes.map(runtime => runtime.idle()));
    return runtime.project(sessionView((await readPluginState()).sets.find(set => set.id === setId)!, sessionId));

  });

  server.handle(syncSetContractsRpc, async ({ setId, sessionId, projectId }, { paseo }) => {
    const state = await readPluginState();
    const set = state.sets.find((s) => s.id === setId);
    if (!set) throw new Error(`Set ${setId} not found`);
    const runtimes = await scopedRuntimes(paseo, setId, sessionId);
    const summary = set.contracts.map(contract => contract.key + ":\n" + contract.body).join("\n");
    const workers = new Set<string>();
    let queuedTickets = 0;
    for (const runtime of runtimes) {
      if (runtime.isControl || (projectId && runtime.projectId !== projectId)) continue;
      for (const ticket of runtime.store.tickets.open()) {
        const workspaceId = runtime.store.triggers.get(ticket.origin.triggerId)?.meta.workspaceId;
        if (typeof workspaceId !== "string" || !runtime.allowedWorkspace(workspaceId)) continue;
        runtime.engine.note(ticket.id, "共享契约：\n" + (summary || "暂无共享契约"));
        workers.add(workspaceId);
        queuedTickets++;
      }
      runtime.passes.request();
    }
    for (const workspaceId of workers) {
      runtimes[0]?.events?.emit({
        eventType: "contracts.synced", sessionId: runtimes[0].sessionId, projectId: workspaceId,
        source: "contracts", target: workspaceId, flowKind: "data", status: "ok",
        summary: `已向 ${set.members.find(member => member.workspaceId === workspaceId)?.alias ?? workspaceId} 的未结束工单广播契约`,
      });
    }
    return { notifiedWorkers: workers.size, queuedTickets };
  });

  return async () => {
    unbindHooks();
    await closeRuntimes();
  };
}
