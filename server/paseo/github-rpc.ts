import type { PluginServerContext } from "@getpaseo/plugin/server";
import { discoverGithubRpc, checkGithubRpc, saveGithubRpc, githubStatusRpc } from "../../shared/rpc";
import { GithubSettingsSchema } from "../../shared/github";
import { getSetById, mutatePluginState } from "../store";
import { runtimeFor } from "./manager";
import { assertUniqueBinding, probeRepository, workspaceRepository } from "./github-config";
import { sourceId } from "./github-source";

async function memberOf(setId: string, workspaceId: string) {
  const set = await getSetById(setId), member = set?.members.find(member => member.workspaceId === workspaceId);
  if (!set || !member) throw new Error("工作区不属于此集合");
  return { set, member };
}
export function registerGithubRpc(server: PluginServerContext): void {
  server.handle(discoverGithubRpc, async ({ setId, workspaceId }) => {
    const { member } = await memberOf(setId, workspaceId);
    return { repository: await workspaceRepository(member.cwd) };
  });
  server.handle(checkGithubRpc, async ({ setId, workspaceId, config }) => {
    const { member } = await memberOf(setId, workspaceId);
    return probeRepository(member.cwd, GithubSettingsSchema.parse(config));
  });
  server.handle(saveGithubRpc, async ({ setId, workspaceId, config }, { paseo }) => {
    const { set, member } = await memberOf(setId, workspaceId);
    if (config.enabled && !set.orchestratorAgentId) throw new Error("启用监听前请先用 /stack bind 绑定协调者");
    if (config.enabled && !config.allowed.length) throw new Error("请填写至少一个能发起工作的 GitHub 账号");
    const sameBinding = member.github?.repository.toLowerCase() === config.repository.toLowerCase() && member.github?.cli === config.cli;
    const candidate = GithubSettingsSchema.parse({ ...config, login: sameBinding ? member.github?.login : "", noreply: sameBinding ? member.github?.noreply : "" });
    const verified = config.enabled ? await probeRepository(member.cwd, candidate) : candidate;
    const updated = await mutatePluginState(state => {
      const current = state.sets.find(set => set.id === setId), target = current?.members.find(member => member.workspaceId === workspaceId);
      if (!current || !target || target.cwd !== member.cwd) throw new Error("检查期间工作区配置已改变，请重试");
      if (verified.enabled && !current.orchestratorAgentId) throw new Error("协调者已解除绑定");
      assertUniqueBinding(state, setId, workspaceId, verified);
      target.github = verified;
      return current;
    });
    const runtime = await runtimeFor(paseo, setId);
    await runtime.idle();
    return runtime.project(updated);
  });
  server.handle(githubStatusRpc, async ({ setId }, { paseo }) => {
    const set = await getSetById(setId);
    if (!set) throw new Error("集合不存在");
    const runtime = await runtimeFor(paseo, setId);
    return set.members.map(member => {
      const id = sourceId(member), health = (runtime.sourceHealth ?? runtime.health.all)[id];
      const enabled = !!member.github?.enabled && member.wireEnabled && !member.manuallyStopped;
      return { workspaceId: member.workspaceId, sourceId: id, repository: member.github?.repository || "", login: member.github?.login || "", enabled,
        status: !enabled || runtime.paused() || !set.orchestratorAgentId ? "paused" : health?.state || "starting",
        detail: !enabled ? "未启用或工作区连线已断开" : runtime.paused() ? "集合已暂停" : !set.orchestratorAgentId ? "等待绑定协调者" : health?.detail || "正在检查 gh 账号并启动监听" };
    });
  });
}
