import { readdir, realpath, stat } from "node:fs/promises";
import { homedir, platform } from "node:os";
import { basename, dirname, isAbsolute, join, parse } from "node:path";
import type { output } from "zod";
import type { saveSetRpc } from "../../shared/rpc";
import { projectPathKey } from "../../shared/project-path";
import type { WorkspaceMember } from "../../shared/schema";
import { key } from "../superagent/core/ids.ts";

function expandHome(input: string): string {
  const value = input.trim();
  return value === "~" ? homedir() : /^~[\\/]/.test(value) ? join(homedir(), value.slice(2)) : value;
}

async function projectDirectory(input: string): Promise<string> {
  const requested = expandHome(input);
  if (!isAbsolute(requested)) throw new Error("请输入主机上的绝对目录路径");
  try {
    const directory = await realpath(requested);
    if ((await stat(directory)).isDirectory()) return directory;
  } catch {
    throw new Error("目录不存在或无法访问");
  }
  throw new Error("请选择目录");
}

export async function suggestProjectDirectories(query: string) {
  const requested = expandHome(query);
  const absolute = isAbsolute(requested);
  const listChildren = absolute && (query === "~" || (platform() === "win32" ? /[\\/]$/ : /\/$/).test(query));
  const parent = listChildren ? requested : absolute ? dirname(requested) : homedir();
  const match = (listChildren ? "" : absolute ? basename(requested) : requested).toLowerCase();
  const entries = await readdir(parent, { withFileTypes: true }).catch(() => []);
  return entries.filter(entry => entry.isDirectory() && entry.name.toLowerCase().includes(match))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    .slice(0, 30).map(entry => ({ name: entry.name, path: join(parent, entry.name) }));
}

export async function readProjectDirectory(path = parse(homedir()).root, browse = false) {
  const directory = await projectDirectory(path);
  const parent = dirname(directory);
  let directories: { name: string; path: string }[] = [];
  let roots: string[] = [];
  if (browse) {
    const root = parse(directory).root;
    if (platform() === "win32") {
      const drives = await Promise.all(Array.from({ length: 26 }, async (_, index) => {
        const drive = `${String.fromCharCode(65 + index)}:\\`;
        return (await stat(drive).catch(() => null))?.isDirectory() ? drive : null;
      }));
      roots = drives.filter((drive): drive is string => drive !== null);
      if (!roots.some(drive => projectPathKey(drive) === projectPathKey(root))) roots.push(root);
    } else roots = [root];
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => {
      throw new Error("无法读取该目录");
    });
    directories = entries.filter(entry => entry.isDirectory())
      .map(entry => ({ name: entry.name, path: join(directory, entry.name) }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }
  return { path: directory, name: basename(directory) || directory, parent: parent === directory ? null : parent, directories, roots };
}

type MemberInput = output<typeof saveSetRpc.input>["members"][number];
const storedPathKey = async (path: string) => projectPathKey(await realpath(path).catch(() => path));

export async function bindProjectPaths(members: MemberInput[], previous: WorkspaceMember[] = []) {
  if (members.every(member => member.workspaceId)) {
    return members.map(member => ({ ...member, workspaceId: member.workspaceId! }));
  }
  const oldIds = new Map(await Promise.all(previous.map(async member => [await storedPathKey(member.cwd), member.workspaceId] as const)));
  const seen = new Set(await Promise.all(members.filter(member => member.workspaceId).map(member => storedPathKey(member.cwd))));
  return Promise.all(members.map(async member => {
    if (member.workspaceId) return { ...member, workspaceId: member.workspaceId };
    const cwd = await projectDirectory(member.cwd);
    const pathId = projectPathKey(cwd);
    if (seen.has(pathId)) throw new Error(`已经添加项目目录：${cwd}`);
    seen.add(pathId);
    return { ...member, cwd, workspaceId: oldIds.get(pathId) ?? `project-${key(pathId)}` };
  }));
}
