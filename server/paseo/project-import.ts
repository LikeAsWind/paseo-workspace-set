import { execFile } from "node:child_process";
import { mkdir, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { parseGitRemoteLocation } from "@getpaseo/protocol/git-remote";
import { z } from "zod";
import { readProjectDirectory } from "./project-paths";

const exec = promisify(execFile);

type ImportProject = { location: string } & (
  { mode: "create"; name: string } | { mode: "clone"; repository: string }
);

export async function prepareProjectDirectory(input: ImportProject, signal?: AbortSignal) {
  let remote: string | undefined;
  let name: string;
  if (input.mode === "clone") {
    const query = input.repository.trim();
    remote = /^[\w.-]+\/[\w.-]+$/.test(query) ? `https://github.com/${query}` : query;
    const parsed = parseGitRemoteLocation(remote);
    if (!parsed || /\s/.test(remote) || /^https?:\/\/[^/]*@/i.test(remote)) {
      throw new Error("请输入 GitHub 的 owner/repo，或有效的 HTTPS / SSH 仓库地址");
    }
    name = parsed.path.split("/").at(-1) ?? "";
  } else {
    name = input.name.trim();
  }
  if (!name || name === "." || name === ".." || /[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name)
    || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name)) {
    throw new Error("请输入有效的文件夹名称");
  }

  const parent = await readProjectDirectory(input.location);
  signal?.throwIfAborted();
  const destination = join(parent.path, name);
  await mkdir(destination).catch(error => {
    if (error.code === "EEXIST") throw new Error(`目标已存在：${destination}`);
    throw new Error("无法在选定位置创建文件夹");
  });
  if (remote) {
    try {
      await exec("git", ["clone", "--quiet", "--", remote, "."], {
        cwd: destination, windowsHide: true, signal, timeout: 10 * 60_000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "http:https:ssh" },
      });
    } catch {
      const removed = await rmdir(destination).then(() => true, () => false);
      throw new Error(removed ? "克隆失败，请检查仓库地址、主机网络和 Git 登录状态。"
        : `克隆失败，目标目录可能有部分文件：${destination}`);
    }
  }
  return readProjectDirectory(destination);
}

const repositories = z.array(z.object({ fullName: z.string(), description: z.string().nullable() }));
const recentRepositories = z.array(z.object({ full_name: z.string(), description: z.string().nullable() }));

export async function searchProjectRepositories(query: string) {
  try {
    const args = query
      ? ["search", "repos", "--limit", "20", "--json", "fullName,description", "--", query]
      : ["api", "user/repos?sort=pushed&per_page=20"];
    const { stdout } = await exec("gh", args, { windowsHide: true, timeout: 8000 });
    const data = JSON.parse(stdout);
    const rows = query ? repositories.parse(data)
      : recentRepositories.parse(data).map(repo => ({ fullName: repo.full_name, description: repo.description }));
    return rows.map(repo => ({ name: repo.fullName, path: `https://github.com/${repo.fullName}`, detail: repo.description ?? "" }));
  } catch {
    throw new Error("无法搜索 GitHub 仓库。请检查主机上的 gh 登录，或直接粘贴 Git 地址。");
  }
}
