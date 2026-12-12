import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { WorkspaceSet } from "../../shared/schema";
import { HealthBoard } from "../superagent/infra/health.ts";
import { Store } from "../superagent/app/store.ts";
import { threadKey, type ThreadRef, type Trigger, type OutboundMessage } from "../superagent/core/index.ts";
import { GithubSources } from "./github-sources";
import type { GithubRecords } from "./github-source";
import type { PaseoRuntime } from "./runtime";

type Owner = { sessionId: string; projectId?: string };
type Host = { set: WorkspaceSet; directory: string; runtimes(): PaseoRuntime[]; resolve(sessionId?: string, projectId?: string): Promise<PaseoRuntime> };
/** One upstream source poller per collection, with records kept in their owning domain Stores. */
export class CollectionSources {
  readonly github: GithubSources;
  private readonly store: Store;
  private closed = false;
  private suspended = false;
  readonly healthBoard = new HealthBoard();
  private readonly health = new Map<string, ReturnType<PaseoRuntime["health"]["claim"]>>();
  constructor(private readonly host: Host) {
    mkdirSync(host.directory, { recursive: true });
    this.store = new Store(join(host.directory, "intake.sqlite"));
    const records: GithubRecords = {
      tickets: { get: id => this.ticketOwner(id)?.store.tickets.get(id), open: () => host.runtimes().flatMap(runtime => runtime.store.tickets.open()) },
      triggers: { get: id => host.runtimes().map(runtime => runtime.store.triggers.get(id)).find(Boolean) },
      threads: {
        get: key => this.threadOwner(key)?.store.threads.get(key),
        describe: (key, patch) => this.threadOwner(key)?.store.threads.describe(key, patch),
        patchMeta: (key, patch) => this.threadOwner(key)?.store.threads.patchMeta(key, patch),
      },
      read: {
        subscribedThreads: source => host.runtimes().flatMap(runtime => runtime.store.read.subscribedThreads(source)),
        threadTriggers: (key, limit, before) => this.threadOwner(key)?.store.read.threadTriggers(key, limit, before) ?? [],
      },
    };
    this.github = new GithubSources({ store: this.store, records,
      paused: () => this.closed || this.suspended,
      receive: trigger => this.receive(trigger),
      engine: {
        bindThread: (id, ref, own) => {
          const runtime = this.ticketOwner(id);
          if (!runtime) throw new Error("Ticket owner not found");
          this.claimThread(runtime, ref);
          return runtime.engine.bindThread(id, ref, own);
        },
        threadClosed: (ref, outcome, at) => this.threadOwner(threadKey(ref))?.engine.threadClosed(ref, outcome, at),
      },
      notify: message => this.notify(message),
      report: (id, status) => {
        if (!this.health.has(id)) this.health.set(id, this.healthBoard.claim(id));
        this.health.get(id)?.set(status);
      },
    });
  }
  private ticketOwner(id: string): PaseoRuntime | undefined { return this.host.runtimes().find(runtime => !!runtime.store.tickets.get(id)); }
  private owner(key: string): Owner | undefined { return this.store.get(`owner:${key}`); }
  private threadOwner(key: string): PaseoRuntime | undefined {
    const owner = this.owner(key), runtimes = this.host.runtimes();
    return owner ? runtimes.find(runtime => runtime.sessionId === owner.sessionId && runtime.projectId === owner.projectId)
      : runtimes.find(runtime => !!runtime.store.threads.get(key));
  }
  claimThread(runtime: PaseoRuntime, ref: ThreadRef): void {
    const key = threadKey(ref), existing = this.threadOwner(key);
    const owner = this.owner(key) ?? (existing?.sessionId ? { sessionId: existing.sessionId, projectId: existing.projectId } : undefined);
    const sessionId = runtime.sessionId || runtime.coordinatorAgentId;
    if (!sessionId) throw new Error("Thread owner has no coordinator");
    if (owner && (owner.sessionId !== sessionId || owner.projectId !== runtime.projectId)) throw new Error("Thread belongs to another runtime owner");
    this.store.set(`owner:${key}`, { sessionId, projectId: runtime.projectId });
  }
  private async receive(trigger: Trigger) {
    const refs = trigger.threads;
    const owned = refs.map(ref => this.owner(threadKey(ref))).filter((owner): owner is Owner => !!owner);
    if (owned.some(owner => owner.sessionId !== owned[0].sessionId || owner.projectId !== owned[0].projectId)) throw new Error("External thread owners conflict");
    const existing = refs.map(ref => this.threadOwner(threadKey(ref))).find(Boolean);
    const listener = this.host.set.listenerSessionId === undefined ? this.host.set.defaultSessionId || this.host.set.orchestratorAgentId : this.host.set.listenerSessionId;
    const owner = owned[0] ?? (existing?.sessionId ? { sessionId: existing.sessionId, projectId: existing.projectId } : listener ? { sessionId: listener } : undefined);
    if (!owner) return "filtered" as const;
    const runtime = await this.host.resolve(owner.sessionId, owner.projectId);
    if (!owned.length && !existing && typeof trigger.meta.workspaceId === "string"
      && !runtime.allowedWorkspace(trigger.meta.workspaceId)) return "filtered" as const;
    for (const ref of refs) this.claimThread(runtime, ref);
    return runtime.passes.receive(trigger);
  }
  private notify(message: OutboundMessage): void {
    const owner = message.ticketId ? this.ticketOwner(message.ticketId) : undefined;
    (owner ?? this.threadOwner(message.channel.thread))?.notify(message);
  }
  reconcile(set: WorkspaceSet): void {
    if (this.closed) return;
    this.host.set = set;
    for (const runtime of this.host.runtimes()) for (const name of runtime.store.keys("paseo:github:")) {
      if (this.store.get(name) === undefined && !this.store.get(`copied:${name}`)) {
        this.store.set(name, runtime.store.get(name)); this.store.set(`copied:${name}`, true);
      }
    }
    this.github.reconcile(set.members);
  }
  async suspend(): Promise<void> {
    this.suspended = true;
    await this.github.close();
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.suspend();
    this.store.close();
  }
}
