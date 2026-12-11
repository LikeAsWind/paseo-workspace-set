/** Paseo lifecycle boundary; task semantics belong to the copied Superagent Engine. */
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { randomUUID } from "node:crypto";
import { createOrchestratorTools, createWorkerTools } from "./router-tools";
import { runtimeFor, hierarchyFor } from "./paseo/manager";
import { agentInstructions } from "./paseo/agent-prompt";
import { selectedSession, sessionView } from "../shared/sessions";
import { getSetById, mutatePluginState } from "./store";

export function registerOrchestrationHooks(server: PluginServerContext) {
  const offOpen = server.addHook("agent.open.before", async ({ request }, { paseo }) => {
    const setId = request.metadata?.["workspace-set.setId"], role = request.metadata?.["workspace-set/role"];
    if (typeof setId !== "string" || (role !== "orchestrator" && role !== "worker")) return;
    const rawSet = await getSetById(setId);
    if (!rawSet) return;
    const sessionId = request.metadata?.["workspace-set.sessionId"] as string | undefined, projectId = request.metadata?.["workspace-set.projectId"] as string | undefined;
    const session = selectedSession(rawSet, sessionId);
    // Native creation opens the agent before its session/project mapping is persisted.
    // The creator reloads it after persistence; until then attach no privileged tools.
    if (sessionId && !session) return;
    if (projectId && (!session?.workspaceIds.includes(projectId) || !session.projects[projectId])) return;
    const set = sessionView(rawSet, sessionId, projectId);
    if (role === "orchestrator" && request.agentId !== set.orchestratorAgentId) return;
    const runtime = await runtimeFor(paseo, setId, undefined, sessionId, projectId);
    let tools;
    if (role === "orchestrator") {
      tools = createOrchestratorTools(setId, runtime, () => hierarchyFor(paseo, setId, runtime.sessionId));
    } else {
      const ticketId = request.metadata["workspace-set.ticketId"], assignmentId = request.metadata["workspace-set.assignmentId"];
      if (typeof ticketId !== "string" || typeof assignmentId !== "string" || runtime.worker(ticketId)?.agentId !== request.agentId) return;
      tools = createWorkerTools(setId, runtime, ticketId, assignmentId);
    }
    const instructions = agentInstructions(runtime, set, role, request.metadata["workspace-set.ticketId"] as string | undefined);
    return { ...request, tools: [...request.tools, ...tools], appendSystemPrompt: [...request.appendSystemPrompt ?? [], instructions] };
  });
  const offBefore = server.addHook("agent.turn.before", async ({ agent }, { paseo }) => {
    const { metadata } = agent;
    if (metadata["workspace-set/role"] !== "worker") return;
    const setId = metadata["workspace-set.setId"], ticketId = metadata["workspace-set.ticketId"];
    if (typeof setId !== "string" || typeof ticketId !== "string") return;
    if (!(await getSetById(setId))) return;
    const runtime = await runtimeFor(paseo, setId, undefined, metadata["workspace-set.sessionId"] as string | undefined, metadata["workspace-set.projectId"] as string | undefined), binding = runtime.worker(ticketId);
    if (binding?.agentId !== agent.id) return;
    const ticket = runtime.store.tickets.get(ticketId);
    if (!ticket || ticket.ended) return;
    runtime.engine.inputsRead(ticketId, ticket.inputs.flatMap(input => input.kind === "trigger" && input.readAt === null ? [input.id] : []));
  });
  const offAfter = server.addHook("agent.turn.after", async ({ agent, turnId, outcome }, { paseo }) => {
    const { metadata } = agent;
    if (metadata["workspace-set/role"] !== "worker") return;
    const setId = metadata["workspace-set.setId"], ticketId = metadata["workspace-set.ticketId"], assignmentId = metadata["workspace-set.assignmentId"];
    if (typeof setId !== "string" || typeof ticketId !== "string" || typeof assignmentId !== "string") return;
    if (!(await getSetById(setId))) return;
    const runtime = await runtimeFor(paseo, setId, undefined, metadata["workspace-set.sessionId"] as string | undefined, metadata["workspace-set.projectId"] as string | undefined);
    if (runtime.worker(ticketId)?.agentId !== agent.id) return;
    const page = turnId ? await paseo.agents.ref(agent.id).timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true }) : undefined;
    const summary = (page?.entries ?? []).filter(entry => entry.turnId === turnId).map(entry => {
      const item = entry.item as Record<string, unknown>;
      return item.kind === "assistant_message" && typeof item.text === "string" ? item.text : "";
    }).filter(Boolean).join("\n");
    await runtime.turnEnded(ticketId, assignmentId, outcome, summary);
  });
  const offPermission = server.addHook("agent.permission.before", async ({ agent, request }, { paseo }) => {
    const setId = agent.metadata["workspace-set.setId"];
    if (agent.metadata["workspace-set/role"] !== "worker" || typeof setId !== "string") return;
    if (!(await getSetById(setId))) return;
    const runtime = await runtimeFor(paseo, setId, undefined, agent.metadata["workspace-set.sessionId"] as string | undefined, agent.metadata["workspace-set.projectId"] as string | undefined), ticketId = agent.metadata["workspace-set.ticketId"];
    if (typeof ticketId !== "string" || runtime.worker(ticketId)?.agentId !== agent.id || runtime.store.tickets.get(ticketId)?.ended) return;
    // Keep native provider approval. No shell-prefix auto-allow: DSH permissions are not portable to Paseo.
    await mutatePluginState(state => {
      const set = state.sets.find(item => item.id === setId)!;
      if (set.attentions.some(item => item.agentId === agent.id && item.requestId === request.id)) return;
      const origin = runtime.store.triggers.get(runtime.store.tickets.get(ticketId)!.origin.triggerId)!;
      runtime.events?.emit({
        eventType: "agent.permission.requested",
        sessionId: runtime.sessionId,
        projectId: runtime.projectId,
        ticketId,
        agentId: agent.id,
        coordinatorId: runtime.coordinatorAgentId ?? undefined,
        source: String(origin.meta.workspaceId),
        target: runtime.coordinatorAgentId ?? "human",
        flowKind: "error",
        status: "warning",
        summary: `${agent.title || "Worker"} 请求人工审批`,
        payload: { requestId: request.id },
      });
      set.attentions.push({ id: randomUUID(), workspaceId: String(origin.meta.workspaceId), agentId: agent.id,
        requestId: request.id, title: (agent.title || "Worker") + " 需要人工确认", detail: JSON.stringify(request), status: "pending", createdAt: new Date().toISOString() });
    });
  });
  const offPermissionAfter = server.addHook("agent.permission.after", async ({ agent, requestId, resolution }) => {
    const setId = agent.metadata["workspace-set.setId"];
    if (typeof setId !== "string") return;
    await mutatePluginState(state => {
      const attention = state.sets.find(set => set.id === setId)?.attentions.find(item => item.agentId === agent.id && item.requestId === requestId);
      if (attention) attention.status = resolution.behavior === "allow" ? "allow" : "deny";
    });
  });
  return () => { offOpen(); offBefore(); offAfter(); offPermission(); offPermissionAfter(); };
}
