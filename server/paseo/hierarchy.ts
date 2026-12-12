import { randomUUID } from "node:crypto";
import { getSetById } from "../store";
import type { PaseoRuntime } from "./runtime";
import type { DelegationView } from "../../shared/schema";
import { latestReport, reasonText } from "../superagent/core/index.ts";

type Delegation = { workspaceId: string; triggerId: string; requestId: string; replaces?: string; text?: string };
export class SessionHierarchy {
  constructor(private readonly host: { root: PaseoRuntime; project(workspaceId: string): Promise<PaseoRuntime> }) {}
  private parent(id: string) {
    const parent = this.host.root.store.tickets.get(id);
    if (!this.host.root.isControl || !parent || parent.ended) throw new Error("总任务不属于当前协调会话或已结束");
    return parent;
  }
  private relations(id: string) {
    return this.host.root.store.get<Delegation[]>(`paseo:delegations:${id}`) ?? [];
  }
  private async approvedPlan(id: string) {
    const root = this.host.root;
    const set = await getSetById(root.setId);
    const latest = set?.attentions.find(a => a.plan?.sessionId === root.sessionId && a.plan?.parentTicketId === id);
    if (!latest?.plan || latest.status !== "allow") throw new Error("请先提交计划并通过审批");
    return latest.plan;
  }
  async retry(parentTicketId: string, triggerId: string, note?: string) {
    const next = this.relations(parentTicketId).find(row => row.replaces === triggerId);
    if (next) return next;
    const state = (await this.status(parentTicketId)).find(row => row.triggerId === triggerId);
    if (!state || !["rejected", "timed_out"].includes(state.phase)) throw new Error("仅可重新评估已拒接或超时的委派");
    const project = await this.host.project(state.workspaceId);
    const original = state.text ?? project.store.triggers.get(triggerId)?.text;
    if (!original) throw new Error("原始委派不存在");
    return this.delegate(parentTicketId, state.workspaceId, original, "retry:" + triggerId, { triggerId, note });
  }
  async delegate(parentTicketId: string, workspaceId: string, text: string, requestId: string = randomUUID(), retry?: { triggerId: string; note?: string }): Promise<Delegation> {
    const root = this.host.root, parent = this.parent(parentTicketId);
    if (root.paused()) throw new Error("当前协调会话已暂停");
    if (!root.allowedWorkspace(workspaceId)) throw new Error("项目已停用或不属于当前会话");
    const original = root.store.triggers.get(parent.origin.triggerId)!;
    if (typeof original.meta.selectedProjectId === "string") {
      if (original.meta.selectedProjectId !== workspaceId) throw new Error("该工单只允许委派给用户指定项目");
      if (!retry) requestId = parentTicketId;
    }
    if (original.source.startsWith("github-") && original.meta.workspaceId !== workspaceId) throw new Error("外部请求不允许扩大到其他仓库");
    const plan = original.meta.teamTask ? await this.approvedPlan(parentTicketId) : undefined;
    if (plan) {
      if (!plan.projects.some(p => p.workspaceId === workspaceId && p.text === text)) throw new Error("项目或任务内容与批准的计划不符");
      if (!retry) requestId = "plan:" + plan.version + ":" + workspaceId;
    }
    const existing = () => {
      const rows = this.relations(parentTicketId);
      let previous = rows.find(item => item.requestId === requestId);
      if (previous && previous.workspaceId !== workspaceId) throw new Error("重复委派的项目不一致");
      while (previous && rows.some(row => row.replaces === previous!.triggerId)) previous = rows.find(row => row.replaces === previous!.triggerId);
      return previous;
    };
    const previous = existing();
    if (previous) return previous;
    if (plan) await root.checkProject(workspaceId);
    const project = await this.host.project(workspaceId);
    if (plan && (await this.approvedPlan(parentTicketId)).version !== plan.version) throw new Error("计划已更新，请重新确认");
    this.parent(parentTicketId);
    const duplicate = existing();
    if (duplicate) return duplicate;
    if (root.paused() || project.paused()) throw new Error("会话或项目已暂停");
    if (retry) {
      if (project.store.tickets.list().some(ticket => ticket.origin.triggerId === retry.triggerId)) throw new Error("项目已接单");
      project.store.set("paseo:replaced:" + retry.triggerId, true);
    }
    const description = retry?.note?.trim() && !plan ? text + "\n补充说明 · " + retry.note.trim() : text;
    const { triggerId } = project.submit(workspaceId, description, { parentTicketId, requesterAgentId: root.coordinatorAgentId!, requestId, original });
    const relation = { workspaceId, triggerId, requestId, text, replaces: retry?.triggerId };
    root.store.set(`paseo:delegations:${parentTicketId}`, [...this.relations(parentTicketId), relation]);
    return relation;
  }
  async status(parentTicketId: string) {
    if (!this.host.root.store.tickets.get(parentTicketId)) throw new Error("总任务不存在");
    const all = this.relations(parentTicketId);
    const replaced = new Set(all.map(row => row.replaces));
    const relations = all.filter(row => !replaced.has(row.triggerId));
    return Promise.all(relations.map(async relation => {
      const runtime = await this.host.project(relation.workspaceId);
      const children = runtime.store.tickets.list().filter(ticket => runtime.store.triggers.get(ticket.origin.triggerId)?.meta.parentTicketId === parentTicketId);
      const tickets = children.filter(ticket => ticket.origin.triggerId === relation.triggerId || ticket.inputs.some(input => input.kind === "trigger" && input.triggerId === relation.triggerId));
      const disposition = runtime.store.triggers.disposition(relation.triggerId);
      const decision = disposition?.decisionId ? runtime.store.decisions.get(disposition.decisionId) : undefined;
      const reports = tickets.map(ticket => latestReport(ticket));
      const phase: DelegationView["phase"] = !tickets.length ? decision?.kind === "ignore" ? "rejected" : decision?.kind === "unavailable" ? "timed_out" : "assessing"
        : tickets.some(ticket => ticket.ended && !["completed", "merged", "closed"].includes(ticket.ended.outcome))
          || reports.some(r => r?.state === "blocked" || r?.state === "failed") ? "blocked"
        : tickets.every(ticket => ticket.ended || latestReport(ticket)?.state === "ready") ? "ready"
        : tickets.some(ticket => ticket.assignments.at(-1)?.startedAt) ? "working" : "preparing";
      return { ...relation, disposition, phase, reason: decision?.reason, tickets, children, reports };
    }));
  }
  async view(parentId: string): Promise<DelegationView[]> {
    const rows = await this.status(parentId);
    const all = this.relations(parentId);
    const projects = this.host.root.routingProjects().projects;
    return rows.map(row => {
      let attempt = 1, previous = row.replaces;
      while (previous) {
        attempt++;
        previous = all.find(item => item.triggerId === previous)?.replaces;
      }
      return { parentId, workspaceId: row.workspaceId, triggerId: row.triggerId,
        name: projects.find(p => p.workspaceId === row.workspaceId)?.alias ?? row.workspaceId,
        phase: row.phase, reason: row.reason && reasonText(row.reason), attempt, children: row.children.length };
    });
  }
  async finish(parentTicketId: string, summary: string) {
    const parent = this.parent(parentTicketId);
    const original = this.host.root.store.triggers.get(parent.origin.triggerId);
    const plan = original?.meta.teamTask ? await this.approvedPlan(parentTicketId) : undefined;
    const states = await this.status(parentTicketId);
    if (plan?.projects.some(project => !states.some(row => row.workspaceId === project.workspaceId))) throw new Error("批准的计划尚未全部委派");
    if (!states.length || states.some(state => !state.tickets.length || state.children.some(ticket => {
      const report = latestReport(ticket);
      return ticket.ended ? !["completed", "merged", "closed"].includes(ticket.ended.outcome) : report?.state !== "ready";
    }))) throw new Error("项目委派尚未全部完成，不能结束总任务");
    return this.host.root.report(parentTicketId, { state: "ready", summary });
  }
  async stopChildren(parentTicketId: string): Promise<void> {
    for (const state of await this.status(parentTicketId)) {
      const project = await this.host.project(state.workspaceId);
      if (!state.disposition?.decisionId) project.engine.decide(state.triggerId, { kind: "ignore", reason: "总任务已停止" });
      for (const ticket of state.children) if (!ticket.ended) project.stop(ticket.id);
      await project.idle();
    }
  }
}
