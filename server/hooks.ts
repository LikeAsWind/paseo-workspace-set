import type { PluginServerContext } from "@getpaseo/plugin/server";
import { isSafeReadOnlyCommand, latestOutputText, shellCommand } from "./inspect";
import { createOrchestratorTools } from "./router-tools";
import { getSetById, mutatePluginState } from "./store";

export function registerOrchestrationHooks(server: PluginServerContext) {
  // 1. Inject Workspace Set context & cross-workspace tools ONLY for the designated Orchestrator
  const offOpen = server.addHook("agent.open.before", async ({ request }) => {
    const setId = request.metadata?.["workspace-set.setId"];
    const role = request.metadata?.["workspace-set/role"];
    if (typeof setId !== "string" || role !== "orchestrator") {
      return;
    }

    const set = await getSetById(setId);
    if (!set) return;

    const manifest = set.members
      .map(
        (m) =>
          `- [${m.role}] ${m.alias} (workspaceId: ${m.workspaceId}, cwd: ${m.cwd}, wire: ${
            m.wireEnabled ? "ON" : "OFF"
          }, rule: ${m.intentRule})`
      )
      .join("\n");

    const contractsText =
      set.contracts.length > 0
        ? set.contracts.map((c) => `### ${c.key}\n${c.body}`).join("\n\n")
        : "暂无共享契约";

    const appendix = [
      `你当前担任 Workspace Set「${set.name}」的 Super-agent 协调者（Orchestrator）。`,
      `你只负责拆解目标、维护共享契约，并通过 dispatch_to_workspace 调度以下受控工作区（严禁越界触达集合外目录）：\n${manifest}`,
      `当前已同步的跨端共享契约：\n${contractsText}`,
      `工作准则：派发后等待系统通过 agent.turn.after 自动回传各端结果，不要轮询；若某端报告阻塞，请汇总并提示用户处理。`,
    ].join("\n\n");

    return {
      ...request,
      appendSystemPrompt: [...(request.appendSystemPrompt ?? []), appendix],
      tools: [...request.tools, ...createOrchestratorTools(setId)],
    };
  });

  // 2. Automatically sync Worker turn results back to the Orchestrator
  const offTurnAfter = server.addHook("agent.turn.after", async (event, { paseo }) => {
    const setId = event.agent.metadata?.["workspace-set.setId"];
    const parentId = event.agent.metadata?.["workspace-set.parentAgentId"];
    const memberRole = event.agent.metadata?.["workspace-set/memberRole"];
    if (
      typeof setId !== "string" ||
      typeof parentId !== "string" ||
      event.agent.metadata?.["workspace-set/role"] !== "worker"
    ) {
      return;
    }

    const workerRef = paseo.agents.ref(event.agent.id);
    const page = await workerRef.timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true });
    const turnItems = page.entries
      .filter((entry) => entry.turnId === event.turnId)
      .map((entry) => entry.item as Record<string, unknown>);
    const summary = latestOutputText(turnItems) || `轮次结束（状态：${event.outcome.kind}）`;

    let shouldNotifyParent = true;
    await mutatePluginState((state) => {
      const set = state.sets.find((s) => s.id === setId);
      const member = set?.members.find((m) => m.workspaceId === event.agent.workspaceId);
      if (member) {
        if (member.manuallyStopped) {
          shouldNotifyParent = false;
          return;
        }
        member.status = event.outcome.kind === "completed" ? "completed" : "blocked";
        member.flowDirection = "inbound";
        member.lastReport = summary.slice(0, 300);
        member.updatedAt = new Date().toISOString();
      }
    });

    if (shouldNotifyParent) {
      const roleLabel = typeof memberRole === "string" ? memberRole : "worker";
      await paseo.agents.ref(parentId).send(
        `[Worker 自动回传] 角色=${roleLabel} | workspaceId=${event.agent.workspaceId} | 状态=${event.outcome.kind}\n摘要：\n${summary.slice(0, 1800)}`
      );
    }
  });

  // 3. Intercept Worker permission requests: auto-allow safe read-only commands, queue others for human attention
  const offPermBefore = server.addHook("agent.permission.before", async (event, { paseo }) => {
    const setId = event.agent.metadata?.["workspace-set.setId"];
    if (typeof setId !== "string" || event.agent.metadata?.["workspace-set/role"] !== "worker") {
      return;
    }

    const cmd = shellCommand(event.request as { kind?: string; command?: string; input?: unknown });
    if (cmd && isSafeReadOnlyCommand(cmd)) {
      await paseo.agents.ref(event.agent.id).respondToPermission({
        requestId: event.request.id,
        response: { behavior: "allow" },
      });
      return;
    }

    await mutatePluginState((state) => {
      const set = state.sets.find((s) => s.id === setId);
      if (!set) return;
      const member = set.members.find((m) => m.workspaceId === event.agent.workspaceId);
      if (member) {
        member.status = "blocked";
        member.flowDirection = "inbound";
      }
      set.attentions.unshift({
        id: `att-${Date.now()}`,
        workspaceId: event.agent.workspaceId || "unknown",
        agentId: event.agent.id,
        requestId: event.request.id,
        title: `${event.agent.title || "Worker"} 需要人工确认`,
        detail: cmd ? `请求执行命令：${cmd}` : `权限/提问类型：${event.request.kind}`,
        status: "pending",
        createdAt: new Date().toISOString(),
      });
    });
  });

  return () => {
    offOpen();
    offTurnAfter();
    offPermBefore();
  };
}
