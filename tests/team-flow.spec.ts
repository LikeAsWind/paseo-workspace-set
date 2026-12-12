import { expect, it, vi } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { initRepository } from "./git-fixture";
import { boot, directory } from "./team-fixture";

async function setup(multi = true, git = true) {
  const h = await boot();
  const { create, save, paseo, handlers, hooks, input, autoAgent } = h;
  Object.assign(autoAgent, { backgroundWork: { list: async () => [], stop: async () => {} } });
  paseo.agents.create = vi.fn(async () => ({}));
  const call = (name: string, data: any) => handlers.get("workspace_set." + name)(data, { paseo });
  const web = (await call("project.directory.create", { location: directory, name: "web" })).path;
  const api = (await call("project.directory.create", { location: directory, name: "api" })).path;
  if (git) initRepository(web);
  const members = [
    { cwd: web, alias: "web", role: "worker" },
    { cwd: api, alias: "api", role: "worker" },
  ];
  const set = await save({ ...input, members: members.slice(0, multi ? 2 : 1) });
  const session = await create(set.id);
  const scope = { setId: set.id, sessionId: session.selectedSessionId };
  const { currentState, runtimeFor, hierarchyFor } = await import("../server/paseo/manager");
  const root = await runtimeFor(paseo, set.id, undefined, scope.sessionId);
  const state = async () => (await currentState(paseo, { sessionId: scope.sessionId })).sets[0];
  const wid = set.members[0].workspaceId;
  const dispatch = async () => {
    const target = { requestId: crypto.randomUUID(), target: { kind: "project", workspaceId: wid } };
    const ret = await call("console.dispatch", { ...scope, ...target, text: "Build" });
    await root.idle();
    return ret.ticketId;
  };
  const tools = async (agent: any) => {
    const res = await hooks.get("agent.open.before")(
      { request: { agentId: agent.id, metadata: agent.metadata, tools: [], appendSystemPrompt: [] } },
      { paseo },
    );
    return (name: string, args: any) => res.tools.find((t: any) => t.name === name).execute(args, { agent, paseo });
  };
  return { ...h, root, scope, dispatch, call, wid, session, set, state, members, runtimeFor, hierarchyFor, tools };
}

it("registration", async () => {
  const { handlers } = await boot();
  const contracts = await import("../shared/rpc");
  const names = Object.values(contracts)
    .map((r) => r?.name)
    .filter((n) => typeof n === "string" && n.startsWith("workspace_set."));
  expect(names.filter((n) => !handlers.has(n))).toEqual([]);
  expect(handlers.has("workspace_set.orchestrator.unbind")).toBe(false);
});
it("non-Git project", async () => {
  const { call, scope, wid, root } = await setup(false, false);
  const request = { ...scope, requestId: "one", target: { kind: "project", workspaceId: wid }, text: "Build" };
  await expect(call("console.dispatch", request)).rejects.toThrow("Git");
  expect(root.store.tickets.list()).toHaveLength(0);
});
it("pause then resume a session", async () => {
  const { dispatch, root, call, scope } = await setup();
  const id = await dispatch();
  await call("workers.pause", scope);
  await call("console.executor.pause", { ...scope, paused: false });
  expect(root.store.tickets.get(id)?.ended).toBeFalsy();
  expect(root.paused()).toBe(false);
});
it("project addition and concurrency change", async () => {
  const { input, set, members, save, state } = await setup(false, false);
  await save({ ...input, id: set.id, orchestratorWorkspaceId: undefined, maxConcurrentWorkers: 8, members });
  const after = await state();
  expect(after.members.length).toBe(1);
  expect(after.effectiveMaxWorkers).toBe(4);
});
it("existing pending brief + multi-project dispatch to real git + worker tool report", async () => {
  const { dispatch, root, tools, call, state, session, scope, set, wid, paseo, runtimeFor, hierarchyFor, autoAgent } =
    await setup(true, true);
  const rt = await tools({
    id: session.orchestratorAgentId,
    metadata: { "workspace-set/role": "orchestrator", "workspace-set.setId": set.id, "workspace-set.sessionId": scope.sessionId },
  });
  await rt("brief_submit", { title: "Build plan", detail: "Build" });
  const id = await dispatch();
  const hierarchy = await hierarchyFor(paseo, set.id, scope.sessionId);
  const [rel] = await hierarchy.status(id);
  const project = await runtimeFor(paseo, set.id, undefined, scope.sessionId, wid);
  await project.idle();
  const overview = await call("console.overview", scope);
  expect(overview.executor.running).toBe(0);
  expect(overview.executor.idle).toBe(4);
  const { ticketId: child } = project.engine.decide(rel.triggerId, {
    kind: "accept",
    title: "UniqueChild",
    scope: "implement",
    reason: { code: "explicitRouted" },
  });
  project.passes.request();
  await project.idle();
  const worker = paseo.agents.create.mock.calls.at(-1)?.[0];
  expect(worker?.agentId).toBeTruthy();
  const view = await state();
  expect(view.members[0].workerAgentId).toBe(worker.agentId);
  expect((await call("console.search", { ...scope, q: "UniqueChild" })).tickets[0]).toMatchObject({ projectId: wid });
  const threads = await call("console.threads", { ...scope, filter: "all", offset: 0, limit: 10 });
  expect(threads.items.some((row) => row.projectId === wid)).toBe(true);
  const decisions = await call("console.decisions", { ...scope, kinds: ["work"], offset: 0, limit: 10 });
  expect(decisions.items.some((row) => row.projectId === wid && row.ticketId === child)).toBe(true);
  const topology = await rt("get_set_topology", {});
  expect(topology.structuredContent.tickets.some((row) => row.id === child && row.projectId === wid)).toBe(true);
  await call("wire.toggle", { ...scope, workspaceId: wid, enabled: false });
  const tool = await tools({ id: worker.agentId, metadata: worker.metadata });
  expect(() =>
    project.store.atomic(() => {
      project.engine.report(child!, { state: "progress", summary: "rolled back" });
      throw new Error("rollback");
    }),
  ).toThrow("rollback");
  await tool("orchestrator_report", { state: "ready", summary: "worker ready" });
  await project.idle();
  const history = root.events.query({ sessionId: scope.sessionId, order: "desc", limit: 200 }).items;
  expect(history.filter((e: any) => e.ticketId === child && e.eventType === "agent.report")).toHaveLength(1);
  const delivery = await call("console.delivery", { ...scope, ticketId: id });
  expect(delivery.items).toHaveLength(1);
  expect(delivery.items[0].ticketId).toEqual(child);
  expect(autoAgent.send.mock.calls.filter((c) => JSON.stringify(c).includes("project_report"))).toHaveLength(1);
  await hierarchy.finish(id, "done");
  expect(root.store.tickets.get(id).ended?.outcome).toBe("completed");
});

it("disconnect and reconnect isolate sessions and keep their pause state", async () => {
  const { create, call, scope, wid, set, dispatch, root, paseo, runtimeFor } = await setup();
  const session2 = await create(set.id, "Another session");
  const r2 = await runtimeFor(paseo, set.id, undefined, session2.selectedSessionId);
  const id = await dispatch();
  const id2 = r2.dispatch(wid, "Second session").ticketId;
  await r2.idle();
  root.pause(true);
  await call("wire.toggle", { ...scope, workspaceId: wid, enabled: false });
  await root.idle();
  await r2.idle();
  expect(root.allowedWorkspace(wid)).toBe(false);
  expect(r2.allowedWorkspace(wid)).toBe(true);
  await call("wire.toggle", { ...scope, workspaceId: wid, enabled: true });
  expect(root.paused()).toBe(true);
  expect(root.store.tickets.get(id)?.ended).toBeFalsy();
  expect(r2.store.tickets.get(id2)?.ended).toBeFalsy();
});
it("project decides ignore after targeted dispatch", async () => {
  const { dispatch, root, scope, wid, set, paseo, runtimeFor, hierarchyFor, autoAgent } = await setup();
  const id = await dispatch();
  const hierarchy = await hierarchyFor(paseo, set.id, scope.sessionId);
  const [rel] = await hierarchy.status(id);
  const project = await runtimeFor(paseo, set.id, undefined, scope.sessionId, wid);
  await project.idle();
  project.engine.decide(rel.triggerId, { kind: "ignore", reason: "Project does not own this" });
  project.passes.request();
  await project.idle();
  const repeat = await hierarchy.delegate(id, wid, "try again", "fresh-id");
  expect(repeat.triggerId).toBe(rel.triggerId);
  expect((await hierarchy.status(id))[0].phase).toBe("rejected");
  const next = await hierarchy.retry(id, rel.triggerId, "retry");
  expect(next.triggerId).not.toBe(rel.triggerId);
  expect((await hierarchy.retry(id, rel.triggerId, "retry")).triggerId).toBe(next.triggerId);
  await expect(hierarchy.finish(id, "not done")).rejects.toThrow("尚未全部完成");
  expect(await hierarchy.status(id)).toHaveLength(1);
  expect(JSON.stringify(autoAgent.send.mock.calls)).toContain("project_report");
});
it("Windows real project with nested files", async () => {
  const { dispatch, scope, wid, set, paseo, runtimeFor, hierarchyFor } = await setup(true, true);
  const web = set.members[0].cwd;
  const path = join(web, "src", "main", "java", "com", "example", "feature");
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, "ExampleController.java"), "class ExampleController {}");
  const run = (a: string[]) => execFileSync("git", ["-C", web, ...a], { windowsHide: true });
  run(["add", "."]);
  run(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", "demo"]);
  const id = await dispatch();
  const hierarchy = await hierarchyFor(paseo, set.id, scope.sessionId);
  const [rel] = await hierarchy.status(id);
  const project = await runtimeFor(paseo, set.id, undefined, scope.sessionId, wid);
  await project.idle();
  const { ticketId: child } = project.engine.decide(rel.triggerId, {
    kind: "accept",
    title: "UniqueChild",
    scope: "implement",
    reason: { code: "explicitRouted" },
  });
  project.passes.request();
  await project.idle();
  expect(project.worker(child!)?.agentId).toBeTruthy();
});
it("replace members after taking session snapshot", async () => {
  const { set, members, save, state, input } = await setup(false, false);
  await save({ ...input, id: set.id, orchestratorWorkspaceId: undefined, members: members.slice(1) });
  const after = await state();
  expect(after.members[0]).toMatchObject({ alias: "web", wireEnabled: false, archived: true });
});

it("notify mentioned coordinators and exclude control tasks from contract sync", async () => {
  const { dispatch, root, tools, call, state, session, scope, set, wid, paseo, runtimeFor, hierarchyFor, autoAgent } =
    await setup();
  const rt = await tools({
    id: session.orchestratorAgentId,
    metadata: { "workspace-set/role": "orchestrator", "workspace-set.setId": set.id, "workspace-set.sessionId": scope.sessionId },
  });
  const id = await dispatch();
  const project = await runtimeFor(paseo, set.id, undefined, scope.sessionId, wid);
  await project.idle();
  const sent = autoAgent.send.mock.calls.length;
  await rt("blackboard_post", { title: "Build notice", body: "test notification", type: "update", mentions: [wid] });
  await project.idle();
  await root.idle();
  const p = await tools({
    id: project.coordinatorAgentId,
    metadata: {
      "workspace-set/role": "orchestrator",
      "workspace-set.setId": set.id,
      "workspace-set.sessionId": scope.sessionId,
      "workspace-set.projectId": wid,
    },
  });
  const listed = await p("blackboard_list", { limit: 20 });
  const wid2 = set.members[1].workspaceId;
  initRepository(set.members[1].cwd);
  await call("console.dispatch", { ...scope, workspaceId: wid2, text: "second" });
  await root.idle();
  await call("contract.upsert", { ...scope, key: "v1", body: "test", updatedBy: "demo" });
  const sync = await call("contracts.sync", { ...scope, projectId: wid });
  expect(sync.notifiedWorkers).toBe(0);
  expect(autoAgent.send.mock.calls.slice(sent).some((call) => JSON.stringify(call).includes("test notification"))).toBe(true);
  expect(listed.structuredContent.unreadCount).toBe(1);
});
it("single session direct dispatch to real Git", async () => {
  const { dispatch, root, paseo, tools, autoAgent } = await setup(false, true);
  const id = await dispatch();
  const worker = paseo.agents.create.mock.calls.at(-1)?.[0];
  expect(worker?.agentId).toBeTruthy();
  const tool = await tools({ id: worker.agentId, metadata: worker.metadata });
  await tool("orchestrator_report", { state: "ready", summary: "test" });
  await root.idle();
  expect(root.store.tickets.get(id)?.ended?.outcome).toBe("completed");
});

it("keeps team requests independent from members and enforces the exact approved plan", async () => {
  const { scope, call, root, session, set, wid, tools, hierarchyFor, paseo } = await setup(true, true);
  const request = { ...scope, target: { kind: "team" }, requestId: "request-1", text: "Plan" };
  const { ticketId, triggerId } = await call("console.dispatch", request);
  await root.idle();
  expect(await call("console.dispatch", request)).toEqual({ ticketId, triggerId });
  expect(root.store.triggers.get(triggerId)?.meta.workspaceId).toBeUndefined();
  const hierarchy = await hierarchyFor(paseo, set.id, scope.sessionId);
  await expect(hierarchy.delegate(ticketId, wid, "Implement")).rejects.toThrow("审批");
  const tool = await tools({
    id: session.orchestratorAgentId,
    metadata: {
      "workspace-set/role": "orchestrator",
      "workspace-set.setId": set.id,
      "workspace-set.sessionId": scope.sessionId,
    },
  });
  const plan = {
    parent_ticket_id: ticketId,
    title: "Plan",
    detail: "First",
    projects: [{ workspace_id: wid, text: "Implement" }],
  };
  const first = await tool("brief_submit", plan);
  await expect(hierarchy.delegate(ticketId, wid, "Implement")).rejects.toThrow("审批");
  await call("attention.resolve", {
    ...scope,
    attentionId: first.structuredContent.attentionId,
    decision: "deny",
    message: "revise",
  });
  await expect(hierarchy.delegate(ticketId, wid, "Implement")).rejects.toThrow("审批");
  const second = await tool("brief_submit", { ...plan, detail: "Second" });
  await call("attention.resolve", { ...scope, attentionId: second.structuredContent.attentionId, decision: "allow" });
  await expect(hierarchy.delegate(ticketId, wid, "Other")).rejects.toThrow("计划");
  await expect(hierarchy.delegate(ticketId, wid, "Implement")).resolves.toMatchObject({ workspaceId: wid });
  expect(await hierarchy.status(ticketId)).toHaveLength(1);
});

it("accepts only reviewed, clean revisions and invalidates stale receipts", async () => {
  const { scope, call, dispatch, root, paseo, tools } = await setup(false, true);
  const ticketId = await dispatch();
  const worker = paseo.agents.create.mock.calls.at(-1)[0];
  const tool = await tools({ id: worker.agentId, metadata: worker.metadata });
  const path = root.worker(ticketId)!.directory;
  const inspect = async () => (await call("console.delivery", { ...scope, ticketId })).items[0];
  const first = await inspect();
  const commit = () => {
    execFileSync("git", ["-C", path, "add", "."], { windowsHide: true });
    execFileSync(
      "git",
      ["-C", path, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", "demo"],
      { windowsHide: true },
    );
  };
  writeFileSync(join(path, "changed.txt"), "example");
  expect((await inspect()).files).toContain("changed.txt");
  commit();
  await tool("orchestrator_report", { state: "ready", summary: "Ready" });
  await root.idle();
  const accept = (head: string) =>
    call("console.delivery.accept", { ...scope, ticketId, head, verification: "Reviewed generated file" });
  await expect(accept(first.head)).rejects.toThrow("变更");
  const current = await inspect();
  expect(current.base).toBe(first.head);
  expect(current.integrated).toBe(false);
  await accept(current.head);
  expect((await inspect()).acceptance.verification).toContain("Reviewed");
  writeFileSync(join(path, "changed.txt"), "new");
  expect((await inspect()).acceptance).toBeUndefined();
  commit();
  expect((await inspect()).acceptance).toBeUndefined();
});

it("requires an explanation for work without code changes", async () => {
  const { scope, call, dispatch, root } = await setup(false, true);
  const ticketId = await dispatch();
  root.report(ticketId, { state: "ready", summary: "No changes" });
  const item = (await call("console.delivery", { ...scope, ticketId })).items[0];
  const input = { ...scope, ticketId, head: item.head, verification: "Reviewed report" };
  await expect(call("console.delivery.accept", input)).rejects.toThrow("原因");
  await call("console.delivery.accept", { ...input, noChangeReason: "Analysis only" });
  expect((await call("console.delivery", { ...scope, ticketId })).items[0].acceptance.noChangeReason).toBe("Analysis only");
});

it("keeps local project pauses across a session pause, and stops only a confirmed set of tickets", async () => {
  const { scope, wid, call, root, dispatch, paseo, runtimeFor } = await setup();
  const id = await dispatch();
  const project = await runtimeFor(paseo, scope.setId, undefined, scope.sessionId, wid);
  const pause = (paused: boolean, projectId?: string) => call("console.executor.pause", { ...scope, paused, projectId });
  await pause(true);
  expect(project.paused()).toBe(true);
  await pause(true, wid);
  await pause(false);
  expect(project.paused()).toBe(true);
  await pause(false, wid);
  expect(project.paused()).toBe(false);
  await expect(call("session.stop", { ...scope, ticketIds: ["stale"] })).rejects.toThrow("变更");
  expect(root.store.tickets.get(id)?.ended).toBeFalsy();
  await call("session.stop", { ...scope, ticketIds: [id] });
  expect(root.store.tickets.get(id)?.ended?.outcome).toBe("stopped");
});

it("checks subdirectories, empty repositories and missing paths before dispatch", async () => {
  const { call, members } = await setup(true, true);
  const check = (path: string) => call("project.readiness", { path });
  const subdir = join(members[0].cwd, "subdir");
  mkdirSync(subdir);
  expect((await check(subdir)).message).toContain("根目录");
  execFileSync("git", ["-C", members[1].cwd, "init", "-b", "main"], { windowsHide: true });
  expect((await check(members[1].cwd)).message).toContain("首次提交");
  expect((await check(join(subdir, "missing"))).ready).toBe(false);
});

it.each(["blocked", "failed"] as const)("publishes the actual %s tool report exactly once", async (state) => {
  const { scope, dispatch, root, paseo, tools } = await setup(false, true);
  const id = await dispatch();
  const worker = paseo.agents.create.mock.calls.at(-1)[0];
  const tool = await tools({ id: worker.agentId, metadata: worker.metadata });
  await tool("orchestrator_report", { state, summary: "Worker report" });
  await root.idle();
  const reports = root
    .events!.query({ sessionId: scope.sessionId, order: "desc", limit: 100 })
    .items.filter((e) => e.ticketId === id && e.eventType === "agent.report");
  expect(reports).toHaveLength(1);
  expect(reports[0].payload).toMatchObject({ state });
});

it("allows recovery from an expired assessment and rejects a delayed acceptance on the retired attempt", async () => {
  const { dispatch, scope, wid, set, paseo, runtimeFor, hierarchyFor, tools } = await setup();
  const id = await dispatch();
  const hierarchy = await hierarchyFor(paseo, set.id, scope.sessionId);
  const [rel] = await hierarchy.status(id);
  const project = await runtimeFor(paseo, set.id, undefined, scope.sessionId, wid);
  await project.idle();
  project.engine.decide(rel.triggerId, { kind: "unavailable", reason: [{ code: "timeout" }] });
  expect((await hierarchy.status(id))[0].phase).toBe("timed_out");
  await hierarchy.retry(id, rel.triggerId);
  const projectTool = await tools({
    id: project.coordinatorAgentId,
    metadata: {
      "workspace-set/role": "orchestrator",
      "workspace-set.setId": set.id,
      "workspace-set.sessionId": scope.sessionId,
      "workspace-set.projectId": wid,
    },
  });
  await expect(projectTool("orchestrator_route", { decisions: [{ kind: "accept", trigger_id: rel.triggerId }] })).rejects.toThrow(
    "替代",
  );
  expect(project.store.tickets.list()).toHaveLength(0);
});
