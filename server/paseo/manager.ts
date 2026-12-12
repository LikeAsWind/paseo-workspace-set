import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { join } from "node:path";
import { DATA_DIR, closeConfiguration, getSetById, readPluginState, mutatePluginState, configurationStore } from "../store";
import { key, ticketStage } from "../superagent/core/index.ts";
import { WorkerSlots } from "../superagent/executor/messages.ts";
import { PaseoRuntime } from "./runtime";
import { BlackboardStore } from "./blackboard";
import { RuntimeEventBus } from "./event-bus";
import { SessionHierarchy } from "./hierarchy";
import { CollectionSources } from "./collection-sources";
import { createCoordinator } from "./coordinator";
import { selectedSession, sessionsOf, sessionView } from "../../shared/sessions";
import type { BlackboardPost } from "../../shared/events";
import type { WorkspaceSet, CoordinationSession } from "../../shared/schema";
import type { SettingsOrigin } from "../superagent/policy.ts";

type Paseo = PluginHandlerContext["paseo"];
type Group = { runtimes: Map<string, PaseoRuntime>; intake: CollectionSources; slots: Map<string, WorkerSlots>; events: RuntimeEventBus; blackboard: BlackboardStore };
const groups = new Map<string, Group>();
const pendingProjects = new Map<string, Promise<PaseoRuntime>>();
const scopeKey = (sessionId?: string, projectId?: string) => (sessionId || "unbound") + "/" + (projectId || "root");

function bootstrap(paseo: Paseo, set: WorkspaceSet, origin?: SettingsOrigin, start = true): Group {
  if (start && !configurationStore().get<{ sets: WorkspaceSet[] }>("paseo:collections")?.sets.some(item => item.id === set.id && !item.deletion)) throw new Error("集合不存在或正在删除");
  let group = groups.get(set.id);
  const directory = join(DATA_DIR, "sets", key(set.id));
  if (!group) {
    const runtimes = new Map<string, PaseoRuntime>();
    const events = new RuntimeEventBus(set.id, join(directory, "events.sqlite"));
    const blackboard = new BlackboardStore(join(directory, "blackboard.sqlite"));
    group = { runtimes, slots: new Map(), events, blackboard, intake: new CollectionSources({ set, directory, runtimes: () => [...runtimes.values()],
      resolve: (sessionId, projectId) => runtimeFor(paseo, set.id, undefined, sessionId, projectId) }) };
    groups.set(set.id, group);
  }
  const sessions = sessionsOf(set);
  const scopes: { session?: CoordinationSession; projectId?: string }[] = sessions.length
    ? sessions.flatMap(session => [{ session }, ...Object.keys(session.projects).map(projectId => ({ session, projectId }))]) : [{}];
  for (const { session, projectId } of scopes) {
    const id = scopeKey(session?.id, projectId), view = sessionView(set, session?.id, projectId);
    let runtime = group.runtimes.get(id);
    if (runtime) { if (set.deletion) runtime.onParentStop = undefined; runtime.update(view, origin, projectId ? session!.agentId || session!.id : undefined); continue; }
    const poolId = session?.id || "unbound";
    if (!group.slots.has(poolId)) {
      const owner = group;
      group.slots.set(poolId, new WorkerSlots(() => [...owner.runtimes.values()].filter(runtime => runtime.sessionId === session?.id).flatMap(runtime => runtime.activeWorkerIds()),
        () => owner.runtimes.get(scopeKey(session?.id))?.store.settings().executor.maxWorkers ?? set.maxConcurrentWorkers));
    }
    const legacy = !session || session.mode === "legacy";
    const path = legacy && !projectId ? directory : join(directory, "sessions", key(session!.id), ...(projectId ? ["projects", key(projectId)] : []));
    runtime = new PaseoRuntime({ set: view, paseo, directory: path, settingsOrigin: origin, workRoot: join(DATA_DIR, "wt"),
      sessionPaused: projectId ? () => !!group!.runtimes.get(scopeKey(session!.id))?.paused() : undefined,
      sessionId: legacy ? undefined : session!.id, projectId, control: session?.mode === "collection" && !projectId,
      requesterAgentId: projectId ? session!.agentId || session!.id : undefined,
      workerLimit: projectId ? () => group!.runtimes.get(scopeKey(session!.id))!.store.settings().executor.maxWorkers : undefined,
      sourceHealth: () => group!.intake.healthBoard.all,
      parentActive: projectId ? parentId => { const root = group!.runtimes.get(scopeKey(session!.id)); const parent = root?.store.tickets.get(parentId);
        return !!parent && !parent.ended && !!root?.store.get<{ workspaceId: string }[]>(`paseo:delegations:${parentId}`)?.some(item => item.workspaceId === projectId); } : undefined,
      github: group.intake.github, slots: group.slots.get(poolId), eventBus: group.events, deferStart: true });
    group.runtimes.set(id, runtime);
    if (runtime.isControl && !set.deletion) {
      const hierarchy = new SessionHierarchy({ root: runtime, project: workspaceId => projectRuntimeFor(paseo, set.id, session!.id, workspaceId) });
      runtime.onParentStop = parentId => hierarchy.stopChildren(parentId);
      runtime.onProjectDispatch = (...args) => hierarchy.delegate(...args);
    }
  }
  if (start) {
    group.intake.reconcile(set);
    for (const runtime of group.runtimes.values()) runtime.start();
  }
  return group;
}

export async function runtimeFor(paseo: Paseo, setId: string, origin?: SettingsOrigin, sessionId?: string, projectId?: string): Promise<PaseoRuntime> {
  const set = await getSetById(setId);
  if (!set) throw new Error("工作区集合不存在或正在删除");
  const session = selectedSession(set, sessionId);
  if (sessionId && !session) throw new Error("协调会话不属于当前集合");
  if (projectId && (!session?.projects[projectId] || !session.workspaceIds.includes(projectId))) throw new Error("项目协调器不属于当前会话");
  return bootstrap(paseo, set, origin).runtimes.get(scopeKey(session?.id, projectId))!;
}

export function projectRuntimeFor(paseo: Paseo, setId: string, sessionId: string, projectId: string): Promise<PaseoRuntime> {
  const id = setId + "/" + sessionId + "/" + projectId;
  if (pendingProjects.has(id)) return pendingProjects.get(id)!;
  const work = ensureProjectRuntime(paseo, setId, sessionId, projectId);
  pendingProjects.set(id, work);
  return work.finally(() => { if (pendingProjects.get(id) === work) pendingProjects.delete(id); });
}
async function ensureProjectRuntime(paseo: Paseo, setId: string, sessionId: string, projectId: string): Promise<PaseoRuntime> {
  const set = await getSetById(setId), session = set && selectedSession(set, sessionId);
  if (!set || !session || session.mode !== "collection") throw new Error("当前会话不使用项目协调层");
  if (session.projects[projectId]) {
    const runtime = await runtimeFor(paseo, setId, undefined, sessionId, projectId);
    if (!runtime.store.get("paseo:activated")) { await paseo.agents.ref(session.projects[projectId]).reload(); runtime.store.set("paseo:activated", true); }
    return runtime;
  }
  const member = sessionView(set, sessionId).members.find(member => member.workspaceId === projectId && member.wireEnabled && !member.manuallyStopped);
  if (!member || !session.workspaceIds.includes(projectId)) throw new Error("项目已停用或不属于当前会话");
  const parent = await paseo.agents.ref(session.agentId || session.id).refresh();
  const provider = parent?.agent.model ? parent.agent.provider + "/" + parent.agent.model : undefined;
  const created = await createCoordinator(paseo, setId, set.name, { workspaceId: set.coordinationWorkspaceId,
    workspaceName: set.coordinationWorkspaceName, sessionId, projectId, provider, title: "[" + session.name + "] " + member.alias + " · 项目协调器" });
  await mutatePluginState(state => {
    const current = state.sets.find(item => item.id === setId)!;
    current.sessions = sessionsOf(current);
    current.sessions.find(item => item.id === sessionId)!.projects[projectId] = created.agentId;
  });
  const runtime = await runtimeFor(paseo, setId, undefined, sessionId, projectId);
  await paseo.agents.ref(created.agentId).reload();
  runtime.store.set("paseo:activated", true);
  return runtime;

}

export async function hierarchyFor(paseo: Paseo, setId: string, sessionId?: string): Promise<SessionHierarchy> {
  const root = await runtimeFor(paseo, setId, undefined, sessionId);
  if (!root.isControl || !root.sessionId) throw new Error("当前会话直接使用单项目调度");
  return new SessionHierarchy({ root, project: projectId => projectRuntimeFor(paseo, setId, root.sessionId!, projectId) });
}
export async function scopedRuntimes(paseo: Paseo, setId: string, sessionId?: string): Promise<PaseoRuntime[]> {
  const root = await runtimeFor(paseo, setId, undefined, sessionId);
  return [...groups.get(setId)!.runtimes.values()].filter(runtime => runtime.sessionId === root.sessionId);
}
export async function notifyMentions(paseo: Paseo, post: BlackboardPost) {
  if (!post.mentions.length) return;
  const set = await getSetById(post.setId);
  const session = set && selectedSession(set, post.sessionId);
  if (!session) return;
  for (const runtime of await scopedRuntimes(paseo, post.setId, session.id)) {
    const recipient = runtime.projectId || (runtime.isControl ? "team-coordinator" : "coordinator");
    if (post.author === recipient || !post.mentions.includes(recipient)) continue;
    runtime.effects.enqueue("notice", "board:" + post.id, {
      value: { kind: "blackboard_mention", seq: post.seq, author: post.author, title: post.title, body: post.body },
      summary: "团队黑板 @" + recipient,
    });
  }
}
export async function currentState(paseo: Paseo, selection: { sessionId?: string; projectId?: string } = {}) {
  const state = await readPluginState();
  for (let index = 0; index < state.sets.length; index++) {
    const set = state.sets[index];
    if (set.deletion || !sessionsOf(set).length) { state.sets[index] = sessionView(set); continue; }
    const selected = sessionsOf(set).some(session => session.id === selection.sessionId) ? selection.sessionId : undefined;
    const projectId = selected ? selection.projectId : undefined;
    const runtime = await runtimeFor(paseo, set.id, undefined, selected, projectId);
    const view = runtime.project(sessionView(set, selected, projectId));
    const peers = [...groups.get(set.id)!.runtimes.values()].filter(item => item.sessionId === runtime.sessionId);
    const visible = projectId ? [runtime] : peers;
    const agents = new Set<string>();
    view.runtimeTickets = visible.flatMap(item => {
      if (item.coordinatorAgentId) agents.add(item.coordinatorAgentId);
      return item.store.tickets.list().map(ticket => {
        const binding = item.worker(ticket.id);
        if (binding) agents.add(binding.agentId);
        const origin = item.store.triggers.get(ticket.origin.triggerId);
        const stage = ticketStage(ticket);
        const status = stage.stage === "ended" ? ticket.ended!.outcome : stage.stage === "person" ? stage.action
          : stage.stage === "idle" ? "waiting" : stage.action ?? "working";
        const workerStarted = !item.isControl && binding && ticket.assignments.some(assignment => assignment.id === binding.assignmentId && assignment.startedAt);
        return { ticketId: ticket.id, workspaceId: item.projectId ?? String(origin?.meta.workspaceId || ""),
          coordinator: item.isControl, agentId: workerStarted ? binding.agentId : undefined, title: ticket.title, status };
      });
    });
    view.attentions = view.attentions.filter(attention => agents.has(attention.agentId)
      && (!attention.plan || attention.status !== "pending" || !runtime.store.tickets.get(attention.plan.parentTicketId)?.ended));
    if (runtime.isControl) {
      const hierarchy = new SessionHierarchy({ root: runtime, project: async id => peers.find(peer => peer.projectId === id)! });
      view.delegations = (await Promise.all(runtime.store.tickets.open().map(ticket => hierarchy.view(ticket.id)))).flat();
    }
    if (runtime.isControl) view.members = view.members.map(member => {
      const project = peers.find(item => item.projectId === member.workspaceId);
      const projected = project?.project(sessionView(set, runtime.sessionId, member.workspaceId)).members[0];
      const worker = view.runtimeTickets?.find(ticket => ticket.workspaceId === member.workspaceId && ticket.agentId && ticket.status === "working");
      return { ...(projected || member), workerAgentId: worker?.agentId ?? null };
    });
    state.sets[index] = view;
  }
  return state;
}
export async function collectionDeleteInfo(paseo: Paseo, setId: string) {
  const set = configurationStore().get<{ sets: WorkspaceSet[] }>("paseo:collections")?.sets.find(item => item.id === setId);
  if (!set) throw new Error("集合不存在");
  const group = set.deletion ? undefined : bootstrap(paseo, set, undefined, false);
  return { sessions: sessionsOf(set).length, openTickets: group ? [...group.runtimes.values()].reduce((sum, runtime) => sum + runtime.store.tickets.open().length, 0) : 0,
    canArchiveCoordinator: !!set.coordinationWorkspaceId };
}

/** Called under the same RPC serialization as root creation/rebinding. Never removes files. */
export async function deleteCollection(paseo: Paseo, setId: string, archiveCoordinator: boolean) {
  const backupKey = "paseo:deleted-collection:" + setId;
  const set = await mutatePluginState(state => {
    const current = state.sets.find(item => item.id === setId);
    if (!current) return undefined;
    const requestedAt = current.deletion?.requestedAt || new Date().toISOString();
    if (!current.deletion) configurationStore().set(backupKey, { snapshot: current, requestedAt });
    current.deletion = { requestedAt, archiveCoordinator };
    return current;
  });
  if (!set) return readPluginState();
  try {
    const existing = groups.get(setId);
    for (const runtime of existing?.runtimes.values() ?? []) { runtime.onParentStop = undefined; runtime.pause(true); }
    await Promise.allSettled([...pendingProjects].filter(([id]) => id.startsWith(setId + "/")).map(([, task]) => task));
    const latest = (await readPluginState()).sets.find(item => item.id === setId)!;
    const group = bootstrap(paseo, latest, undefined, false);
    for (const runtime of group.runtimes.values()) { runtime.onParentStop = undefined; runtime.pause(true); }
    await group.intake.suspend();
    const stopped = await Promise.allSettled([...group.runtimes.values()].map(runtime => runtime.stopForDeletion()));
    const failures = stopped.flatMap(result => result.status === "rejected" ? [result.reason] : []);
    if (failures.length) throw new AggregateError(failures, "部分执行器停止失败，集合已停用，请重试删除");

    const controllers = new Set(sessionsOf(latest).flatMap(session => [session.agentId || session.id, ...Object.values(session.projects)]));
    const ids = new Set([...controllers, ...[...group.runtimes.values()].flatMap(runtime => runtime.store.tickets.list().flatMap(ticket => {
      const worker = runtime.worker(ticket.id); return worker ? [worker.agentId] : [];
    }))]);
    for (const id of ids) {
      const ref = paseo.agents.ref(id), snapshot = await ref.refresh();
      if (snapshot?.agent.metadata?.["workspace-set.setId"] !== setId) continue;
      // Reload before clearing identity, so a failed interruption remains retryable.
      if (controllers.has(id)) await ref.reload();
      await ref.setMetadata({ "workspace-set/role": null, "workspace-set.setId": null, "workspace-set.sessionId": null, "workspace-set.projectId": null,
        "workspace-set.ticketId": null, "workspace-set.assignmentId": null, "workspace-set.parentAgentId": null, "workspace-set.memberRole": null });
    }
    if (archiveCoordinator && latest.coordinationWorkspaceId) {
      const workspace = await paseo.workspaces.ref(latest.coordinationWorkspaceId).refresh();
      if (workspace) {
        if (workspace.metadata?.["workspace-set/role"] !== "coordinator" || workspace.metadata?.["workspace-set.setId"] !== setId) throw new Error("协调中心归属已变化，未归档；可取消归档后重试删除");
        const result = await paseo.workspaces.archive(latest.coordinationWorkspaceId);
        if (result.error) throw new Error(String(result.error));
      }
    }
    const closed = await Promise.allSettled([...group.runtimes.values()].map(runtime => runtime.close(false)));
    const closeErrors = closed.flatMap(result => result.status === "rejected" ? [result.reason] : []);
    try { await group.intake.close(); } catch (error) { closeErrors.push(error); }
    try { group.events.close(); } catch (error) { closeErrors.push(error); }
    try { group.blackboard.close(); } catch (error) { closeErrors.push(error); }
    groups.delete(setId);
    if (closeErrors.length) throw new AggregateError(closeErrors, "运行资源尚未完全关闭，请重试删除");
    return mutatePluginState(state => {
      const removed = state.sets.find(item => item.id === setId)!;
      configurationStore().set(backupKey, { ...configurationStore().get<object>(backupKey), finalSnapshot: removed, deletedAt: new Date().toISOString() });
      state.sets = state.sets.filter(item => item.id !== setId);
      if (state.activeSetId === setId) state.activeSetId = state.sets.find(item => !item.deletion)?.id ?? state.sets[0]?.id ?? null;
      return state;
    });
  } catch (error) {
    await mutatePluginState(state => { const current = state.sets.find(item => item.id === setId); if (current?.deletion) current.deletion.error = String(error); });
    throw error;
  }
}

export async function closeRuntimes(): Promise<void> {
  await Promise.all([...groups.values()].flatMap(group => [...group.runtimes.values()].map(runtime => runtime.close())));
  await Promise.all([...groups.values()].map(group => group.intake.close()));
  for (const group of groups.values()) {
    group.events.close();
    group.blackboard.close();
  }
  groups.clear(); pendingProjects.clear(); closeConfiguration();
}

export async function eventBusFor(paseo: Paseo, setId: string): Promise<RuntimeEventBus> {
  const set = await getSetById(setId);
  if (!set) throw new Error("工作区集合不存在或正在删除");
  return bootstrap(paseo, set).events;
}

export async function blackboardFor(paseo: Paseo, setId: string): Promise<BlackboardStore> {
  const set = await getSetById(setId);
  if (!set) throw new Error("团队不存在或正在删除");
  return bootstrap(paseo, set).blackboard;
}
