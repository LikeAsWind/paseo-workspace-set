import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { EventStatus, FlowKind, RuntimeEventEnvelope, RuntimeEventsQuery, RuntimeEventsResponse, RuntimeMetrics } from "../../shared/events";
import type { DomainEvent } from "../superagent/core/ports.ts";

export interface EmitEventInput {
  eventId?: string;
  eventType: string;
  sessionId?: string;
  projectId?: string;
  ticketId?: string;
  agentId?: string;
  coordinatorId?: string;
  source: string;
  target?: string;
  flowKind: FlowKind;
  timestamp?: string;
  traceId?: string;
  spanId?: string;
  parentSpanId?: string;
  status: EventStatus;
  summary: string;
  payload?: Record<string, unknown>;
  metrics?: RuntimeMetrics;
}

const DOMAIN_FLOW: Record<DomainEvent["type"], { flowKind: FlowKind; status: EventStatus; label: string }> = {
  "trigger.received": { flowKind: "data", status: "ok", label: "收到外部/人工消息" },
  "eval.started": { flowKind: "control", status: "pending", label: "开始评估任务归属" },
  "decision.recorded": { flowKind: "control", status: "ok", label: "记录路由决策" },
  "ticket.created": { flowKind: "control", status: "ok", label: "创建工单" },
  "ticket.resumed": { flowKind: "control", status: "ok", label: "恢复工单执行" },
  "ticket.ended": { flowKind: "event", status: "ok", label: "工单已结束" },
  "assignment.started": { flowKind: "control", status: "ok", label: "派工已启动" },
  "assignment.ended": { flowKind: "event", status: "ok", label: "派工回合结束" },
  "thread.subscribed": { flowKind: "dependency", status: "ok", label: "订阅消息线程" },
  "thread.unsubscribed": { flowKind: "dependency", status: "warning", label: "取消线程订阅" },
  "trigger.requeued": { flowKind: "error", status: "warning", label: "触发重新入队" },
  "trigger.followup": { flowKind: "data", status: "ok", label: "追问投递到工单" },
  "policy.changed": { flowKind: "control", status: "warning", label: "策略规则已变更" },
};

export class RuntimeEventBus {
  private readonly db: DatabaseSync;
  private closed = false;

  constructor(private readonly setId: string, dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS runtime_events (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT NOT NULL UNIQUE,
        schema_version INTEGER NOT NULL DEFAULT 1,
        event_type TEXT NOT NULL,
        set_id TEXT NOT NULL,
        session_id TEXT,
        project_id TEXT,
        ticket_id TEXT,
        agent_id TEXT,
        coordinator_id TEXT,
        source TEXT NOT NULL,
        target TEXT,
        flow_kind TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        trace_id TEXT NOT NULL,
        span_id TEXT NOT NULL,
        parent_span_id TEXT,
        status TEXT NOT NULL,
        summary TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        metrics_json TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_events_session_seq ON runtime_events (session_id, sequence);
      CREATE INDEX IF NOT EXISTS idx_events_ticket ON runtime_events (ticket_id, sequence);
      CREATE INDEX IF NOT EXISTS idx_events_agent ON runtime_events (agent_id, sequence);
      CREATE INDEX IF NOT EXISTS idx_events_source_target ON runtime_events (source, target, sequence);
    `);
  }

  emit(input: EmitEventInput): RuntimeEventEnvelope | null {
    if (this.closed) return null;
    const eventId = input.eventId || `evt-${randomUUID()}`;
    const timestamp = input.timestamp || new Date().toISOString();
    const traceId = input.traceId || input.ticketId || input.sessionId || this.setId;
    const spanId = input.spanId || eventId;
    const payloadJson = JSON.stringify(input.payload ?? {});
    const metricsJson = input.metrics ? JSON.stringify(input.metrics) : null;

    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO runtime_events (
        event_id, schema_version, event_type, set_id, session_id, project_id,
        ticket_id, agent_id, coordinator_id, source, target, flow_kind,
        timestamp, trace_id, span_id, parent_span_id, status, summary, payload_json, metrics_json
      ) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const info = stmt.run(
      eventId,
      input.eventType,
      this.setId,
      input.sessionId ?? null,
      input.projectId ?? null,
      input.ticketId ?? null,
      input.agentId ?? null,
      input.coordinatorId ?? null,
      input.source,
      input.target ?? null,
      input.flowKind,
      timestamp,
      traceId,
      spanId,
      input.parentSpanId ?? null,
      input.status,
      input.summary,
      payloadJson,
      metricsJson,
    );
    if (info.changes === 0) return null;
    const seq = Number(info.lastInsertRowid);
    return {
      eventId,
      schemaVersion: 1,
      eventType: input.eventType,
      setId: this.setId,
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
      ...(input.ticketId ? { ticketId: input.ticketId } : {}),
      ...(input.agentId ? { agentId: input.agentId } : {}),
      ...(input.coordinatorId ? { coordinatorId: input.coordinatorId } : {}),
      source: input.source,
      ...(input.target ? { target: input.target } : {}),
      flowKind: input.flowKind,
      timestamp,
      sequence: seq,
      traceId,
      spanId,
      ...(input.parentSpanId ? { parentSpanId: input.parentSpanId } : {}),
      status: input.status,
      summary: input.summary,
      payload: input.payload ?? {},
      ...(input.metrics ? { metrics: input.metrics } : {}),
    };
  }

  emitDomainEvent(
    event: DomainEvent,
    ctx: { sessionId?: string; projectId?: string; coordinatorId?: string; workspaceId?: string; agentId?: string; ticketId?: string; traceId?: string },
  ): RuntimeEventEnvelope | null {
    const meta = DOMAIN_FLOW[event.type];
    const data = event.data as Record<string, unknown>;
    const ticketId = typeof data.ticketId === "string" ? data.ticketId : ctx.ticketId;
    const isErrorOutcome =
      event.type === "ticket.ended" && (data.outcome === "dropped" || data.outcome === "stopped");
    const status: EventStatus = isErrorOutcome ? "warning" : meta.status;
    const source = ctx.coordinatorId || ctx.projectId || ctx.sessionId || "engine";
    const target = ctx.workspaceId || ctx.agentId || ticketId;
    return this.emit({
      eventType: event.type,
      traceId: ctx.traceId,
      sessionId: ctx.sessionId,
      projectId: ctx.projectId,
      ticketId,
      agentId: ctx.agentId,
      coordinatorId: ctx.coordinatorId,
      source,
      target,
      flowKind: isErrorOutcome ? "error" : meta.flowKind,
      timestamp: event.at,
      status,
      summary: `${meta.label}${ticketId ? ` (${ticketId.slice(0, 8)})` : ""}`,
      payload: data,
    });
  }

  latestSeq(): number {
    if (this.closed) return 0;
    const row = this.db.prepare("SELECT COALESCE(MAX(sequence), 0) AS max_seq FROM runtime_events").get() as { max_seq: number } | undefined;
    return row?.max_seq ?? 0;
  }

  query(q: Omit<RuntimeEventsQuery, "setId">): RuntimeEventsResponse {
    if (this.closed) return { items: [], latestSeq: 0, hasMore: false };
    const clauses: string[] = ["set_id = ?"];
    const params: (string | number)[] = [this.setId];

    if (q.sessionId) {
      clauses.push("(session_id = ? OR session_id IS NULL)");
      params.push(q.sessionId);
    }
    if (q.projectId) {
      clauses.push("(project_id = ? OR source = ? OR target = ?)");
      params.push(q.projectId, q.projectId, q.projectId);
    }
    if (q.sinceSeq !== undefined) {
      clauses.push("sequence > ?");
      params.push(q.sinceSeq);
    }
    if (q.beforeSeq !== undefined) {
      clauses.push("sequence < ?");
      params.push(q.beforeSeq);
    }
    if (q.ticketId) {
      clauses.push("ticket_id = ?");
      params.push(q.ticketId);
    }
    if (q.agentId) {
      clauses.push("(agent_id = ? OR coordinator_id = ? OR source = ? OR target = ?)");
      params.push(q.agentId, q.agentId, q.agentId, q.agentId);
    }
    if (q.nodeId) {
      clauses.push("(source = ? OR target = ? OR project_id = ? OR agent_id = ? OR coordinator_id = ?)");
      params.push(q.nodeId, q.nodeId, q.nodeId, q.nodeId, q.nodeId);
    }
    if (q.flowKinds?.length) {
      clauses.push(`flow_kind IN (${q.flowKinds.map(() => "?").join(",")})`);
      params.push(...q.flowKinds);
    }
    if (q.statuses?.length) {
      clauses.push(`status IN (${q.statuses.map(() => "?").join(",")})`);
      params.push(...q.statuses);
    }

    const limit = Math.min(200, Math.max(1, q.limit ?? 60));
    const order = q.order === "asc" ? "ASC" : "DESC";
    const sql = `SELECT * FROM runtime_events WHERE ${clauses.join(" AND ")} ORDER BY sequence ${order} LIMIT ?`;
    const rows = this.db.prepare(sql).all(...params, limit + 1) as Array<Record<string, unknown>>;
    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;

    const items: RuntimeEventEnvelope[] = sliced.map((row) => ({
      eventId: String(row.event_id),
      schemaVersion: 1,
      eventType: String(row.event_type),
      setId: String(row.set_id),
      ...(row.session_id ? { sessionId: String(row.session_id) } : {}),
      ...(row.project_id ? { projectId: String(row.project_id) } : {}),
      ...(row.ticket_id ? { ticketId: String(row.ticket_id) } : {}),
      ...(row.agent_id ? { agentId: String(row.agent_id) } : {}),
      ...(row.coordinator_id ? { coordinatorId: String(row.coordinator_id) } : {}),
      source: String(row.source),
      ...(row.target ? { target: String(row.target) } : {}),
      flowKind: String(row.flow_kind) as FlowKind,
      timestamp: String(row.timestamp),
      sequence: Number(row.sequence),
      traceId: String(row.trace_id),
      spanId: String(row.span_id),
      ...(row.parent_span_id ? { parentSpanId: String(row.parent_span_id) } : {}),
      status: String(row.status) as EventStatus,
      summary: String(row.summary),
      payload: JSON.parse(String(row.payload_json || "{}")) as Record<string, unknown>,
      ...(row.metrics_json ? { metrics: JSON.parse(String(row.metrics_json)) as RuntimeMetrics } : {}),
    }));

    return { items, latestSeq: this.latestSeq(), hasMore };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }
}
