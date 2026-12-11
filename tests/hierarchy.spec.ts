import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PaseoRuntime } from "../server/paseo/runtime";
import { WorkerSlots } from "../server/superagent/executor/messages.ts";
import { SessionHierarchy } from "../server/paseo/hierarchy";
import type { WorkspaceSet } from "../shared/schema";

const runtimes: PaseoRuntime[] = [], directories: string[] = [];
afterEach(async () => {
  for (const runtime of runtimes.splice(0)) await runtime.close();
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});
function setup(maxWorkers = 2) {
  const directory = mkdtempSync(join(tmpdir(), "paseo-hierarchy-")); directories.push(directory);
  const set: WorkspaceSet = { id: "set", name: "Test", orchestratorAgentId: "root", orchestratorWorkspaceId: "control",
    backgroundWorkers: true, maxConcurrentWorkers: maxWorkers, contracts: [], attentions: [],
    members: ["web", "api"].map(workspaceId => ({ workspaceId, alias: workspaceId, cwd: directory, role: "shared",
      intentRule: "tasks", wireEnabled: true, manuallyStopped: false, workerAgentId: null, status: "idle", flowDirection: "idle", lastReport: "" })) };
  const refs = new Map<string, any>();
  const ref = (id: string) => { if (!refs.has(id)) refs.set(id, { send: vi.fn(async () => {}), reload: vi.fn(async () => {}),
    refresh: async () => ({ agent: { provider: "codex" } }), backgroundWork: { list: async () => [], stop: async () => {} } }); return refs.get(id); };
  const create = vi.fn(async (options: any) => ref(options.agentId));
  const paseo = { agents: { ref, create } } as any;
  const projects = new Map<string, PaseoRuntime>();
  const slots = new WorkerSlots(() => [...projects.values()].flatMap(runtime => runtime.activeWorkerIds()), () => maxWorkers);
  const make = (projectId?: string) => { const runtime = new PaseoRuntime({ set: { ...set, orchestratorAgentId: projectId ? `${projectId}-coordinator` : "root" },
    paseo, directory: join(directory, projectId || "root"), sessionId: "run", projectId, control: !projectId, deferStart: true,
    requesterAgentId: "root", slots, prepareWorkspace: async ticket => ticket.execution!.directory }); runtimes.push(runtime); return runtime; };
  const root = make();
  const project = async (id: string) => { if (!projects.has(id)) projects.set(id, make(id)); return projects.get(id)!; };
  return { root, project, set, create, ref };
}

it("runs parent assignments on the root without creating or interrupting a business worker", async () => {
  const { root, create, ref } = setup();
  const parent = root.dispatch("web", "Build integration");
  expect(create).not.toHaveBeenCalled();
  root.start(); root.start(); await root.idle();
  expect(root.store.tickets.get(parent.ticketId)!.assignments[0].state).toBe("running");
  expect(root.worker(parent.ticketId)?.agentId).toBe("root");
  expect(create).not.toHaveBeenCalled();
  root.stop(parent.ticketId); await root.idle();
  expect(ref("root").reload).not.toHaveBeenCalled();
});

it("persists delegations, leaves assessment to project coordinators and waits for every child result", async () => {
  const { root, project } = setup(); root.start();
  const parent = root.dispatch("web", "Build integration"); await root.idle();
  const hierarchy = new SessionHierarchy({ root, project });
  const first = await hierarchy.delegate(parent.ticketId, "web", "Frontend", "one");
  const second = await hierarchy.delegate(parent.ticketId, "web", "Backend", "two");
  const web = await project("web"); web.start(); await web.idle();
  expect(web.store.tickets.list()).toHaveLength(0);
  await expect(hierarchy.finish(parent.ticketId, "Done")).rejects.toThrow();
  const accept = (triggerId: string) => web.engine.decide(triggerId, { kind: "accept", title: "Child", scope: "Child", reason: { code: "explicitRouted" } }).ticketId!;
  const a = accept(first.triggerId), b = accept(second.triggerId); web.passes.request(); await web.idle();
  expect(web.worker(a)!.agentId).not.toBe(web.worker(b)!.agentId);
  web.report(a, { state: "ready", summary: "Frontend ready" });
  web.report(b, { state: "blocked", summary: "Needs API", question: "Which API?" });
  await expect(hierarchy.finish(parent.ticketId, "Done")).rejects.toThrow();
  web.report(b, { state: "ready", summary: "Backend ready" });
  const restored = new SessionHierarchy({ root, project });
  expect(await restored.status(parent.ticketId)).toHaveLength(2);
  await restored.finish(parent.ticketId, "Verified");
  expect(root.store.tickets.get(parent.ticketId)!.ended?.outcome).toBe("completed");
});

it("rejects revoked and foreign scopes and stops only this parent's child tickets", async () => {
  const { root, project, set } = setup(); root.start();
  const one = root.dispatch("web", "One"), two = root.dispatch("web", "Two"); await root.idle();
  const hierarchy = new SessionHierarchy({ root, project });
  await expect(hierarchy.delegate(one.ticketId, "outside", "No")).rejects.toThrow();
  const a = await hierarchy.delegate(one.ticketId, "web", "A"), b = await hierarchy.delegate(two.ticketId, "web", "B");
  const web = await project("web"); web.start();
  const accept = (id: string) => web.engine.decide(id, { kind: "accept", title: "Child", scope: "Child", reason: { code: "explicitRouted" } }).ticketId!;
  const childA = accept(a.triggerId), childB = accept(b.triggerId); web.passes.request(); await web.idle();
  await hierarchy.stopChildren(one.ticketId);
  expect(web.store.tickets.get(childA)!.ended?.outcome).toBe("stopped");
  expect(web.store.tickets.get(childB)!.ended).toBeUndefined();
  root.update({ ...set, members: set.members.filter(member => member.workspaceId !== "api") });
  await expect(hierarchy.delegate(two.ticketId, "api", "No")).rejects.toThrow();
});

it("does not finish a parent while another delegation to the same project is unassessed", async () => {
  const { root, project } = setup(); root.start();
  const parent = root.dispatch("web", "Parent"); await root.idle();
  const hierarchy = new SessionHierarchy({ root, project });
  const first = await hierarchy.delegate(parent.ticketId, "web", "A");
  await hierarchy.delegate(parent.ticketId, "web", "B");
  const web = await project("web"); web.start();
  const child = web.engine.decide(first.triggerId, { kind: "accept", title: "A", scope: "A", reason: { code: "explicitRouted" } }).ticketId!;
  web.passes.request(); await web.idle(); web.report(child, { state: "ready", summary: "Verified" });
  await expect(hierarchy.finish(parent.ticketId, "Done")).rejects.toThrow("尚未全部完成");
  expect(root.store.tickets.get(parent.ticketId)!.ended).toBeUndefined();
});

it("rejects attaching one parent's delegation to another parent's ticket", async () => {
  const { root, project } = setup(); root.start();
  const a = root.dispatch("web", "Parent A"), b = root.dispatch("web", "Parent B"); await root.idle();
  const hierarchy = new SessionHierarchy({ root, project });
  const first = await hierarchy.delegate(a.ticketId, "web", "A"), second = await hierarchy.delegate(b.ticketId, "web", "B");
  const web = await project("web");
  const child = web.engine.decide(first.triggerId, { kind: "accept", title: "A", scope: "A", reason: { code: "explicitRouted" } }).ticketId!;
  const { createOrchestratorTools } = await import("../server/router-tools");
  const tool = createOrchestratorTools("set", web).find(tool => tool.name === "orchestrator_route")!;
  const result = await tool.execute({ decisions: [{ kind: "attach", trigger_id: second.triggerId, ticket_id: child }] }, { agent: { id: "web-coordinator", metadata: {} }, signal: new AbortController().signal } as any);
  expect(JSON.stringify(result)).toContain("不同总任务");
});

it("shares the business worker limit across projects without counting the root coordinator", async () => {
  const { root, project, create } = setup(1); root.start();
  const parent = root.dispatch("web", "Parent"); await root.idle();
  const hierarchy = new SessionHierarchy({ root, project });
  const first = await hierarchy.delegate(parent.ticketId, "web", "Web");
  const second = await hierarchy.delegate(parent.ticketId, "api", "API");
  const web = await project("web"), api = await project("api");
  for (const [runtime, trigger] of [[web, first], [api, second]] as const) {
    runtime.engine.decide(trigger.triggerId, { kind: "accept", title: "Child", scope: "Child", reason: { code: "explicitRouted" } }); runtime.start(); await runtime.idle();
  }
  expect(create).toHaveBeenCalledOnce();
  expect(root.activeWorkerIds()).toEqual([]);
  expect(web.activeWorkerIds().length + api.activeWorkerIds().length).toBe(1);
});

it("settles pending project assessment when its parent stops", async () => {
  const { root, project } = setup(); root.start();
  const parent = root.dispatch("web", "Parent"); await root.idle();
  const hierarchy = new SessionHierarchy({ root, project });
  const relation = await hierarchy.delegate(parent.ticketId, "web", "Pending");
  root.onParentStop = id => hierarchy.stopChildren(id);
  root.stop(parent.ticketId); await root.idle();
  const web = await project("web");
  expect(web.store.triggers.disposition(relation.triggerId)?.decisionId).toBeTruthy();
  expect(web.store.tickets.list()).toHaveLength(0);
});
