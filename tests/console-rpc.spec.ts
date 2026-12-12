import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { initRepository } from "./git-fixture";
import { tmpdir } from "node:os";

const oldHome = process.env.PASEO_HOME;
let close: (() => Promise<void>) | undefined, directory: string;
afterEach(async () => {
  await close?.();
  close = undefined;
  if (directory) rmSync(directory, { recursive: true, force: true });
  if (oldHome === undefined) delete process.env.PASEO_HOME; else process.env.PASEO_HOME = oldHome;
  vi.restoreAllMocks();
});

async function boot() {
  vi.resetModules();
  directory = mkdtempSync(join(tmpdir(), "paseo-console-"));
  process.env.PASEO_HOME = directory;
  const { default: contribute } = await import("../index.server");
  const { mutatePluginState } = await import("../server/store");
  const handlers = new Map<string, any>(), hooks = new Map<string, any>();
  close = contribute({ addHook: (name: string, hook: any) => { hooks.set(name, hook); return () => {}; }, handle: (contract: any, handler: any) => handlers.set(contract.name, handler) } as any) as () => Promise<void>;
  await mutatePluginState(state => state.sets.push({
    id: "set", name: "Test", orchestratorWorkspaceId: "root", orchestratorAgentId: "router", backgroundWorkers: true,
    maxConcurrentWorkers: 1, contracts: [], attentions: [],
    members: ["web", "api"].map(id => ({ workspaceId: id, alias: id, cwd: directory, role: "shared" as const,
      intentRule: "tasks", wireEnabled: true, manuallyStopped: false, workerAgentId: null,
      status: "idle" as const, flowDirection: "idle" as const, lastReport: "" })),
  }));
  const paseo = { agents: { ref: () => ({ send: async () => {}, reload: async () => {}, refresh: async () => ({ agent: { provider: "codex", status: "idle" } }), backgroundWork: { list: async () => [], stop: async () => {} } }) }, create: async () => ({}) } as any;
  let initialized = false;
  const call = (name: string, input: any) => {
    if (name === "dispatch" && !initialized) { initRepository(directory); initialized = true; }
    return handlers.get("workspace_set.console." + name)(input, { paseo });
  };
  const callRpc = (name: string, input: any) => handlers.get(name)(input, { paseo });
  return { call, callRpc, mutatePluginState, paseo, hooks };
}

it("serves an empty overview and sources for a freshly seeded set", async () => {
  const { call } = await boot();
  const overview = await call("overview", { setId: "set" });
  expect(overview.person).toEqual([]);
  expect(overview.problems).toEqual([]);
  expect(overview.flow).toMatchObject({ received: 0, judged: 0, dropped: 0 });
  expect(overview.executor.maxWorkers).toBe(1);
  const sources = await call("sources", { setId: "set" });
  const ids: string[] = sources.items.map((item: any) => item.id);
  expect(ids).toContain("paseo");
  expect(ids.filter((id: string) => id.startsWith("github-"))).toHaveLength(2);
  expect(sources.items.find((item: any) => item.id === "paseo").state).toBe("ready");
  expect(sources.settings).toMatchObject({ paused: false, maxWorkers: 1 });
});

it("shows committed task events only for the correct project and never publishes rolled-back work", async () => {
  const { call, paseo } = await boot();
  const { runtimeFor } = await import("../server/paseo/manager");
  const runtime = await runtimeFor(paseo, "set");
  const { ticketId } = await call("dispatch", { setId: "set", workspaceId: "web", text: "UI checks" });
  const events = (projectId: string) => call("events", { setId: "set", sessionId: runtime.sessionId, projectId, limit: 100, order: "asc" });
  const web = await events("web");
  expect(web.items).toEqual(expect.arrayContaining([
    expect.objectContaining({ eventType: "trigger.received", target: "web" }),
    expect.objectContaining({ eventType: "ticket.created", ticketId, traceId: ticketId, target: "web" }),
  ]));
  expect((await events("api")).items).toEqual([]);
  expect(() => runtime.store.atomic(() => {
    runtime.engine.stopTicket(ticketId);
    throw new Error("rollback");
  })).toThrow("rollback");
  expect((await events("web")).items.some((item: any) => item.eventType === "ticket.ended")).toBe(false);
});

it("saves contracts without broadcasting and queues the saved snapshot for each open ticket", async () => {
  const { call, callRpc, paseo, hooks } = await boot();
  const first = await call("dispatch", { setId: "set", workspaceId: "web", text: "First task" });
  const second = await call("dispatch", { setId: "set", workspaceId: "web", text: "Second task" });
  const { runtimeFor } = await import("../server/paseo/manager");
  const runtime = await runtimeFor(paseo, "set");
  await callRpc("workspace_set.contract.upsert", { setId: "set", key: "订单分页", body: "返回 nextCursor", updatedBy: "Developer" });
  for (const { ticketId } of [first, second]) expect(runtime.store.tickets.get(ticketId)!.inputs.filter(input => input.kind === "note")).toHaveLength(0);
  const opened = await hooks.get("agent.open.before")({ request: { agentId: "router", metadata: { "workspace-set.setId": "set", "workspace-set/role": "orchestrator" }, tools: [], appendSystemPrompt: [] } }, { paseo });
  expect(opened.appendSystemPrompt[0]).toContain("返回 nextCursor");
  // The existing RPC counts recipient projects, even when each project has multiple tickets.
  expect(await callRpc("workspace_set.contracts.sync", { setId: "set" })).toEqual({ notifiedWorkers: 1, queuedTickets: 2 });
  const events = await call("events", { setId: "set", limit: 100, order: "asc" });
  expect(events.items.filter((event: any) => event.eventType === "contracts.synced")).toMatchObject([
    { source: "contracts", target: "web", projectId: "web", sessionId: runtime.sessionId },
  ]);
  for (const { ticketId } of [first, second]) expect(runtime.store.tickets.get(ticketId)!.inputs).toContainEqual(expect.objectContaining({ kind: "note", text: "共享契约：\n订单分页:\n返回 nextCursor" }));
});

it("saves validated settings, rejects stale writes, audits pause, and survives runtime recreation", async () => {
  const { call, paseo } = await boot();
  const initial = (await call("sources", { setId: "set" })).settings;
  const input = { setId: "set", revision: initial.revision, evalMode: "auto", evalTimeoutSeconds: 300,
    maxWorkers: 8, rules: initial.rules.map((rule: any) => ({ ...rule, enabled: false })) };
  await call("settings.save", input);
  await expect(call("settings.save", input)).rejects.toThrow(/配置已变更/);
  const saved = (await call("sources", { setId: "set" })).settings;
  expect(saved).toMatchObject({ evalMode: "auto", evalTimeoutSeconds: 300, maxWorkers: 8 });
  await expect(call("settings.save", { ...input, revision: saved.revision, maxWorkers: 17 })).rejects.toThrow();
  await expect(call("settings.save", { ...input, revision: saved.revision, evalTimeoutSeconds: 29 })).rejects.toThrow();
  const history = await call("policy.history", { setId: "set" });
  await call("settings.save", { ...input, revision: saved.revision });
  expect(await call("policy.history", { setId: "set" })).toEqual(history);
  await call("executor.pause", { setId: "set", paused: true });
  expect((await call("policy.history", { setId: "set" })).items[0]).toMatchObject({ source: "panel", changes: expect.arrayContaining([expect.objectContaining({ field: "paused", to: true })]) });
  const { closeRuntimes, runtimeFor } = await import("../server/paseo/manager");
  await closeRuntimes();
  const runtime = await runtimeFor(paseo, "set");
  expect(runtime.store.settings()).toMatchObject({ eval: { mode: "auto", timeoutSeconds: 300 }, executor: { maxWorkers: 8 } });
});

it("previews team prompts without saving and persists revisions used by agent hooks", async () => {
  const { call, hooks, paseo } = await boot();
  const current = await call("prompts", { setId: "set" });
  const sections = { ...current.sections, "team/communication": "Always communicate in Chinese." };
  const preview = await call("prompts.preview", { setId: "set", sections });
  expect(preview.worker).toContain(sections["team/communication"]);
  expect((await call("prompts", { setId: "set" })).revision).toBe(current.revision);
  await call("prompts.save", { setId: "set", revision: current.revision, sections });
  expect((await call("prompts", { setId: "set" })).sections).toEqual(sections);
  const opened = await hooks.get("agent.open.before")({ request: { agentId: "router", metadata: { "workspace-set.setId": "set", "workspace-set/role": "orchestrator" }, tools: [], appendSystemPrompt: [] } }, { paseo });
  expect(opened.appendSystemPrompt[0]).toBe((await call("prompts.preview", { setId: "set", sections })).orchestrator);
  await expect(call("prompts.save", { setId: "set", revision: current.revision, sections })).rejects.toThrow(/提示词已变更/);
});

it("retains concurrency on legacy set saves and accepts a new limit through the set editor RPC", async () => {
  const { call, callRpc } = await boot();
  const { getSetById } = await import("../server/store");
  const set = (await getSetById("set"))!;
  await callRpc("workspace_set.set.save", { ...set, maxConcurrentWorkers: 6 });
  expect((await call("sources", { setId: "set" })).settings.maxWorkers).toBe(6);
  expect((await call("policy.history", { setId: "set" })).items[0].source).toBe("panel");
  const { maxConcurrentWorkers, ...legacy } = set;
  await callRpc("workspace_set.set.save", legacy);
  expect((await call("sources", { setId: "set" })).settings.maxWorkers).toBe(6);
});

it("notifies affected tickets when rules change and records exactly those notifications", async () => {
  const { call, paseo } = await boot();
  const { ticketId } = await call("dispatch", { setId: "set", workspaceId: "web", text: "Fix wording" });
  const { runtimeFor } = await import("../server/paseo/manager");
  const runtime = await runtimeFor(paseo, "set");
  const ticket = runtime.store.tickets.get(ticketId)!;
  ticket.mandate.basis.rules = ["copy"];
  runtime.store.tickets.save(ticket);
  const settings = (await call("sources", { setId: "set" })).settings;
  await call("settings.save", { setId: "set", revision: settings.revision, evalMode: settings.evalMode,
    evalTimeoutSeconds: settings.evalTimeoutSeconds, maxWorkers: settings.maxWorkers,
    rules: settings.rules.map((rule: any) => ({ ...rule, enabled: false })) });
  expect(runtime.store.tickets.get(ticketId)!.inputs.some(input => input.kind === "policy-changed" && input.effect.rules?.some(rule => rule.id === "copy" && rule.change === "disabled"))).toBe(true);
  expect(runtime.store.settingsHistory(1)[0].notified).toEqual([ticketId]);
});

it("syncs the selected source's saved allowlist and rejects unavailable sources", async () => {
  const { call, paseo, mutatePluginState } = await boot();
  const { GithubSettingsSchema } = await import("../shared/github");
  const { Commands } = await import("../server/superagent/infra/commands.ts");
  vi.spyOn(Commands.prototype, "run").mockImplementation(async (_program, args) => {
    if (args[1] === "user") return JSON.stringify({ login: "bot" });
    if (args.includes("--include")) return "HTTP/2 200 OK\r\nx-poll-interval: 60\r\n\r\n[]";
    return "[]";
  });
  await mutatePluginState(state => {
    state.sets[0].members[0].github = GithubSettingsSchema.parse({ enabled: true, repository: "acme/web", login: "bot", allowed: ["alice"] });
  });
  const source = (await call("sources", { setId: "set" })).items.find((source: any) => source.repository === "acme/web");
  const result = await call("policy.sync", { setId: "set", sourceId: source.id });
  expect(result.allowed).toEqual(["alice"]);
  const { runtimeFor } = await import("../server/paseo/manager");
  const runtime = await runtimeFor(paseo, "set");
  expect(runtime.store.settings().policy.sources[source.id].allowed).toEqual([{ id: "alice" }]);
  expect(runtime.store.get(`paseo:policy-sync:${source.id}`)).toEqual(result);
  await expect(call("policy.sync", { setId: "set", sourceId: "missing" })).rejects.toThrow("未启用");
});

it("projects a dispatched ticket through tickets, threads, search, and decisions", async () => {
  const { call } = await boot();
  const { ticketId } = await call("dispatch", { setId: "set", workspaceId: "web", text: "Fix the login form" });
  expect(ticketId).toBeTruthy();

  const tickets = await call("tickets", { setId: "set", state: "open", offset: 0, limit: 20 });
  expect(tickets.items).toHaveLength(1);
  const row = tickets.items[0];
  expect(row).toMatchObject({ id: ticketId, title: "Fix the login form", state: "open" });
  expect(row.agentId).toBe("");

  const threads = await call("threads", { setId: "set", filter: "subscribed", offset: 0, limit: 20 });
  expect(threads.items).toHaveLength(1);
  const threadKey = threads.items[0].key;

  const detail = await call("thread", { setId: "set", key: threadKey, limit: 50 });
  expect(detail.thread.title).toContain("Fix the login form");
  expect(detail.thread.tickets.map((ticket: any) => ticket.id)).toContain(ticketId);
  expect(detail.thread.timeline[0].text).toContain("Fix the login form");
  expect(detail.thread.decisions[0]).toMatchObject({ kind: "accept", ticketId });

  const searched = await call("search", { setId: "set", q: "login form" });
  expect(searched.tickets.map((ticket: any) => ticket.id)).toContain(ticketId);
  expect(searched.items.some((item: any) => item.id === detail.thread.timeline[0].id)).toBe(true);

  const ticketDetail = await call("ticket", { setId: "set", id: ticketId });
  expect(ticketDetail.ticket.mandate).toMatchObject({ actor: { source: "paseo", id: "router" }, strength: "explicit" });
  expect(ticketDetail.ticket.basis.facts.some((fact: any) => fact.name === "addressed")).toBe(true);
  expect(ticketDetail.ticket.channels[0]).toMatchObject({ source: "paseo", label: "web" });

  const decisions = await call("decisions", { setId: "set", kinds: ["work"], window24h: true, offset: 0, limit: 30 });
  expect(decisions.items).toHaveLength(1);
  expect(decisions.items[0]).toMatchObject({ kind: "accept", ticketId, outcome: "accept" });
});

it("stops and retries tickets and surfaces the pause problem in the overview", async () => {
  const { call, paseo } = await boot();
  await call("executor.pause", { setId: "set", paused: true });
  const paused = await call("overview", { setId: "set" });
  expect(paused.problems.some((problem: any) => problem.kind === "executor-paused")).toBe(true);
  expect((await call("sources", { setId: "set" })).items.find((item: any) => item.id === "paseo").state).toBe("paused");
  await call("executor.pause", { setId: "set", paused: false });

  paseo.agents.create = vi.fn().mockRejectedValueOnce(new Error("Worker launch failed")).mockResolvedValue({});
  const { ticketId } = await call("dispatch", { setId: "set", workspaceId: "web", text: "Task" });
  const { runtimeFor } = await import("../server/paseo/manager");
  const runtime = await runtimeFor(paseo, "set");
  await runtime.idle();

  await call("ticket.retry", { setId: "set", ticketId });
  await runtime.idle();
  const detail = await call("ticket", { setId: "set", id: ticketId });
  expect(detail.ticket.state).toBe("open");
  expect(detail.ticket.assignments.length).toBeGreaterThan(1);

  await call("ticket.stop", { setId: "set", ticketId });
  expect((await call("tickets", { setId: "set", state: "ended", offset: 0, limit: 20 })).items[0])
    .toMatchObject({ id: ticketId, state: "ended", ended: { outcome: "stopped" } });
  expect((await call("overview", { setId: "set" })).problems.some((problem: any) => problem.kind === "executor-paused")).toBe(false);
});

it("unsubscribes threads and rejects unknown sets", async () => {
  const { call } = await boot();
  await call("dispatch", { setId: "set", workspaceId: "web", text: "Task" });
  const threads = await call("threads", { setId: "set", filter: "subscribed", offset: 0, limit: 20 });
  const key = threads.items[0].key;
  expect(await call("thread.unsubscribe", { setId: "set", key })).toEqual({ removed: true });
  expect((await call("threads", { setId: "set", filter: "subscribed", offset: 0, limit: 20 })).items).toHaveLength(0);
  await expect(call("overview", { setId: "missing" })).rejects.toThrow("集合不存在");
});
