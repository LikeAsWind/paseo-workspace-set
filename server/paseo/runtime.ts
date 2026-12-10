/** Paseo platform adapter for the vendored Superagent Engine, Store, Effects and Passes. */
import type { PluginHandlerContext, PluginTurnOutcome } from "@getpaseo/plugin/server";
import { mkdirSync, existsSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { WorkspaceSet } from "../../shared/schema";
import { Engine, key, followupOwners, latestAssignment, latestReport, liveTicket, runningAssignment, ticketStage, waitsForPerson,
  type Ticket, type Trigger, type WorkerReport } from "../superagent/core/index.ts";
import { Store } from "../superagent/app/store.ts";
import { Effects, Later } from "../superagent/app/effects.ts";
import { Passes } from "../superagent/app/passes.ts";
import { Outbox } from "../superagent/app/outbox.ts";
import { HealthBoard } from "../superagent/infra/health.ts";
import { SettingsSchema, settingsPolicy, policyVersion } from "../superagent/policy.ts";
import { WorkerSlots, inputMessage, triggerMessage, transient } from "../superagent/executor/messages.ts";
import { reportRelay } from "../superagent/app/report-relay.ts";

import { GithubSources, githubPolicies, type GithubCommandFactory } from "./github-sources";
import { workspaceRepository } from "./github-config";
import { sourceId } from "./github-source";

type Paseo = PluginHandlerContext["paseo"];
export interface WorkerBinding { agentId: string; assignmentId: string; directory: string }
interface Options {
  set: WorkspaceSet;
  paseo: Paseo;
  directory: string;
  githubCommands?: GithubCommandFactory;
  prepareWorkspace?: (ticket: Ticket, member: WorkspaceSet["members"][number]) => Promise<string>;
}

const run = promisify(execFile);
class PrepareFailed extends Error {}
const sourceNumber = (trigger?: Trigger) => trigger?.source.startsWith("github-") ? trigger.meta.number || "" : "";

export class PaseoRuntime {
  readonly store: Store;
  readonly engine: Engine;
  readonly effects: Effects;
  readonly passes: Passes;
  readonly health = new HealthBoard();
  readonly github: GithubSources;
  private readonly githubHealth = new Map<string, ReturnType<HealthBoard["claim"]>>();
  private readonly lifetime = new AbortController();
  private readonly busy = new Set<string>();
  private readonly launchRetries = new Map<string, number>();
  private readonly stopErrors = new Map<string, unknown>();
  private readonly stopping = new Map<string, Promise<void>>();
  private readonly slots: WorkerSlots;
  private closed = false;
  private readonly background = new Map<string, { since: number; summary: string; outcome: PluginTurnOutcome }>();
  private backgroundTimer?: ReturnType<typeof setInterval>;

  constructor(private readonly options: Options) {
    mkdirSync(options.directory, { recursive: true });
    this.store = new Store(join(options.directory, "superagent.sqlite"), error => console.error(error));
    this.configure();
    this.effects = new Effects(this.store, this.health);
    this.slots = new WorkerSlots(() => [...this.busy], () => this.options.set.maxConcurrentWorkers);
    const scope = { scope: ({ source, meta }: { source: string; meta: Record<string, unknown> }) =>
      source.startsWith("github-") ? (this.github?.scope({ source, meta }) || { listened: false as const, reason: "source_starting" }) : source === "paseo" && this.options.set.members.some(member => member.workspaceId === meta.workspaceId && member.wireEnabled && !member.manuallyStopped)
        ? { listened: true as const, observed: false } : { listened: false as const, reason: "workspace_not_enabled" } };
    const outbox = new Outbox({ store: this.store, effects: this.effects, commands: undefined,
      paused: () => this.paused(), sources: {
        instance: source => source === "paseo" ? { enabled: true } : this.github?.instance(source),
        channelAllowed: channel => channel.source === "paseo" ? channel.address.agentId === this.options.set.orchestratorAgentId : !!this.github?.channelAllowed(channel),
        send: async message => {
          if (message.channel.source !== "paseo") return this.github.send(message);
          await this.options.paseo.agents.ref(message.channel.address.agentId).send(message.text, { messageId: message.id, activeTurnBehavior: "steer" });
          return "sent";
        },
      } });
    this.engine = new Engine({ repo: this.store, scope, policy: () => settingsPolicy(this.store.settings(), scope), outbox,
      assessor: {
        request: candidate => this.effects.enqueue("assessment", candidate.evalId, { triggerId: candidate.triggers[0]!.id }),
        release: evalId => this.effects.cancel("assessment", evalId),
      },
      executor: {
        start: (ticket, assignment) => this.effects.enqueue("launch", assignment.id, { ticketId: ticket.id, assignmentId: assignment.id }),
        deliver: ticket => this.effects.enqueue("delivery", ticket.id, { ticketId: ticket.id }),
        stop: (ticket, assignment) => {
          this.store.afterCommit(() => {
            const ownTurn = (assignment.report?.state === "ready" || assignment.report?.state === "dropped")
              && (!assignment.deliveredAt || assignment.deliveredAt < assignment.report.at);
            const task = this.stopWorker(ticket.id, assignment.id, !ownTurn).finally(() => {
              if (this.stopping.get(ticket.id) === task) this.stopping.delete(ticket.id);
            });
            this.stopping.set(ticket.id, task);
            task.catch(error => { this.stopErrors.set(ticket.id, error); console.error("Superagent worker stop failed", error); });
          });
        },
      },
      prepareTicket: (ticket, outcome) => ({ ...ticket, execution: {
        name: `${outcome.name || "task"}-${ticket.id.slice(0, 12)}`,
        directory: join(options.directory, "work", ticket.id), assignment: outcome.note || "",
      } }),
    });
    this.effects.handle("launch", payload => this.launch(payload.ticketId, payload.assignmentId),
      { limit: () => this.paused() ? 0 : this.slots.launches(), retry: [2000, 60000] });
    this.effects.handle("delivery", payload => this.deliver(payload.ticketId),
      { limit: () => this.paused() ? 0 : 4, quiet: true });
    this.effects.handle("relay", async (payload, id) => {
      const agentId = this.options.set.orchestratorAgentId;
      if (!agentId) throw new Later("No orchestrator bound");
      await options.paseo.agents.ref(agentId).send(payload.text, { messageId: id, activeTurnBehavior: "steer" });
    }, { limit: () => this.paused() ? 0 : 1 });
    this.effects.handle("assessment", async ({ triggerId }) => {
      const candidate = this.engine.candidate(triggerId);
      if (!candidate) return;
      const parent = this.options.set.orchestratorAgentId;
      if (!parent) throw new Later("No orchestrator bound");
      await options.paseo.agents.ref(parent).send(JSON.stringify({ kind: "candidate", ...candidate }), { messageId: candidate.evalId, activeTurnBehavior: "steer" });
      this.engine.candidateDelivered(candidate.evalId);
    }, { limit: () => this.paused() ? 0 : 1 });
    this.passes = new Passes({ engine: this.engine, effects: this.effects, health: this.health.claim("runtime"),
      lifetime: this.lifetime.signal, configured: () => !!this.options.set.orchestratorAgentId, closing: () => this.closed });
    this.github = new GithubSources({ store: this.store, engine: this.engine,
      receive: trigger => this.passes.receive(trigger), notify: message => outbox.send(message),
      paused: () => this.paused() || !this.options.set.orchestratorAgentId,
      report: (id, status) => {
        if (!this.githubHealth.has(id)) this.githubHealth.set(id, this.health.claim(id));
        this.githubHealth.get(id)!.set(status);
      },
    }, options.githubCommands);
    this.github.reconcile(this.options.set.members);
    this.effects.start();
    // Official recovery path: pending effects survive; interrupted Assignments receive recovery inputs.
    for (const ticket of this.store.tickets.active()) {
      const assignment = latestAssignment(ticket);
      if (assignment?.state === "running") this.engine.assignmentInterrupted(ticket.id, assignment.id);
      else if (assignment?.state === "pending") this.effects.enqueue("launch", assignment.id, { ticketId: ticket.id, assignmentId: assignment.id });
    }
    this.passes.start();
    this.backgroundTimer = setInterval(() => { void this.checkBackground().catch(error => console.error(error)); }, 2000);
  }

  private configure(): void {
    const old = this.store.settings();
    const settings = SettingsSchema.parse({ ...old, executor: { ...old.executor, maxWorkers: this.options.set.maxConcurrentWorkers },
      policy: { ...old.policy, sources: { ...githubPolicies(this.options.set), paseo: { allowed: this.options.set.orchestratorAgentId ? [{ id: this.options.set.orchestratorAgentId }] : [] } } } });
    if (JSON.stringify(settings) !== JSON.stringify(old)) this.store.saveSettings(settings);
  }

  update(set: WorkspaceSet): void {
    const before = policyVersion(this.store.settings());
    for (const ticket of this.store.tickets.open()) {
      const origin = this.store.triggers.get(ticket.origin.triggerId)!;
      if (!set.members.some(member => member.workspaceId === origin.meta.workspaceId && member.cwd === origin.meta.cwd
        && member.wireEnabled && !member.manuallyStopped
        && (!origin.source.startsWith("github-") || (member.github?.enabled && sourceId(member) === origin.source)))) this.stop(ticket.id);
    }
    this.options.set = set;
    this.configure();
    this.github.reconcile(set.members);
    const after = policyVersion(this.store.settings());
    if (before !== after) this.engine.policyChanged(before, after);
    this.passes.request();
  }

  paused(): boolean { return this.closed || this.store.settings().paused; }
  pause(paused: boolean): void {
    this.store.saveSettings({ ...this.store.settings(), paused });
    this.github.reconcile(this.options.set.members);
    this.passes.request();
  }
  worker(ticketId: string): WorkerBinding | undefined { return this.store.get<WorkerBinding>(`paseo:worker:${ticketId}`); }
  member(ticket: Ticket): WorkspaceSet["members"][number] {
    const origin = this.store.triggers.get(ticket.origin.triggerId)!;
    const workspaceId = origin.meta.workspaceId;
    const member = this.options.set.members.find(item => item.workspaceId === workspaceId);
    if (!member || member.cwd !== origin.meta.cwd || !member.wireEnabled || member.manuallyStopped) throw new Later("Workspace is not enabled");
    return member;
  }
  dispatch(workspaceId: string, text: string, threadId: string = randomUUID(), messageId: string = randomUUID()): { ticketId: string; triggerId: string } {
    if (this.paused()) throw new Error("工作区集合已暂停");
    const parent = this.options.set.orchestratorAgentId;
    if (!parent) throw new Error("请先绑定协调者");
    const member = this.options.set.members.find(item => item.workspaceId === workspaceId);
    if (!member || !member.wireEnabled || member.manuallyStopped) throw new Error("工作区不在可调度范围内");
    const trigger: Trigger = { id: key(this.options.set.id, messageId), source: "paseo",
      threads: [{ source: "paseo", id: `${workspaceId}:${threadId}` }], actor: { source: "paseo", id: parent },
      human: true, addressed: "direct", at: new Date().toISOString(), text,
      channel: { source: "paseo", thread: `${workspaceId}:${threadId}`, address: { agentId: parent } }, meta: { workspaceId, cwd: member.cwd } };
    this.engine.receive(trigger);
    const owner = followupOwners(trigger, this.store)[0];
    const decision = owner ? undefined : this.engine.decide(trigger.id, { kind: "accept", title: text.slice(0, 160), scope: text,
      reason: { code: "explicitRouted" }, name: "task" });
    const ticketId = owner || decision?.ticketId;
    if (!ticketId) throw new Error("任务未获准创建");
    this.passes.request();
    return { ticketId, triggerId: trigger.id };
  }

  private async prepare(ticket: Ticket): Promise<string> {
    const member = this.member(ticket);
    if (this.options.prepareWorkspace) return this.options.prepareWorkspace(ticket, member);
    const origin = this.store.triggers.get(ticket.origin.triggerId)!;
    if (origin.source.startsWith("github-") && (await workspaceRepository(member.cwd))?.toLowerCase() !== String(origin.meta.repository).toLowerCase()) throw new Error("本地 origin 已改变，与任务授权的 GitHub 仓库不一致");
    const directory = ticket.execution!.directory;
    mkdirSync(join(this.options.directory, "work"), { recursive: true });
    if (!existsSync(directory)) {
      await run("git", ["-C", member.cwd, "worktree", "add", "-b", `superagent/${ticket.execution!.name}`, directory, "HEAD"],
        { windowsHide: true, timeout: 60000 });
    }
    const { stdout } = await run("git", ["-C", directory, "rev-parse", "--show-toplevel"], { windowsHide: true });
    const samePath = (a: string, b: string) => {
      const canonical = (value: string) => realpathSync.native(resolve(value));
      const first = canonical(a), second = canonical(b);
      return process.platform === "win32" ? first.toLowerCase() === second.toLowerCase() : first === second;
    };
    if (!samePath(stdout.trim(), directory)) throw new Error("任务工作树校验失败");
    const original = await run("git", ["-C", member.cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"], { windowsHide: true });
    const isolated = await run("git", ["-C", directory, "rev-parse", "--path-format=absolute", "--git-common-dir"], { windowsHide: true });
    if (!samePath(original.stdout.trim(), isolated.stdout.trim())) throw new Error("任务工作树不属于授权仓库");
    return directory;
  }

  private async launch(ticketId: string, assignmentId: string): Promise<void> {
    await this.stopping.get(ticketId);
    if (this.closed) throw new Later("Runtime is closing");
    const ticket = this.store.tickets.get(ticketId);
    if (!ticket || !liveTicket(ticket) || latestAssignment(ticket)?.id !== assignmentId || latestAssignment(ticket)?.state !== "pending") return;
    this.slots.reserve(ticketId, "launch");
    try {
      let directory: string;
      try { directory = await this.prepare(ticket); }
      catch (error) { if (error instanceof Later) throw error; throw new PrepareFailed(String(error)); }
      if (this.closed || this.paused()) throw new Later("Runtime is paused or closing");
      if (!this.current(ticketId, assignmentId)) return;
      const existing = this.worker(ticketId);
      let binding = existing?.assignmentId === assignmentId ? existing : undefined;
      if (!binding) {
        binding = { agentId: randomUUID(), assignmentId, directory };
        this.store.set(`paseo:worker:${ticketId}`, binding);
      }
      const parentId = this.options.set.orchestratorAgentId!;
      const parent = await this.options.paseo.agents.ref(parentId).refresh();
      if (this.closed || this.paused()) throw new Later("Runtime is paused or closing");
      if (!parent) throw new Error("协调者会话不存在");
      if (!this.current(ticketId, assignmentId)) return;
      const githubSource = this.github.forTicket(ticket);
      const github = githubSource?.member.github;
      await this.options.paseo.agents.create({ env: github ? {
        GH_REPO: github.repository, GH_HOST: "github.com", DSH_SUPERAGENT_GITHUB_REPOSITORY: github.repository,
        DSH_SUPERAGENT_GITHUB_ACCOUNT: github.login, DSH_SUPERAGENT_GITHUB_COMMIT_EMAIL: github.noreply,
        DSH_SUPERAGENT_GITHUB_CLI: github.cli, DSH_SUPERAGENT_NAME: ticket.execution!.name,
        DSH_SUPERAGENT_GITHUB_NUMBER: String(sourceNumber(this.store.triggers.get(ticket.origin.triggerId))),
      } : undefined, agentId: binding.agentId, idempotencyKey: assignmentId,
        cwd: directory, config: { provider: parent.agent.provider }, background: this.options.set.backgroundWorkers,
        title: ticket.title, metadata: { "workspace-set/role": "worker", "workspace-set.setId": this.options.set.id,
          "workspace-set.ticketId": ticketId, "workspace-set.assignmentId": assignmentId,
          "workspace-set.parentAgentId": parentId, "workspace-set.memberRole": this.member(ticket).role } });
      if (!this.current(ticketId, assignmentId)) { await this.stopWorker(ticketId, assignmentId); return; }
      const source = this.store.triggers.get(ticket.origin.triggerId)!;
      this.busy.add(ticketId);
      await this.options.paseo.agents.ref(binding.agentId).send(JSON.stringify({ kind: "assignment", ticket_id: ticketId,
        assignment: ticket.execution?.assignment, source: triggerMessage(source, {}), scope: ticket.mandate.scope }),
        { messageId: assignmentId, activeTurnBehavior: "steer" });
      this.engine.assignmentStarted(ticketId, assignmentId);
      this.launchRetries.delete(assignmentId);
    } catch (error) {
      this.busy.delete(ticketId);
      if (this.closed || error instanceof Later) throw error;
      const attempts = this.launchRetries.get(assignmentId) || 0;
      if (!(error instanceof PrepareFailed) && transient(error) && attempts < 3) {
        this.launchRetries.set(assignmentId, attempts + 1);
        throw error;
      }
      if (this.current(ticketId, assignmentId)) this.report(ticketId, { state: "failed", summary: String(error) });
    } finally { this.slots.free(ticketId); }
  }

  private current(ticketId: string, assignmentId: string): Ticket | undefined {
    const ticket = this.store.tickets.get(ticketId);
    return !this.closed && ticket && liveTicket(ticket) && latestAssignment(ticket)?.id === assignmentId ? ticket : undefined;
  }

  private async deliver(ticketId: string): Promise<void> {
    await this.stopping.get(ticketId);
    const first = this.store.tickets.get(ticketId), assignment = first && runningAssignment(first);
    if (!first || !liveTicket(first) || !assignment || !first.undelivered.length) return;
    this.member(first);
    if (!this.busy.has(ticketId)) this.slots.reserve(ticketId, first.undelivered.some(id => first.inputs.some(input => input.id === id && input.kind === "trigger" && input.human)) ? "person" : "wake");
    try {
      while (true) {
        const ticket = this.current(ticketId, assignment.id), inputId = ticket?.undelivered[0];
        if (!ticket || !inputId || runningAssignment(ticket)?.id !== assignment.id) return;
        const input = ticket.inputs.find(item => item.id === inputId)!;
        const trigger = input.kind === "trigger" ? this.store.triggers.get(input.triggerId) : undefined;
        // Full input remains available via orchestrator_read; previews use the upstream formatter.
        const text = inputMessage(input, trigger ? triggerMessage(trigger, {}, input.kind === "trigger" ? input.note : undefined) : undefined);
        const binding = this.worker(ticketId);
        if (!binding || binding.assignmentId !== assignment.id) throw new Error("Worker binding missing");
        if (text) {
          this.busy.add(ticketId);
          await this.options.paseo.agents.ref(binding.agentId).send(text, { messageId: inputId, activeTurnBehavior: "steer" });
        }
        this.engine.inputsDelivered(ticketId, assignment.id, [inputId]);
      }
    } catch (error) {
      this.busy.delete(ticketId);
      this.engine.deliveryFailed(ticketId, assignment.id, String(error));
      throw error;
    } finally { this.slots.free(ticketId); }
  }

  report(ticketId: string, report: WorkerReport): Ticket {
    return this.store.atomic(() => {
      const ticket = this.engine.report(ticketId, report);
      const relay = reportRelay(ticket, report);
      if (relay) this.effects.enqueue("relay", relay.id, { text: relay.text });
      return ticket;
    });
  }
  async turnEnded(ticketId: string, assignmentId: string, outcome: PluginTurnOutcome, summary: string): Promise<void> {
    if (!this.current(ticketId, assignmentId)) return;
    const binding = this.worker(ticketId);
    const currentTicket = this.current(ticketId, assignmentId)!;
    const currentReport = latestAssignment(currentTicket)?.report;
    const deliveredAt = latestAssignment(currentTicket)?.deliveredAt;
    const since = !!deliveredAt && !!currentReport && deliveredAt >= currentReport.at;
    const handedOff = ((currentReport?.state === "ready" || !!currentTicket.attention) && !since) || waitsForPerson(currentTicket);
    if (!handedOff && outcome.kind === "completed" && binding && (await this.options.paseo.agents.ref(binding.agentId).backgroundWork.list()).length) {
      this.background.set(ticketId, { since: Date.now(), summary, outcome });
      return;
    }
    this.busy.delete(ticketId);
    this.background.delete(ticketId);
    const ticket = this.current(ticketId, assignmentId)!;
    this.engine.turnEnded(ticketId, assignmentId);
    // A completed provider turn is not evidence of a completed task: follow the upstream waiting fallback.
    if (outcome.kind !== "completed") this.report(ticketId, { state: "failed", summary: outcome.kind === "failed" ? outcome.error.message : outcome.reason });
    else if (!handedOff) this.engine.report(ticketId, { state: "waiting", summary: summary || "等待后续输入" });
    this.effects.kick();
  }
  private async checkBackground(): Promise<void> {
    for (const [ticketId, state] of this.background) {
      const binding = this.worker(ticketId);
      if (!binding) { this.background.delete(ticketId); continue; }
      const ref = this.options.paseo.agents.ref(binding.agentId), work = await ref.backgroundWork.list();
      if (work.length && Date.now() - state.since < 30 * 60000) continue;
      for (const item of work) await ref.backgroundWork.stop(item);
      await this.turnEnded(ticketId, binding.assignmentId, state.outcome, state.summary);
    }
  }
  stop(ticketId: string): void { this.engine.stopTicket(ticketId); this.passes.request(); }
  private async stopWorker(ticketId: string, assignmentId: string, interrupt = true): Promise<void> {
    this.busy.delete(ticketId);
    this.background.delete(ticketId);
    const binding = this.worker(ticketId);
    if (!binding || binding.assignmentId !== assignmentId) return;
    const ref = this.options.paseo.agents.ref(binding.agentId);
    const errors: unknown[] = [];
    try {
      const work = await ref.backgroundWork.list();
      const results = await Promise.allSettled(work.map(item => ref.backgroundWork.stop(item)));
      for (const result of results) if (result.status === "rejected") errors.push(result.reason);
    } catch (error) { errors.push(error); }
    if (interrupt) { try { await ref.reload(); } catch (error) { errors.push(error); } }
    if (errors.length) throw new AggregateError(errors, "Worker 停止未完全成功");
  }
  project(set: WorkspaceSet): WorkspaceSet {
    const tickets = this.store.tickets.list();
    return { ...set, members: set.members.map(member => {
      const ticket = tickets.find(item => this.store.triggers.get(item.origin.triggerId)?.meta.workspaceId === member.workspaceId);
      if (!ticket) return member;
      const stage = ticketStage(ticket), report = latestReport(ticket);
      return { ...member, workerAgentId: this.worker(ticket.id)?.agentId || null,
        status: stage.stage === "ended" ? (ticket.ended?.outcome === "completed" ? "completed" : "idle")
          : stage.stage === "person" ? "blocked" : stage.stage === "working" ? "working" : "idle",
        lastReport: report?.summary || ticket.title, updatedAt: ticket.updatedAt,
        flowDirection: stage.stage === "working" ? "outbound" : "inbound" };
    }) };
  }
  async idle(): Promise<void> {
    await this.passes.idle();
    await Promise.allSettled(this.stopping.values());
    if (this.stopErrors.size) {
      const errors = [...this.stopErrors.values()]; this.stopErrors.clear();
      throw new AggregateError(errors, "Worker 停止失败，请检查对应会话");
    }
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.backgroundTimer);
    this.lifetime.abort();
    await this.github.close();
    await this.passes.stop();
    await this.effects.drain();
    await Promise.allSettled(this.store.tickets.list().map(ticket => { const binding = this.worker(ticket.id); return binding ? this.stopWorker(ticket.id, binding.assignmentId, this.busy.has(ticket.id)) : Promise.resolve(); }));
    await Promise.allSettled(this.stopping.values());
    this.store.close();
  }
}
