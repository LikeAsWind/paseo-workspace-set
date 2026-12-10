import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let cleanup: (() => Promise<void>) | undefined;
let directory: string | undefined;
const originalHome = process.env.PASEO_HOME;
afterEach(async () => {
  await cleanup?.(); cleanup = undefined;
  if (directory) rmSync(directory, { recursive: true, force: true });
  if (originalHome === undefined) delete process.env.PASEO_HOME; else process.env.PASEO_HOME = originalHome;
});

it("immediately revokes cached tool access after membership and coordinator changes", async () => {
  vi.resetModules();
  directory = mkdtempSync(join(tmpdir(), "paseo-superagent-rpc-"));
  process.env.PASEO_HOME = directory;
  const { default: contribute } = await import("../index.server");
  const { runtimeFor } = await import("../server/paseo/manager");
  const { createOrchestratorTools } = await import("../server/router-tools");
  const handlers = new Map<string, any>();
  const server = { addHook: () => () => {}, handle: (contract: any, handler: any) => handlers.set(contract.name, handler) };
  cleanup = contribute(server as any) as () => Promise<void>;
  const refs = new Map<string, any>();
  const ref = (id: string) => {
    if (!refs.has(id)) refs.set(id, { refresh: async () => ({ agent: { workspaceId: "root", provider: "codex" } }),
      setMetadata: vi.fn(async () => {}), reload: vi.fn(async () => {}) });
    return refs.get(id);
  };
  const paseo = { agents: { ref } } as any;
  const call = (name: string, input: unknown) => handlers.get(name)(input, { paseo });
  const members = ["web", "api"].map(workspaceId => ({ workspaceId, alias: workspaceId, cwd: directory, role: "shared" }));
  const set = await call("workspace_set.set.save", { name: "Test", orchestratorWorkspaceId: "root", backgroundWorkers: true, members });
  await call("workspace_set.orchestrator.bind", { setId: set.id, agentId: "old", workspaceId: "root" });
  const runtime = await runtimeFor(paseo, set.id);
  const tools = createOrchestratorTools(set.id, runtime);
  const dispatch = tools.find(tool => tool.name === "dispatch_to_workspace")!;
  const old = { agent: { id: "old" }, paseo, signal: new AbortController().signal } as any;
  await call("workspace_set.set.save", { id: set.id, name: "Test", orchestratorWorkspaceId: "root", backgroundWorkers: true, members: members.slice(1) });
  await expect(dispatch.execute({ targetWorkspaceId: "web", taskPrompt: "Task" }, old)).rejects.toThrow("工作区");
  await call("workspace_set.orchestrator.bind", { setId: set.id, agentId: "new", workspaceId: "root" });
  await expect(tools.find(tool => tool.name === "get_set_topology")!.execute({}, old)).rejects.toThrow("授权");
  expect(ref("new").reload).toHaveBeenCalledOnce();
});
