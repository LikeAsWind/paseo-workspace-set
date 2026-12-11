import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR } from "../store";

function reserveCoordinatorDirectory(name: string): string {
  const root = join(DATA_DIR, "coordinators");
  mkdirSync(root, { recursive: true });
  const normalized = name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, "-");
  let leaf = Array.from(normalized.replace(/^-+/, "")).slice(0, 60).join("").replace(/-+$/, "") || "team";
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(leaf)) leaf += "-team";
  for (let index = 1; ; index++) {
    const directory = join(root, index === 1 ? leaf : `${leaf}-${index}`);
    try {
      mkdirSync(directory);
      return directory;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
}

/** Create an ordinary, sidebar-visible workspace and its first agent in one native job. */
export async function createCoordinator(paseo: PluginHandlerContext["paseo"], setId: string, name: string,
  options: { workspaceId?: string; workspaceName?: string; sessionId?: string; projectId?: string; title?: string; provider?: string } = {}) {
  const existing = options.workspaceId ? paseo.workspaces.ref(options.workspaceId) : undefined;
  if (existing) {
    const snapshot = await existing.refresh();
    if (!snapshot || snapshot.metadata?.["workspace-set.setId"] !== setId) throw new Error("协调工作区不属于当前集合");
  }
  const workspaceName = options.workspaceName?.trim();
  const directory = existing ? existing.directory : reserveCoordinatorDirectory(workspaceName || name);
  if (!directory) throw new Error("协调工作区没有可用的目录");
  if (existing) mkdirSync(directory, { recursive: true });
  let agentId: string | undefined, workspaceId: string | undefined;
  try {
    const snapshot = options.provider ? undefined : await paseo.providers.waitForReady({ cwd: directory, timeoutMs: 30000 });
    const provider = snapshot?.entries.find(entry => entry.status === "ready" && entry.models?.length);
    const model = provider?.models?.find(model => model.isDefault) ?? provider?.models?.[0];
    if (!options.provider && (!provider || !model)) throw new Error("没有可用的协调者模型，请先在 Paseo 中配置模型提供方");
    agentId = randomUUID();
    const agent = { agentId, cwd: directory, title: options.title || `${name} · 总协调者`, config: { provider: options.provider || `${provider!.provider}/${model!.id}` },
      metadata: { "workspace-set/role": "orchestrator", "workspace-set.setId": setId, "workspace-set.sessionId": options.sessionId || agentId,
        ...(options.projectId ? { "workspace-set.projectId": options.projectId } : {}) } };
    if (existing) {
      await existing.agents.create({ ...agent, background: false });
      return { workspaceId: existing.id, agentId };
    }
    workspaceId = `wks_${randomBytes(8).toString("hex")}`;
    const workspace = await paseo.workspaces.create({
      workspaceId,
      source: { kind: "directory", path: directory }, title: workspaceName || `${name} · 协调中心`, background: false,
      agent,
    });
    workspaceId = workspace.id;
    await workspace.setMetadata({ "workspace-set/role": "coordinator", "workspace-set.setId": setId });
    return { workspaceId, agentId };
  } catch (error) {
    // Only resources allocated by this call are eligible for cleanup.
    await Promise.allSettled([
      ...(agentId ? [paseo.agents.ref(agentId).archive()] : []),
      ...(workspaceId ? [paseo.workspaces.archive(workspaceId)] : []),
    ]);
    if (!existing) {
      try { rmdirSync(directory); } catch { /* Keep the directory if native creation wrote to it. */ }
    }
    throw error;
  }
}
