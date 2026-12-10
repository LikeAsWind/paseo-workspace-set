/** Configuration checks mirror the official deployment account checks, with a local workspace-origin binding. */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import type { PluginState } from "../../shared/schema";
import type { GithubSettings } from "../../shared/github";
import { Commands } from "../superagent/infra/commands.ts";
const exec = promisify(execFile);
export function repositoryFromRemote(remote: string): string | null {
  const match = /^(?:https:\/\/(?:[^/@]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(remote.trim());
  return match?.[1] || null;
}
export async function workspaceRepository(cwd: string): Promise<string | null> {
  const { stdout } = await exec("git", ["-C", cwd, "remote", "get-url", "origin"], { windowsHide: true, timeout: 15000 });
  return repositoryFromRemote(stdout);
}
export function assertUniqueBinding(state: PluginState, setId: string, workspaceId: string, github: GithubSettings): void {
  if (!github.enabled) return;
  const repository = github.repository.toLowerCase();
  if (state.sets.some(set => set.members.some(member => !(set.id === setId && member.workspaceId === workspaceId)
    && member.github?.enabled && member.github.repository.toLowerCase() === repository))) throw new Error("该 GitHub 仓库已在其他工作区启用监听，请先停用原绑定");
}
export async function probeRepository(cwd: string, github: GithubSettings,
  dependencies: { remote?: (cwd: string) => Promise<string | null>; commands?: Commands } = {}): Promise<GithubSettings> {
  const remote = dependencies.remote ? repositoryFromRemote((await dependencies.remote(cwd)) || "") : await workspaceRepository(cwd);
  if (!remote || (github.repository && remote.toLowerCase() !== github.repository.toLowerCase())) throw new Error("GitHub 仓库必须与工作区 origin 对应");
  const repository = github.repository || remote;
  const commands = dependencies.commands || new Commands(() => ({ stateDir: "", repository,
    github: { cli: github.cli, login: "", noreply: "" } }), { GH_HOST: "github.com" }, new AbortController().signal);
  const account = z.object({ login: z.string().regex(/^[A-Za-z0-9-]+$/), id: z.number().int().positive() }).parse(await commands.gh(["api", "user"]));
  const access = z.object({ full_name: z.string(), permissions: z.object({ push: z.boolean() }).optional() }).parse(await commands.gh(["api", "repos/" + repository]));
  if (access.full_name.toLowerCase() !== remote.toLowerCase()) throw new Error("GitHub 返回的仓库与本地 origin 不一致");
  if (access.permissions?.push !== true) throw new Error("当前 gh 账号没有该仓库的推送权限");
  return { ...github, repository: access.full_name, login: account.login, noreply: account.id + "+" + account.login + "@users.noreply.github.com" };
}
