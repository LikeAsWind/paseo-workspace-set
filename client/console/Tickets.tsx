import { useSessionRpc as useRpc } from "../SessionScope";
/** Console tickets: card-based filtered list and detail view following the work lifecycle. */

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Linking, Text, View } from "react-native";
import type {
  ConsoleAssignment,
  ConsoleChannelLink,
  ConsoleDecision,
  ConsoleTicketDetail,
  ConsoleTicketRow,
} from "../../shared/console";
import { consoleTicketRpc, consoleTicketRetryRpc, consoleTicketsRpc, consoleTicketStopRpc } from "../../shared/rpc";
import { Button, Glyph, Notice, Pill, Press, SkeletonBlock, errorMessage, useAction, type Ui } from "../ui";
import {
  decisionMark,
  durationText,
  endedReasonLabel,
  fullTime,
  inputLabel,
  reportMark,
  threadMark,
  ticketMark,
  valueLabel,
  when,
} from "./marks";
import { BackBar, ConfirmPress, Dot, FilterChips, LoadMore, When, toneColor } from "./widgets";

type TicketState = "open" | "person" | "working" | "idle" | "ended";
const STATES: [TicketState, string][] = [
  ["open", "进行中"],
  ["person", "待人工"],
  ["working", "执行中"],
  ["idle", "空闲"],
  ["ended", "已结束"],
];

export function Tickets({ ui, setId, onOpenTicket }: { ui: Ui; setId: string; onOpenTicket: (id: string, title: string) => void }) {
  const tickets = useRpc(consoleTicketsRpc);
  const [state, setState] = useState<TicketState>("open");
  const [items, setItems] = useState<ConsoleTicketRow[]>([]);
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [more, setMore] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (nextState: TicketState, nextOffset: number, append: boolean) => {
    try {
      const page = await tickets({ setId, state: nextState, offset: nextOffset, limit: 20 });
      setItems((prev) => (append ? [...prev, ...page.items] : page.items));
      setTotal(page.total);
      setMore(page.next_offset);
      setOffset(nextOffset);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [tickets, setId]);

  useEffect(() => {
    void load(state, 0, false);
    const timer = setInterval(() => { void load(state, 0, false); }, 15000);
    return () => clearInterval(timer);
  }, [load, state]);

  if (error) return <Notice ui={ui} icon="CircleAlert" message={error} danger />;

  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <FilterChips ui={ui} label="工单过滤" options={STATES} value={state} onChange={setState} />
        <Pill ui={ui} tone="muted" label={`${total} 个工单`} />
      </View>
      {items.length === 0 ? (
        <Notice ui={ui} icon="Ticket" message="没有符合条件的工单。" />
      ) : (
        <View style={{ gap: 8 }}>
          {items.map((row) => (
            <TicketRowCard key={row.id} ui={ui} row={row} onOpen={() => onOpenTicket(row.id, row.title)} />
          ))}
        </View>
      )}
      {more !== null ? <LoadMore ui={ui} onPress={() => void load(state, offset + 20, true)} /> : null}
    </View>
  );
}

function TicketRowCard({ ui, row, onOpen }: { ui: Ui; row: ConsoleTicketRow; onOpen: () => void }) {
  const mark = ticketMark(row);
  return (
    <Press
      ui={ui}
      role="button"
      label={`打开工单 ${row.title}`}
      onPress={onOpen}
      style={[
        ui.card,
        {
          padding: 12,
          gap: 6,
          borderLeftWidth: mark.tone === "danger" || mark.tone === "warning" ? 3 : 1,
          borderLeftColor: mark.tone === "danger" || mark.tone === "warning" ? toneColor(ui, mark.tone) : ui.c.border,
        },
      ]}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
          <Dot ui={ui} tone={mark.tone} />
          <Text numberOfLines={1} style={[ui.bodyStrong, { flex: 1 }]}>{row.title}</Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pill ui={ui} tone={mark.tone} label={mark.label} />
          <Text style={ui.label}>{when(row.updatedAt)}</Text>
        </View>
      </View>
      {row.scopeLabel ? <Text numberOfLines={1} style={ui.label}>{row.scopeLabel}</Text> : null}
      {(row.summary || row.note) ? (
        <Text numberOfLines={2} style={row.note?.error ? ui.error : ui.hint}>
          {row.note?.text || row.summary}
        </Text>
      ) : null}
    </Press>
  );
}

const FACT_LABELS: Record<string, string> = {
  sender: "发送者", bot: "机器人来源", addressed: "点名方式", followup: "追问", admission: "接收表", observation: "观察",
  mode: "接单模式", rules: "命中规则", legacyAuthority: "旧版权限",
};
const factLabel = (name: string): string => FACT_LABELS[name] ?? name;
const factValue = (fact: { name: string; value?: unknown }): string => {
  const value = fact.value;
  if (fact.name === "bot") return "是（机器人触发）";
  if (fact.name === "followup") return "是（同会话跟进）";
  if (fact.name === "observation") return "是（观察模式）";
  if (fact.name === "addressed") return value === "mention" ? "@ 提及" : "私信";
  if (fact.name === "mode") return typeof value === "string" ? ({ off: "关闭", observe: "观察", auto: "自动" } as Record<string, string>)[value] ?? value : "";
  if (fact.name === "rules") return Array.isArray(value) ? value.map((rule) => (rule as { name: string }).name).join("、") : "";
  if (typeof value === "string") return value;
  return "";
};

const INPUT_EMPTY_FALLBACK: Record<string, string> = {
  "policy-changed": "策略变更触发重新校验",
  reopen: "新消息触发工单重新打开",
  resumed: "工单已恢复执行",
};

const openExternalUrl = (url?: string) => {
  if (!url) return;
  void Linking.openURL(url).catch(() => {});
};

function ExpandableText({
  ui,
  text,
  collapsedLines = 4,
  thresholdChars = 180,
  style,
}: {
  ui: Ui;
  text: string;
  collapsedLines?: number;
  thresholdChars?: number;
  style?: "body" | "hint";
}) {
  const [expanded, setExpanded] = useState(false);
  const lineCount = text.split("\n").length;
  const collapsible = text.length > thresholdChars || lineCount > collapsedLines;
  const textStyle = style === "hint" ? ui.hint : ui.body;
  return (
    <View style={{ gap: 4 }}>
      <Text selectable numberOfLines={collapsible && !expanded ? collapsedLines : undefined} style={textStyle}>
        {text}
      </Text>
      {collapsible ? (
        <Press
          ui={ui}
          role="button"
          label={expanded ? "收起内容" : "展开全文"}
          onPress={() => setExpanded((prev) => !prev)}
          style={{ alignSelf: "flex-start", paddingVertical: 2 }}
        >
          <Text style={[ui.label, { color: ui.c.accent }]}>{expanded ? "收起" : "展开全文"}</Text>
        </Press>
      ) : null}
    </View>
  );
}

function TicketCallout({
  ui,
  tone,
  icon,
  title,
  message,
  children,
}: {
  ui: Ui;
  tone: "danger" | "warning" | "muted";
  icon: string;
  title: string;
  message: string;
  children?: ReactNode;
}) {
  const accent = toneColor(ui, tone);
  return (
    <View
      style={[
        ui.inset,
        {
          padding: 12,
          gap: 6,
          borderColor: tone === "muted" ? ui.c.border : accent,
          borderLeftWidth: 3,
          borderLeftColor: accent,
        },
      ]}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Glyph name={icon} size={14} color={accent} />
        <Text style={[ui.label, { color: accent, fontWeight: "600" }]}>{title}</Text>
      </View>
      <Text selectable style={tone === "danger" ? [ui.body, { color: ui.c.statusDanger }] : ui.body}>
        {message}
      </Text>
      {children}
    </View>
  );
}

function isRedundantNote(detail: ConsoleTicketDetail): boolean {
  const noteText = detail.note?.text.trim();
  if (!noteText) return true;
  if (detail.attention && detail.attention.question.trim().startsWith(noteText)) return true;
  if (detail.deliveryError && detail.deliveryError.trim().startsWith(noteText)) return true;
  if (detail.summary && detail.summary.trim().startsWith(noteText)) return true;
  if (detail.ended?.reason && detail.ended.reason.trim().startsWith(noteText)) return true;
  return false;
}

const RECORD_PAGE_SIZE = 5;
type RecordTab = "assignments" | "inputs" | "threads";

function pageWindow(current: number, totalPages: number): Array<number | "ellipsis-left" | "ellipsis-right"> {
  if (totalPages <= 5) return Array.from({ length: totalPages }, (_, i) => i + 1);
  const pages: Array<number | "ellipsis-left" | "ellipsis-right"> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(totalPages - 1, current + 1);
  if (start > 2) pages.push("ellipsis-left");
  for (let p = start; p <= end; p++) pages.push(p);
  if (end < totalPages - 1) pages.push("ellipsis-right");
  pages.push(totalPages);
  return pages;
}

function PaginationBar({
  ui,
  page,
  total,
  pageSize = RECORD_PAGE_SIZE,
  onChange,
}: {
  ui: Ui;
  page: number;
  total: number;
  pageSize?: number;
  onChange: (nextPage: number) => void;
}) {
  const totalPages = Math.ceil(total / pageSize);
  if (totalPages <= 1) return null;
  const current = Math.min(Math.max(1, page), totalPages);
  const items = pageWindow(current, totalPages);

  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        paddingTop: 6,
      }}
    >
      <Text style={ui.label}>第 {current} / {totalPages} 页 · 共 {total} 条</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        <Button
          ui={ui}
          size="sm"
          title="上一页"
          icon="ChevronLeft"
          variant="secondary"
          disabled={current <= 1}
          onPress={() => onChange(current - 1)}
        />
        {items.map((item) =>
          typeof item === "string" ? (
            <Text key={item} style={[ui.label, { paddingHorizontal: 4 }]}>…</Text>
          ) : (
            <Press
              key={item}
              ui={ui}
              role="button"
              label={`第 ${item} 页`}
              state={{ selected: item === current }}
              onPress={() => onChange(item)}
              style={{
                minWidth: ui.compact ? 38 : 30,
                minHeight: ui.compact ? 38 : 30,
                paddingHorizontal: 8,
                borderRadius: 8,
                borderWidth: 1,
                alignItems: "center",
                justifyContent: "center",
                borderColor: item === current ? ui.c.accent : ui.c.border,
                backgroundColor: item === current ? ui.c.accent : ui.c.surface1,
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "600",
                  color: item === current ? ui.c.accentForeground : ui.c.foreground,
                }}
              >
                {item}
              </Text>
            </Press>
          ),
        )}
        <Button
          ui={ui}
          size="sm"
          title="下一页"
          icon="ChevronRight"
          variant="secondary"
          disabled={current >= totalPages}
          onPress={() => onChange(current + 1)}
        />
      </View>
    </View>
  );
}

function TicketHeader({
  ui,
  detail,
  refreshing,
  actionBusy,
  onBack,
  onRefresh,
  onOpenAgent,
  onRetry,
  onStop,
}: {
  ui: Ui;
  detail: ConsoleTicketDetail;
  refreshing: boolean;
  actionBusy: string | null;
  onBack: () => void;
  onRefresh: () => void;
  onOpenAgent: (agentId: string) => void;
  onRetry: () => void;
  onStop: () => void;
}) {
  const mark = ticketMark(detail);
  const channelUrls = new Set(detail.channels.map((channel) => channel.url).filter(Boolean));
  const externalUrl = detail.reply?.url && !channelUrls.has(detail.reply.url) ? detail.reply.url : undefined;
  const externalLabel = detail.reply?.label;

  return (
    <View style={{ gap: 12, paddingBottom: 16, borderBottomWidth: 1, borderBottomColor: ui.c.border }}>
      <View
        style={{
          flexDirection: ui.compact ? "column" : "row",
          alignItems: ui.compact ? "stretch" : "center",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Button ui={ui} size="sm" title="返回" icon="ArrowLeft" onPress={onBack} />
          <Text style={ui.label}>工单详情</Text>
        </View>

        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <Button
            ui={ui}
            size="sm"
            title="刷新"
            variant="ghost"
            icon="RefreshCw"
            busy={refreshing}
            disabled={refreshing}
            onPress={onRefresh}
          />
          {externalUrl ? (
            <Button
              ui={ui}
              size="sm"
              title={externalLabel ? `查看 ${externalLabel}` : "外部来源"}
              variant="ghost"
              icon="ArrowUpRight"
              onPress={() => openExternalUrl(externalUrl)}
            />
          ) : null}
          {detail.actions.retry ? (
            <Button
              ui={ui}
              size="sm"
              title="重试"
              variant="secondary"
              icon="RefreshCw"
              busy={actionBusy === "retry"}
              disabled={actionBusy !== null}
              onPress={onRetry}
            />
          ) : null}
          {detail.actions.stop ? (
            <ConfirmPress
              ui={ui}
              title="停止工单"
              confirmTitle="确认停止？Worker 会被中断"
              disabled={actionBusy !== null}
              onConfirm={onStop}
            />
          ) : null}
          {detail.agentId ? (
            <Button
              ui={ui}
              size="sm"
              title="打开 Worker 会话"
              variant="primary"
              icon="ExternalLink"
              onPress={() => onOpenAgent(detail.agentId)}
            />
          ) : null}
        </View>
      </View>

      <Text selectable style={ui.compact ? ui.heading : ui.hero}>{detail.title}</Text>

      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <Pill ui={ui} tone={mark.tone} icon={mark.icon} label={mark.label} />
        <Pill
          ui={ui}
          tone="muted"
          icon={detail.strength === "explicit" ? "ShieldCheck" : "Sparkles"}
          label={valueLabel("strength", detail.strength)}
        />
        {detail.scopeLabel ? <Pill ui={ui} tone="muted" icon="Layers" label={detail.scopeLabel} /> : null}
        {detail.paused && detail.state === "open" ? (
          <Pill ui={ui} tone="warning" icon="Pause" label="执行器已暂停" />
        ) : null}
        {detail.undelivered > 0 ? (
          <Pill ui={ui} tone="warning" icon="Inbox" label={`${detail.undelivered} 条输入未送达`} />
        ) : null}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Text style={ui.label}>· 更新于</Text>
          <When ui={ui} at={detail.updatedAt} />
        </View>
        {detail.ended ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Text style={ui.label}>· 由{detail.ended.by === "human" ? "人工" : "执行器"}结束于</Text>
            <When ui={ui} at={detail.ended.at} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

function AssignmentRow({
  ui,
  assignment,
  number,
  isLatest,
  hideReportSummary,
  ticketAgentId,
  divided,
  onOpenAgent,
}: {
  ui: Ui;
  assignment: ConsoleAssignment;
  number: number;
  isLatest: boolean;
  hideReportSummary?: boolean;
  ticketAgentId?: string;
  divided: boolean;
  onOpenAgent: (agentId: string) => void;
}) {
  const stateTone = assignment.state === "running" ? "success" : assignment.state === "ended" ? "muted" : "warning";
  const stateLabel = assignment.state === "running" ? "执行中" : assignment.state === "ended" ? "已结束" : "排队中";
  const rMark = assignment.report ? reportMark(assignment.report.state) : null;
  const start = assignment.startedAt ?? assignment.createdAt;
  const end = assignment.endedAt ?? assignment.turnEndedAt ?? assignment.report?.at;
  const duration = durationText(assignment.startedAt, end);
  const endedReason = endedReasonLabel(assignment.endedReason);
  const showSessionButton = Boolean(assignment.agentId && assignment.agentId !== ticketAgentId);

  return (
    <View
      style={{
        padding: 14,
        gap: 8,
        borderTopWidth: divided ? 1 : 0,
        borderTopColor: ui.c.border,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap", flex: 1 }}>
          <Pill ui={ui} tone={stateTone} label={`#${number}`} />
          <Text style={ui.bodyStrong}>{stateLabel}</Text>
          {isLatest ? <Pill ui={ui} tone="neutral" label="最新" /> : null}
          {rMark ? <Pill ui={ui} tone={rMark.tone} icon={rMark.icon} label={rMark.label} /> : null}
        </View>
        {showSessionButton ? (
          <Button ui={ui} size="sm" title="会话" variant="ghost" icon="ExternalLink" onPress={() => onOpenAgent(assignment.agentId!)} />
        ) : null}
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Text style={ui.label}>{assignment.startedAt ? "开始" : "创建"}</Text>
          <When ui={ui} at={start} />
        </View>
        {assignment.endedAt ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Text style={ui.label}>结束</Text>
            <When ui={ui} at={assignment.endedAt} />
          </View>
        ) : null}
        {duration ? <Text style={ui.label}>耗时 {duration}</Text> : null}
        {endedReason ? <Text style={ui.label}>原因：{endedReason}</Text> : null}
      </View>

      {assignment.report?.summary && !hideReportSummary ? (
        <View style={[ui.inset, { padding: 10 }]}>
          <ExpandableText ui={ui} text={assignment.report.summary} collapsedLines={4} thresholdChars={180} />
        </View>
      ) : null}
    </View>
  );
}

function InputRow({
  ui,
  input,
  divided,
}: {
  ui: Ui;
  input: ConsoleTicketDetail["inputs"][number];
  divided: boolean;
}) {
  const actor = input.trigger?.actor;
  const actorName = actor ? (actor.name || actor.id) : undefined;
  const body = input.text || input.trigger?.preview || INPUT_EMPTY_FALLBACK[input.kind] || "";
  const handback = input.trigger?.handback;

  return (
    <View
      style={{
        padding: 14,
        gap: 8,
        borderTopWidth: divided ? 1 : 0,
        borderTopColor: ui.c.border,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <Pill ui={ui} tone="neutral" label={inputLabel(input.kind)} />
          {!input.delivered ? <Pill ui={ui} tone="warning" icon="Clock" label="未送达" /> : null}
          {actorName ? (
            <Text style={ui.label}>
              {actorName}{input.trigger && !input.trigger.human ? "（自动）" : ""}
            </Text>
          ) : null}
        </View>
        {input.at ? <When ui={ui} at={input.at} /> : null}
      </View>

      {body ? <ExpandableText ui={ui} text={body} collapsedLines={3} thresholdChars={160} style="body" /> : null}

      {handback ? (
        <View
          style={{
            padding: 8,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: ui.c.statusWarning,
            backgroundColor: ui.c.surface0,
            gap: 4,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <Text style={[ui.label, { color: ui.c.statusWarning }]}>退回原因</Text>
            <When ui={ui} at={handback.at} />
          </View>
          <Text selectable style={ui.hint}>{handback.reason}</Text>
        </View>
      ) : null}
    </View>
  );
}

function ThreadRowItem({
  ui,
  thread,
  divided,
  onOpen,
}: {
  ui: Ui;
  thread: ConsoleTicketDetail["threadViews"][number];
  divided: boolean;
  onOpen: () => void;
}) {
  const tMark = threadMark(thread);
  const factEntries = Object.entries(thread.facts);
  return (
    <View
      style={{
        padding: 14,
        gap: 8,
        borderTopWidth: divided ? 1 : 0,
        borderTopColor: ui.c.border,
      }}
    >
      <Press
        ui={ui}
        role="button"
        label={`打开会话 ${thread.title}`}
        onPress={onOpen}
        style={{ gap: 6 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap", flex: 1 }}>
            <Pill ui={ui} tone={thread.stage === "error" ? "danger" : thread.stage === "subscribed" ? "success" : "muted"} icon={tMark.icon} label={tMark.label} />
            <Pill ui={ui} tone="muted" label={thread.source} />
            {thread.context ? <Pill ui={ui} tone="muted" label="仅上下文" /> : null}
          </View>
          <When ui={ui} at={thread.lastAt} />
        </View>

        <Text numberOfLines={2} style={ui.bodyStrong}>{thread.title}</Text>

        {thread.latest ? (
          <Text numberOfLines={2} style={ui.hint}>
            {thread.latest.actor.name || thread.latest.actor.id}: {thread.latest.preview}
          </Text>
        ) : null}
        {thread.pollError ? <Text style={ui.error}>轮询失败：{thread.pollError}</Text> : null}
      </Press>

      {factEntries.length > 0 || thread.url ? (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, flex: 1 }}>
            {factEntries.map(([key, fact]) => (
              <Pill
                key={key}
                ui={ui}
                tone={fact.problem ? "danger" : "muted"}
                label={fact.label ? `${fact.label}: ${fact.value}` : fact.value}
              />
            ))}
          </View>
          {thread.url ? (
            <Button ui={ui} size="sm" title="原链接" variant="ghost" icon="ArrowUpRight" onPress={() => openExternalUrl(thread.url)} />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function PropertyRows({
  ui,
  rows,
}: {
  ui: Ui;
  rows: { key: string; value: string; mono?: boolean }[];
}) {
  if (!rows.length) return null;
  return (
    <View style={{ gap: 10 }}>
      {rows.map((row) => (
        <View key={row.key} style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
          <Text style={[ui.label, { width: ui.compact ? 72 : 80, flexShrink: 0, paddingTop: 2 }]}>{row.key}</Text>
          <Text
            selectable
            style={[
              ui.body,
              { flex: 1, minWidth: 0 },
              row.mono ? { fontSize: 12, lineHeight: 18 } : undefined,
            ]}
          >
            {row.value}
          </Text>
        </View>
      ))}
    </View>
  );
}

function DecisionInspectorSection({ ui, decision }: { ui: Ui; decision: ConsoleDecision }) {
  const dMark = decisionMark(decision);
  const [showAllRules, setShowAllRules] = useState(false);
  const rulesToShow = showAllRules ? decision.rules : decision.rules.slice(0, 3);

  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <Pill ui={ui} tone={dMark.tone} icon={dMark.icon} label={dMark.label} />
        <When ui={ui} at={decision.at} />
      </View>

      {decision.reason ? <Text selectable style={ui.body}>{decision.reason}</Text> : null}

      {decision.direction ? (
        <View style={{ gap: 6, paddingTop: 2 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            <Pill
              ui={ui}
              tone={decision.direction.implementation_requested ? "success" : "muted"}
              label={decision.direction.implementation_requested ? "请求代码实现" : "非实现类请求"}
            />
            {decision.direction.requires_design_decision ? (
              <Pill ui={ui} tone="warning" label="需设计决策" />
            ) : null}
          </View>
          {decision.direction.target_basis ? (
            <Text style={ui.hint}>目标依据：{decision.direction.target_basis}</Text>
          ) : null}
          {decision.direction.evidence ? (
            <Text numberOfLines={3} style={ui.hint}>依据：{decision.direction.evidence}</Text>
          ) : null}
        </View>
      ) : null}

      {decision.rules.length > 0 ? (
        <View style={{ gap: 6, paddingTop: 2 }}>
          <Text style={ui.label}>规则评估（{decision.rules.filter((r) => r.matched).length}/{decision.rules.length} 命中）</Text>
          {rulesToShow.map((rule) => (
            <View key={rule.id} style={{ flexDirection: "row", alignItems: "flex-start", gap: 6 }}>
              <Glyph
                name={rule.matched ? "CheckCircle2" : "Minus"}
                size={13}
                color={rule.matched ? ui.c.statusSuccess : ui.c.foregroundMuted}
              />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[ui.label, { color: rule.matched ? ui.c.foreground : ui.c.foregroundMuted }]}>
                  {rule.name}
                </Text>
                {rule.reason ? <Text style={ui.hint}>{rule.reason}</Text> : null}
              </View>
            </View>
          ))}
          {decision.rules.length > 3 ? (
            <Press
              ui={ui}
              role="button"
              label={showAllRules ? "收起规则列表" : `查看全部 ${decision.rules.length} 条规则`}
              onPress={() => setShowAllRules((prev) => !prev)}
            >
              <Text style={[ui.label, { color: ui.c.accent }]}>
                {showAllRules ? "收起规则" : `展开其余 ${decision.rules.length - 3} 条规则`}
              </Text>
            </Press>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function ChannelsInspectorList({ ui, channels }: { ui: Ui; channels: ConsoleChannelLink[] }) {
  if (!channels.length) return null;
  return (
    <View style={{ gap: 8, paddingTop: 4 }}>
      <Text style={ui.label}>回复通道</Text>
      {channels.map((channel, index) => (
        <View key={`${channel.source}:${channel.label}:${index}`} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
            <Pill ui={ui} tone="muted" label={channel.source} />
            <Text numberOfLines={1} style={[ui.body, { flex: 1 }]}>{channel.label}</Text>
          </View>
          {channel.url ? (
            <Button ui={ui} size="sm" title="打开" variant="ghost" icon="ArrowUpRight" onPress={() => openExternalUrl(channel.url)} />
          ) : null}
        </View>
      ))}
    </View>
  );
}

export function TicketDetail({ ui, setId, ticketId, onBack, onOpenThread, onOpenAgent }: {
  ui: Ui;
  setId: string;
  ticketId: string;
  onBack: () => void;
  onOpenThread: (key: string, title: string, projectId?: string) => void;
  onOpenAgent: (agentId: string) => void;
}) {
  const ticket = useRpc(consoleTicketRpc);
  const retry = useRpc(consoleTicketRetryRpc);
  const stop = useRpc(consoleTicketStopRpc);
  const action = useAction();
  const [data, setData] = useState<{ ticket: ConsoleTicketDetail | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [showFullPolicy, setShowFullPolicy] = useState(false);
  const [recordTab, setRecordTab] = useState<RecordTab>("assignments");
  const [pages, setPages] = useState<Record<RecordTab, number>>({
    assignments: 1,
    inputs: 1,
    threads: 1,
  });

  useEffect(() => {
    setRecordTab("assignments");
    setPages({ assignments: 1, inputs: 1, threads: 1 });
    setShowFullPolicy(false);
  }, [ticketId]);

  const load = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    try {
      setData(await ticket({ setId, id: ticketId }));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      if (manual) setRefreshing(false);
    }
  }, [ticket, setId, ticketId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => { void load(); }, 10000);
    return () => clearInterval(timer);
  }, [load]);

  if (!data) {
    return (
      <View style={{ gap: 16 }}>
        <BackBar ui={ui} onBack={onBack} title="工单详情" />
        {error ? (
          <Notice ui={ui} icon="CircleAlert" message={error} danger>
            <Button ui={ui} size="sm" title="重试加载" icon="RefreshCw" onPress={() => void load(true)} />
          </Notice>
        ) : (
          <View style={{ gap: 14 }}>
            <View style={[ui.card, { padding: 18, gap: 12 }]}>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <SkeletonBlock ui={ui} height={22} width={76} />
                <SkeletonBlock ui={ui} height={22} width={76} />
              </View>
              <SkeletonBlock ui={ui} height={26} width="65%" />
              <SkeletonBlock ui={ui} height={54} width="100%" />
            </View>
            <View style={[ui.card, { padding: 16, gap: 10 }]}>
              <SkeletonBlock ui={ui} height={18} width="30%" />
              <SkeletonBlock ui={ui} height={64} width="100%" />
            </View>
          </View>
        )}
      </View>
    );
  }

  const detail = data.ticket;
  if (!detail) {
    return (
      <View style={{ gap: 14 }}>
        <BackBar ui={ui} onBack={onBack} title="工单详情" />
        <Notice ui={ui} icon="SearchX" title="未找到该工单" message="该工单可能已被移除，或不属于当前查看的会话范围。">
          <Button ui={ui} size="sm" title="返回列表" icon="ArrowLeft" onPress={onBack} />
        </Notice>
      </View>
    );
  }

  const orderedAssignments = detail.assignments
    .map((assignment, index) => ({ assignment, number: index + 1 }))
    .reverse();
  const latestReportedId = orderedAssignments.find(({ assignment }) => Boolean(assignment.report?.summary))?.assignment.id;

  const totalByTab: Record<RecordTab, number> = {
    assignments: orderedAssignments.length,
    inputs: detail.inputs.length,
    threads: detail.threadViews.length,
  };
  const currentTotal = totalByTab[recordTab];
  const currentTotalPages = Math.max(1, Math.ceil(currentTotal / RECORD_PAGE_SIZE));
  const currentPage = Math.min(Math.max(1, pages[recordTab]), currentTotalPages);
  const pageStart = (currentPage - 1) * RECORD_PAGE_SIZE;
  const setTabPage = (tab: RecordTab, nextPage: number) =>
    setPages((prev) => ({ ...prev, [tab]: nextPage }));

  const visibleAssignments = orderedAssignments.slice(pageStart, pageStart + RECORD_PAGE_SIZE);
  const visibleInputs = detail.inputs.slice(pageStart, pageStart + RECORD_PAGE_SIZE);
  const visibleThreads = detail.threadViews.slice(pageStart, pageStart + RECORD_PAGE_SIZE);

  const recordTabs: Array<{ id: RecordTab; label: string; count: number }> = [
    { id: "assignments", label: "执行记录", count: orderedAssignments.length },
    { id: "inputs", label: "输入记录", count: detail.inputs.length },
    { id: "threads", label: "订阅的会话", count: detail.threadViews.length },
  ];

  const metaRows: { key: string; value: string; mono?: boolean }[] = [
    { key: "工单 ID", value: detail.id, mono: true },
    { key: "创建时间", value: fullTime(detail.createdAt) },
    ...(detail.directory ? [{ key: "工作树", value: detail.directory, mono: true }] : []),
  ];

  const hasDecisionRules = Boolean(detail.decision?.rules.length);
  const mandateRows: { key: string; value: string; mono?: boolean }[] = [
    { key: "发起者", value: `${detail.mandate.actor.name || detail.mandate.actor.id} (${detail.mandate.actor.source})` },
    ...detail.basis.facts
      .filter((fact) => !(hasDecisionRules && fact.name === "rules"))
      .map((fact) => ({ key: factLabel(fact.name), value: factValue(fact) }))
      .filter((row) => row.value),
    { key: "作用域", value: detail.mandate.scope },
    {
      key: "策略版本",
      value: showFullPolicy ? detail.mandate.policyVersion : `${detail.mandate.policyVersion.slice(0, 12)}…`,
      mono: true,
    },
  ];

  const showNote = detail.note && !isRedundantNote(detail);

  return (
    <View style={{ gap: 20 }}>
      <TicketHeader
        ui={ui}
        detail={detail}
        refreshing={refreshing}
        actionBusy={action.busy}
        onBack={onBack}
        onRefresh={() => void load(true)}
        onOpenAgent={onOpenAgent}
        onRetry={() => action.run("retry", async () => { await retry({ setId, ticketId }); await load(); })}
        onStop={() => action.run("stop", async () => { await stop({ setId, ticketId }); await load(); })}
      />

      {error ? (
        <Notice ui={ui} icon="CircleAlert" message={`刷新失败（当前显示缓存内容）：${error}`} danger>
          <Button ui={ui} size="sm" title="重试" icon="RefreshCw" onPress={() => void load(true)} />
        </Notice>
      ) : null}

      <View
        style={{
          flexDirection: ui.compact ? "column" : "row",
          alignItems: "flex-start",
          gap: 22,
        }}
      >
        <View style={{ flex: ui.compact ? undefined : 1.75, width: ui.compact ? "100%" : undefined, minWidth: 0, gap: 16 }}>
          {detail.paused && detail.state === "open" ? (
            <TicketCallout
              ui={ui}
              tone="warning"
              icon="Pause"
              title="执行器处于暂停状态"
              message="新任务或排队中的执行暂不会启动，请在运行总览中恢复执行器。"
            />
          ) : null}

          {detail.deliveryError ? (
            <TicketCallout
              ui={ui}
              tone="danger"
              icon="CircleAlert"
              title="输入投递失败"
              message={detail.deliveryError}
            />
          ) : null}

          {showNote && detail.note ? (
            <TicketCallout
              ui={ui}
              tone={detail.note.error ? "danger" : "warning"}
              icon={detail.note.error ? "CircleAlert" : "Info"}
              title={detail.note.error ? "异常状态" : "状态提示"}
              message={detail.note.text}
            />
          ) : null}

          {detail.attention ? (
            <TicketCallout
              ui={ui}
              tone="warning"
              icon="CircleHelp"
              title="待回答的问题"
              message={detail.attention.question}
            >
              <Text style={ui.hint}>在 Worker 会话里直接回复，或在待决事项面板处理审批。</Text>
            </TicketCallout>
          ) : null}

          {detail.ended?.reason ? (
            <TicketCallout
              ui={ui}
              tone="muted"
              icon="Flag"
              title="结束说明"
              message={detail.ended.reason}
            />
          ) : null}

          {detail.summary ? (
            <View style={[ui.card, { padding: 16, gap: 8 }]}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Glyph name="FileText" size={14} color={ui.c.foregroundMuted} />
                <Text style={ui.label}>最新汇报</Text>
              </View>
              <ExpandableText ui={ui} text={detail.summary} collapsedLines={5} thresholdChars={240} />
            </View>
          ) : null}

          <View style={[ui.card, { overflow: "hidden" }]}>
            <View
              accessibilityRole="tablist"
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                borderBottomWidth: 1,
                borderBottomColor: ui.c.border,
                paddingHorizontal: 8,
                gap: 4,
              }}
            >
              {recordTabs.map((tab) => {
                const selected = recordTab === tab.id;
                return (
                  <Press
                    key={tab.id}
                    ui={ui}
                    role="tab"
                    label={`${tab.label}（${tab.count}）`}
                    state={{ selected }}
                    onPress={() => setRecordTab(tab.id)}
                    style={[
                      ui.tab,
                      {
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                        borderBottomColor: selected ? ui.c.accent : "transparent",
                      },
                    ]}
                  >
                    <Text
                      style={[
                        ui.tabText,
                        {
                          color: selected ? ui.c.foreground : ui.c.foregroundMuted,
                          fontWeight: selected ? "600" : "500",
                        },
                      ]}
                    >
                      {tab.label}
                    </Text>
                    <Pill ui={ui} tone={selected ? "neutral" : "muted"} label={String(tab.count)} />
                  </Press>
                );
              })}
            </View>

            {recordTab === "assignments" ? (
              orderedAssignments.length === 0 ? (
                <View style={{ padding: 20 }}>
                  <Text style={[ui.hint, { textAlign: "center" }]}>还没有执行记录，等待执行器调度。</Text>
                </View>
              ) : (
                <View>
                  {visibleAssignments.map(({ assignment, number }, index) => (
                    <AssignmentRow
                      key={assignment.id}
                      ui={ui}
                      assignment={assignment}
                      number={number}
                      isLatest={number === orderedAssignments.length && orderedAssignments.length > 1}
                      hideReportSummary={Boolean(
                        detail.summary &&
                        assignment.id === latestReportedId &&
                        assignment.report?.summary?.trim() === detail.summary.trim(),
                      )}
                      ticketAgentId={detail.agentId}
                      divided={index > 0}
                      onOpenAgent={onOpenAgent}
                    />
                  ))}
                  {orderedAssignments.length > RECORD_PAGE_SIZE ? (
                    <View style={{ paddingHorizontal: 14, paddingBottom: 12, paddingTop: 4, borderTopWidth: 1, borderTopColor: ui.c.border }}>
                      <PaginationBar
                        ui={ui}
                        page={currentPage}
                        total={orderedAssignments.length}
                        onChange={(nextPage) => setTabPage("assignments", nextPage)}
                      />
                    </View>
                  ) : null}
                </View>
              )
            ) : null}

            {recordTab === "inputs" ? (
              detail.inputs.length === 0 ? (
                <View style={{ padding: 20 }}>
                  <Text style={[ui.hint, { textAlign: "center" }]}>还没有输入记录。</Text>
                </View>
              ) : (
                <View>
                  {visibleInputs.map((input, index) => (
                    <InputRow key={input.id} ui={ui} input={input} divided={index > 0} />
                  ))}
                  {detail.inputs.length > RECORD_PAGE_SIZE ? (
                    <View style={{ paddingHorizontal: 14, paddingBottom: 12, paddingTop: 4, borderTopWidth: 1, borderTopColor: ui.c.border }}>
                      <PaginationBar
                        ui={ui}
                        page={currentPage}
                        total={detail.inputs.length}
                        onChange={(nextPage) => setTabPage("inputs", nextPage)}
                      />
                    </View>
                  ) : null}
                </View>
              )
            ) : null}

            {recordTab === "threads" ? (
              detail.threadViews.length === 0 ? (
                <View style={{ padding: 20 }}>
                  <Text style={[ui.hint, { textAlign: "center" }]}>没有订阅任何会话。</Text>
                </View>
              ) : (
                <View>
                  {visibleThreads.map((thread, index) => (
                    <ThreadRowItem
                      key={thread.key}
                      ui={ui}
                      thread={thread}
                      divided={index > 0}
                      onOpen={() => onOpenThread(thread.key, thread.title, detail.projectId)}
                    />
                  ))}
                  {detail.threadViews.length > RECORD_PAGE_SIZE ? (
                    <View style={{ paddingHorizontal: 14, paddingBottom: 12, paddingTop: 4, borderTopWidth: 1, borderTopColor: ui.c.border }}>
                      <PaginationBar
                        ui={ui}
                        page={currentPage}
                        total={detail.threadViews.length}
                        onChange={(nextPage) => setTabPage("threads", nextPage)}
                      />
                    </View>
                  ) : null}
                </View>
              )
            ) : null}
          </View>
        </View>

        <View
          style={[
            ui.card,
            {
              flex: ui.compact ? undefined : 1,
              width: ui.compact ? "100%" : undefined,
              minWidth: ui.compact ? undefined : 280,
              maxWidth: ui.compact ? undefined : 360,
            },
          ]}
        >
          <View style={{ padding: 14, gap: 10 }}>
            <Text accessibilityRole="header" style={ui.title}>工单属性</Text>
            <PropertyRows ui={ui} rows={metaRows} />
            <ChannelsInspectorList ui={ui} channels={detail.channels} />
          </View>

          <View style={{ padding: 14, gap: 10, borderTopWidth: 1, borderTopColor: ui.c.border }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <Text accessibilityRole="header" style={ui.title}>授权依据</Text>
              {detail.mandate.policyVersion.length > 12 ? (
                <Press
                  ui={ui}
                  role="button"
                  label={showFullPolicy ? "简略显示策略版本" : "显示完整策略版本"}
                  onPress={() => setShowFullPolicy((prev) => !prev)}
                >
                  <Text style={[ui.label, { color: ui.c.accent }]}>
                    {showFullPolicy ? "简略版本" : "完整版本"}
                  </Text>
                </Press>
              ) : null}
            </View>
            <PropertyRows ui={ui} rows={mandateRows} />
            {detail.basis.legacy ? <Text style={ui.hint}>此工单来自旧版本的授权记录。</Text> : null}
          </View>

          {detail.decision ? (
            <View style={{ padding: 14, gap: 10, borderTopWidth: 1, borderTopColor: ui.c.border }}>
              <Text accessibilityRole="header" style={ui.title}>路由判决</Text>
              <DecisionInspectorSection ui={ui} decision={detail.decision} />
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}
