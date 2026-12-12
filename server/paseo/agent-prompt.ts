/** Shared plugin instruction composition for runtime hooks and management preview. */
import type { WorkspaceSet } from "../../shared/schema";
import type { PaseoRuntime } from "./runtime";
import type { TeamSections } from "../../shared/management";
import { PROMPTS } from "./prompts";
import { teamPrompts } from "./management";
export function agentInstructions(runtime: PaseoRuntime, set: WorkspaceSet, role: "orchestrator" | "worker", ticketId?: string, team: TeamSections = teamPrompts(runtime.store).sections): string {
    const ticket = typeof ticketId === "string" ? runtime.store.tickets.get(ticketId) : undefined;
    const originTrigger = ticket ? runtime.store.triggers.get(ticket.origin.triggerId) : undefined;
    const memberWorkspaceId = originTrigger?.meta.workspaceId;
    const currentMember = typeof memberWorkspaceId === "string" ? set.members.find(member => member.workspaceId === memberWorkspaceId) : undefined;
    const github = ticket ? runtime.github.forTicket(ticket)?.member.github : undefined;
    const githubInstruction = github ? "GitHub execution identity: invoke the configured CLI executable " + JSON.stringify(github.cli)
      + " for ALL GitHub operations instead of another gh on PATH. Target repository is " + github.repository + "; account @" + github.login
      + ". Use git author " + github.login + " <" + github.noreply + "> unless the task explicitly names another author. Repo/identity metadata is provided through GH_REPO and DSH_SUPERAGENT_* variables. Report pr_number only for this repository." : "";
    const workerProjectInstruction = role === "worker"
      ? [
          currentMember?.workerRule?.trim()
            ? `Project-specific worker instructions (for project ${currentMember.alias}; supplement repository AGENTS.md, or act as authoritative fallback when AGENTS.md is absent/incomplete or the repository is empty):
${currentMember.workerRule.trim()}`
            : "",
          "Rule drift discipline: if dependencies, build/test commands, directory layout, or project scope change or conflict with project-specific worker instructions / AGENTS.md, do NOT silently overwrite workspace-set config; include a concise [Rule Drift] note in your orchestrator_report summary stating what changed and the suggested update.",
        ].filter(Boolean).join("\n\n")
      : "";
    const contextPayload = role === "orchestrator"
      ? { workspace_set: set.name, projects: runtime.routingProjects().projects, contracts: set.contracts }
      : { workspace_set: set.name, current_project: currentMember ? { workspaceId: currentMember.workspaceId, alias: currentMember.alias, rule: currentMember.intentRule } : undefined, contracts: set.contracts };
    const sections = [PROMPTS.shared, PROMPTS[role], PROMPTS.subscriptions, PROMPTS.replies,
      role === "orchestrator" ? PROMPTS.dispatch : PROMPTS.work,
      team["team/communication"], team["team/scope"], team["team/delivery"],
      "Paseo port: use the tools actually listed for this session. DSH CLI is unavailable; any DSH_SUPERAGENT_* variables provided are compatibility metadata. "
        + "Use the operator's configured Git identity. GitHub sources are enabled only for explicitly configured workspace repositories; Feishu is unavailable. "
        + "For a workspace task use dispatch_to_workspace. Route GitHub candidate cards with orchestrator_route; read discussion/<trigger_id> before deciding. Use orchestrator_reply for a result or question in the original GitHub conversation; do not dispatch a new task to bypass source admission. Use orchestrator_read for full inputs. Never treat a completed turn as completed work; report ready explicitly after verification.",
      role === "orchestrator" ? "For routing or questions about which projects you coordinate, use list_team_projects. Report only projects from the current coordination session. Do not query host-wide Paseo project, workspace, or agent lists to answer these questions. The project data in this prompt is a launch snapshot; use the tool for current status." : "",
      runtime.isControl ? "Collection coordination: you are the main coordinator for this session only. Each project is represented by a project coordinator, created on first delegation. Ticket Workers execute individual tickets under the project coordinator. dispatch_to_workspace creates a durable parent task. On collection_task with project_delegation, the user's selected project has already received the task; use collection_status to monitor it. On collection_task without project_delegation, use collection_delegate with parent_ticket_id to split work among the relevant project coordinators. Integrate results and use collection_finish after verification. Do not implement business changes in the coordinator workspace." : runtime.projectId ? "You coordinate one project in a collection session. Assess delegated candidates using orchestrator_route and split additional work with dispatch_to_workspace within this project. Keep each child task within its parent mandate; report through the original ticket chain." : "",
      role === "orchestrator" ? TEAM_BLACKBOARD_GUIDE : "",
      JSON.stringify(contextPayload),
      workerProjectInstruction,
      githubInstruction,
    ].filter(Boolean);
    return sections.join("\n\n");
}


export const TEAM_BLACKBOARD_GUIDE = [
  "你当前作为跨仓库全栈研发团队（Team）的协调器运行：",
  "- 收到 plan_required 时，调用 brief_submit，填写 parent_ticket_id 和 projects（每项含 workspace_id 和 text）。等待当前版本的 brief_decision 批准，再按 text 原文逐项调用 collection_delegate。拒绝后根据反馈重新提交。未关联工单的简报只用于征求意见。",
  "- 项目拒接或超时后用 collection_status 核对状态，需要重试时使用 collection_retry，不重复创建总任务。",
  "- 使用 blackboard_post / blackboard_list / blackboard_read 在会话级「团队黑板」按 #seq 同步接口变更、阶段产物与阻塞；",
  "- 读取其他仓库信息或同步产物时，优先通过黑板 @mentions 定向协作，不打断忙碌中的其他仓库 Worker。",
].join("\n");
