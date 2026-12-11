import { useSessionRpc as useRpc } from "../SessionScope";
/** Console tickets: card-based filtered list and detail view following the work lifecycle. */

import { useCallback, useEffect, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import type { ConsoleTicketDetail, ConsoleTicketRow } from "../../shared/console";
import { consoleTicketRpc, consoleTicketRetryRpc, consoleTicketsRpc, consoleTicketStopRpc } from "../../shared/rpc";
import { Button, Notice, Pill, Press, errorMessage, useAction, type Ui } from "../ui";
import { inputLabel, ticketMark, valueLabel, when } from "./marks";
import { BackBar, ConfirmPress, Dot, FilterChips, KeyValues, LoadMore, Section, toneColor } from "./widgets";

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
  if (fact.name === "addressed") return value === "mention" ? "@ 提及" : "私信";
  if (fact.name === "mode") return typeof value === "string" ? ({ off: "关闭", observe: "观察", auto: "自动" } as Record<string, string>)[value] ?? value : "";
  if (fact.name === "rules") return Array.isArray(value) ? value.map((rule) => (rule as { name: string }).name).join("、") : "";
  if (typeof value === "string") return value;
  return "";
};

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

  const load = useCallback(async () => {
    try {
      setData(await ticket({ setId, id: ticketId }));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [ticket, setId, ticketId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => { void load(); }, 10000);
    return () => clearInterval(timer);
  }, [load]);

  const detail = data?.ticket;
  if (!detail) {
    return (
      <View style={{ gap: 12 }}>
        <BackBar ui={ui} onBack={onBack} title="工单详情" />
        {error ? <Notice ui={ui} icon="CircleAlert" message={error} danger /> : <Notice ui={ui} icon="spinner" message="正在加载工单…" />}
      </View>
    );
  }

  const mark = ticketMark(detail);
  return (
    <ScrollView contentContainerStyle={{ gap: 18 }}>
      <BackBar ui={ui} onBack={onBack} title={detail.title} />

      <View style={[ui.card, { padding: 14, gap: 10 }]}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Pill ui={ui} tone={mark.tone} icon={mark.icon} label={mark.label} />
          <Pill ui={ui} tone="muted" label={valueLabel("strength", detail.strength)} />
          <Text style={ui.label}>{when(detail.updatedAt)}</Text>
          {detail.ended ? (
            <Pill ui={ui} tone="neutral" label={`${valueLabel("outcome", detail.ended.outcome)}（${detail.ended.by === "human" ? "人工" : "执行"}结束）`} />
          ) : null}
        </View>
        {detail.summary ? <Text style={ui.body}>{detail.summary}</Text> : null}
        {detail.note ? <Text style={detail.note.error ? ui.error : ui.hint}>{detail.note.text}</Text> : null}
        {detail.deliveryError ? <Text style={ui.error}>投递失败：{detail.deliveryError}</Text> : null}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 4 }}>
          {detail.agentId ? <Button ui={ui} size="sm" title="打开 Worker 会话" variant="primary" icon="ExternalLink" onPress={() => onOpenAgent(detail.agentId!)} /> : null}
          {detail.actions.retry ? (
            <Button ui={ui} size="sm" title="重试" icon="RefreshCw" busy={action.busy === "retry"} disabled={action.busy !== null}
              onPress={() => action.run("retry", async () => { await retry({ setId, ticketId }); await load(); })} />
          ) : null}
          {detail.actions.stop ? (
            <ConfirmPress ui={ui} title="停止工单" confirmTitle="确认停止？Worker 会被中断"
              onConfirm={() => action.run("stop", async () => { await stop({ setId, ticketId }); await load(); })} />
          ) : null}
        </View>
      </View>

      {detail.attention ? (
        <Section ui={ui} title="待回答的问题">
          <View style={[ui.card, { padding: 14, gap: 6, borderColor: ui.c.statusWarning }]}>
            <Text style={ui.bodyStrong}>{detail.attention.question}</Text>
            <Text style={ui.hint}>在 Worker 会话里直接回复，或在待决事项面板处理审批。</Text>
          </View>
        </Section>
      ) : null}

      <Section ui={ui} title="授权依据">
        <KeyValues ui={ui} rows={[
          { key: "发起者", value: detail.mandate.actor.name || detail.mandate.actor.id },
          { key: "强度", value: valueLabel("strength", detail.mandate.strength) },
          ...detail.basis.facts.map((fact) => ({ key: factLabel(fact.name), value: factValue(fact) })),
          { key: "策略版本", value: detail.mandate.policyVersion.slice(0, 12) + "…" },
          { key: "范围", value: detail.mandate.scope },
        ]} />
        {detail.basis.legacy ? <Text style={ui.hint}>此工单来自旧版本的授权记录。</Text> : null}
      </Section>

      <Section ui={ui} title="执行记录" count={detail.assignments.length}>
        {detail.assignments.length === 0 ? <Text style={ui.hint}>还没有执行记录。</Text> : (
          <View style={{ gap: 8 }}>
            {detail.assignments.map((assignment, index) => (
              <View key={assignment.id} style={[ui.card, { flexDirection: "row", alignItems: "center", gap: 10, padding: 12 }]}>
                <Pill ui={ui} tone={assignment.state === "running" ? "success" : "muted"} label={`#${index + 1}`} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={ui.bodyStrong}>
                    {assignment.state === "running" ? "执行中" : assignment.state === "ended" ? "已结束" : "排队"}
                  </Text>
                  {assignment.report?.summary ? <Text style={ui.hint}>{assignment.report.summary}</Text> : null}
                </View>
                {assignment.agentId ? (
                  <Button ui={ui} size="sm" title="会话" variant="ghost" icon="ExternalLink" onPress={() => onOpenAgent(assignment.agentId!)} />
                ) : null}
              </View>
            ))}
          </View>
        )}
      </Section>

      <Section ui={ui} title="输入记录" count={detail.inputs.length}>
        {detail.inputs.length === 0 ? <Text style={ui.hint}>还没有输入。</Text> : (
          <View style={{ gap: 8 }}>
            {detail.inputs.map((input) => (
              <View key={input.id} style={[ui.inset, { padding: 10, gap: 4 }]}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Pill ui={ui} tone="neutral" label={inputLabel(input.kind)} />
                  {!input.delivered ? <Pill ui={ui} tone="warning" label="未送达" /> : null}
                  {input.at ? <Text style={ui.label}>{when(input.at)}</Text> : null}
                </View>
                <Text numberOfLines={2} style={ui.hint}>
                  {input.text || input.trigger?.preview || (input.trigger?.handback ? `退回原因：${input.trigger.handback.reason}` : "")}
                </Text>
              </View>
            ))}
          </View>
        )}
      </Section>

      <Section ui={ui} title="订阅的会话" count={detail.threadViews.length}>
        {detail.threadViews.length === 0 ? <Text style={ui.hint}>没有订阅会话。</Text> : (
          <View style={{ gap: 8 }}>
            {detail.threadViews.map((thread) => (
              <Press key={thread.key} ui={ui} role="button" label={`打开会话 ${thread.title}`}
                onPress={() => onOpenThread(thread.key, thread.title, detail.projectId)}
                style={[ui.card, { flexDirection: "row", alignItems: "center", gap: 8, padding: 12 }]}>
                <Text numberOfLines={1} style={[ui.bodyStrong, { flex: 1 }]}>{thread.title}</Text>
                {thread.context ? <Pill ui={ui} tone="muted" label="仅上下文" /> : null}
              </Press>
            ))}
          </View>
        )}
      </Section>

      {detail.directory ? (
        <Section ui={ui} title="执行环境">
          <KeyValues ui={ui} rows={[{ key: "工作树", value: detail.directory }]} />
        </Section>
      ) : null}
    </ScrollView>
  );
}
