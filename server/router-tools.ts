import { defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";
import { getSetById, mutatePluginState } from "./store";

export function createOrchestratorTools(setId: string) {
  const dispatchToWorkspace = defineAgentTool({
    name: "dispatch_to_workspace",
    description:
      "在受控 Workspace Set 内的指定工作区创建或唤醒 Worker Agent 执行子任务。集合外或已断开连线的工作区会被拒绝。",
    input: z.object({
      targetWorkspaceId: z.string().min(1).describe("目标工作区 ID"),
      taskPrompt: z.string().min(1).describe("清晰的端侧任务指令与验收标准"),
      reuseExistingWorker: z.boolean().default(true),
    }),
    async execute({ targetWorkspaceId, taskPrompt, reuseExistingWorker }, { agent, paseo }) {
      const set = await getSetById(setId);
      if (!set) {
        return { isError: true, text: `Workspace Set ${setId} 不存在。` };
      }

      const member = set.members.find((m) => m.workspaceId === targetWorkspaceId);
      if (!member) {
        return {
          isError: true,
          text: `越界拒绝：Workspace ${targetWorkspaceId} 不在当前 Workspace Set「${set.name}」授权范围内。`,
        };
      }
      if (!member.wireEnabled) {
        return {
          isError: true,
          text: `连线已断开：Workspace ${member.alias} 当前已禁用路由连线，请先接通后再派发。`,
        };
      }
      if (member.manuallyStopped) {
        return {
          isError: true,
          text: `已人工停止：${member.alias} 处于手动锁定暂停状态，需人工解除后才可继续调度。`,
        };
      }

      // Concurrency check (reserve 1 slot for human direct interventions)
      const activeWorkers = set.members.filter(
        (m) => m.status === "working" && m.workspaceId !== targetWorkspaceId
      ).length;
      if (activeWorkers >= set.maxConcurrentWorkers) {
        return {
          isError: true,
          text: `并发槽位已满（${activeWorkers}/${set.maxConcurrentWorkers}），请等待已有 Worker 完成或暂停部分连线。`,
        };
      }

      let workerId = reuseExistingWorker ? member.workerAgentId : null;
      if (!workerId) {
        const created = await paseo.workspaces.ref(member.workspaceId).agents.create({
          config: { provider: agent.provider },
          background: set.backgroundWorkers,
          labels: { "workspace-set/role": "worker" },
          metadata: {
            "workspace-set.setId": setId,
            "workspace-set.parentAgentId": agent.id,
            "workspace-set.memberRole": member.role,
            "workspace-set/role": "worker",
          },
        });
        workerId = created.id;
      }

      await mutatePluginState((state) => {
        const s = state.sets.find((x) => x.id === setId);
        const m = s?.members.find((x) => x.workspaceId === targetWorkspaceId);
        if (m) {
          m.workerAgentId = workerId;
          m.status = "working";
          m.flowDirection = "outbound";
          m.lastReport = `已派发：${taskPrompt.slice(0, 80)}`;
          m.updatedAt = new Date().toISOString();
        }
      });

      const contractContext = set.contracts.length
        ? `\n\n[共享契约参考]\n${set.contracts.map((c) => `- ${c.key}:\n${c.body}`).join("\n")}`
        : "";

      await paseo.agents.ref(workerId).send(`${taskPrompt}${contractContext}`);

      return {
        text: `已通过 Magpie 路由向 [${member.role}] ${member.alias} 派发任务 (workerId: ${workerId})。完成后 hook 会自动回传。`,
        structuredContent: { workerId, targetWorkspaceId, status: "working" },
      };
    },
  });

  const syncSharedContract = defineAgentTool({
    name: "sync_shared_contract",
    description: "写入或更新跨端共享契约（如 API Schema、埋点字段定义），供集合内所有 Worker 参考。",
    input: z.object({
      key: z.string().min(1),
      body: z.string().min(1),
    }),
    async execute({ key, body }, { agent }) {
      await mutatePluginState((state) => {
        const s = state.sets.find((x) => x.id === setId);
        if (!s) return;
        const existing = s.contracts.find((c) => c.key === key);
        const now = new Date().toISOString();
        if (existing) {
          existing.body = body;
          existing.updatedBy = agent.title || "Super-agent";
          existing.updatedAt = now;
        } else {
          s.contracts.unshift({
            id: `c-${Date.now()}`,
            key,
            body,
            updatedBy: agent.title || "Super-agent",
            updatedAt: now,
          });
        }
      });
      return { text: `已同步共享契约 [${key}]。` };
    },
  });

  const toggleWorkspaceWire = defineAgentTool({
    name: "toggle_workspace_wire",
    description: "开启或断开集合内某个工作区的路由连线。",
    input: z.object({
      targetWorkspaceId: z.string().min(1),
      enabled: z.boolean(),
    }),
    async execute({ targetWorkspaceId, enabled }) {
      await mutatePluginState((state) => {
        const s = state.sets.find((x) => x.id === setId);
        const m = s?.members.find((x) => x.workspaceId === targetWorkspaceId);
        if (m) {
          m.wireEnabled = enabled;
          m.flowDirection = enabled ? "outbound" : "idle";
          if (!enabled) m.status = "idle";
        }
      });
      return { text: `工作区 ${targetWorkspaceId} 连线已${enabled ? "接通" : "断开"}。` };
    },
  });

  const getSetTopology = defineAgentTool({
    name: "get_set_topology",
    description: "读取当前 Workspace Set 的所有成员状态、连线通断与待决人工审批事项。",
    input: z.object({}),
    async execute() {
      const set = await getSetById(setId);
      if (!set) return { isError: true, text: "未找到集合。" };
      return {
        text: JSON.stringify(
          {
            name: set.name,
            members: set.members.map((m) => ({
              workspaceId: m.workspaceId,
              alias: m.alias,
              role: m.role,
              wireEnabled: m.wireEnabled,
              status: m.status,
              lastReport: m.lastReport,
            })),
            pendingAttentions: set.attentions.filter((a) => a.status === "pending").length,
          },
          null,
          2
        ),
      };
    },
  });

  return [dispatchToWorkspace, syncSharedContract, toggleWorkspaceWire, getSetTopology];
}
