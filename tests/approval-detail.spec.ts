import { expect, it } from "vitest";
import { approvalDetail } from "../client/approval-detail";

it("shows a shell request once with the purpose, provider warning and unescaped command", () => {
  const command = 'for p in "C:\\Program Files\\demo"; do\n  echo "$p"\ndone';
  const detail = JSON.stringify({
    id: "permission-1", provider: "claude", kind: "tool", name: "Bash", description: "Check the variable first",
    input: { command, description: "查找安装路径" }, detail: { type: "shell", command, cwd: "C:\\src" },
    metadata: { toolUseId: "internal-id" },
  });
  const { raw, ...visible } = approvalDetail({ detail });
  expect(visible).toEqual({
    tool: "Bash", summary: "查找安装路径", reason: "Check the variable first",
    fields: [{ label: "工作目录", value: "C:\\src" }, { label: "执行命令", value: command }],
  });
  expect(raw).toContain("internal-id");
});

it("keeps the relevant plan, path and changes visible without requiring the raw request", () => {
  expect(approvalDetail({ detail: JSON.stringify({ kind: "plan", input: { plan: "先更新接口\n再联调" } }) }).fields)
    .toContainEqual({ label: "计划内容", value: "先更新接口\n再联调" });
  expect(approvalDetail({ detail: JSON.stringify({ kind: "tool", detail: { type: "edit", filePath: "/src/a", unifiedDiff: "-a\n+b" } }) }).fields)
    .toEqual([{ label: "文件", value: "/src/a" }, { label: "变更", value: "-a\n+b" }]);
});

it("preserves plain text, malformed records and submitted brief bodies verbatim", () => {
  for (const detail of ["请确认", "{broken"]) expect(approvalDetail({ detail }).summary).toBe(detail);
  const detail = '{"kind":"tool","name":"example"}';
  expect(approvalDetail({ source: "brief", detail }).summary).toBe(detail);
});
