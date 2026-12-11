import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { PaseoRuntime } from "../server/paseo/runtime";
import type { WorkspaceSet } from "../shared/schema";

const opened: PaseoRuntime[] = [];
const directories: string[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const runtime of opened.splice(0)) await runtime.close();
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function setup(max = 1, prepare?: (ticket: any) => Promise<string>) {
  const directory = mkdtempSync(join(tmpdir(), "paseo-superagent-"));
  directories.push(directory);
  const set: WorkspaceSet = {
    id: "set", name: "Test", orchestratorAgentId: "router", orchestratorWorkspaceId: "root",
    backgroundWorkers: true, maxConcurrentWorkers: max, contracts: [], attentions: [],
    members: ["web", "api"].map(id => ({ workspaceId: id, alias: id, cwd: directory, role: "shared",
      intentRule: "tasks", wireEnabled: true, manuallyStopped: false, workerAgentId: null,
      status: "idle", flowDirection: "idle", lastReport: "" })),
  };
  const agents = new Map<string, any>();
  const ref = (id: string) => {
    if (!agents.has(id)) agents.set(id, { id, send: vi.fn(async () => {}), reload: vi.fn(async () => {}),
      refresh: vi.fn(async () => ({ agent: { provider: "codex", status: "idle" } })),
      backgroundWork: { list: vi.fn(async () => []), stop: vi.fn(async () => {}) } });
    return agents.get(id);
  };
  const create = vi.fn(async (options: any) => ref(options.agentId));
  const paseo = { agents: { ref, create } } as any;
  const runtime = new PaseoRuntime({ set, paseo, directory, prepareWorkspace: prepare || (async ticket => ticket.execution!.directory) });
  opened.push(runtime);
  return { runtime, set, create, ref, paseo, directory };
}

it("dispatches through official Tickets and Assignments, then sends follow-ups to their owner", async () => {
  const { runtime, create, ref } = setup();
  const first = runtime.dispatch("web", "Fix the form", "thread-1", "message-1");
  await runtime.idle();
  expect(create).toHaveBeenCalledTimes(1);
  const ticket = runtime.store.tickets.get(first.ticketId)!;
  expect(ticket.assignments[0].state).toBe("running");
  const worker = runtime.worker(ticket.id)!;
  expect(ref(worker.agentId).send).toHaveBeenCalledTimes(1);
  expect(runtime.dispatch("web", "Also check validation", "thread-1", "message-2").ticketId).toBe(ticket.id);
  await runtime.idle();
  expect(create).toHaveBeenCalledTimes(1);
  expect(ref(worker.agentId).send).toHaveBeenCalledTimes(2);
});

it("passes the coordinator's full provider/model selection when launching a worker", async () => {
  const { runtime, create, ref } = setup();
  ref("router").refresh.mockResolvedValue({ agent: { provider: "codex", model: "default-model", status: "idle" } });
  runtime.dispatch("web", "Task");
  await runtime.idle();
  expect(create.mock.calls[0][0].config.provider).toBe("codex/default-model");
});

it("allows two concurrent ticket workers in the same business workspace", async () => {
  const { runtime, create } = setup(2);
  const first = runtime.dispatch("web", "Implement frontend validation");
  const second = runtime.dispatch("web", "Implement backend validation");
  await runtime.idle();
  expect(create).toHaveBeenCalledTimes(2);
  expect(runtime.worker(first.ticketId)!.agentId).not.toBe(runtime.worker(second.ticketId)!.agentId);
  expect(runtime.worker(first.ticketId)!.directory).not.toBe(runtime.worker(second.ticketId)!.directory);
});

it("uses the first sentence as the fallback title and keeps the complete assignment text", async () => {
  const { runtime, create } = setup();
  const text = "\n\n修复订单分页。保留全部筛选条件，并验证边界。\n这里是后续说明";
  const { ticketId, triggerId } = runtime.dispatch("web", text);
  await runtime.idle();
  expect(runtime.store.tickets.get(ticketId)!.title).toBe("修复订单分页");
  expect(runtime.store.triggers.get(triggerId)!.text).toBe(text);
  expect(runtime.store.tickets.get(ticketId)!.mandate.scope).toBe(text);
  expect(create.mock.calls[0][0].title).toBe("[web] 修复订单分页");
});

it("prefers a supplied short title and truncates fallback titles without breaking Unicode", async () => {
  const { runtime, create } = setup(2);
  const first = runtime.dispatch("web", "Investigate this long request. More details follow.", undefined, undefined, "新增订单分页接口");
  const second = runtime.dispatch("api", "😀".repeat(40));
  await runtime.idle();
  expect(runtime.store.tickets.get(first.ticketId)!.title).toBe("新增订单分页接口");
  expect(runtime.store.tickets.get(second.ticketId)!.title).toBe("😀".repeat(31) + "…");
  expect(create.mock.calls.map(([options]) => options.title)).toContain("[web] 新增订单分页接口");
});

it("keeps excess assignments queued and releases a slot after a turn", async () => {
  const { runtime, create } = setup();
  const first = runtime.dispatch("web", "Task A");
  runtime.dispatch("api", "Task B");
  await runtime.idle();
  expect(create).toHaveBeenCalledTimes(1);
  await runtime.turnEnded(first.ticketId, runtime.worker(first.ticketId)!.assignmentId, { kind: "completed" }, "Done with turn");
  await runtime.idle();
  expect(create).toHaveBeenCalledTimes(2);
  expect(runtime.store.tickets.get(first.ticketId)!.ended).toBeUndefined();
  expect(runtime.store.tickets.get(first.ticketId)!.assignments[0].report?.state).toBe("waiting");
});

it("stops real workers and rejects out-of-set or disabled dispatch", async () => {
  const { runtime, set, ref } = setup();
  expect(() => runtime.dispatch("outside", "Task")).toThrow();
  set.members[0].wireEnabled = false;
  expect(() => runtime.dispatch("web", "Task")).toThrow();
  set.members[0].wireEnabled = true;
  const { ticketId } = runtime.dispatch("web", "Task");
  await runtime.idle();
  const worker = runtime.worker(ticketId)!;
  runtime.stop(ticketId);
  await runtime.idle();
  expect(runtime.store.tickets.get(ticketId)!.ended?.outcome).toBe("stopped");
  expect(ref(worker.agentId).reload).toHaveBeenCalledTimes(1);
});

it("requires explicit worker ready reports to complete work, suppressing ordinary progress", async () => {
  const { runtime, ref } = setup();
  const { ticketId } = runtime.dispatch("web", "Task");
  await runtime.idle();
  runtime.report(ticketId, { state: "progress", summary: "Inspecting" });
  await runtime.idle();
  expect(ref("router").send).not.toHaveBeenCalled();
  runtime.report(ticketId, { state: "ready", summary: "Verified" });
  await runtime.idle();
  expect(runtime.store.tickets.get(ticketId)!.ended?.outcome).toBe("completed");
  expect(ref("router").send).toHaveBeenCalledTimes(1);
});

it("deduplicates source messages and keeps task state across reopening", async () => {
  const { runtime, set, paseo, directory, create } = setup();
  const first = runtime.dispatch("web", "Task", "thread", "message");
  expect(runtime.dispatch("web", "Task", "thread", "message").ticketId).toBe(first.ticketId);
  await runtime.idle();
  expect(create).toHaveBeenCalledTimes(1);
  await runtime.close();
  const restored = new PaseoRuntime({ set, paseo, directory, prepareWorkspace: async ticket => ticket.execution!.directory });
  opened.push(restored);
  await restored.idle();
  const ticket = restored.store.tickets.get(first.ticketId)!;
  expect(ticket.assignments.length).toBe(2);
  expect(ticket.inputs.some(input => input.kind === "text" && input.text.includes("restarted"))).toBe(true);
});

it("ignores stale turn completions after retry and preserves explicit ready without interrupting its own report", async () => {
  const { runtime, ref } = setup();
  const { ticketId } = runtime.dispatch("web", "Task");
  await runtime.idle();
  const old = runtime.worker(ticketId)!;
  runtime.report(ticketId, { state: "failed", summary: "Unavailable" });
  runtime.engine.retryTicket(ticketId);
  await runtime.idle();
  const current = runtime.worker(ticketId)!;
  await runtime.turnEnded(ticketId, old.assignmentId, { kind: "failed", error: { message: "stale" } }, "");
  expect(runtime.store.tickets.get(ticketId)!.assignments.at(-1)!.report?.summary).not.toBe("stale");
  const calls = ref(current.agentId).reload.mock.calls.length;
  runtime.report(ticketId, { state: "ready", summary: "Verified" });
  await runtime.idle();
  expect(ref(current.agentId).reload).toHaveBeenCalledTimes(calls);
});

it("stops tickets removed from the collection", async () => {
  const { runtime, set } = setup();
  const { ticketId } = runtime.dispatch("web", "Task");
  await runtime.idle();
  runtime.update({ ...set, members: set.members.filter(member => member.workspaceId !== "web") });
  await runtime.idle();
  expect(runtime.store.tickets.get(ticketId)!.ended?.outcome).toBe("stopped");
});

it("reports a permanent prepare failure instead of endlessly queuing launch", async () => {
  const { runtime } = setup(1, async () => { throw new Error("Repository is not a git checkout"); });
  const { ticketId } = runtime.dispatch("web", "Task");
  await runtime.idle();
  expect(runtime.store.tickets.get(ticketId)!.assignments.at(-1)!.report?.state).toBe("failed");
});

it("returns a retried assignment with no report to waiting, ignoring the previous failure", async () => {
  const { runtime } = setup();
  const { ticketId } = runtime.dispatch("web", "Task");
  await runtime.idle();
  runtime.report(ticketId, { state: "failed", summary: "Old failure" });
  runtime.engine.retryTicket(ticketId);
  await runtime.idle();
  await runtime.turnEnded(ticketId, runtime.worker(ticketId)!.assignmentId, { kind: "completed" }, "Waiting now");
  expect(runtime.store.tickets.get(ticketId)!.assignments.at(-1)!.report?.state).toBe("waiting");
});

it("does not create a worker after shutdown starts while preparing", async () => {
  let release!: (directory: string) => void;
  let started!: () => void;
  const preparing = new Promise<void>(resolve => { started = resolve; });
  const { runtime, create } = setup(1, async ticket => {
    started();
    return new Promise<string>(resolve => { release = resolve; });
  });
  runtime.dispatch("web", "Task");
  const work = runtime.idle();
  await preparing;
  const closing = runtime.close();
  release("prepared");
  await Promise.all([work, closing]);
  expect(create).not.toHaveBeenCalled();
});

it("still interrupts the provider if reading background work fails and exposes the stop error", async () => {
  const { runtime, ref } = setup();
  const { ticketId } = runtime.dispatch("web", "Task");
  await runtime.idle();
  const worker = runtime.worker(ticketId)!;
  ref(worker.agentId).backgroundWork.list.mockRejectedValueOnce(new Error("Background unavailable"));
  runtime.stop(ticketId);
  await expect(runtime.idle()).rejects.toThrow();
  expect(ref(worker.agentId).reload).toHaveBeenCalledTimes(1);
});

it("releases a handed-off ticket's slot even if background jobs remain", async () => {
  const { runtime, ref, create } = setup();
  const { ticketId } = runtime.dispatch("web", "Task");
  await runtime.idle();
  ref(runtime.worker(ticketId)!.agentId).backgroundWork.list.mockResolvedValue([{ id: "job" }]);
  runtime.report(ticketId, { state: "blocked", summary: "Needs decision", question: "Which API?" });
  await runtime.turnEnded(ticketId, runtime.worker(ticketId)!.assignmentId, { kind: "completed" }, "");
  runtime.dispatch("api", "Other task");
  await runtime.idle();
  expect(create).toHaveBeenCalledTimes(2);
});

it("creates a real isolated Git worktree for each task", async () => {
  const { runtime, set, paseo, directory } = setup();
  await runtime.close();
  execFileSync("git", ["init", "-b", "main", directory], { windowsHide: true });
  execFileSync("git", ["-C", directory, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-m", "fixture"], { windowsHide: true });
  const actual = new PaseoRuntime({ set, paseo, directory: join(directory, "runtime") });
  opened.push(actual);
  const { ticketId } = actual.dispatch("web", "Task");
  await actual.idle();
  const ticket = actual.store.tickets.get(ticketId)!;
  expect(ticket.assignments[0].state, JSON.stringify(ticket.assignments)).toBe("running");
  expect(actual.worker(ticketId)!.directory).not.toBe(directory);
  expect(execFileSync("git", ["-C", actual.worker(ticketId)!.directory, "branch", "--show-current"], { encoding: "utf8", windowsHide: true }).trim()).toMatch(/^superagent\//);
});

it("does not treat an old failed report as a new handoff after a same-thread follow-up", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-10T00:00:00Z"));
  const { runtime } = setup();
  const { ticketId } = runtime.dispatch("web", "Task", "thread");
  await runtime.idle();
  runtime.report(ticketId, { state: "failed", summary: "Old failure" });
  vi.setSystemTime(new Date("2026-12-10T00:00:01Z"));
  runtime.dispatch("web", "Continue", "thread");
  await runtime.idle();
  vi.setSystemTime(new Date("2026-12-10T00:00:02Z"));
  await runtime.turnEnded(ticketId, runtime.worker(ticketId)!.assignmentId, { kind: "completed" }, "Waiting");
  expect(runtime.store.tickets.get(ticketId)!.assignments.at(-1)!.report?.state).toBe("waiting");
});

it("does not move an existing ticket to a different repository after a collection edit", async () => {
  const { runtime, set } = setup();
  const { ticketId } = runtime.dispatch("web", "Task");
  await runtime.idle();
  runtime.update({ ...set, members: set.members.map(member => member.workspaceId === "web" ? { ...member, cwd: join(member.cwd, "different") } : member) });
  await runtime.idle();
  expect(runtime.store.tickets.get(ticketId)!.ended?.outcome).toBe("stopped");
});
