/** Paseo platform adapter for the vendored Superagent Engine, Store, Effects and Passes. */
import type { PluginHandlerContext, PluginTurnOutcome } from "@getpaseo/plugin/server";
import { mkdirSync, existsSync, realpathSync } from "node:fs";
import { requireProject } from "./workspaces";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { WorkspaceSet } from "../../shared/schema";
import { selectedSession } from "../../shared/sessions";
import { Engine, key, followupOwners, latestAssignment, latestReport, liveTicket, runningAssignment, ticketStage, waitsForPerson,
  type Ticket, type Trigger, type WorkerReport, type OutboundMessage } from "../superagent/core/index.ts";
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
import { recordSettings, settingsRevision } from "./management";
import { policyEffects, type Settings, type SettingsOrigin } from "../superagent/policy.ts";
import type { RuntimeEventBus } from "./event-bus";
import type { SessionHierarchy } from "./hierarchy";

type Paseo = PluginHandlerContext["paseo"];
export interface WorkerBinding { agentId: string; assignmentId: string; directory: string }
interface Options {
  eventBus?: RuntimeEventBus;
  set: WorkspaceSet;
  paseo: Paseo;
  directory: string;
  workRoot?: string;
  sessionPaused?: () => boolean;
  settingsOrigin?: SettingsOrigin;
  sessionId?: string;
  projectId?: string;
  control?: boolean;
  requesterAgentId?: string;
  slots?: WorkerSlots;
  deferStart?: boolean;
  github?: GithubSources;
  workerLimit?: () => number;
  sourceHealth?: () => HealthBoard["all"];
  parentActive?: (ticketId: string) => boolean;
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
  private readonly outbox: Outbox;
  private started = false;
  onParentStop?: (ticketId: string) => void | Promise<void>;
  onProjectDispatch?: SessionHierarchy["delegate"];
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
    this.configure(options.settingsOrigin);
    this.effects = new Effects(this.store, this.health);
    this.slots = options.slots ?? new WorkerSlots(() => [...this.busy], () => this.options.set.maxConcurrentWorkers);
    const scope = { scope: ({ source, meta }: { source: string; meta: Record<string, unknown> }) =>
      source.startsWith("github-") ? (this.github?.scope({ source, meta }) || { listened: false as const, reason: "source_starting" }) : source === "paseo" && ((this.isControl && meta.teamTask === true) || this.canContinue(String(meta.workspaceId)))
        ? { listened: true as const, observed: false } : { listened: false as const, reason: "workspace_not_enabled" } };
    const outbox = this.outbox = new Outbox({ store: this.store, effects: this.effects, commands: undefined,
      paused: () => this.paused(), sources: {
        instance: source => source === "paseo" ? { enabled: true } : this.github?.instance(source),
        channelAllowed: channel => channel.source === "paseo" ? [this.coordinatorAgentId, options.requesterAgentId, this.sessionId].includes(channel.address.agentId) : !!this.github?.channelAllowed(channel),
        send: async message => {
          if (message.channel.source !== "paseo") return this.github.send(message);
          const target = message.channel.address.agentId === this.sessionId ? (this.options.requesterAgentId || this.coordinatorAgentId)! : message.channel.address.agentId;
          await this.options.paseo.agents.ref(target).send(message.text, { messageId: message.id, activeTurnBehavior: "steer" });
          return "sent";
        },
      } });
    const publish = (ticket: Ticket, report: WorkerReport) => this.publishReport(ticket, report);
    this.engine = new class extends Engine {
      override report(id: string, report: WorkerReport) {
        const ticket = super.report(id, report);
        publish(ticket, report);
        return ticket;
      }
    }({ repo: this.store, scope, policy: () => settingsPolicy(this.store.settings(), scope), outbox,
      // The event log uses a separate database. Only publish changes that actually committed.
      emit: event => this.store.afterCommit(() => {
        const data = event.data;
        const decision = event.type === "decision.recorded" ? this.store.decisions.get(event.data.decisionId) : undefined;
        const ticketId = "ticketId" in data ? data.ticketId : decision?.ticketId;
        const ticket = ticketId ? this.store.tickets.get(ticketId) : undefined;
        const triggerId = ticket?.origin.triggerId ?? decision?.triggerIds[0] ??
          ("triggerId" in data ? data.triggerId : "triggerIds" in data ? data.triggerIds[0] : undefined);
        const meta = triggerId ? this.store.triggers.get(triggerId)?.meta : undefined;
        const workspaceId = this.projectId ?? (this.isControl ? meta?.selectedProjectId : meta?.workspaceId);
        if (decision && this.projectId && (decision.kind === "ignore" || decision.kind === "unavailable")) {
          for (const id of decision.triggerIds) {
            const parent = this.store.triggers.get(id)?.meta.parentTicketId;
            if (typeof parent === "string" && this.parentAllowed({ parentTicketId: parent })) {
              this.effects.enqueue("relay", "decision:" + decision.id + ":" + id, { text: JSON.stringify({
                kind: "delegation_decision", parent_ticket_id: parent, trigger_id: id, decision: decision.kind, reason: decision.reason,
              }) });
            }
          }
        }
        this.events?.emitDomainEvent(event, {
          sessionId: this.sessionId, projectId: this.projectId, coordinatorId: this.coordinatorAgentId ?? undefined,
          workspaceId: typeof workspaceId === "string" ? workspaceId : undefined,
          ticketId, agentId: ticketId ? this.worker(ticketId)?.agentId : undefined,
          traceId: typeof meta?.parentTicketId === "string" ? meta.parentTicketId : ticketId ?? triggerId,
        });
      }),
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
        directory: options.workRoot
          ? join(options.workRoot, key(options.set.id, options.sessionId ?? "", options.projectId ?? "", ticket.id).slice(0, 20))
          : join(options.directory, "work", ticket.id), assignment: outcome.note || "",
      } }),
    });
    this.effects.handle("launch", payload => this.launch(payload.ticketId, payload.assignmentId),
      { limit: () => this.paused() ? 0 : this.isControl ? 4 : this.slots.launches(), retry: [2000, 60000] });
    this.effects.handle("delivery", payload => this.deliver(payload.ticketId),
      { limit: () => this.paused() ? 0 : 4, quiet: true });
    this.effects.handle("notice", async ({ value }, id) => {
      const agentId = this.coordinatorAgentId;
      if (!agentId) throw new Later("No coordinator bound");
      await options.paseo.agents.ref(agentId).send(JSON.stringify(value), { messageId: id, activeTurnBehavior: "queue" });
    }, { limit: () => this.paused() ? 0 : 1 });
    this.effects.handle("relay", async (payload, id) => {
      const agentId = this.options.set.orchestratorAgentId;
      if (!agentId) throw new Later("No orchestrator bound");
      await options.paseo.agents.ref(agentId).send(payload.text, { messageId: id, activeTurnBehavior: "steer" });
      if (options.projectId && options.requesterAgentId) await options.paseo.agents.ref(options.requesterAgentId).send(JSON.stringify({ kind: "project_report", project_id: options.projectId, report: payload.text }), { messageId: id + ":parent", activeTurnBehavior: "steer" });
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
    this.github = options.github ?? new GithubSources({ store: this.store, engine: this.engine,
      receive: trigger => this.passes.receive(trigger), notify: message => outbox.send(message),
      paused: () => this.paused() || !this.options.set.orchestratorAgentId,
      report: (id, status) => {
        if (!this.githubHealth.has(id)) this.githubHealth.set(id, this.health.claim(id));
        this.githubHealth.get(id)!.set(status);
      },
    }, options.githubCommands);
    if (!options.github) this.github.reconcile(this.options.set.members);
    if (!options.deferStart) this.start();
  }

  get sourceHealth() { return this.options.sourceHealth?.() ?? this.health.all; }
  get sessionId(): string | undefined { return this.options.sessionId || this.options.set.selectedSessionId || this.options.set.orchestratorAgentId || undefined; }
  get setId(): string { return this.options.set.id; }
  get projectId(): string | undefined { return this.options.projectId; }
  get isControl(): boolean { return !!this.options.control; }
  get paseo(): Paseo { return this.options.paseo; }
  get coordinatorAgentId(): string | null { return this.options.set.orchestratorAgentId; }
  get events(): RuntimeEventBus | undefined { return this.options.eventBus; }
  activeWorkerIds(): string[] { return this.isControl ? [] : [...this.busy]; }
  parentAllowed(meta: Record<string, unknown>): boolean { return typeof meta.parentTicketId !== "string" || !this.options.parentActive || this.options.parentActive(meta.parentTicketId); }
  usedSlots(): number { return this.slots.used(); }
  canContinue(workspaceId: string): boolean {
    return this.allowedWorkspace(workspaceId) || this.options.set.members.some(member => member.workspaceId === workspaceId && member.routingPaused);
  }
  async checkProject(workspaceId: string) {
    const member = this.options.set.members.find(item => item.workspaceId === workspaceId);
    if (!member || !this.allowedWorkspace(workspaceId)) throw new Error("项目已停用或不属于当前会话");
    if (!this.options.prepareWorkspace) await requireProject(member.cwd);
  }
  allowedWorkspace(workspaceId: string): boolean { return this.options.set.members.some(member => member.workspaceId === workspaceId && member.wireEnabled && !member.manuallyStopped && (!this.projectId || member.workspaceId === this.projectId)); }

  routingProjects() {
    const set = this.options.set;
    const session = selectedSession(set, this.sessionId);
    return { team: set.name, session: session?.name, projects: set.members.map(member => ({
      workspaceId: member.workspaceId, alias: member.alias,
      role: this.isControl ? "project_coordinator" : member.role,
      rule: member.intentRule, enabled: this.allowedWorkspace(member.workspaceId),
      coordinatorAgentId: session?.projects[member.workspaceId] ?? null,
    })) };
  }
  notify(message: OutboundMessage): void { this.outbox.send(message); }
  start(): void {
    if (this.started || this.closed) return;
    this.started = true;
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

  private configure(source: SettingsOrigin | "internal" = "internal"): void {
    const old = this.store.settings();
    const settings = SettingsSchema.parse({ ...old, executor: { ...old.executor, maxWorkers: this.options.workerLimit?.() ?? (this.options.sessionId && settingsRevision(this.store) ? old.executor.maxWorkers : this.options.set.maxConcurrentWorkers) },
      policy: { ...old.policy, sources: { ...githubPolicies(this.options.set), paseo: { allowed: [...new Set([this.options.set.orchestratorAgentId, this.options.requesterAgentId, this.sessionId].filter((id): id is string => !!id))].map(id => ({ id })) } } } });
    recordSettings(this.store, settings, source);
  }

  update(set: WorkspaceSet, source: SettingsOrigin | "internal" = "internal", requesterAgentId?: string): void {
    if (this.projectId && requesterAgentId) this.options.requesterAgentId = requesterAgentId;
    const before = policyVersion(this.store.settings());
    for (const ticket of this.store.tickets.open()) {
      const origin = this.store.triggers.get(ticket.origin.triggerId)!;
      if (this.isControl && origin.meta.teamTask) continue;
      if (!set.members.some(member => member.workspaceId === origin.meta.workspaceId && member.cwd === origin.meta.cwd
        && (member.routingPaused || (member.wireEnabled && !member.manuallyStopped))
        && (!origin.source.startsWith("github-") || (member.github?.enabled && sourceId(member) === origin.source)))) this.stop(ticket.id);
    }
    const previousCoordinator = this.coordinatorAgentId;
    this.options.set = set;
    this.configure(source);
    if (this.isControl && set.orchestratorAgentId && previousCoordinator !== set.orchestratorAgentId) {
      for (const ticket of this.store.tickets.open()) {
        const binding = this.worker(ticket.id);
        if (binding) this.store.set(`paseo:worker:${ticket.id}`, { ...binding, agentId: set.orchestratorAgentId });
        this.effects.enqueue("relay", `coordinator-rebound:${ticket.id}:${set.orchestratorAgentId}`, { text: JSON.stringify({ kind: "collection_task", ticket_id: ticket.id, title: ticket.title, scope: ticket.mandate.scope, resumed: true }) });
      }
    }
    if (!this.options.github) this.github.reconcile(set.members);
    const after = policyVersion(this.store.settings());
    if (before !== after) this.engine.policyChanged(before, after);
    this.passes.request();
  }

  sessionPaused(): boolean { return this.options.sessionPaused?.() ?? this.store.settings().paused; }
  paused(): boolean { return this.closed || this.store.settings().paused || this.sessionPaused(); }
  saveManagement(settings: Settings, revision: number, source: SettingsOrigin = "panel"): void {
    if (settingsRevision(this.store) !== revision) throw new Error("配置已变更，请重新加载后保存");
    const before = this.store.settings();
    const from = policyVersion(before), to = policyVersion(settings);
    const effects = policyEffects(this.store.tickets.open(), before, settings, () => ({ scope: input =>
      input.source === "paseo" ? { listened: true, observed: false } : this.github.scope(input) }));
    this.store.atomic(() => {
      if (!recordSettings(this.store, settings, source, undefined, [...effects.keys()])) return;
      if (from !== to) this.engine.policyChanged(from, to, effects);
    });
    this.passes.request();
  }
  pause(paused: boolean): void {
    recordSettings(this.store, { ...this.store.settings(), paused }, "panel", "pause");
    if (!this.options.github) this.github.reconcile(this.options.set.members);
    this.passes.request();
  }
  worker(ticketId: string): WorkerBinding | undefined { return this.store.get<WorkerBinding>(`paseo:worker:${ticketId}`); }
  member(ticket: Ticket): WorkspaceSet["members"][number] {
    const origin = this.store.triggers.get(ticket.origin.triggerId)!;
    const workspaceId = origin.meta.workspaceId;
    const member = this.options.set.members.find(item => item.workspaceId === workspaceId);
    if (!member || member.cwd !== origin.meta.cwd || !this.canContinue(member.workspaceId)) throw new Later("Workspace is not enabled");
    return member;
  }
  private summarizeTitle(text: string, explicitTitle?: string): string {
    const firstLine = text.trim().split(/\r?\n/)[0] ?? "";
    const raw = (explicitTitle?.trim() || firstLine.split(/[。！？]|[.!?](?=\s|$)/u)[0]).replace(/\s+/g, " ").trim();
    const characters = Array.from(raw || "未命名任务");
    return characters.length > 32 ? `${characters.slice(0, 31).join("")}…` : characters.join("");
  }

  dispatch(workspaceId: string | undefined, text: string, threadId: string = randomUUID(), messageId: string = randomUUID(), title?: string,
    options: { parentTicketId?: string; delegateToProject?: boolean } = {}): { ticketId: string; triggerId: string } {
    const { parentTicketId, delegateToProject } = options;
    if (this.projectId && !parentTicketId) throw new Error("请在主协调器视图创建总任务，再委派项目工作");
    if (!this.parentAllowed({ parentTicketId })) throw new Error("总任务已结束");
    if (this.paused()) throw new Error("工作区集合已暂停");
    const parent = this.options.set.orchestratorAgentId;
    if (!parent) throw new Error("请先绑定协调者");
    const member = this.options.set.members.find(item => item.workspaceId === workspaceId);
    const team = workspaceId === undefined && this.isControl;
    if (!team && (!member || !this.allowedWorkspace(member.workspaceId))) throw new Error("工作区不在可调度范围内");
    if (team && !this.options.set.members.some(m => this.allowedWorkspace(m.workspaceId))) throw new Error("本会话没有可派发的项目");
    const trigger: Trigger = { id: this.options.sessionId ? key(this.options.set.id, this.sessionId!, this.projectId || "", messageId) : key(this.options.set.id, messageId), source: "paseo",
      threads: [{ source: "paseo", id: `${workspaceId ?? "team"}:${threadId}` }], actor: { source: "paseo", id: this.sessionId || parent },
      human: true, addressed: "direct", at: new Date().toISOString(), text,
      channel: { source: "paseo", thread: `${workspaceId ?? "team"}:${threadId}`, address: { agentId: parent } }, meta: {
        ...(team ? { teamTask: true } : { workspaceId, cwd: member!.cwd }), ...(parentTicketId ? { parentTicketId } : {}),
        ...(this.isControl && delegateToProject ? { selectedProjectId: workspaceId } : {}),
      } };
    const prior = this.store.triggers.get(trigger.id);
    if (prior) {
      if (prior.text !== text || prior.meta.workspaceId !== workspaceId) throw new Error("请求已用于另一项任务");
      const existing = this.store.tickets.list().find(row => row.origin.triggerId === trigger.id);
      if (existing) return { ticketId: existing.id, triggerId: trigger.id };
    }
    this.engine.receive(trigger);
    const owner = followupOwners(trigger, this.store)[0];
    const decision = owner ? undefined : this.engine.decide(trigger.id, { kind: "accept", title: this.summarizeTitle(text, title), scope: text,
      reason: { code: "explicitRouted" }, name: "task" });
    const ticketId = owner || decision?.ticketId;
    if (!ticketId) throw new Error("任务未获准创建");
    this.passes.request();
    return { ticketId, triggerId: trigger.id };
  }

  submit(workspaceId: string, text: string, delegation: { parentTicketId: string; requesterAgentId: string; requestId?: string; title?: string; original?: unknown }): { triggerId: string } {
    if (!this.allowedWorkspace(workspaceId) || delegation.requesterAgentId !== this.options.requesterAgentId) throw new Error("委派不属于当前项目或协调会话");
    const member = this.options.set.members.find(member => member.workspaceId === workspaceId)!;
    const requestId = delegation.requestId || randomUUID();
    const trigger: Trigger = { id: key(this.options.set.id, this.sessionId || "", this.projectId || workspaceId, delegation.parentTicketId, requestId),
      source: "paseo", actor: { source: "paseo", id: this.sessionId || delegation.requesterAgentId }, human: true, addressed: "direct", at: new Date().toISOString(), text,
      threads: [{ source: "paseo", id: `${workspaceId}:delegation:${delegation.parentTicketId}:${requestId}` }],
      channel: { source: "paseo", thread: `${workspaceId}:delegation:${delegation.parentTicketId}:${requestId}`, address: { agentId: this.sessionId || delegation.requesterAgentId } },
      meta: { workspaceId, cwd: member.cwd, parentTicketId: delegation.parentTicketId, requestId, original: delegation.original } };
    this.passes.receive(trigger);
    return { triggerId: trigger.id };
  }

  private async prepare(ticket: Ticket): Promise<string> {
    const member = this.member(ticket);
    if (this.options.prepareWorkspace) return this.options.prepareWorkspace(ticket, member);
    const origin = this.store.triggers.get(ticket.origin.triggerId)!;
    if (origin.source.startsWith("github-") && (await workspaceRepository(member.cwd))?.toLowerCase() !== String(origin.meta.repository).toLowerCase()) throw new Error("本地 origin 已改变，与任务授权的 GitHub 仓库不一致");
    const directory = ticket.execution!.directory;
    mkdirSync(dirname(directory), { recursive: true });
    if (!existsSync(directory)) {
      const head = await requireProject(member.cwd);
      await run("git", ["-C", member.cwd, ...(process.platform === "win32" ? ["-c", "core.longpaths=true"] : []), "worktree", "add", "-b", `superagent/${this.sessionId ? key(this.sessionId, this.projectId || "").slice(0, 12) + "/" : ""}${ticket.execution!.name}`, directory, head],
        { windowsHide: true, timeout: 60000 });
      this.store.set(`paseo:base:${ticket.id}`, head);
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
    const origin = this.store.triggers.get(ticket.origin.triggerId);
    if (origin && !origin.meta.teamTask && (!this.canContinue(String(origin.meta.workspaceId)) || !this.parentAllowed(origin.meta))) { this.engine.stopTicket(ticketId); return; }
    if (this.isControl) {
      const agentId = this.coordinatorAgentId;
      if (!agentId) throw new Later("No coordinator bound");
      const selectedProject = origin?.meta.selectedProjectId;
      let projectDelegation;
      if (typeof selectedProject === "string") {
        if (!this.onProjectDispatch) throw new Error("项目委派尚未就绪");
        projectDelegation = await this.onProjectDispatch(ticketId, selectedProject, ticket.mandate.scope, ticketId);
        if (!this.current(ticketId, assignmentId)) return;
      }
      this.store.set(`paseo:worker:${ticketId}`, { agentId, assignmentId, directory: this.options.directory });
      await this.options.paseo.agents.ref(agentId).send(JSON.stringify({ kind: "collection_task", ticket_id: ticketId, title: ticket.title, scope: ticket.mandate.scope,
        ...(projectDelegation ? { project_delegation: projectDelegation } : {}),
        ...(origin?.meta.teamTask ? { plan_required: true, instruction: "请用 brief_submit 提交项目分工，批准后按原文调用 collection_delegate" } : {}),
      }), { messageId: assignmentId, activeTurnBehavior: "steer" });
      this.engine.assignmentStarted(ticketId, assignmentId);
      return;
    }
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
        cwd: directory, config: { provider: parent.agent.model ? `${parent.agent.provider}/${parent.agent.model}` : parent.agent.provider }, background: this.options.set.backgroundWorkers,
        title: `[${this.member(ticket).alias}] ${ticket.title}`, metadata: { "workspace-set/role": "worker", "workspace-set.setId": this.options.set.id,
          ...(this.sessionId ? { "workspace-set.sessionId": this.sessionId } : {}), ...(this.projectId ? { "workspace-set.projectId": this.projectId } : {}),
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
    if (!this.isControl) this.member(first);
    if (!this.isControl && !this.busy.has(ticketId)) this.slots.reserve(ticketId, first.undelivered.some(id => first.inputs.some(input => input.id === id && input.kind === "trigger" && input.human)) ? "person" : "wake");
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
          if (!this.isControl) this.busy.add(ticketId);
          await this.options.paseo.agents.ref(binding.agentId).send(text, { messageId: inputId, activeTurnBehavior: "steer" });
        }
        this.engine.inputsDelivered(ticketId, assignment.id, [inputId]);
      }
    } catch (error) {
      this.busy.delete(ticketId);
      this.engine.deliveryFailed(ticketId, assignment.id, String(error));
      throw error;
    } finally { if (!this.isControl) this.slots.free(ticketId); }
  }

  private publishReport(ticket: Ticket, report: WorkerReport) {
    const ticketId = ticket.id;
    const origin = this.store.triggers.get(ticket.origin.triggerId);
    const workspaceId = typeof origin?.meta.workspaceId === "string" ? origin.meta.workspaceId : this.projectId;
    const isErr = report.state === "failed" || report.state === "blocked";
    this.store.afterCommit(() => this.events?.emit({
      eventType: "agent.report",
      sessionId: this.sessionId,
      projectId: this.projectId,
      ticketId,
      traceId: typeof origin?.meta.parentTicketId === "string" ? origin.meta.parentTicketId : ticketId,
      agentId: this.worker(ticketId)?.agentId,
      coordinatorId: this.coordinatorAgentId ?? undefined,
      source: workspaceId || ticketId,
      target: this.coordinatorAgentId ?? undefined,
      flowKind: isErr ? "error" : "data",
      status: report.state === "failed" ? "error" : report.state === "blocked" || report.state === "waiting" ? "warning" : "ok",
      summary: `[${report.state}] ${report.summary.slice(0, 120)}`,
      payload: { state: report.state, summary: report.summary },
    }));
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
  stop(ticketId: string): void {
    this.engine.stopTicket(ticketId);
    if (this.isControl && this.onParentStop) {
      const task = Promise.resolve(this.stopping.get(ticketId)).then(() => this.onParentStop!(ticketId)).catch(error => { this.stopErrors.set(ticketId, error); }).finally(() => { if (this.stopping.get(ticketId) === task) this.stopping.delete(ticketId); });
      this.stopping.set(ticketId, task);
    }
    this.passes.request();
  }
  private async stopWorker(ticketId: string, assignmentId: string, interrupt = true): Promise<void> {
    if (this.isControl) {
      if (!this.closed && this.store.tickets.get(ticketId)?.ended) await this.onParentStop?.(ticketId);
      return;
    }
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
    return { ...set, paused: this.store.settings().paused, sessionPaused: this.sessionPaused(),
      effectiveMaxWorkers: this.store.settings().executor.maxWorkers, members: set.members.map(member => {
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
  /** Verified, retryable teardown; ordinary close is only best-effort process shutdown. */
  async stopForDeletion(): Promise<void> {
    this.pause(true);
    this.onParentStop = undefined; // The manager stops every project, including pending delegations.
    const pendingKey = "paseo:deletion-workers";
    const pending = new Map((this.store.get<{ ticketId: string; assignmentId: string }[]>(pendingKey) ?? []).map(item => [item.ticketId, item]));
    const open = this.store.tickets.open();
    for (const id of new Set([...open.map(ticket => ticket.id), ...this.stopErrors.keys()])) {
      const binding = this.worker(id);
      if (binding) pending.set(id, { ticketId: id, assignmentId: binding.assignmentId });
    }
    this.store.set(pendingKey, [...pending.values()]);
    for (const ticket of open) this.engine.stopTicket(ticket.id);
    await this.passes.idle();
    await Promise.allSettled(this.stopping.values());
    const errors: unknown[] = [], stopped = new Set<string>();
    for (const item of pending.values()) {
      const binding = this.worker(item.ticketId);
      if (!binding || stopped.has(binding.agentId)) continue;
      stopped.add(binding.agentId);
      try {
        const ref = this.options.paseo.agents.ref(binding.agentId), snapshot = await ref.refresh();
        if (!snapshot || snapshot.agent.metadata?.["workspace-set.setId"] !== this.options.set.id) continue;
        if (this.isControl) await ref.reload();
        else await this.stopWorker(item.ticketId, item.assignmentId);
      } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, "部分执行器未能停止，请重试删除");
    this.stopErrors.clear();
    this.store.set(pendingKey, []);
  }
  async close(stopWorkers = true): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.backgroundTimer);
    this.lifetime.abort();
    if (!this.options.github) await this.github.close();
    await this.passes.stop();
    await this.effects.drain();
    if (stopWorkers) await Promise.allSettled(this.store.tickets.list().map(ticket => { const binding = this.worker(ticket.id); return binding ? this.stopWorker(ticket.id, binding.assignmentId, this.busy.has(ticket.id)) : Promise.resolve(); }));
    await Promise.allSettled(this.stopping.values());
    this.store.close();
  }
}
