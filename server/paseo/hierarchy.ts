import { randomUUID } from "node:crypto";
import type { PaseoRuntime } from "./runtime";
import { latestReport } from "../superagent/core/index.ts";

type Delegation = { workspaceId: string; triggerId: string; requestId: string };
export class SessionHierarchy {
  constructor(private readonly host: { root: PaseoRuntime; project(workspaceId: string): Promise<PaseoRuntime> }) {}
  private parent(id: string) {
    const parent = this.host.root.store.tickets.get(id);
    if (!this.host.root.isControl || !parent || parent.ended) throw new Error("总任务不属于当前协调会话或已结束");
    return parent;
  }
  async delegate(parentTicketId: string, workspaceId: string, text: string, requestId: string = randomUUID()): Promise<Delegation> {
    const root = this.host.root, parent = this.parent(parentTicketId);
    if (root.paused()) throw new Error("当前协调会话已暂停");
    if (!root.allowedWorkspace(workspaceId)) throw new Error("项目已停用或不属于当前会话");
    const original = root.store.triggers.get(parent.origin.triggerId)!;
    if (typeof original.meta.selectedProjectId === "string") {
      if (original.meta.selectedProjectId !== workspaceId) throw new Error("该工单只允许委派给用户指定项目");
      requestId = parentTicketId;
    }
    if (original.source.startsWith("github-") && original.meta.workspaceId !== workspaceId) throw new Error("外部请求不允许扩大到其他仓库");
    const relations = root.store.get<Delegation[]>(`paseo:delegations:${parentTicketId}`) ?? [];
    const previous = relations.find(item => item.requestId === requestId);
    if (previous) {
      if (previous.workspaceId !== workspaceId) throw new Error("重复委派的项目不一致");
      return previous;
    }
    const project = await this.host.project(workspaceId);
    this.parent(parentTicketId);
    const { triggerId } = project.submit(workspaceId, text, { parentTicketId, requesterAgentId: root.coordinatorAgentId!, requestId, original });
    const relation = { workspaceId, triggerId, requestId };
    const current = root.store.get<Delegation[]>(`paseo:delegations:${parentTicketId}`) ?? [];
    if (!current.some(item => item.requestId === requestId)) root.store.set(`paseo:delegations:${parentTicketId}`, [...current, relation]);
    return relation;
  }
  async status(parentTicketId: string) {
    if (!this.host.root.store.tickets.get(parentTicketId)) throw new Error("总任务不存在");
    const relations = this.host.root.store.get<Delegation[]>(`paseo:delegations:${parentTicketId}`) ?? [];
    return Promise.all(relations.map(async relation => {
      const runtime = await this.host.project(relation.workspaceId);
      const children = runtime.store.tickets.list().filter(ticket => runtime.store.triggers.get(ticket.origin.triggerId)?.meta.parentTicketId === parentTicketId);
      const tickets = children.filter(ticket => ticket.origin.triggerId === relation.triggerId || ticket.inputs.some(input => input.kind === "trigger" && input.triggerId === relation.triggerId));
      return { ...relation, disposition: runtime.store.triggers.disposition(relation.triggerId), tickets, children, reports: tickets.map(ticket => latestReport(ticket)) };
    }));
  }
  async finish(parentTicketId: string, summary: string) {
    this.parent(parentTicketId);
    const states = await this.status(parentTicketId);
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
