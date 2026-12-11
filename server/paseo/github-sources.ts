import type { WorkspaceMember, WorkspaceSet } from "../../shared/schema";
import type { ChannelRef, OutboundMessage, ScopeResult, Ticket } from "../superagent/core/index.ts";
import { Commands } from "../superagent/infra/commands.ts";
import { githubKind } from "../superagent/sources/github.ts";
import { sendGithub } from "../superagent/sources/github-channel.ts";
import { RepositorySource, sourceId, type GithubHost } from "./github-source";
import { RepositoryLabelsSchema } from "./management";

export type GithubCommandFactory = (member: WorkspaceMember, signal: AbortSignal) => Commands;
export const githubPolicies = (set: WorkspaceSet) => Object.fromEntries(set.members.filter(member => member.github?.enabled && member.github.login)
  .map(member => [sourceId(member), { allowed: member.github!.allowed.map(id => ({ id })), admission: {} }]));

export class GithubSources {
  private readonly sources = new Map<string, { source: RepositorySource; fingerprint: string }>();
  private readonly pending = new Set<Promise<void>>();
  private readonly controller = new AbortController();
  constructor(private readonly host: Omit<GithubHost, "active">, private readonly commands?: GithubCommandFactory) {}
  private enabled(member: WorkspaceMember): boolean { return !!member.github?.enabled && !!member.github.login && member.wireEnabled && !member.manuallyStopped; }
  reconcile(members: WorkspaceMember[]): void {
    if (this.controller.signal.aborted) return;
    const next = new Map(members.filter(member => this.enabled(member)).map(member => [sourceId(member), member]));
    for (const [id, entry] of this.sources) {
      if (next.has(id) && entry.fingerprint === JSON.stringify(next.get(id))) continue;
      this.sources.delete(id);
      const stopping = entry.source.close().finally(() => this.pending.delete(stopping));
      this.pending.add(stopping);
    }
    for (const [id, member] of next) {
      if (!this.sources.has(id)) {
        const github = member.github!;
        const commands = this.commands?.(member, this.controller.signal) || new Commands(() => ({ stateDir: "", repository: github.repository,
          github: { cli: github.cli, login: github.login, noreply: github.noreply } }), { GH_HOST: "github.com" }, this.controller.signal);
        const source = new RepositorySource({ ...this.host, active: source => this.sources.has(source) }, member, commands);
        this.sources.set(id, { source, fingerprint: JSON.stringify(member) });
      }
      this.sources.get(id)!.source.start();
    }
  }
  get(id: string): RepositorySource | undefined { return this.sources.get(id)?.source; }
  async refreshLabels(id: string) {
    const source = this.get(id);
    if (!source) throw new Error("GitHub 来源未启用");
    await source.context.beforePoll?.();
    const pages = await source.commands.gh<unknown>(["api", `repos/${source.member.github!.repository}/labels?per_page=100`, "--paginate", "--slurp"]);
    const labels = RepositoryLabelsSchema.parse(Array.isArray(pages) ? pages.flat() : pages);
    if (this.get(id) !== source) throw new Error("GitHub 来源已变更，请重试");
    this.host.store.set(`paseo:github-labels:${id}`, labels);
    return labels;
  }
  forTicket(ticket: Ticket): RepositorySource | undefined {
    const origin = (this.host.records ?? this.host.store).triggers.get(ticket.origin.triggerId);
    if (!origin) return undefined;
    if (origin.source.startsWith("github-")) return this.get(origin.source);
    return [...this.sources.values()].find(entry => entry.source.member.workspaceId === origin.meta.workspaceId && entry.source.member.cwd === origin.meta.cwd)?.source;
  }
  scope(input: { source: string; meta: Record<string, unknown> }): ScopeResult {
    const source = this.get(input.source);
    if (!source || this.host.paused()) return { listened: false, reason: "github_source_disabled" };
    if (input.meta.repository !== source.member.github!.repository || input.meta.workspaceId !== source.member.workspaceId || input.meta.cwd !== source.member.cwd) return { listened: false, reason: "github_source_mismatch" };
    return githubKind.scope!({ meta: input.meta }, source.context.config("github")!);
  }
  instance(id: string): { enabled: boolean } | undefined {
    // Removed repository namespaces settle as dropped instead of ever being routed to a replacement repository.
    return id.startsWith("github-") ? { enabled: true } : undefined;
  }
  channelAllowed(channel: ChannelRef): boolean {
    const source = this.get(channel.source);
    return !!source && !this.host.paused() && channel.address.repository === source.member.github!.repository;
  }
  async send(message: OutboundMessage): Promise<"sent" | "gone"> {
    const source = this.get(message.channel.source);
    if (!source || !this.channelAllowed(message.channel)) return "gone";
    const account = await source.commands.gh<{ login: string }>(["api", "user"]);
    if (account.login.toLowerCase() !== source.member.github!.login.toLowerCase()) throw new Error("GitHub 账号发生变化，请重新检查配置");
    if (this.get(source.id) !== source || !this.channelAllowed(message.channel)) return "gone";
    return sendGithub(source.context, message);
  }
  async close(): Promise<void> {
    this.controller.abort();
    await Promise.all([...this.sources.values()].map(entry => entry.source.close()));
    await Promise.all(this.pending);
    this.sources.clear();
  }
}
