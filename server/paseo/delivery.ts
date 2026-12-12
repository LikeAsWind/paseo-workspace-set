import type { Delivery } from "../../shared/console";
import { latestReport, type Ticket } from "../superagent/core/index.ts";
import type { ViewHost } from "./console-views";
import { git, requireProject } from "./workspaces";

export async function inspectDelivery(host: ViewHost, ticket: Ticket): Promise<Delivery> {
  const { store, set } = host;
  const origin = store.triggers.get(ticket.origin.triggerId);
  const member = set.members.find((m) => m.workspaceId === origin?.meta.workspaceId);
  const directory = ticket.execution?.directory;
  const report = latestReport(ticket);
  const item: Delivery = {
    ticketId: ticket.id,
    title: ticket.title,
    directory,
    project: member?.alias ?? "项目",
    files: [],
    totalFiles: 0,
    dirty: false,
    reported: report?.state === "ready" && (!ticket.ended || ["completed", "merged", "closed"].includes(ticket.ended.outcome)),
    summary: report?.summary ?? "",
  };
  if (!directory || !member || member.cwd !== origin?.meta.cwd) return { ...item, error: "缺少可核对的工作树或原项目记录" };
  try {
    const head = await requireProject(directory);
    const base = store.get<string>("paseo:base:" + ticket.id);
    const [branch, targetBranch, tracked, extra, status] = await Promise.all([
      git(directory, "branch", "--show-current"),
      git(member.cwd, "branch", "--show-current"),
      git(directory, "diff", "--name-only", "-z", base || "HEAD", "--"),
      git(directory, "ls-files", "--others", "--exclude-standard", "-z"),
      git(directory, "status", "--porcelain=v1", "-z", "--untracked-files=normal"),
    ]);
    const files = [...new Set((tracked + extra).split("\0").filter(Boolean))];
    const dirty = !!status;
    const receipt = store.get<Delivery["acceptance"]>("paseo:accept:" + ticket.id);
    const integrated =
      base && head !== base && targetBranch && !dirty
        ? await git(member.cwd, "merge-base", "--is-ancestor", head, "HEAD").then(
            () => true,
            (error) => (error.code === 1 ? false : undefined),
          )
        : undefined;
    return {
      ...item,
      branch,
      targetBranch,
      head,
      base,
      dirty,
      files: files.slice(0, 100),
      totalFiles: files.length,
      integrated,
      acceptance: item.reported && !dirty && receipt?.head === head ? receipt : undefined,
    };
  } catch (error) {
    return { ...item, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function acceptDelivery(
  host: ViewHost,
  input: { ticketId: string; head: string; verification: string; noChangeReason?: string },
) {
  const current = await inspectDelivery(host, host.store.tickets.get(input.ticketId)!);
  if (current.error) throw new Error(current.error);
  if (!current.reported) throw new Error("请等待 Worker 完成回报");
  if (current.dirty || current.head !== input.head) throw new Error("工作树有变更，请提交并刷新后重新确认");
  if (!current.base) throw new Error("缺少基准提交，请手动核对历史任务");
  if (!current.totalFiles && !input.noChangeReason?.trim()) throw new Error("请填写无需代码改动的原因");
  host.store.set("paseo:accept:" + input.ticketId, {
    head: current.head,
    at: new Date().toISOString(),
    verification: input.verification.trim(),
    noChangeReason: !current.totalFiles ? input.noChangeReason?.trim() : undefined,
  });
  return { ok: true };
}
