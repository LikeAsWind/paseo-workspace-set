import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

beforeAll(async () => { await import("../index.server"); }, 60000);
const originalHome = process.env.PASEO_HOME;
let directory: string, cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.(); cleanup = undefined;
  if (directory) rmSync(directory, { recursive: true, force: true });
  if (originalHome === undefined) delete process.env.PASEO_HOME; else process.env.PASEO_HOME = originalHome;
  vi.restoreAllMocks();
});
async function fixture() {
  vi.resetModules();
  directory = mkdtempSync(join(tmpdir(), "collection-delete-")); process.env.PASEO_HOME = directory;
  const { default: contribute } = await import("../index.server");
  const config = await import("../server/store");
  const manager = await import("../server/paseo/manager");
  const { PaseoRuntime } = await import("../server/paseo/runtime");
  vi.spyOn(PaseoRuntime.prototype as any, "prepare").mockImplementation(async (ticket: any) => ticket.execution.directory);
  const handlers = new Map<string, any>();
  cleanup = contribute({ addHook: () => () => {}, handle: (contract: any, handler: any) => handlers.set(contract.name, handler) } as any) as () => Promise<void>;
  const refs = new Map<string, any>();
  const ref = (id: string) => {
    if (!refs.has(id)) {
      const agent = { id, provider: "codex", model: "test", metadata: {} as Record<string, unknown> };
      refs.set(id, { agent, refresh: vi.fn(async () => ({ agent })), send: vi.fn(async () => {}), reload: vi.fn(async () => {}),
        setMetadata: vi.fn(async (patch: Record<string, unknown>) => Object.assign(agent.metadata, patch)),
        backgroundWork: { list: vi.fn(async () => []), stop: vi.fn(async () => {}) } });
    }
    return refs.get(id)!;
  };
  const nativeWorkspace = { id: "coord", directory, refresh: vi.fn(async () => ({ metadata: { "workspace-set/role": "coordinator", "workspace-set.setId": "target" } })),
    agents: { create: vi.fn(async (input: any) => { Object.assign(ref(input.agentId).agent, input); return ref(input.agentId); }) } };
  const paseo = { agents: { ref, create: vi.fn(async (input: any) => { Object.assign(ref(input.agentId).agent, input); return ref(input.agentId); }) },
    workspaces: { ref: () => nativeWorkspace, archive: vi.fn(async () => ({ error: null })) }, providers: {} } as any;
  const make = (id: string, agentIds: string[]) => ({ id, name: id, orchestratorWorkspaceId: "business", orchestratorAgentId: agentIds[0],
    coordinationWorkspaceId: id === "target" ? "coord" : undefined, defaultSessionId: agentIds[0], listenerSessionId: agentIds[0],
    sessions: agentIds.map(agentId => ({ id: agentId, agentId, workspaceId: "business", name: agentId, createdAt: "", mode: "single" as const, workspaceIds: ["web"], projects: {} })),
    backgroundWorkers: true, maxConcurrentWorkers: 2, contracts: [], attentions: [],
    members: [{ workspaceId: "web", alias: "web", cwd: directory, role: "shared" as const, intentRule: "Tasks", workerRule: "", wireEnabled: true,
      manuallyStopped: false, workerAgentId: null, status: "idle" as const, flowDirection: "idle" as const, lastReport: "" }] });
  await config.mutatePluginState(state => { state.sets = [make("target", ["a", "b"]), make("other", ["c"])]; state.activeSetId = "target"; });
  for (const [id, setId] of [["a", "target"], ["b", "target"], ["c", "other"]]) Object.assign(ref(id).agent.metadata, { "workspace-set/role": "orchestrator", "workspace-set.setId": setId, "workspace-set.sessionId": id });
  const call = (name: string, input: any) => { const handler = handlers.get("workspace_set." + name); if (!handler) throw new Error("Missing RPC " + name); return handler(input, { paseo }); };
  const running = async (sessionId: string, setId = "target") => { const runtime = await manager.runtimeFor(paseo, setId, undefined, sessionId); const task = runtime.dispatch("web", "Task " + sessionId); await runtime.idle(); return { runtime, task, worker: ref(runtime.worker(task.ticketId)!.agentId) }; };
  return { ...config, ...manager, ref, refs, paseo, call, running, nativeWorkspace };
}

it("previews all sessions and deletes only the target while preserving files and history", async () => {
  const f = await fixture(), a = await f.running("a"), b = await f.running("b"), c = await f.running("c", "other");
  const file = join(directory, "business-code.txt"); writeFileSync(file, "keep");
  expect(await f.call("set.delete.info", { setId: "target" })).toMatchObject({ sessions: 2, openTickets: 2, canArchiveCoordinator: true });
  const state = await f.call("set.delete", { setId: "target", archiveCoordinator: false });
  expect(state.sets.map((set: any) => set.id)).toEqual(["other"]); expect(state.activeSetId).toBe("other");
  expect(existsSync(file)).toBe(true); expect(f.paseo.workspaces.archive).not.toHaveBeenCalled();
  expect(a.worker.reload).toHaveBeenCalled(); expect(b.worker.reload).toHaveBeenCalled(); expect(c.worker.reload).not.toHaveBeenCalled();
  expect(c.runtime.store.tickets.get(c.task.ticketId)!.ended).toBeUndefined();
  expect(f.configurationStore().get<any>("paseo:deleted-collection:target").snapshot.sessions).toHaveLength(2);
  const { Store } = await import("../server/superagent/app/store.ts"), { key } = await import("../server/superagent/core/index.ts");
  const history = new Store(join(f.DATA_DIR, "sets", key("target"), "sessions", key("a"), "superagent.sqlite"));
  try { expect(history.tickets.get(a.task.ticketId)!.ended?.outcome).toBe("stopped"); } finally { history.close(); }
  await expect(f.call("set.delete", { setId: "target", archiveCoordinator: false })).resolves.toMatchObject({ activeSetId: "other" });
  const empty = await f.call("set.delete", { setId: "other", archiveCoordinator: false });
  expect(empty).toEqual({ activeSetId: null, sets: [] });
});

it("retains a failed deletion, revokes cached tools and retries after a runtime restart", async () => {
  const f = await fixture(), a = await f.running("a");
  const { createWorkerTools } = await import("../server/router-tools");
  const binding = a.runtime.worker(a.task.ticketId)!;
  const cached = createWorkerTools("target", a.runtime, a.task.ticketId, binding.assignmentId)[0];
  a.worker.reload.mockRejectedValue(new Error("native stop offline"));
  await expect(f.call("set.delete", { setId: "target", archiveCoordinator: false })).rejects.toThrow();
  expect((await f.readPluginState()).sets[0].deletion?.error).toBeTruthy();
  await expect(f.runtimeFor(f.paseo, "target")).rejects.toThrow();
  await expect(cached.execute({}, { agent: { id: binding.agentId, metadata: {} }, paseo: f.paseo, signal: new AbortController().signal })).rejects.toThrow();
  await expect(f.call("session.create", { setId: "target", name: "No" })).rejects.toThrow();
  a.worker.reload.mockResolvedValue(undefined); await f.closeRuntimes();
  await expect(f.call("set.delete", { setId: "target", archiveCoordinator: false })).resolves.toMatchObject({ activeSetId: "other" });
});

it("archives only an explicitly requested, verified coordination workspace", async () => {
  const f = await fixture();
  await f.call("set.delete", { setId: "target", archiveCoordinator: true });
  expect(f.paseo.workspaces.archive).toHaveBeenCalledExactlyOnceWith("coord");
  expect(f.ref("a").agent.metadata["workspace-set.setId"]).toBeNull();
  expect(f.ref("c").agent.metadata["workspace-set.setId"]).toBe("other");
});

it("keeps the collection when workspace ownership changed, allowing retry without archival", async () => {
  const f = await fixture(); f.nativeWorkspace.refresh.mockResolvedValue({ metadata: { "workspace-set/role": "coordinator", "workspace-set.setId": "other" } });
  await expect(f.call("set.delete", { setId: "target", archiveCoordinator: true })).rejects.toThrow();
  expect(f.paseo.workspaces.archive).not.toHaveBeenCalled(); expect((await f.readPluginState()).sets[0].deletion).toBeTruthy();
  await f.call("set.delete", { setId: "target", archiveCoordinator: false });
  expect((await f.readPluginState()).sets.map(set => set.id)).toEqual(["other"]);
});

it("waits for in-flight project creation and never activates it after deletion starts", async () => {
  const f = await fixture();
  await f.mutatePluginState(state => { state.sets[0].sessions![0].mode = "collection"; });
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; });
  f.ref("a").refresh.mockImplementationOnce(async () => { entered(); await gate; return { agent: f.ref("a").agent }; });
  const creating = f.projectRuntimeFor(f.paseo, "target", "a", "web"); creating.catch(() => {}); await started;
  const deleting = f.call("set.delete", { setId: "target", archiveCoordinator: false });
  await vi.waitFor(async () => expect((await f.readPluginState()).sets[0].deletion).toBeTruthy());
  release(); await expect(creating).rejects.toThrow(); await deleting;
  expect((await f.readPluginState()).sets.map(set => set.id)).toEqual(["other"]);
  for (const native of f.refs.values()) expect(native.send).not.toHaveBeenCalled();
});

it("does not interrupt historical worker chats when closing the deleted runtime", async () => {
  const f = await fixture(), a = await f.running("a");
  a.runtime.report(a.task.ticketId, { state: "ready", summary: "Done" }); await a.runtime.idle();
  a.worker.backgroundWork.list.mockClear();
  a.worker.backgroundWork.list.mockResolvedValue([{ id: "unrelated-user-work" }]);
  await f.call("set.delete", { setId: "target", archiveCoordinator: false });
  expect(a.worker.backgroundWork.list).not.toHaveBeenCalled();
});

it("previews a cold store without launching queued work", async () => {
  const f = await fixture(), runtime = await f.runtimeFor(f.paseo, "target", undefined, "a");
  runtime.dispatch("web", "Queued"); runtime.pause(true); await runtime.idle();
  await f.closeRuntimes(); f.paseo.agents.create.mockClear();
  expect(await f.call("set.delete.info", { setId: "target" })).toMatchObject({ openTickets: 1 });
  expect(f.paseo.agents.create).not.toHaveBeenCalled();
  await f.call("set.delete", { setId: "target", archiveCoordinator: false });
  expect(f.paseo.agents.create).not.toHaveBeenCalled();
});

it("retries in place after source close fails without reusing closed runtime stores", async () => {
  const f = await fixture();
  const { CollectionSources } = await import("../server/paseo/collection-sources");
  const close = CollectionSources.prototype.close;
  vi.spyOn(CollectionSources.prototype, "close").mockImplementationOnce(async function () {
    await close.call(this); throw new Error("source close failed");
  });
  await expect(f.call("set.delete", { setId: "target", archiveCoordinator: false })).rejects.toThrow("关闭");
  expect((await f.readPluginState()).sets[0].deletion?.error).toBeTruthy();
  await expect(f.call("set.delete", { setId: "target", archiveCoordinator: false })).resolves.toMatchObject({ activeSetId: "other" });
});
