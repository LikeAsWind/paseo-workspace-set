import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";

// Compile the server graph before timing individual assertions; importing registers no resources.
beforeAll(async () => { await import("../index.server"); }, 60000);
const originalHome = process.env.PASEO_HOME;
let directory: string, close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.(); close = undefined;
  if (directory) rmSync(directory, { recursive: true, force: true });
  if (originalHome === undefined) delete process.env.PASEO_HOME; else process.env.PASEO_HOME = originalHome;
});

async function boot() {
  vi.resetModules();
  directory = mkdtempSync(join(tmpdir(), "paseo-set-create-"));
  process.env.PASEO_HOME = directory;
  const { default: contribute } = await import("../index.server");
  const { readPluginState } = await import("../server/store");
  const handlers = new Map<string, any>(), hooks = new Map<string, any>();
  close = contribute({ addHook: (name: string, hook: any) => { hooks.set(name, hook); return () => {}; }, handle: (contract: any, handler: any) => handlers.set(contract.name, handler) } as any) as () => Promise<void>;
  const agent = { send: vi.fn(async (_text?: string) => {}), refresh: vi.fn(async () => ({ agent: { id: "router", workspaceId: "root", provider: "codex" } })),
    setMetadata: vi.fn(async () => {}), reload: vi.fn(async () => {}) };
  const autoAgent = { send: vi.fn(async () => {}), refresh: vi.fn(async () => ({ agent: { provider: "codex", model: "default-model" } })), reload: vi.fn(async () => {}), archive: vi.fn(async () => {}) };
  const workspace = { id: "coord-workspace", setMetadata: vi.fn(async () => {}) };
  const providers = { waitForReady: vi.fn(async () => ({ entries: [{ provider: "codex", status: "ready", models: [{ id: "other" }, { id: "default-model", isDefault: true }] }] })) };
  const reused = { id: workspace.id, directory, refresh: vi.fn(async () => ({ metadata: workspace.setMetadata.mock.calls.at(-1)?.[0] })), agents: { create: vi.fn(async () => ({})) } };
  const workspaces = { ref: () => reused, create: vi.fn(async () => workspace), archive: vi.fn(async () => ({})) };
  const paseo = { agents: { ref: (id: string) => id === "router" ? agent : autoAgent }, workspaces, providers } as any;
  const save = (input: any) => handlers.get("workspace_set.set.save")(input, { paseo });
  const input = { name: "Test", orchestratorWorkspaceId: "root", backgroundWorkers: true,
    members: [{ workspaceId: "web", alias: "web", cwd: directory, role: "worker" }] };
  const create = (setId: string, name = "Session") => handlers.get("workspace_set.session.create")({ setId, name }, { paseo });
  return { create, reused, handlers, hooks, paseo, save, agent, autoAgent, workspace, providers, workspaces, input, readPluginState };
}

it("rejects an unknown update ID", async () => {
  const { save, input, readPluginState } = await boot();
  await expect(save({ ...input, id: "missing" })).rejects.toThrow("不存在");
  expect((await readPluginState()).sets).toHaveLength(0);
});

it("saves collection configuration without creating a coordinator", async () => {
  const { save, input, workspaces } = await boot();
  const set = await save(input);
  expect(set.sessions).toEqual([]);
  expect(set.orchestratorAgentId).toBeNull();
  expect(workspaces.create).not.toHaveBeenCalled();
});

it("browses and binds project directories before any workspace or conversation exists", async () => {
  const { save, create, input, paseo, handlers, workspaces } = await boot();
  const project = join(directory, "orders");
  mkdirSync(project);
  const browse = handlers.get("workspace_set.project.directory");
  expect(await browse({ path: directory, browse: true }, { paseo })).toMatchObject({
    directories: expect.arrayContaining([{ name: "orders", path: join(realpathSync.native(directory), "orders") }]),
  });
  const member = { alias: "orders", cwd: project, role: "worker" };
  await expect(save({ ...input, members: [member, { ...member, cwd: project + sep + "." }] })).rejects.toThrow("已经添加");
  await expect(save({ ...input, members: [{ ...member, cwd: join(directory, "missing") }] })).rejects.toThrow("目录");
  const set = await save({ ...input, members: [member] });
  expect(set.members).toMatchObject([{ workspaceId: expect.stringMatching(/^project-/), cwd: realpathSync.native(project), intentRule: "orders" }]);
  expect(set.sessions).toEqual([]);
  expect(workspaces.create).not.toHaveBeenCalled();
  const { selectedSessionId, sessions } = await create(set.id);
  expect(sessions.find((session: { id: string }) => session.id === selectedSessionId)).toMatchObject({
    workspaceIds: [set.members[0].workspaceId], projects: {}, mode: "single",
  });
});

it("keeps an existing project's dispatch identity when saving by directory", async () => {
  const { save, input, readPluginState } = await boot();
  const set = await save({ ...input, members: [{ ...input.members[0], intentRule: "处理前端任务" }] });
  const api = join(directory, "api");
  mkdirSync(api);
  const updated = await save({ ...input, id: set.id, members: [
    { cwd: directory, alias: "Renamed", role: "worker" }, { cwd: api, alias: "api", role: "worker", intentRule: " " },
  ] });
  expect(updated.members).toMatchObject([
    { workspaceId: "web", alias: "Renamed", intentRule: "处理前端任务" }, { alias: "api", intentRule: "api" },
  ]);
  expect((await readPluginState()).sets[0].members[0].workspaceId).toBe("web");
});

it("requires a coordination session before binding an existing conversation", async () => {
  const { save, input, handlers, paseo, agent, readPluginState } = await boot();
  const set = await save(input);
  await expect(handlers.get("workspace_set.orchestrator.bind")({ setId: set.id, agentId: "router", workspaceId: "root" }, { paseo })).rejects.toThrow("请先创建协调会话");
  expect(agent.setMetadata).not.toHaveBeenCalled();
  expect((await readPluginState()).sets[0].sessions).toEqual([]);
});

it("creates independent sessions in one visible native workspace", async () => {
  const { save, create, input, workspaces, reused, readPluginState, paseo, handlers } = await boot();
  const set = await save(input);
  const first = await create(set.id, "First"), second = await create(set.id, "Second");
  expect(workspaces.create).toHaveBeenCalledOnce();
  expect(reused.agents.create).toHaveBeenCalledOnce();
  expect(first.orchestratorWorkspaceId).toBe(second.orchestratorWorkspaceId);
  expect(first.selectedSessionId).not.toBe(second.selectedSessionId);
  expect((await readPluginState()).sets[0].defaultSessionId).toBe(first.selectedSessionId);
  const { runtimeFor } = await import("../server/paseo/manager");
  const a = await runtimeFor(paseo, set.id, undefined, first.selectedSessionId);
  const b = await runtimeFor(paseo, set.id, undefined, second.selectedSessionId);
  a.pause(true);
  expect(b.paused()).toBe(false);
  const settings = (sessionId?: string) => handlers.get("workspace_set.console.settings")({ setId: set.id, sessionId }, { paseo });
  expect(await settings(first.selectedSessionId)).toMatchObject({ paused: true });
  expect(await settings(second.selectedSessionId)).toMatchObject({ paused: false });
  expect(a.store).not.toBe(b.store);
  a.store.set("test:owner", "first");
  const { closeRuntimes } = await import("../server/paseo/manager");
  await closeRuntimes();
  const restoredA = await runtimeFor(paseo, set.id, undefined, first.selectedSessionId);
  const restoredB = await runtimeFor(paseo, set.id, undefined, second.selectedSessionId);
  expect(restoredA.paused()).toBe(true);
  expect(restoredB.paused()).toBe(false);
  expect(restoredA.store.get("test:owner")).toBe("first");
  expect(restoredB.store.get("test:owner")).toBeUndefined();
});

it("names a new coordinator directory after its team and reuses the existing workspace", async () => {
  const { save, create, input, workspaces, reused } = await boot();
  const set = await save({ ...input, name: "Medicine Finder" });
  await create(set.id, "First");

  const path = join(directory, "plugin-data", "workspace-set", "coordinators", "medicine-finder");
  expect(workspaces.create).toHaveBeenCalledWith(expect.objectContaining({
    source: { kind: "directory", path }, agent: expect.objectContaining({ cwd: path }),
  }));
  reused.directory = path;
  await save({ ...input, id: set.id, name: "New Team Name", orchestratorWorkspaceId: undefined });
  await create(set.id, "Second");
  expect(workspaces.create).toHaveBeenCalledOnce();
  expect(reused.agents.create).toHaveBeenCalledWith(expect.objectContaining({ cwd: path }));
});

it("uses a predictable suffix only when the coordinator directory name is taken", async () => {
  const { save, create, input, workspaces } = await boot();
  const root = join(directory, "plugin-data", "workspace-set", "coordinators");
  const occupied = join(root, "medicine-finder");
  mkdirSync(occupied, { recursive: true });
  const note = join(occupied, "keep.txt");
  writeFileSync(note, "belongs to a different project");
  const set = await save({ ...input, name: "Medicine Finder" });
  await create(set.id);
  expect(workspaces.create).toHaveBeenCalledWith(expect.objectContaining({
    source: { kind: "directory", path: join(root, "medicine-finder-2") },
  }));
  expect(readFileSync(note, "utf8")).toBe("belongs to a different project");
});

it("uses the custom coordinator name saved before the first session", async () => {
  const { save, create, input, workspaces, readPluginState } = await boot();
  const set = await save({ ...input, name: "AI 找药助手", coordinationWorkspaceName: "Medicine Finder" });
  expect((await readPluginState()).sets[0].coordinationWorkspaceName).toBe("Medicine Finder");
  await create(set.id);
  expect(workspaces.create).toHaveBeenCalledWith(expect.objectContaining({
    title: "Medicine Finder", source: { kind: "directory", path: join(directory, "plugin-data", "workspace-set", "coordinators", "medicine-finder") },
  }));
});

it("keeps Chinese characters in the default coordinator directory name", async () => {
  const { save, create, input, workspaces } = await boot();
  const set = await save({ ...input, name: "AI 找药助手" });
  await create(set.id);
  expect(workspaces.create).toHaveBeenCalledWith(expect.objectContaining({
    source: { kind: "directory", path: join(directory, "plugin-data", "workspace-set", "coordinators", "ai-找药助手") },
  }));
});

it("keeps the collection when no provider model is ready", async () => {
  const { save, create, input, providers, workspaces, readPluginState } = await boot();
  const set = await save(input); providers.waitForReady.mockResolvedValueOnce({ entries: [] });
  await expect(create(set.id)).rejects.toThrow("模型");
  expect(workspaces.create).not.toHaveBeenCalled();
  expect((await readPluginState()).sets[0].sessions).toEqual([]);
  await create(set.id);
  expect(workspaces.create).toHaveBeenCalledWith(expect.objectContaining({
    source: { kind: "directory", path: join(directory, "plugin-data", "workspace-set", "coordinators", "test") },
  }));
});

it("does not persist a session when native creation fails", async () => {
  const { save, create, input, workspaces, readPluginState } = await boot();
  const set = await save(input); workspaces.create.mockRejectedValueOnce(new Error("host creation failed"));
  await expect(create(set.id)).rejects.toThrow("host creation failed");
  expect((await readPluginState()).sets[0].sessions).toEqual([]);
});

it("archives newly allocated resources when workspace metadata fails", async () => {
  const { save, create, input, workspace, workspaces, autoAgent, readPluginState } = await boot();
  const set = await save(input); workspace.setMetadata.mockRejectedValueOnce(new Error("workspace metadata failed"));
  await expect(create(set.id)).rejects.toThrow("workspace metadata failed");
  expect(workspaces.archive).toHaveBeenCalledWith(workspace.id);
  expect(autoAgent.archive).toHaveBeenCalledOnce();
  expect((await readPluginState()).sets[0].sessions).toEqual([]);
});

it("preserves session identity and reports activation failure", async () => {
  const { save, create, input, autoAgent, workspaces, readPluginState } = await boot();
  const set = await save(input); autoAgent.reload.mockRejectedValueOnce(new Error("reload unavailable"));
  const result = await create(set.id);
  expect(result.warning).toContain("reload unavailable");
  expect((await readPluginState()).sets[0].sessions![0].id).toBe(result.selectedSessionId);
  await save({ ...input, id: set.id, orchestratorWorkspaceId: undefined });
  expect(workspaces.create).toHaveBeenCalledOnce();
});

it("validates coordinator workspace before creating or changing metadata", async () => {
  const { save, input, agent, readPluginState } = await boot();
  await expect(save({ ...input, orchestratorWorkspaceId: "other", orchestratorAgentId: "router" })).rejects.toThrow("工作区");
  expect(agent.setMetadata).not.toHaveBeenCalled();
  expect((await readPluginState()).sets).toHaveLength(0);
});

it("does not create a collection when coordinator metadata cannot be bound", async () => {
  const { save, input, agent, readPluginState } = await boot();
  agent.setMetadata.mockRejectedValueOnce(new Error("metadata unavailable"));
  await expect(save({ ...input, orchestratorAgentId: "router" })).rejects.toThrow("metadata unavailable");
  expect((await readPluginState()).sets).toHaveLength(0);
});

it("creates a bound collection in one save and preserves the binding on ordinary updates", async () => {
  const { save, input, agent, readPluginState } = await boot();
  const set = await save({ ...input, orchestratorAgentId: "router" });
  expect(set.orchestratorAgentId).toBe("router");
  expect(agent.setMetadata).toHaveBeenCalledWith({ "workspace-set/role": "orchestrator", "workspace-set.setId": set.id });
  expect(agent.reload).toHaveBeenCalledOnce();
  expect((await readPluginState()).sets[0].orchestratorAgentId).toBe("router");
  const edited = await save({ ...input, id: set.id, name: "Renamed" });
  expect(edited).toMatchObject({ name: "Renamed", orchestratorAgentId: "router" });
  expect(agent.reload).toHaveBeenCalledOnce();
  await expect(save({ ...input, id: set.id, orchestratorWorkspaceId: "other" })).rejects.toThrow("工作区");
  expect((await readPluginState()).sets[0].orchestratorWorkspaceId).toBe("root");
});

it("does not bind the same coordinator to two collections during concurrent creates", async () => {
  const { save, input, agent, readPluginState } = await boot();
  const results = await Promise.allSettled([save({ ...input, orchestratorAgentId: "router" }), save({ ...input, name: "Other", orchestratorAgentId: "router" })]);
  expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
  const sets = (await readPluginState()).sets;
  expect(sets).toHaveLength(1);
  expect(agent.setMetadata).toHaveBeenCalledOnce();
  expect(agent.setMetadata).toHaveBeenCalledWith(expect.objectContaining({ "workspace-set.setId": sets[0].id }));
});

it("rejects using a task worker as coordinator", async () => {
  const { save, input, agent, readPluginState } = await boot();
  agent.refresh.mockResolvedValueOnce({ agent: { id: "router", workspaceId: "root", provider: "codex", metadata: { "workspace-set/role": "worker" } } } as any);
  await expect(save({ ...input, orchestratorAgentId: "router" })).rejects.toThrow("Worker");
  expect((await readPluginState()).sets).toHaveLength(0);
  expect(agent.setMetadata).not.toHaveBeenCalled();
});

it("includes project tickets without Workers in the topology and session ticket list", async () => {
  const { save, create, input, paseo, handlers } = await boot();
  const set = await save({ ...input, members: [...input.members, { ...input.members[0], workspaceId: "api", alias: "api" }] });
  const { selectedSessionId: sessionId } = await create(set.id);
  const { selectedSessionId: otherSessionId } = await create(set.id, "Other");
  const { currentState, hierarchyFor, runtimeFor } = await import("../server/paseo/manager");
  const root = await runtimeFor(paseo, set.id, undefined, sessionId);
  const other = await runtimeFor(paseo, set.id, undefined, otherSessionId);
  const parent = root.dispatch("web", "Build");
  other.dispatch("web", "Other session");
  await root.idle();
  const hierarchy = await hierarchyFor(paseo, set.id, sessionId);
  const { triggerId } = await hierarchy.delegate(parent.ticketId, "web", "Build API", "build-api");
  const project = await runtimeFor(paseo, set.id, undefined, sessionId, "web");
  const { ticketId } = project.engine.decide(triggerId, { kind: "accept", title: "Build API", scope: "Build API", reason: { code: "explicitRouted" } });
  project.passes.request();
  await project.idle();
  expect(project.worker(ticketId!)).toBeUndefined();
  expect((await currentState(paseo, { sessionId })).sets[0].runtimeTickets).toEqual(expect.arrayContaining([
    expect.objectContaining({ ticketId: parent.ticketId, coordinator: true, agentId: undefined }),
    expect.objectContaining({ ticketId, workspaceId: "web", status: "failed", agentId: undefined }),
  ]));
  expect((await currentState(paseo, { sessionId, projectId: "web" })).sets[0].runtimeTickets?.map(ticket => ticket.ticketId)).toEqual([ticketId]);

  const scope = { setId: set.id, sessionId };
  const list = (params: object) => handlers.get("workspace_set.console.tickets")({ ...scope, state: "open", offset: 0, limit: 20, ...params }, { paseo });
  const detail = (params: object) => handlers.get("workspace_set.console.ticket")({ ...scope, id: ticketId, ...params }, { paseo });
  expect(await list({ limit: 1 })).toMatchObject({ total: 2, next_offset: 1 });
  expect((await list({ projectId: "web" })).items.map((item: { id: string }) => item.id)).toEqual([ticketId]);
  expect((await list({ sessionId: otherSessionId })).items.map((item: { id: string }) => item.id)).not.toContain(ticketId);
  expect(await detail({})).toMatchObject({ ticket: { id: ticketId, stage: { stage: "person", action: "failed" } } });
  expect(await detail({ sessionId: otherSessionId })).toEqual({ ticket: null });
  await handlers.get("workspace_set.console.ticket.stop")({ ...scope, ticketId }, { paseo });
  expect(await list({ state: "ended" })).toMatchObject({ total: 1, items: [{ id: ticketId, ended: { outcome: "stopped" } }] });
});

it("keeps project requester identity in sync after replacing the main coordinator", async () => {
  const { save, create, input, paseo, handlers, agent, reused, readPluginState } = await boot();
  const set = await save({ ...input, members: [...input.members, { ...input.members[0], workspaceId: "api", alias: "api" }] });
  const defaultSession = await create(set.id, "Default");
  const session = await create(set.id, "Second");
  expect(session.sessions!.find(item => item.id === session.selectedSessionId)!.projects).toEqual({});
  expect(reused.agents.create).toHaveBeenCalledOnce();
  const { runtimeFor, hierarchyFor } = await import("../server/paseo/manager");
  const root = await runtimeFor(paseo, set.id, undefined, session.selectedSessionId);
  const parent = root.dispatch("web", "Build"); await root.idle();
  expect(reused.agents.create).toHaveBeenCalledOnce();
  const hierarchy = await hierarchyFor(paseo, set.id, session.selectedSessionId);
  const first = await hierarchy.delegate(parent.ticketId, "web", "First", "first");
  expect(reused.agents.create).toHaveBeenCalledTimes(2);
  expect((await readPluginState()).sets[0].sessions!.find(item => item.id === defaultSession.selectedSessionId)!.projects).toEqual({});
  const project = await runtimeFor(paseo, set.id, undefined, session.selectedSessionId, "web");
  await handlers.get("workspace_set.orchestrator.bind")({ setId: set.id, sessionId: session.selectedSessionId, agentId: "router", workspaceId: "root" }, { paseo });
  expect((await readPluginState()).sets[0].sessions!.find(item => item.id === defaultSession.selectedSessionId)!.agentId).toBe(defaultSession.orchestratorAgentId);
  expect(root.worker(parent.ticketId)?.agentId).toBe("router");
  expect(project.engine.decide(first.triggerId, { kind: "accept", title: "First", scope: "First", reason: { code: "explicitRouted" } }).ticketId).toBeTruthy();
  root.engine.note(parent.ticketId, "Replacement coordinator input"); root.passes.request(); await root.idle();
  expect(agent.send.mock.calls.some(call => String(call[0]).includes("Replacement coordinator input"))).toBe(true);
  await expect(hierarchy.delegate(parent.ticketId, "web", "Second", "second")).resolves.toMatchObject({ requestId: "second" });
  expect(reused.agents.create).toHaveBeenCalledTimes(2);
  expect(() => project.submit("web", "Old requester", { parentTicketId: parent.ticketId, requesterAgentId: session.selectedSessionId! })).toThrow("委派");
  await expect(handlers.get("workspace_set.console.dispatch")({ setId: set.id, sessionId: session.selectedSessionId, projectId: "web", workspaceId: "web", text: "Orphan" }, { paseo })).rejects.toThrow("总任务");
});


it("opens new root agents before registration and injects tools only after persistence and reload", async () => {
  const { save, create, input, workspaces, workspace, reused, autoAgent, hooks, paseo, readPluginState } = await boot();
  const set = await save(input), opened: any[] = [];
  let creating: any;
  const initialOpen = async (options: any) => {
    creating = options;
    const state = await readPluginState();
    expect(state.sets[0].sessions?.some(session => session.id === options.agentId)).toBe(false);
    expect(await hooks.get("agent.open.before")({ request: { agentId: options.agentId, metadata: options.metadata, tools: [], appendSystemPrompt: [] } }, { paseo })).toBeUndefined();
  };
  workspaces.create.mockImplementation(async (options: any) => { await initialOpen(options.agent); return workspace; });
  reused.agents.create.mockImplementation(async (options: any) => { await initialOpen(options); return {}; });
  autoAgent.reload.mockImplementation(async () => {
    opened.push(await hooks.get("agent.open.before")({ request: { agentId: creating.agentId, metadata: creating.metadata, tools: [], appendSystemPrompt: [] } }, { paseo }));
  });
  const first = await create(set.id, "First"), second = await create(set.id, "Second");
  expect(first.warning).toBeUndefined(); expect(second.warning).toBeUndefined();
  expect(opened).toHaveLength(2);
  for (const request of opened) expect(request.tools.some((tool: any) => tool.name === "dispatch_to_workspace")).toBe(true);
  expect((await readPluginState()).sets[0].sessions).toHaveLength(2);
  expect(first.orchestratorWorkspaceId).toBe(second.orchestratorWorkspaceId);
});

it("opens project coordinators before their mapping exists and injects the project scope after registration", async () => {
  const { save, create, input, reused, autoAgent, hooks, paseo, readPluginState } = await boot();
  const set = await save({ ...input, members: [...input.members, { ...input.members[0], workspaceId: "api", alias: "api" }] });
  const session = await create(set.id);
  let creating: any, reopened: any;
  reused.agents.create.mockImplementation(async (options: any) => {
    creating = options;
    expect((await readPluginState()).sets[0].sessions![0].projects.web).toBeUndefined();
    expect(await hooks.get("agent.open.before")({ request: { agentId: options.agentId, metadata: options.metadata, tools: [], appendSystemPrompt: [] } }, { paseo })).toBeUndefined();
    return {};
  });
  autoAgent.reload.mockImplementation(async () => {
    reopened = await hooks.get("agent.open.before")({ request: { agentId: creating.agentId, metadata: creating.metadata, tools: [], appendSystemPrompt: [] } }, { paseo });
  });
  const { projectRuntimeFor } = await import("../server/paseo/manager");
  const runtime = await projectRuntimeFor(paseo, set.id, session.selectedSessionId!, "web");
  expect(runtime.projectId).toBe("web");
  expect(reopened.tools.some((tool: any) => tool.name === "dispatch_to_workspace")).toBe(true);
  expect(reopened.tools.some((tool: any) => tool.name === "collection_delegate")).toBe(false);
  expect(reopened.appendSystemPrompt.join("\n")).toContain("You coordinate one project");
});

it("dispatches a selected project from the panel without requiring the root agent to delegate", async () => {
  const { save, create, input, handlers, paseo, reused, autoAgent, readPluginState } = await boot();
  const set = await save({ ...input, members: [...input.members, { ...input.members[0], workspaceId: "api", alias: "api" }] });
  const session = await create(set.id);
  const sessionId = session.selectedSessionId!;
  const dispatch = handlers.get("workspace_set.console.dispatch");
  const { hierarchyFor, runtimeFor } = await import("../server/paseo/manager");
  const { ticketId } = await dispatch({ setId: set.id, sessionId, workspaceId: "api", text: "Repair API pagination" }, { paseo });
  const root = await runtimeFor(paseo, set.id, undefined, sessionId);
  await root.idle();
  const projects = (await readPluginState()).sets[0].sessions![0].projects;
  expect(Object.keys(projects)).toEqual(["api"]);
  expect(reused.agents.create).toHaveBeenCalledOnce();
  const hierarchy = await hierarchyFor(paseo, set.id, sessionId);
  const [delegation] = await hierarchy.status(ticketId);
  expect(delegation.workspaceId).toBe("api");
  await expect(hierarchy.delegate(ticketId, "web", "Work elsewhere")).rejects.toThrow("指定项目");
  await expect(hierarchy.delegate(ticketId, "api", "Try again", "another-id")).resolves.toMatchObject({ triggerId: delegation.triggerId });
  expect(await hierarchy.status(ticketId)).toHaveLength(1);
  expect(autoAgent.send.mock.calls.flat().join("\n")).toContain("project_delegation");
});

it("mounts a session-scoped project directory with project coordinator roles on the root agent", async () => {
  const { save, create, input, hooks, paseo } = await boot();
  const members = [...input.members, { ...input.members[0], workspaceId: "api", alias: "api" }];
  const set = await save({ ...input, members });
  const session = await create(set.id);
  await save({ ...input, id: set.id, orchestratorWorkspaceId: undefined, members: [
    ...members, { ...input.members[0], workspaceId: "other", alias: "another-session-project" },
  ] });
  const metadata = { "workspace-set/role": "orchestrator", "workspace-set.setId": set.id, "workspace-set.sessionId": session.selectedSessionId };
  const opened = await hooks.get("agent.open.before")({ request: { agentId: session.orchestratorAgentId, metadata, tools: [], appendSystemPrompt: [] } }, { paseo });
  expect(opened.tools.map((tool: any) => tool.name)).toContain("list_team_projects");
  const list = opened.tools.find((tool: any) => tool.name === "list_team_projects");
  const result = await list.execute({}, { agent: { id: session.orchestratorAgentId, metadata }, paseo });
  expect(result.structuredContent.projects).toMatchObject([
    { alias: "web", role: "project_coordinator", coordinatorAgentId: null },
    { alias: "api", role: "project_coordinator", coordinatorAgentId: null },
  ]);
  expect(opened.appendSystemPrompt.join("\n")).not.toContain("another-session-project");
});

it("keeps plan briefs in the submitting session and sends decisions back without answering native permissions", async () => {
  const { save, create, input, hooks, handlers, paseo, autoAgent } = await boot();
  const set = await save({ ...input, members: [...input.members, { ...input.members[0], workspaceId: "api", alias: "api" }] });
  const first = await create(set.id, "First"), second = await create(set.id, "Second");
  const sessionId = second.selectedSessionId!;
  const { currentState, projectRuntimeFor } = await import("../server/paseo/manager");
  const project = await projectRuntimeFor(paseo, set.id, sessionId, "web");
  const agent = { id: second.orchestratorAgentId, metadata: {
    "workspace-set/role": "orchestrator", "workspace-set.setId": set.id, "workspace-set.sessionId": sessionId,
  } };
  const opened = await hooks.get("agent.open.before")({ request: { agentId: agent.id, metadata: agent.metadata, tools: [] } }, { paseo });
  const submit = opened.tools.find((tool: any) => tool.name === "brief_submit");
  const { structuredContent: { attentionId } } = await submit.execute({ title: "联调", detail: "同步接口" }, { agent, paseo });
  const view = async (sessionId: string, projectId?: string) => (await currentState(paseo, { sessionId, projectId })).sets[0].attentions;
  expect(await view(first.selectedSessionId!)).toEqual([]);
  expect(await view(sessionId, project.projectId)).toEqual([]);
  expect(await view(sessionId)).toMatchObject([{ id: attentionId, source: "brief", agentId: agent.id,
    workspaceId: second.orchestratorWorkspaceId, detail: "同步接口", status: "pending" }]);
  const resolve = handlers.get("workspace_set.attention.resolve");
  const inputDecision = { setId: set.id, sessionId, attentionId, decision: "deny", message: "补充接口定义" };
  await expect(resolve({ ...inputDecision, projectId: "web" }, { paseo })).rejects.toThrow("当前会话");
  autoAgent.send.mockRejectedValueOnce(new Error("offline"));
  await expect(resolve(inputDecision, { paseo })).rejects.toThrow("offline");
  expect((await view(sessionId))[0].status).toBe("pending");
  await resolve(inputDecision, { paseo });
  expect((await view(sessionId))[0].status).toBe("deny");
  const [text, delivery] = autoAgent.send.mock.calls.at(-1)! as unknown as [string, unknown];
  expect(JSON.parse(text)).toMatchObject({ kind: "brief_decision", attentionId, decision: "deny", message: "补充接口定义" });
  expect(delivery).toMatchObject({ activeTurnBehavior: "queue" });
  await expect(resolve(inputDecision, { paseo })).rejects.toThrow("已处理");
});

it("shows pending native approvals from coordinators only in their own session and project", async () => {
  const { save, create, input, hooks, handlers, paseo, autoAgent } = await boot();
  const set = await save({ ...input, members: [...input.members, { ...input.members[0], workspaceId: "api", alias: "api" }] });
  const first = await create(set.id, "First"), second = await create(set.id, "Second");
  const { projectRuntimeFor } = await import("../server/paseo/manager");
  const project = await projectRuntimeFor(paseo, set.id, second.selectedSessionId!, "web");
  const agent = (id: string, projectId?: string) => ({ id, title: null, workspaceId: second.orchestratorWorkspaceId, metadata: {
    "workspace-set.setId": set.id, "workspace-set.sessionId": second.selectedSessionId,
    "workspace-set/role": "orchestrator", "workspace-set.projectId": projectId,
  } });
  const root = agent(second.orchestratorAgentId!), child = agent(project.coordinatorAgentId!, "web");
  const request = async (owner: ReturnType<typeof agent>, id: string, kind: string, actions?: object[]) =>
    hooks.get("agent.permission.before")({ agent: owner, request: { id, provider: "codex", name: kind, kind, actions } }, { paseo });
  await request(root, "root-permission", "tool");
  await request(child, "project-plan", "plan", [{ id: "implement", label: "Implement", behavior: "allow" }]);
  await request(child, "project-plan", "plan");
  await request(agent("old-or-unrelated-agent"), "foreign-permission", "tool");

  const { currentState } = await import("../server/paseo/manager");
  const firstView = (await currentState(paseo, { sessionId: first.selectedSessionId })).sets[0];
  const secondView = (await currentState(paseo, { sessionId: second.selectedSessionId })).sets[0];
  const projectView = (await currentState(paseo, { sessionId: second.selectedSessionId, projectId: "web" })).sets[0];
  expect(firstView.attentions).toEqual([]);
  expect(secondView.attentions.map(item => item.requestId)).toEqual(["root-permission", "project-plan"]);
  expect(projectView.attentions).toMatchObject([{ requestId: "project-plan", inConversationOnly: true }]);

  const respondToPermission = vi.fn(async (_response: unknown) => {});
  Object.assign(autoAgent, { respondToPermission });
  const resolve = handlers.get("workspace_set.attention.resolve");
  const rootApproval = secondView.attentions[0]!;
  await expect(resolve({ setId: set.id, sessionId: first.selectedSessionId, attentionId: rootApproval.id, decision: "allow" }, { paseo })).rejects.toThrow("当前会话");
  await expect(resolve({ setId: set.id, sessionId: second.selectedSessionId, attentionId: projectView.attentions[0]!.id, decision: "allow" }, { paseo })).rejects.toThrow("原对话");
  expect(respondToPermission).not.toHaveBeenCalled();
  await resolve({ setId: set.id, sessionId: second.selectedSessionId, attentionId: rootApproval.id, decision: "allow" }, { paseo });
  expect(respondToPermission).toHaveBeenCalledWith({ requestId: "root-permission", response: { behavior: "allow" } });
  await hooks.get("agent.permission.after")({ agent: child, requestId: "project-plan", resolution: { behavior: "deny" } });
  expect((await currentState(paseo, { sessionId: second.selectedSessionId })).sets[0].attentions.map(item => item.status)).toEqual(["allow", "deny"]);
});

it("does not decorate unknown or foreign coordinator identities", async () => {
  const { save, input, hooks, paseo } = await boot();
  const set = await save(input);
  await expect(hooks.get("agent.open.before")({ request: { agentId: "foreign", metadata: { "workspace-set/role": "orchestrator", "workspace-set.setId": set.id, "workspace-set.sessionId": "another-session" }, tools: [], appendSystemPrompt: [] } }, { paseo })).resolves.toBeUndefined();
});
