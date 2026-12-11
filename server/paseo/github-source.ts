/** Per-repository namespace adapter around the official GitHub SourceContext and watcher. */
import type { WorkspaceMember } from "../../shared/schema";
import { key, type Engine, type Trigger, type Ticket, type Thread, type OutboundMessage, type ReceiveResult } from "../superagent/core/index.ts";
import type { Store } from "../superagent/app/store.ts";
import type { Commands } from "../superagent/infra/commands.ts";
import type { SourceContext, Health } from "../superagent/sources/host.ts";
import { githubKind, pollRound, watch } from "../superagent/sources/github.ts";

export const sourceId = (member: Pick<WorkspaceMember, "workspaceId" | "cwd" | "github">): string =>
  "github-" + key(member.workspaceId, member.cwd, member.github?.repository.toLowerCase() || "", member.github?.login.toLowerCase() || "").slice(0, 24);
export interface GithubHost {
  store: Store;
  /** Domain records may span scoped Stores while source state stays in one intake Store. */
  records?: GithubRecords;
  engine: Pick<Engine, "bindThread" | "threadClosed">;
  receive(trigger: Trigger): ReceiveResult | Promise<ReceiveResult>;
  notify(message: OutboundMessage): void;
  paused(): boolean;
  active(source: string): boolean;
  report(source: string, health: Health): void;
}
export interface GithubRecords {
  threads: Pick<Store['threads'], 'get' | 'describe' | 'patchMeta'>;
  tickets: Pick<Store['tickets'], 'get' | 'open'>;
  triggers: Pick<Store['triggers'], 'get'>;
  read: Pick<Store['read'], 'subscribedThreads' | 'threadTriggers'>;
}

export class RepositorySource {
  readonly id: string;
  readonly context: SourceContext;
  private readonly controller = new AbortController();
  private running?: Promise<void>;
  private readonly prefix: string;
  constructor(private readonly host: GithubHost, readonly member: WorkspaceMember, readonly commands: Commands) {
    this.member = structuredClone(member); member = this.member;
    this.commands = commands.withSignal(this.controller.signal); commands = this.commands;
    this.id = sourceId(member); this.prefix = "paseo:github:" + this.id + ":";
    const github = member.github!;
    const config = githubKind.schema.parse(Object.fromEntries(["repository", "cli", "pollSeconds", "observeIssues", "observePulls", "observeComments", "observeCi"].map(name => [name, github[name as keyof typeof github]])));
    const store = host.store;
    const records = host.records ?? store;
    this.context = {
      deployment: commands.deployment, commands, ready: Promise.resolve(), configured: () => !this.controller.signal.aborted && this.host.active(this.id),
      beforePoll: async () => {
        const account = await commands.gh<{ login: string }>(["api", "user"]);
        if (account.login.toLowerCase() !== github.login.toLowerCase()) throw new Error("gh 登录账号已改变，请重新检查并保存 GitHub 配置");
      },
      config: <C extends Record<string, unknown>>(_kind: string) => this.enabled() ? config as unknown as C : undefined,
      receive: trigger => {
        if (!this.enabled()) throw new Error("GitHub 来源已停止或配置已变更");
        const normalized: Trigger = { ...trigger, id: key(this.id, trigger.id), source: this.id,
          actor: { ...trigger.actor, source: this.id }, threads: trigger.threads.map(thread => ({ ...thread, source: this.id })),
          ...(trigger.channel ? { channel: { ...trigger.channel, source: this.id, thread: this.globalThread(trigger.channel.thread),
            address: { ...trigger.channel.address, repository: github.repository } } } : {}),
          meta: { ...trigger.meta, workspaceId: member.workspaceId, cwd: member.cwd, repository: github.repository, githubSource: this.id },
        };
        return host.receive(normalized);
      },
      atomic: work => store.atomic(work),
      state: {
        get: name => store.get(this.prefix + name),
        set: (name, value) => {
          if (!this.enabled()) return;
          if (value === undefined) store.delete(this.prefix + name); else store.set(this.prefix + name, value);
        },
        keys: family => store.keys(this.prefix + family.prefix).map(name => name.slice(this.prefix.length)),
      },
      threads: {
        get: name => this.localThread(records.threads.get(this.globalThread(name))),
        subscribed: () => records.read.subscribedThreads(this.id).map(thread => this.localThread(thread)!),
        describe: (name, description) => { if (this.enabled()) records.threads.describe(this.globalThread(name), description); },
        patch: (name, meta) => { if (this.enabled()) records.threads.patchMeta(this.globalThread(name), meta); },
      },
      tickets: {
        get: id => this.localTicket(records.tickets.get(id)),
        open: () => records.tickets.open().flatMap(ticket => this.localTicket(ticket) || []),
        bindThread: (id, thread, own) => {
          if (!this.enabled() || !this.localTicket(records.tickets.get(id))) throw new Error("Ticket 不属于当前 GitHub 仓库");
          host.engine.bindThread(id, { ...thread, source: this.id }, own);
        },
        threadClosed: (thread, outcome, at) => { if (this.enabled()) host.engine.threadClosed({ ...thread, source: this.id }, outcome, at); },
      },
      triggers: {
        get: id => this.localTrigger(records.triggers.get(id)),
        latest: thread => this.localTrigger(records.read.threadTriggers(this.globalThread(thread), 1)[0]),
      },
      notify: message => {
        if (!this.enabled()) return;
        host.notify({ ...message, id: key(this.id, message.id), channel: message.channel.source === "github"
          ? { ...message.channel, source: this.id, thread: this.globalThread(message.channel.thread), address: { ...message.channel.address, repository: github.repository } } : message.channel });
      },
      report: (_entry, health) => { if (!this.controller.signal.aborted) host.report(this.id, health); },
    };
  }
  private enabled(): boolean { return !this.controller.signal.aborted && this.host.active(this.id) && !this.host.paused() && !!this.member.github?.enabled; }
  private globalThread(name: string): string { return name.startsWith("github:") ? this.id + name.slice(6) : name; }
  private localName(name: string): string { return name.startsWith(this.id + ":") ? "github" + name.slice(this.id.length) : name; }
  private localThread(thread?: Thread): Thread | undefined {
    return thread ? { ...thread, key: this.localName(thread.key), ref: { ...thread.ref, source: "github" } } : undefined;
  }
  private localTrigger(trigger?: Trigger): Trigger | undefined {
    if (!trigger) return undefined;
    if (trigger.source !== this.id) return trigger.source === "paseo" && trigger.meta.workspaceId === this.member.workspaceId ? trigger : undefined;
    return { ...trigger, source: "github", actor: { ...trigger.actor, source: "github" }, threads: trigger.threads.map(thread => ({ ...thread, source: "github" })) };
  }
  private localTicket(ticket?: Ticket): Ticket | undefined {
    if (!ticket) return undefined;
    const origin = (this.host.records ?? this.host.store).triggers.get(ticket.origin.triggerId);
    if (origin?.meta.workspaceId !== this.member.workspaceId || origin.meta.cwd !== this.member.cwd) return undefined;
    if (origin.source !== "paseo" && origin.source !== this.id) return undefined;
    return { ...ticket, follows: ticket.follows?.map(follow => ({ ...follow, thread: this.localName(follow.thread) })),
      channels: ticket.channels.map(channel => channel.source === this.id ? { ...channel, source: "github", thread: this.localName(channel.thread) } : channel) };
  }
  pollOnce(): Promise<number> { return pollRound(this.context, this.controller.signal); }
  start(): void {
    if (this.running || !this.enabled()) return;
    this.running = watch(this.context, this.controller.signal)
      .catch(error => { if (!this.controller.signal.aborted) this.host.report(this.id, { state: "error", detail: String(error) }); })
      .finally(() => { this.running = undefined; });
  }
  async close(): Promise<void> { this.controller.abort(); await this.running; }
}
