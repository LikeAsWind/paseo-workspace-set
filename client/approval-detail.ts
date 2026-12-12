import type { AttentionItem } from "../shared/schema";

type ApprovalDetail = {
  tool?: string;
  summary?: string;
  reason?: string;
  fields: { label: string; value: string }[];
  raw?: string;
};

const text = (value: unknown) => typeof value === "string" && value.trim() ? value : undefined;

/** Native requests were stored as JSON even before the source field was added. */
export function approvalDetail({ source, detail }: Pick<AttentionItem, "source" | "detail">): ApprovalDetail {
  const plain = { summary: detail, fields: [] };
  if (source === "brief") return plain;
  let request;
  try { request = JSON.parse(detail); } catch { return plain; }
  if (!request || typeof request !== "object" || !request.kind) return plain;

  const input = request.input ?? {};
  const action = request.detail ?? {};
  const summary = text(input.description) ?? text(request.description);
  const fields: ApprovalDetail["fields"] = [];
  const add = (label: string, value: string | undefined) => {
    if (value) fields.push({ label, value });
  };
  add("工作目录", text(action.cwd) ?? text(input.cwd));
  add("执行命令", text(action.command) ?? text(input.command));
  add("文件", text(action.filePath) ?? text(input.file_path));
  add("变更", text(action.unifiedDiff));
  add("网址", text(action.url) ?? text(input.url));
  add("搜索内容", text(action.query) ?? text(input.query));
  add("计划内容", text(input.plan));
  return {
    tool: text(request.name), summary,
    reason: request.description !== summary ? text(request.description) : undefined,
    fields, raw: JSON.stringify(request, null, 2),
  };
}
