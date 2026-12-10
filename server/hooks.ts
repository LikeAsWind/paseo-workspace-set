/** Paseo lifecycle boundary; task semantics belong to the copied Superagent Engine. */
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { randomUUID } from "node:crypto";
import { createOrchestratorTools, createWorkerTools } from "./router-tools";
import { runtimeFor } from "./paseo/manager";
import { PROMPTS } from "./paseo/prompts";
import { getSetById, mutatePluginState } from "./store";

export function registerOrchestrationHooks(server: PluginServerContext) {
  const offOpen = server.addHook("agent.open.before", async ({ request }, { paseo }) => {
    const setId = request.metadata?.["workspace-set.setId"], role = request.metadata?.["workspace-set/role"];
    if (typeof setId !== "string" || (role !== "orchestrator" && role !== "worker")) return;
    const set = await getSetById(setId);
    if (!set) return;
    const runtime = await runtimeFor(paseo, setId);
    let tools;
    if (role === "orchestrator") {
      if (request.agentId !== set.orchestratorAgentId) return;
      tools = createOrchestratorTools(setId, runtime);
    } else {
      const ticketId = request.metadata["workspace-set.ticketId"], assignmentId = request.metadata["workspace-set.assignmentId"];
      if (typeof ticketId !== "string" || typeof assignmentId !== "string" || runtime.worker(ticketId)?.agentId !== request.agentId) return;
      tools = createWorkerTools(setId, runtime, ticketId, assignmentId);
    }
    const ticketId = request.metadata["workspace-set.ticketId"];
    const ticket = typeof ticketId === "string" ? runtime.store.tickets.get(ticketId) : undefined;
    const github = ticket ? runtime.github.forTicket(ticket)?.member.github : undefined;
    const githubInstruction = github ? "GitHub execution identity: invoke the configured CLI executable " + JSON.stringify(github.cli)
      + " for ALL GitHub operations instead of another gh on PATH. Target repository is " + github.repository + "; account @" + github.login
      + ". Use git author " + github.login + " <" + github.noreply + "> unless the task explicitly names another author. Repo/identity metadata is provided through GH_REPO and DSH_SUPERAGENT_* variables. Report pr_number only for this repository." : "";
    const sections = [PROMPTS.shared, PROMPTS[role], PROMPTS.subscriptions, PROMPTS.replies,
      role === "orchestrator" ? PROMPTS.dispatch : PROMPTS.work,
      PROMPTS["team/communication"], PROMPTS["team/scope"], PROMPTS["team/delivery"],
      "Paseo port: use the tools actually listed for this session. DSH CLI is unavailable; any DSH_SUPERAGENT_* variables provided are compatibility metadata. "
        + "Use the operator's configured Git identity. GitHub sources are enabled only for explicitly configured workspace repositories; Feishu is unavailable. "
        + "For a workspace task use dispatch_to_workspace. Route GitHub candidate cards with orchestrator_route; read discussion/<trigger_id> before deciding. Use orchestrator_reply for a result or question in the original GitHub conversation; do not dispatch a new task to bypass source admission. Use orchestrator_read for full inputs. Never treat a completed turn as completed work; report ready explicitly after verification.",
      JSON.stringify({ workspace_set: set.name, members: set.members.map(member => ({ workspaceId: member.workspaceId, role: member.role,
        rule: member.intentRule, enabled: member.wireEnabled && !member.manuallyStopped })), contracts: set.contracts }),
      githubInstruction,
    ];
    return { ...request, tools: [...request.tools, ...tools], appendSystemPrompt: [...request.appendSystemPrompt ?? [], sections.join("\n\n")] };
  });
  const offBefore = server.addHook("agent.turn.before", async ({ agent }, { paseo }) => {
    const { metadata } = agent;
    if (metadata["workspace-set/role"] !== "worker") return;
    const setId = metadata["workspace-set.setId"], ticketId = metadata["workspace-set.ticketId"];
    if (typeof setId !== "string" || typeof ticketId !== "string") return;
    const runtime = await runtimeFor(paseo, setId), binding = runtime.worker(ticketId);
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
    const runtime = await runtimeFor(paseo, setId);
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
    const runtime = await runtimeFor(paseo, setId), ticketId = agent.metadata["workspace-set.ticketId"];
    if (typeof ticketId !== "string" || runtime.worker(ticketId)?.agentId !== agent.id || runtime.store.tickets.get(ticketId)?.ended) return;
    // Keep native provider approval. No shell-prefix auto-allow: DSH permissions are not portable to Paseo.
    await mutatePluginState(state => {
      const set = state.sets.find(item => item.id === setId)!;
      if (set.attentions.some(item => item.agentId === agent.id && item.requestId === request.id)) return;
      const origin = runtime.store.triggers.get(runtime.store.tickets.get(ticketId)!.origin.triggerId)!;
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
