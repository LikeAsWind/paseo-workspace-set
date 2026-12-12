/** Console view projections, adapted from the upstream panel views (vendor src/app/views/*.ts).
 * DSH-only dependencies are replaced: health comes from the runtime board, worker sessions from
 * `runtime.worker`, and source instances from the workspace set's GitHub members plus the `paseo` dispatch source. */
import {
  canRetry, followupOwners, latestReport, liveTicket, reasonText, settled, threadKey, ticketStage,
  type ActorRef, type ChannelRef, type Decision, type DecisionKind, type Thread, type ThreadFact,
  type Ticket, type TicketStage, type Trigger,
} from "../superagent/core/index.ts";
import { allowedSender, listedBot, policyVersion, anyoneAllowed, type Settings } from "../superagent/policy.ts";
import type { Store } from "../superagent/app/store.ts";
import { githubLink } from "../superagent/sources/github-channel.ts";
import { githubKind } from "../superagent/sources/github.ts";
import { z } from "zod";
import type { WorkspaceSet } from "../../shared/schema";
import type {
  ConsoleChannelLink, ConsoleDecision, ConsoleOverview, ConsoleProblem, ConsoleSearch, ConsoleSettings,
  ConsoleSourceStatus, ConsoleThreadDetail, ConsoleThreadFacts, ConsoleThreadSummary, ConsoleTicketDetail,
  ConsoleTicketRow, ConsoleTicketSummary, ConsoleTrigger,
} from "../../shared/console";
import { sourceId } from "./github-source";
import type { PaseoRuntime } from "./runtime";

/** Text sanitization helpers ported from the upstream view text module (vendor src/app/views/text.ts). */
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " };
const withoutHtml = (text: string) => text.replace(/<!--[\s\S]*?-->/g, "").replace(/<\/?[a-zA-Z][^>]*>/g, "")
  .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_match, name: string) => ENTITIES[name]!)
  .replace(/<!--[\s\S]*?-->/g, "").replace(/<\/?[a-zA-Z][^>]*>/g, "");
export function plain(text: string, lines = false): string {
  const result = withoutHtml(text)
    .replace(/!\[[^\]]*\]\([^)]*\)|\[Image: [^\]]*\]/g, "[image]")
    .replace(/\[([^\]]+)\]\((?:[^)]*)\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "").replace(/^\s*[-*]\s+/gm, lines ? "• " : "").replace(/(\*\*|__|`)/g, "");
  return lines ? result.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim() : result.replace(/\s+/g, " ").trim();
}
export const markdown = (text: string): string => withoutHtml(text).replace(/!\[[^\]]*\]\([^)]*\)|\[Image: [^\]]*\]/g, "[image]").trim();
const scalar = (value: unknown): value is string | number | boolean | null => value === null || typeof value !== "object";
function inline(value: unknown): string {
  if (scalar(value)) return value === null ? "" : String(value);
  return (Array.isArray(value) ? value : Object.values(value as object)).map(inline).filter(Boolean).join(Array.isArray(value) ? ", " : " · ");
}
function jsonLines(value: unknown): string[] {
  if (Array.isArray(value) && !value.every(scalar)) return value.map(item => `- ${inline(item)}`);
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return Object.entries(value).flatMap(([name, item]) => scalar(item) || (Array.isArray(item) && item.every(scalar)) ? [`${name}: ${inline(item)}`]
      : [`${name}:`, ...jsonLines(item)]);
  }
  return [inline(value)];
}
export function readable(text: string): string {
  const match = /^(?:([^\n{[]{1,200}): )?(\{[\s\S]*\}|\[[\s\S]*\])$/.exec(text.trim());
  if (!match) return text;
  try { return [...match[1] ? [match[1]] : [], ...jsonLines(JSON.parse(match[2]!))].join("\n"); }
  catch { return text; }
}
export function preview(text: string, length = 160): string { return plain(readable(text)).slice(0, length); }
const attribute = (value: unknown): string | undefined => typeof value === "string" && value ? value : undefined;

export const page = <T>(items: T[], offset: number, limit: number) =>
  ({ items: items.slice(offset, offset + limit), total: items.length, next_offset: offset + limit < items.length ? offset + limit : null });
const DAY = 86_400_000;
export const dayAgo = () => new Date(Date.now() - DAY).toISOString();
export const newestFirst = (a: Ticket, b: Ticket) => b.updatedAt.localeCompare(a.updatedAt);
const localized = (value: unknown): string => typeof value === "string" ? value
  : typeof value === "object" && value !== null && "zh" in value ? String((value as { zh: unknown }).zh) : "";

export interface ViewHost { store: Store; runtime: PaseoRuntime; set: WorkspaceSet }
export type Owners = (trigger: Trigger) => string[];
export interface Snapshot extends ViewHost {
  threadsOf(ticketId: string): Thread[];
  rule(id: string): { id: string; name: string };
  actor(actor: ActorRef, human?: boolean): { source: string; id: string; name?: string };
  owners: Owners;
}
export function ownersOf(store: Pick<Store, "tickets" | "threads" | "triggers">): Owners {
  const once = <T>(read: (id: string) => T) => {
    const seen = new Map<string, T>();
    return (id: string) => { if (!seen.has(id)) seen.set(id, read(id)); return seen.get(id) as T; };
  };
  const records = { tickets: { get: once(id => store.tickets.get(id)) }, threads: { get: once(key => store.threads.get(key)) },
    triggers: store.triggers };
  return trigger => followupOwners(trigger, records);
}
export function snapshot(host: ViewHost): Snapshot {
  const { store } = host;
  let subscribed: Map<string, Thread[]> | undefined;
  const threadsOf = (ticketId: string) => {
    if (!subscribed) {
      subscribed = new Map();
      for (const thread of store.read.subscribedThreads()) for (const id of thread.subscriptions) subscribed.set(id,
        [...subscribed.get(id) ?? [], thread]);
    }
    return subscribed.get(ticketId) ?? [];
  };
  const settings = store.settings();
  const rules = new Map(settings.policy.rules.map(rule => [rule.id, rule.name]));
  const actor = ({ source, id }: ActorRef, human?: boolean): { source: string; id: string; name?: string } => {
    if (!id) return { source, id };
    const entry = allowedSender(settings, { source, id }) ?? listedBot(settings, { source, id });
    return { source, id, ...(entry ? { name: entry.name || entry.id } : { name: id }) };
  };
  return { ...host, threadsOf, rule: id => ({ id, name: rules.get(id) ?? id }), actor, owners: ownersOf(store) };
}

const awaitingEval = ({ store, owners }: { store: Pick<Store, "triggers">; owners: Owners }, thread: Thread): string[] =>
  thread.pending.filter(id => {
    const trigger = store.triggers.get(id);
    return !trigger || !owners(trigger).length;
  });

export function triggerView(view: Snapshot, trigger: Trigger, threadDecisions?: Decision[]): ConsoleTrigger {
  const { store } = view;
  const disposition = store.triggers.disposition(trigger.id);
  const home = store.threads.get(threadKey(trigger.threads[0]!));
  const decision = disposition?.decisionId ? store.decisions.get(disposition.decisionId)
    : (threadDecisions ?? (home ? store.decisions.byThread(home.key) : [])).filter(item => item.triggerIds.includes(trigger.id)).at(-1);
  const delivered = view.owners(trigger).length > 0;
  const queued = !!home?.pending.includes(trigger.id) && !delivered;
  const evaluating = !!home?.evaluating?.triggerIds.includes(trigger.id);
  const decided = !!disposition?.acked?.length || (!!decision && settled(decision));
  const unjudged = !!disposition?.filtered || decision?.kind === "unavailable" || delivered || (!!disposition?.fanout.length && !decided)
    || (!!decision && !decided);
  const requeue = trigger.human && !queued && !evaluating && unjudged;
  return { id: trigger.id, source: trigger.source, actor: view.actor(trigger.actor, trigger.human), human: trigger.human, at: trigger.at,
    text: plain(readable(trigger.text), true),
    preview: preview(trigger.text), ...(trigger.url ? { url: trigger.url } : {}), threads: trigger.threads.map(threadKey),
    actions: { requeue },
    disposition: { queued, evaluating, delivered, ...(disposition?.filtered ? { filtered: reasonText(disposition.filtered) } : {}),
      fanout: disposition?.fanout ?? [],
      handbacks: (disposition?.handbacks ?? []).map(item => ({ ...item,
        title: store.tickets.get(item.ticketId)?.title ?? item.ticketId })),
      ...(decision ? { decision: { id: decision.id, outcome: outcomeOf(decision), reason: reasonText(decision.reason),
        ...(decision.ticketId ? { ticketId: decision.ticketId } : {}) } } : {}) } };
}
export type TriggerView = ConsoleTrigger;

/** Resolves a channel link; GitHub links prefer the trigger's own URL and show zh labels. */
export function channelLink(view: Snapshot, channel: ChannelRef): ConsoleChannelLink {
  const { store, runtime, set } = view;
  if (channel.source.startsWith("github-")) {
    const repository = runtime.github.get(channel.source)?.member.github?.repository || "";
    const link = githubLink(channel.address, { repository });
    const triggerUrl = store.triggers.get(channel.thread)?.url;
    return { source: channel.source, ...(triggerUrl ? { url: triggerUrl } : link.url ? { url: link.url } : {}), label: localized(link.label) };
  }
  const member = set.members.find(item => channel.thread.startsWith(item.workspaceId + ":"));
  return { source: channel.source, ...(member ? { label: member.alias } : { label: channel.thread }) };
}

/** Single-line summary of why a ticket in the `person` stage waits on human action. */
function ticketNote(ticket: Ticket, stage: TicketStage): { text: string; error: boolean } | undefined {
  if (stage.stage !== "person") return undefined;
  if (stage.action === "answer" && ticket.attention) return { text: preview(ticket.attention.question), error: false };
  if (stage.action === "delivery" && ticket.delivery) return { text: preview(ticket.delivery.error), error: true };
  const summary = latestReport(ticket)?.summary;
  if ((stage.action !== "blocked" && stage.action !== "failed") || !summary) return undefined;
  return { text: preview(summary.split("\n")[0]!), error: stage.action === "failed" };
}

export function ticketSummary(view: Snapshot, ticket: Ticket): ConsoleTicketSummary {
  const { runtime } = view;
  const stage = ticketStage(ticket);
  const note = ticketNote(ticket, stage);
  const state = liveTicket(ticket) ? "open" as const : "ended" as const;
  return { id: ticket.id, title: ticket.title, state, stage, ...(note ? { note } : {}),
    actions: { retry: canRetry(ticket), stop: liveTicket(ticket) }, strength: ticket.mandate.strength,
    ...(ticket.ended ? { ended: { at: ticket.ended.at, by: ticket.ended.by, outcome: ticket.ended.outcome,
      ...(ticket.ended.reason ? { reason: ticket.ended.reason } : {}) } } : {}),
    ...(ticket.attention ? { attention: { id: ticket.attention.id, question: markdown(ticket.attention.question),
      ...(ticket.attention.triggerId ? { triggerId: ticket.attention.triggerId } : {}) } } : {}),
    assignments: ticket.assignments.length, inputs: ticket.inputs.length, undelivered: ticket.undelivered.length,
    ...(ticket.delivery?.error ? { deliveryError: attribute(ticket.delivery.error) } : {}),
    agentId: runtime.worker(ticket.id)?.agentId ?? "",
    ...(!runtime.isControl && attribute(ticket.execution?.directory) ? { directory: attribute(ticket.execution?.directory) } : {}),
    summary: latestReport(ticket)?.summary ?? "", createdAt: ticket.createdAt, updatedAt: ticket.updatedAt };
}
export type TicketSummaryView = ConsoleTicketSummary;

function threadUrl(store: Store, thread: Thread): string | undefined {
  return attribute(thread.meta.url) ?? store.read.firstTrigger(thread.key)?.url;
}
export function threadFacts(store: Store, thread: Thread): { key: string; source: string; title: string; url?: string; facts: ConsoleThreadFacts } {
  const url = threadUrl(store, thread);
  const facts: ConsoleThreadFacts = {};
  for (const [id, fact] of Object.entries((thread.meta.facts ?? {}) as Record<string, ThreadFact>)) {
    facts[id] = { ...(fact.label ? { label: localized(fact.label) } : {}), value: localized(fact.value), ...(fact.problem ? { problem: true } : {}) };
  }
  return { key: thread.key, source: thread.ref.source, title: threadTitle(store, thread), ...(url ? { url } : {}), facts };
}
export const ticketLine = (view: Snapshot, ticket: Ticket): ConsoleTicketRow => ({ ...ticketSummary(view, ticket),
  scopeLabel: view.runtime.isControl ? "总协调器" : view.set.members.find(member => member.workspaceId === view.runtime.projectId)?.alias,
  projectId: view.runtime.projectId,
  threads: view.threadsOf(ticket.id).map(thread => threadFacts(view.store, thread)) });
export function threadTitle(store: Pick<Store, "read">, thread: Thread): string {
  const label = attribute(thread.meta.label);
  if (label) return label;
  const first = store.read.firstTrigger(thread.key, true) ?? store.read.firstTrigger(thread.key);
  return first ? preview(first.text, 80) : thread.key;
}
function latestOnThread(view: Snapshot, thread: Thread) {
  const trigger = view.store.read.threadTriggers(thread.key, 1)[0];
  if (!trigger) return undefined;
  return { actor: view.actor(trigger.actor, trigger.human), human: trigger.human, at: trigger.at, preview: preview(trigger.text, 120) };
}
export type ThreadStage = "error" | "evaluating" | "queued" | "subscribed" | "dormant" | "unsubscribed";
function threadStage(thread: Thread, pending: number, tickets: { state: string }[]): ThreadStage {
  if (attribute(thread.meta.pollError)) return "error";
  if (thread.evaluating) return "evaluating";
  if (pending) return "queued";
  if (tickets.some(ticket => ticket.state === "open")) return "subscribed";
  return tickets.length ? "dormant" : "unsubscribed";
}
export function threadSummary(view: Snapshot, thread: Thread): ConsoleThreadSummary {
  const { store } = view;
  const tickets = thread.subscriptions.map(id => {
    const ticket = store.tickets.get(id);
    return { id, title: ticket?.title ?? id, state: !ticket ? "unknown" : liveTicket(ticket) ? "open" : "ended" };
  });
  const pending = awaitingEval(view, thread).length;
  const url = threadUrl(store, thread);
  const facts: ConsoleThreadFacts = {};
  for (const [id, fact] of Object.entries((thread.meta.facts ?? {}) as Record<string, ThreadFact>)) {
    facts[id] = { ...(fact.label ? { label: localized(fact.label) } : {}), value: localized(fact.value), ...(fact.problem ? { problem: true } : {}) };
  }
  return { key: thread.key, source: thread.ref.source, title: threadTitle(store, thread), stage: threadStage(thread, pending, tickets),
    ...(latestOnThread(view, thread) ? { latest: latestOnThread(view, thread)! } : {}),
    lastAt: thread.lastAt ?? thread.createdAt, createdAt: thread.createdAt,
    subscriptions: thread.subscriptions.length, tickets,
    ...(thread.evaluating ? { evaluating: { id: thread.evaluating.id, strength: thread.evaluating.strength,
      triggers: thread.evaluating.triggerIds.length, startedAt: thread.evaluating.startedAt, deadline: thread.evaluating.deadline } } : {}),
    pending, ...(attribute(thread.meta.pollError) ? { pollError: attribute(thread.meta.pollError) } : {}),
    ...(url ? { url } : {}), facts };
}
export type ThreadSummaryView = ConsoleThreadSummary;

/** Parses stored assessment audit metadata, tolerating fields omitted or shaped differently by older versions. */
const AuditSchema = z.object({
  would_accept: z.boolean().optional().catch(undefined),
  rule_assessments: z.array(z.object({ rule_id: z.string(), matched: z.boolean(), reason: z.string() })).optional().catch(undefined),
  matches: z.array(z.object({ rule_id: z.string(), reason: z.string() })).optional().catch(undefined),
  direction: z.object({ implementation_requested: z.boolean(), target_basis: z.string(), requires_design_decision: z.boolean(),
    evidence: z.string() }).optional().catch(undefined),
}).catch({});
export type DecisionOutcome = DecisionKind | "wouldAccept";
const outcomeOf = (decision: Decision): DecisionOutcome =>
  decision.kind === "ignore" && AuditSchema.parse(decision.audit ?? {}).would_accept ? "wouldAccept" : decision.kind;
export function decisionView(view: Snapshot, decision: Decision): ConsoleDecision {
  const { store } = view;
  const thread = store.threads.get(decision.threadKey);
  const texts = decision.triggerIds.flatMap(id => { const trigger = store.triggers.get(id); return trigger ? [preview(trigger.text)] : []; });
  const audit = AuditSchema.parse(decision.audit ?? {});
  const judged = audit.rule_assessments ?? audit.matches?.map(match => ({ ...match, matched: true })) ?? [];
  return { id: decision.id, kind: decision.kind, outcome: outcomeOf(decision), reason: reasonText(decision.reason), at: decision.at,
    strength: decision.strength, ...(decision.ticketId ? { ticketId: decision.ticketId } : {}), triggerIds: decision.triggerIds,
    thread: decision.threadKey,
    rules: judged.map(rule => ({ ...view.rule(rule.rule_id), matched: rule.matched, reason: rule.reason })),
    ...(audit.direction ? { direction: audit.direction } : {}),
    ...(thread ? { threadTitle: threadTitle(store, thread) } : {}), preview: texts.join(" / "),
    ...(decision.ticketId ? { ticketTitle: store.tickets.get(decision.ticketId)?.title } : {}) };
}
export type DecisionView = ConsoleDecision;

export type BasisFact =
  | { name: "addressed"; value: "mention" | "direct" } | { name: "followup" } | { name: "admission"; value: string } | { name: "observation" }
  | { name: "mode"; value: string } | { name: "rules"; value: { id: string; name: string }[] } | { name: "sender"; value: string }
  | { name: "legacyAuthority"; value: string } | { name: "bot" };
/** Extracts displayable mandate admission facts in reading order (ported from the upstream basisFacts). */
export function basisFacts(basis: Ticket["mandate"]["basis"], rule: Snapshot["rule"]): { facts: BasisFact[]; legacy: boolean } {
  const facts: BasisFact[] = [];
  if (basis.sender) facts.push({ name: "sender", value: basis.sender });
  if (basis.via === "bot") facts.push({ name: "bot" });
  if (basis.via !== "followup" && basis.addressed) facts.push({ name: "addressed", value: basis.addressed });
  if (basis.via === "followup" && !basis.authority) facts.push({ name: "followup" });
  if (basis.via === "admission") facts.push({ name: "admission", value: basis.cell });
  const observation = basis.via === "admission" || basis.via === "listed" || basis.via === "bot" ? basis.observation : undefined;
  if (observation && basis.via !== "bot") facts.push({ name: "observation" });
  if (observation?.mode) facts.push({ name: "mode", value: observation.mode });
  if (basis.rules?.length) facts.push({ name: "rules", value: basis.rules.map(rule) });
  const authority = basis.via === "followup" || basis.via === "listed" ? basis.authority : undefined;
  if (authority) facts.push({ name: "legacyAuthority", value: authority });
  return { facts, legacy: authority !== undefined };
}

export function ticketList(hosts: ViewHost[], stage: "open" | TicketStage["stage"], offset: number, limit: number) {
  const shown = (ticket: Ticket) => stage === "open" ? liveTicket(ticket) : ticketStage(ticket).stage === stage;
  const tickets = hosts.flatMap(host => (stage === "ended" ? host.store.tickets.list() : host.store.tickets.open())
    .filter(shown).map(ticket => ({ host, ticket }))).sort((a, b) => newestFirst(a.ticket, b.ticket));
  const result = page(tickets, offset, limit);
  const views = new Map<ViewHost, Snapshot>();
  return { ...result, items: result.items.map(({ host, ticket }) => {
    let view = views.get(host);
    if (!view) { view = snapshot(host); views.set(host, view); }
    return ticketRow(view, ticket);
  }) };
}
export function ticketRow(view: Snapshot, ticket: Ticket): ConsoleTicketRow {
  const line = ticketLine(view, ticket);
  const channel = ticket.channels[0];
  const reply = line.stage.stage === "person" && channel ? channelLink(view, channel) : undefined;
  return { ...line, ...(reply ? { reply } : {}) };
}

export function ticketDetail(host: ViewHost, id: string): ConsoleTicketDetail | undefined {
  const { store } = host;
  const ticket = store.tickets.get(id);
  if (!ticket) return undefined;
  const view = snapshot(host);
  const { stage } = ticketStage(ticket);
  const decision = store.decisions.get(ticket.decisionId);
  const input = (value: Ticket["inputs"][number]) => {
    const trigger = value.kind === "trigger" ? store.triggers.get(value.triggerId) : undefined;
    const handback = trigger && store.triggers.disposition(trigger.id)?.handbacks?.find(item => item.ticketId === id);
    const shown = trigger && { id: trigger.id, actor: view.actor(trigger.actor, trigger.human), human: trigger.human,
      preview: preview(trigger.text), thread: threadKey(trigger.threads[0]!),
      ...(handback ? { handback: { reason: handback.reason, at: handback.at } } : {}) };
    const text = (value.kind === "text" || value.kind === "note") && value.text ? { text: markdown(value.text) } : {};
    return { id: value.id, kind: value.kind, ...(value.at !== undefined ? { at: value.at } : {}), ...text,
      delivered: !ticket.undelivered.includes(value.id), ...(shown ? { trigger: shown } : {}) };
  };
  const human = ticket.mandate.basis.via !== "bot";
  return { ...ticketLine(view, ticket),
    mandate: { strength: ticket.mandate.strength, policyVersion: ticket.mandate.policyVersion,
      actor: view.actor(ticket.mandate.actor, human), scope: ticket.mandate.scope },
    basis: basisFacts(ticket.mandate.basis, view.rule), paused: store.settings().paused,
    channels: ticket.channels.map(channel => channelLink(view, channel)),
    ...(decision ? { decision: decisionView(view, decision) } : {}),
    assignments: ticket.assignments.map(assignment => ({ ...assignment,
      ...(assignment.startedAt ? { agentId: view.runtime.worker(ticket.id)?.agentId } : {}),
      ...(assignment.state === "running" && assignment.report && assignment.report.state !== "progress" && stage !== "working"
        ? { turnEndedAt: assignment.report.at } : {}) })),
    inputs: ticket.inputs.slice().reverse().map(input),
    threadViews: view.threadsOf(id).map(thread => ({ ...threadSummary(view, thread),
      ...(thread.context?.includes(id) ? { context: true as const } : {}) })) };
}
export type TicketDetailView = ConsoleTicketDetail;

export function threadList(host: ViewHost, filter: "subscribed" | "evaluating" | "recent" | "all", offset: number, limit: number) {
  const { store } = host;
  const view = snapshot(host);
  const since = dayAgo();
  const open = new Set(store.tickets.open().map(ticket => ticket.id));
  const live = (thread: Thread) => thread.subscriptions.some(id => open.has(id));
  const lastAt = (thread: Thread) => thread.lastAt ?? thread.createdAt;
  const kept = (thread: Thread) => filter === "recent" ? lastAt(thread) >= since
    : filter === "all" || (filter === "subscribed" ? live(thread) : !!thread.evaluating || awaitingEval(view, thread).length > 0);
  const candidates = filter === "subscribed" ? store.read.subscribedThreads()
    : filter === "evaluating" ? store.threads.active() : store.threads.list();
  const threads = candidates.filter(kept).sort((a, b) => lastAt(b).localeCompare(lastAt(a)));
  const result = page(threads, offset, limit);
  return { ...result, items: result.items.map(thread => threadSummary(view, thread)) };
}
export type ThreadListView = ReturnType<typeof threadList>;

export function threadDetail(host: ViewHost, key: string, before: string | undefined, limit: number): ConsoleThreadDetail | undefined {
  const { store } = host;
  const thread = store.threads.get(key);
  if (!thread) return undefined;
  const view = snapshot(host);
  const [at = "", id = ""] = before?.split("|") ?? [];
  const triggers = store.read.threadTriggers(key, limit + 1, before ? { at, id } : undefined);
  const decisions = store.decisions.byThread(key);
  const more = triggers.length > limit;
  const shown = more ? triggers.slice(1) : triggers;
  const first = store.read.firstTrigger(key);
  const url = attribute(thread.meta.url) ?? first?.url ?? (first?.channel ? channelLink(view, first.channel).url : undefined);
  return { ...threadSummary(view, thread), ...(url ? { url } : {}), context: thread.context ?? [],
    correlated: thread.correlated.map(other => {
      const value = store.threads.get(other);
      return { key: other, title: value ? threadTitle(store, value) : other };
    }),
    tickets: thread.subscriptions.flatMap(ticketId => { const ticket = store.tickets.get(ticketId); return ticket ? [ticketLine(view, ticket)] : []; }),
    decisions: decisions.slice().reverse().map(decision => decisionView(view, decision)),
    timeline: shown.map(trigger => triggerView(view, trigger, decisions)), earlier: more ? `${shown[0]!.at}|${shown[0]!.id}` : null };
}
export type ThreadDetailView = ConsoleThreadDetail;

/** Searches triggers, threads, and tickets by text, ID, or GitHub references (`#N`, issue/PR URLs). */
export function search(host: ViewHost, query: string): ConsoleSearch {
  const { store, set } = host;
  const value = query.trim();
  if (!value) return { tickets: [], items: [], threads: [] };
  const view = snapshot(host);
  const found = new Map<string, Trigger>();
  for (const trigger of store.read.search(value)) found.set(trigger.id, trigger);
  const threads: ThreadSummaryView[] = [];
  for (const member of set.members) {
    if (!member.github?.enabled) continue;
    const names = githubKind.find!(value).threads;
    for (const name of names) {
      const thread = store.threads.get(sourceId(member) + name.slice("github".length));
      if (thread) threads.push(threadSummary(view, thread));
    }
  }
  const lower = value.toLowerCase();
  const reaches = (ticket: Ticket) => [...(ticket.follows ?? []).map(follow => follow.thread),
    ...view.threadsOf(ticket.id).map(thread => thread.key)];
  const matches = (ticket: Ticket) => reaches(ticket).some(key => threads.some(thread => thread.key === key))
    || ticket.title.toLowerCase().includes(lower);
  const tickets = store.tickets.list().filter(matches).sort(newestFirst).slice(0, 10).map(ticket => ticketSummary(view, ticket));
  const shownThreads = new Set(threads.map(thread => thread.key));
  const item = (trigger: Trigger) => {
    const home = store.threads.get(threadKey(trigger.threads[0]!));
    const row = triggerView(view, trigger);
    const filtered = home ? {} : { filtered: reasonText(store.triggers.disposition(trigger.id)?.filtered) || "" };
    return { ...row, ...(home ? { threadTitle: threadTitle(store, home) } : {}), ...filtered };
  };
  const items = [...found.values()].filter(trigger => trigger.human || !shownThreads.has(threadKey(trigger.threads[0]!)));
  return { tickets, items: items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 20).map(item), threads };
}
export type SearchView = ConsoleSearch;

export function decisionList(host: ViewHost, kinds: string[], offset: number, limit: number, since = "") {
  const kindMap: Record<string, string[]> = { work: ["accept", "reopen"], stop: ["stop"], ignore: ["ignore"], unavailable: ["unavailable"] };
  const resolved = kinds.flatMap(kind => kindMap[kind] ?? []);
  const { items, more } = host.store.read.decisions({ kinds: resolved, since }, offset, limit);
  const view = snapshot(host);
  return { items: items.map(decision => decisionView(view, decision)), next_offset: more ? offset + limit : null };
}
export type DecisionListView = ReturnType<typeof decisionList>;

/** Threads whose latest decision since `since` is an undismissed `unavailable` eval and that are neither evaluating nor queued. */
function unjudged(store: Store, since: string): { thread: Thread; decision: Decision }[] {
  const seen = new Set<string>();
  const queue = { store, owners: ownersOf(store) };
  return store.read.decisionsOfKinds(["unavailable"], 200).filter(decision => decision.at >= since).flatMap(decision => {
    if (seen.has(decision.threadKey)) return [];
    seen.add(decision.threadKey);
    const thread = store.threads.get(decision.threadKey);
    if (!thread || thread.evaluating || awaitingEval(queue, thread).length || decision.dismissed) return [];
    if (store.decisions.byThread(thread.key).at(-1)?.id !== decision.id) return [];
    return [{ thread, decision }];
  });
}

/** Builds the operator overview: problems, person tickets, executor load, and 24-hour trigger flow. */
export function overviewView(host: ViewHost): ConsoleOverview {
  const { store, runtime, set } = host;
  const view = snapshot(host);
  const settings = store.settings();
  const now = new Date().toISOString(), since = dayAgo();
  const evaluating = store.threads.active().filter(thread => thread.evaluating);
  const githubIds = new Set(set.members.filter(member => member.github?.enabled).map(member => sourceId(member)));
  const problems: ConsoleProblem[] = [
    ...(set.orchestratorAgentId ? [] : [{ kind: "no-orchestrator" } as const]),
    ...(anyoneAllowed(settings) ? [] : [{ kind: "no-allowed" } as const]),
    ...set.members.flatMap(member => {
      if (!member.github?.enabled) return [];
      const id = sourceId(member), health = (runtime.sourceHealth ?? runtime.health.all)[id];
      return health?.state === "error"
        ? [{ kind: "source-error" as const, source: { id, title: member.github.repository || member.alias, state: health.state, detail: health.detail } }]
        : [];
    }),
    ...(settings.paused ? [{ kind: "executor-paused" } as const] : []),
    ...Object.entries(runtime.health.all)
      .filter(([name, item]) => item.state === "error" && !githubIds.has(name))
      .map(([name, item]) => ({ kind: "runtime-error" as const, name, detail: item.detail })),
    ...evaluating.filter(thread => thread.evaluating!.deadline < now)
      .map(thread => ({ kind: "eval-overdue" as const, thread: threadSummary(view, thread) })),
    ...unjudged(store, since).map(({ thread, decision }) => ({ kind: "eval-unavailable" as const, decisionId: decision.id,
      thread: threadSummary(view, thread), reason: reasonText(decision.reason), triggerId: decision.triggerIds[0] ?? "" })),
    ...store.read.failingReplies().map(item => ({ kind: "outgoing" as const, outgoing: { id: item.id,
      channel: item.channel as unknown as Record<string, unknown>,
      text: preview(item.text), attempts: item.attempts, error: item.error } })),
  ];
  const open = store.tickets.open().sort(newestFirst);
  const stats = Object.values(store.read.triggerStats(since));
  const received = stats.reduce((sum, item) => sum + item.received, 0), filtered = stats.reduce((sum, item) => sum + item.filtered, 0);
  const judgement = store.read.flow(since);
  const queued = (ticket: Ticket) => { const stage = ticketStage(ticket); return stage.stage === "working" && stage.action === "queued"; };
  return {
    problems,
    person: open.filter(ticket => ticketStage(ticket).stage === "person").map(ticket => ticketRow(view, ticket)),
    executor: { running: open.filter(ticket => ticket.assignments.at(-1)?.state === "running").length,
      queued: open.filter(queued).length, maxWorkers: settings.executor.maxWorkers,
      idle: open.filter(ticket => ticketStage(ticket).stage === "idle").length },
    flow: { received, filtered, triggers: received - filtered, judged: judgement.judged, accepted: judgement.accepted,
      evaluating: evaluating.length, dropped: store.read.droppedSince(since) },
    policyVersion: policyVersion(settings),
  };
}

/** Replies dropped in the last 24 hours, enriched with their associated ticket. */
export function droppedReplies({ store }: Pick<ViewHost, "store">) {
  return store.read.droppedReplies(store.read.droppedSince(dayAgo())).map(item => {
    const ticket = item.ticketId ? store.tickets.get(item.ticketId) : undefined;
    return { id: item.id, channel: item.channel, preview: preview(item.text), dropped: item.dropped,
      ...(ticket ? { ticket: { id: ticket.id, title: ticket.title } } : {}), thread: item.channel.thread };
  });
}

/** Source status rows: one per member with its GitHub binding, plus the `paseo` dispatch source. */
export function sourcesStatus(host: ViewHost): ConsoleSourceStatus[] {
  const { store, runtime, set } = host;
  const view = snapshot(host);
  const since = dayAgo();
  const stats = store.read.triggerStats(since);
  const filtered = (source: string) => store.read.triggers({ source, filtered: true }, 0, 5).items.filter(trigger => trigger.at >= since)
    .map(trigger => ({ id: trigger.id, at: trigger.at, actor: view.actor(trigger.actor, trigger.human), preview: preview(trigger.text, 120),
      ...(reasonText(store.triggers.disposition(trigger.id)?.filtered) ? { reason: reasonText(store.triggers.disposition(trigger.id)?.filtered)! } : {}) }));
  const dropped = droppedReplies(host);
  const emptyStats = { received: 0, filtered: 0, lastAt: "" };
  const rows = set.members.map(member => {
    const id = sourceId(member), github = member.github;
    const health = (runtime.sourceHealth ?? runtime.health.all)[id];
    const enabled = !!github?.enabled && member.wireEnabled && !member.manuallyStopped;
    const state: ConsoleSourceStatus["state"] = !enabled ? "off"
      : runtime.paused() || !set.orchestratorAgentId ? "paused"
      : !health ? "starting" : health.state === "error" ? "error" : health.state === "paused" ? "paused"
      : health.state === "starting" ? "starting" : "ready";
    return { id, title: github?.repository || member.alias, workspaceId: member.workspaceId,
      repository: github?.repository || "", login: github?.login || "", enabled, state,
      health: [{ state: health?.state ?? "starting", detail: health?.detail ?? "", ...(health?.at ? { at: health.at } : {}) }],
      stats: stats[id] ?? emptyStats, filtered: filtered(id),
      dropped: dropped.filter(item => item.channel.source === id).map(item => ({ id: item.id, preview: item.preview,
        dropped: { at: item.dropped.at, reason: String(item.dropped.reason) },
        ...(item.ticket ? { ticket: item.ticket } : {}), ...(item.thread ? { thread: item.thread } : {}) })) };
  });
  rows.push({ id: "paseo", title: "工作区派发", workspaceId: "", repository: "", login: "", enabled: true,
    state: runtime.paused() ? "paused" : "ready", health: [], stats: stats["paseo"] ?? emptyStats, filtered: [],
    dropped: dropped.filter(item => item.channel.source === "paseo").map(item => ({ id: item.id, preview: item.preview,
      dropped: { at: item.dropped.at, reason: String(item.dropped.reason) },
      ...(item.ticket ? { ticket: item.ticket } : {}), ...(item.thread ? { thread: item.thread } : {}) })) });
  return rows;
}

/** Current settings and revision for the configuration editor. */
export function settingsSummary(host: ViewHost): ConsoleSettings {
  const settings: Settings = host.store.settings();
  return { revision: host.store.settingsHistory(1)[0]?.revision ?? 0, paused: settings.paused, evalMode: settings.eval.mode, evalTimeoutSeconds: settings.eval.timeoutSeconds,
    maxWorkers: settings.executor.maxWorkers,
    rules: settings.policy.rules.map(rule => ({ id: rule.id, name: rule.name, enabled: rule.enabled, instruction: rule.instruction })),
    policyVersion: policyVersion(settings) };
}
