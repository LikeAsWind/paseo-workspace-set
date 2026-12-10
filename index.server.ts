import type { PluginServerContext } from "@getpaseo/plugin/server";
import { registerOrchestrationHooks } from "./server/hooks";
import { mutatePluginState, readPluginState } from "./server/store";
import {
  bindOrchestratorRpc,
  listStateRpc,
  pauseSetWorkersRpc,
  resolveAttentionRpc,
  saveSetRpc,
  setActiveSetRpc,
  syncSetContractsRpc,
  toggleWireRpc,
  upsertContractRpc,
} from "./shared/rpc";
import { currentState, runtimeFor, closeRuntimes } from "./server/paseo/manager";
import { registerGithubRpc } from "./server/paseo/github-rpc";
import { ROLE_DEFAULT_RULES } from "./shared/schema";

export default function contribute(server: PluginServerContext) {
  const unbindHooks = registerOrchestrationHooks(server);
  registerGithubRpc(server);

  server.handle(listStateRpc, async (_input, { paseo }) => currentState(paseo));

  server.handle(saveSetRpc, async ({ id, name, orchestratorWorkspaceId, backgroundWorkers, members }, { paseo }) => {
    const updated = await mutatePluginState((state) => {
      const existing = id ? state.sets.find((s) => s.id === id) : undefined;
      if (existing) {
        existing.name = name;
        existing.orchestratorWorkspaceId = orchestratorWorkspaceId;
        existing.backgroundWorkers = backgroundWorkers;
        existing.members = members.map((m) => {
          const prev = existing.members.find((x) => x.workspaceId === m.workspaceId);
          return prev
            ? { ...prev, role: m.role, alias: m.alias, cwd: m.cwd, branch: m.branch, intentRule: m.intentRule || prev.intentRule }
            : {
                workspaceId: m.workspaceId,
                alias: m.alias,
                cwd: m.cwd,
                branch: m.branch,
                role: m.role,
                intentRule: m.intentRule || ROLE_DEFAULT_RULES[m.role],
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
        id: `set-${Date.now()}`,
        name,
        orchestratorWorkspaceId,
        orchestratorAgentId: null,
        backgroundWorkers,
        maxConcurrentWorkers: 4,
        members: members.map((m) => ({
          workspaceId: m.workspaceId,
          alias: m.alias,
          cwd: m.cwd,
          branch: m.branch,
          role: m.role,
          intentRule: m.intentRule || ROLE_DEFAULT_RULES[m.role],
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
    const runtime = await runtimeFor(paseo, updated.id);
    await runtime.idle();
    return runtime.project(updated);
  });

  server.handle(setActiveSetRpc, async ({ setId }) => {
    return mutatePluginState((state) => {
      state.activeSetId = setId;
      return state;
    });
  });

  server.handle(toggleWireRpc, async ({ setId, workspaceId, enabled }, { paseo }) => {
    const runtime = await runtimeFor(paseo, setId);
    if (!enabled) for (const ticket of runtime.store.tickets.open()) {
      if (runtime.store.triggers.get(ticket.origin.triggerId)?.meta.workspaceId === workspaceId) runtime.stop(ticket.id);
    }
    const updated = await mutatePluginState((state) => {
      const set = state.sets.find((s) => s.id === setId);
      if (!set) throw new Error(`Set ${setId} not found`);
      const member = set.members.find((m) => m.workspaceId === workspaceId);
      if (member) {
        member.wireEnabled = enabled;
        member.manuallyStopped = !enabled;
        member.flowDirection = enabled ? "outbound" : "idle";
        if (!enabled) member.status = "idle";
      }
      return set;
    });
    runtime.update(updated);
    if (enabled) runtime.pause(false);
    await runtime.idle();
    return runtime.project(updated);
  });

  server.handle(upsertContractRpc, async ({ setId, key, body, updatedBy }) => {
    return mutatePluginState((state) => {
      const set = state.sets.find((s) => s.id === setId);
      if (!set) throw new Error(`Set ${setId} not found`);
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

  server.handle(resolveAttentionRpc, async ({ setId, attentionId, decision, message }, { paseo }) => {
    const state = await readPluginState(), set = state.sets.find(item => item.id === setId);
    const attention = set?.attentions.find(item => item.id === attentionId);
    if (!attention || attention.status !== "pending") throw new Error("审批项不存在或已处理");
    await paseo.agents.ref(attention.agentId).respondToPermission({ requestId: attention.requestId,
      response: decision === "allow" ? { behavior: "allow" } : { behavior: "deny", message: message || "人工拒绝" } });
    return mutatePluginState(current => {
      const updated = current.sets.find(item => item.id === setId)!;
      updated.attentions.find(item => item.id === attentionId)!.status = decision;
      return updated;
    });
  });

  server.handle(bindOrchestratorRpc, async ({ setId, agentId, workspaceId }, { paseo }) => {
    const snapshot = await paseo.agents.ref(agentId).refresh();
    if (!snapshot || snapshot.agent.workspaceId !== workspaceId) throw new Error("协调者不属于指定工作区");
    await paseo.agents
      .ref(agentId)
      .setMetadata({ "workspace-set/role": "orchestrator", "workspace-set.setId": setId });

    const updated = await mutatePluginState((state) => {
      const set = state.sets.find((s) => s.id === setId);
      if (!set) throw new Error(`Set ${setId} not found`);
      set.orchestratorAgentId = agentId;
      set.orchestratorWorkspaceId = workspaceId;
      return set;
    });
    const runtime = await runtimeFor(paseo, updated.id);
    await paseo.agents.ref(agentId).reload();
    await runtime.idle();
    return runtime.project(updated);
  });

  server.handle(pauseSetWorkersRpc, async ({ setId }, { paseo }) => {
    const runtime = await runtimeFor(paseo, setId);
    runtime.pause(true);
    for (const ticket of runtime.store.tickets.open()) runtime.stop(ticket.id);
    const set = await mutatePluginState(state => {
      const set = state.sets.find(item => item.id === setId)!;
      for (const member of set.members) member.manuallyStopped = true;
      return set;
    });
    runtime.update(set);
    await runtime.idle();
    return runtime.project(set);
  });

  server.handle(syncSetContractsRpc, async ({ setId }, { paseo }) => {
    const state = await readPluginState();
    const set = state.sets.find((s) => s.id === setId);
    if (!set) throw new Error(`Set ${setId} not found`);
    const runtime = await runtimeFor(paseo, setId);
    const summary = set.contracts.map(contract => contract.key + ":\n" + contract.body).join("\n");
    const workers = new Set<string>();
    for (const ticket of runtime.store.tickets.open()) {
      const workspaceId = runtime.store.triggers.get(ticket.origin.triggerId)?.meta.workspaceId;
      if (!set.members.some(member => member.workspaceId === workspaceId && member.wireEnabled && !member.manuallyStopped)) continue;
      runtime.engine.note(ticket.id, "共享契约：\n" + (summary || "暂无共享契约"));
      workers.add(String(workspaceId));
    }
    runtime.passes.request();
    const notified = workers.size;
    return { notifiedWorkers: notified };
  });

  return async () => {
    unbindHooks();
    await closeRuntimes();
  };
}
