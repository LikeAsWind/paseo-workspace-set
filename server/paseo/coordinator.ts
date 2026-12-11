import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR } from "../store";

/** Create an ordinary, sidebar-visible workspace and its first agent in one native job. */
export async function createCoordinator(paseo: PluginHandlerContext["paseo"], setId: string, name: string,
  options: { workspaceId?: string; sessionId?: string; projectId?: string; title?: string; provider?: string } = {}) {
  const existing = options.workspaceId ? paseo.workspaces.ref(options.workspaceId) : undefined;
  if (existing) {
    const snapshot = await existing.refresh();
    if (!snapshot || snapshot.metadata?.["workspace-set.setId"] !== setId) throw new Error("协调工作区不属于当前集合");
  }
  const directory = existing?.directory || join(DATA_DIR, "coordinators", setId);
  mkdirSync(directory, { recursive: true });
  const snapshot = options.provider ? undefined : await paseo.providers.waitForReady({ cwd: directory, timeoutMs: 30000 });
  const provider = snapshot?.entries.find(entry => entry.status === "ready" && entry.models?.length);
  const model = provider?.models?.find(model => model.isDefault) ?? provider?.models?.[0];
  if (!options.provider && (!provider || !model)) throw new Error("没有可用的协调者模型，请先在 Paseo 中配置模型提供方");
  const agentId = randomUUID(), requestedWorkspaceId = `wks_${randomBytes(8).toString("hex")}`;
  let workspaceId: string = requestedWorkspaceId;
  const agent = { agentId, cwd: directory, title: options.title || `${name} · 总协调者`, config: { provider: options.provider || `${provider!.provider}/${model!.id}` },
    metadata: { "workspace-set/role": "orchestrator", "workspace-set.setId": setId, "workspace-set.sessionId": options.sessionId || agentId,
      ...(options.projectId ? { "workspace-set.projectId": options.projectId } : {}) } };
  try {
    if (existing) {
      await existing.agents.create({ ...agent, background: false });
      return { workspaceId: existing.id, agentId };
    }
    const workspace = await paseo.workspaces.create({
      workspaceId: requestedWorkspaceId,
      source: { kind: "directory", path: directory }, title: `${name} · 协调中心`, background: false,
      agent,
    });
    workspaceId = workspace.id;
    await workspace.setMetadata({ "workspace-set/role": "coordinator", "workspace-set.setId": setId });
    return { workspaceId, agentId };
  } catch (error) {
    // Only resources allocated by this call are eligible for cleanup.
    await Promise.allSettled([paseo.agents.ref(agentId).archive(), ...(!existing ? [paseo.workspaces.archive(workspaceId)] : [])]);
    throw error;
  }
}
