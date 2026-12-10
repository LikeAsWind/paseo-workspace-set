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
import { ROLE_DEFAULT_RULES } from "./shared/schema";

export default function contribute(server: PluginServerContext) {
  const unbindHooks = registerOrchestrationHooks(server);

  server.handle(listStateRpc, async () => readPluginState());

  server.handle(saveSetRpc, async ({ id, name, orchestratorWorkspaceId, backgroundWorkers, members }) => {
    return mutatePluginState((state) => {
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
  });

  server.handle(setActiveSetRpc, async ({ setId }) => {
    return mutatePluginState((state) => {
      state.activeSetId = setId;
      return state;
    });
  });

  server.handle(toggleWireRpc, async ({ setId, workspaceId, enabled }) => {
    return mutatePluginState((state) => {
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
    const updated = await mutatePluginState((state) => {
      const set = state.sets.find((s) => s.id === setId);
      if (!set) throw new Error(`Set ${setId} not found`);
      const att = set.attentions.find((a) => a.id === attentionId);
      if (!att) throw new Error(`Attention ${attentionId} not found`);
      att.status = decision;
      const member = set.members.find((m) => m.workspaceId === att.workspaceId);
      if (member) {
        member.status = decision === "allow" ? "working" : "idle";
        member.flowDirection = decision === "allow" ? "outbound" : "idle";
      }
      return { set, att };
    });

    await paseo.agents.ref(updated.att.agentId).respondToPermission({
      requestId: updated.att.requestId,
      response:
        decision === "allow"
          ? { behavior: "allow" }
          : { behavior: "deny", message: message || "人工在 Workspace Set 面板拒绝了该操作。" },
    });

    return updated.set;
  });

  server.handle(bindOrchestratorRpc, async ({ setId, agentId, workspaceId }, { paseo }) => {
    await paseo.agents
      .ref(agentId)
      .setMetadata({ "workspace-set/role": "orchestrator", "workspace-set.setId": setId });

    return mutatePluginState((state) => {
      const set = state.sets.find((s) => s.id === setId);
      if (!set) throw new Error(`Set ${setId} not found`);
      set.orchestratorAgentId = agentId;
      set.orchestratorWorkspaceId = workspaceId;
      return set;
    });
  });

  server.handle(pauseSetWorkersRpc, async ({ setId }) => {
    return mutatePluginState((state) => {
      const set = state.sets.find((s) => s.id === setId);
      if (!set) throw new Error(`Set ${setId} not found`);
      for (const m of set.members) {
        m.manuallyStopped = true;
        m.status = "idle";
        m.flowDirection = "idle";
      }
      return set;
    });
  });

  server.handle(syncSetContractsRpc, async ({ setId }, { paseo }) => {
    const state = await readPluginState();
    const set = state.sets.find((s) => s.id === setId);
    if (!set) throw new Error(`Set ${setId} not found`);
    let notified = 0;
    const summary = set.contracts.map((c) => `- ${c.key}:\n${c.body}`).join("\n");
    for (const m of set.members) {
      if (m.wireEnabled && m.workerAgentId && !m.manuallyStopped) {
        await paseo.agents
          .ref(m.workerAgentId)
          .send(`[共享契约广播]\n${summary || "当前暂无新增契约"}`);
        notified += 1;
      }
    }
    return { notifiedWorkers: notified };
  });

  return () => {
    unbindHooks();
  };
}
