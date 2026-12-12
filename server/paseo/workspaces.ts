import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { isAbsolute, relative } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
export async function git(cwd: string, ...args: string[]) {
  return (
    await run("git", ["-C", cwd, "-c", "core.quotepath=false", ...args], {
      windowsHide: true,
      timeout: 15000,
      maxBuffer: 8 * 1024 * 1024,
    })
  ).stdout.trimEnd();
}

export async function projectReadiness(path: string) {
  if (!isAbsolute(path)) return { ready: false, message: "请选择项目的绝对路径" };
  try {
    const cwd = await realpath(path);
    const root = await git(cwd, "rev-parse", "--show-toplevel");
    if (relative(cwd, await realpath(root))) return { ready: false, message: "请选择 Git 仓库根目录 " + root };
    const head = await git(cwd, "rev-parse", "--verify", "HEAD^{commit}").catch(() => "");
    if (!head) return { ready: false, message: "Git 仓库缺少首次提交，请提交后重试" };
    return { ready: true, message: "可执行", head };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      ready: false,
      message: detail.includes("not a git repository")
        ? "待初始化，请先创建 Git 仓库并完成首次提交"
        : "Git 项目检查失败 · " + detail,
    };
  }
}

export async function requireProject(path: string) {
  const result = await projectReadiness(path);
  if (!result.ready || !result.head) throw new Error(result.message);
  return result.head;
}
