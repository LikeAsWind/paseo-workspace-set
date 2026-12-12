import { useSessionRpc as useRpc } from "../SessionScope";
/** Console threads: card-based filtered list and two-pane tabbed detail view. */

import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import type {
  ConsoleDecision,
  ConsoleThreadDetail,
  ConsoleThreadSummary,
  ConsoleTicketRow,
  ConsoleTrigger,
} from "../../shared/console";
import { consoleThreadRpc, consoleThreadUnsubscribeRpc, consoleThreadsRpc, consoleTriggerRequeueRpc } from "../../shared/rpc";
import { Button, Notice, Pill, Press, SkeletonBlock, errorMessage, useAction, type Ui } from "../ui";
import { automatedRuns, decisionMark, fullTime, threadMark, ticketMark, valueLabel, when } from "./marks";
import {
  BackBar,
  ConfirmPress,
  DetailCallout,
  Dot,
  ExpandableText,
  FilterChips,
  LoadMore,
  PaginationBar,
  PropertyRows,
  RECORD_PAGE_SIZE,
  RecordTabBar,
  When,
  openExternalUrl,
} from "./widgets";

type ThreadFilter = "subscribed" | "evaluating" | "recent" | "all";
const FILTERS: [ThreadFilter, string][] = [
  ["subscribed", "已订阅"],
  ["evaluating", "评估中"],
  ["recent", "最近 24h"],
  ["all", "全部"],
];

const STAGE_TONE: Record<ConsoleThreadSummary["stage"], "danger" | "neutral" | "warning" | "success" | "muted"> = {
  error: "danger", evaluating: "neutral", queued: "warning", subscribed: "success", dormant: "muted", unsubscribed: "muted",
};

type ThreadRecordTab = "timeline" | "tickets" | "decisions";

export function Threads({ ui, setId, onOpenThread }: { ui: Ui; setId: string; onOpenThread: (key: string, title: string, projectId?: string) => void }) {
  const threads = useRpc(consoleThreadsRpc);
  const [filter, setFilter] = useState<ThreadFilter>("subscribed");
  const [items, setItems] = useState<ConsoleThreadSummary[]>([]);
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [more, setMore] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (nextFilter: ThreadFilter, nextOffset: number, append: boolean) => {
    try {
      const page = await threads({ setId, filter: nextFilter, offset: nextOffset, limit: 20 });
      setItems((prev) => (append ? [...prev, ...page.items] : page.items));
      setTotal(page.total);
      setMore(page.next_offset);
      setOffset(nextOffset);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [threads, setId]);

  useEffect(() => {
    void load(filter, 0, false);
    const timer = setInterval(() => { void load(filter, 0, false); }, 15000);
    return () => clearInterval(timer);
  }, [load, filter]);

  if (error) return <Notice ui={ui} icon="CircleAlert" message={error} danger />;

  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <FilterChips ui={ui} label="会话过滤" options={FILTERS} value={filter} onChange={setFilter} />
        <Pill ui={ui} tone="muted" label={`${total} 个会话`} />
      </View>
      {items.length === 0 ? (
        <Notice ui={ui} icon="MessagesSquare" message="没有符合条件的会话。" />
      ) : (
        <View style={{ gap: 8 }}>
          {items.map((thread) => (
            <ThreadRow key={(thread.projectId ?? "") + thread.key} ui={ui} thread={thread} onOpen={() => onOpenThread(thread.key, thread.title, thread.projectId)} />
          ))}
        </View>
      )}
      {more !== null ? <LoadMore ui={ui} onPress={() => void load(filter, offset + 20, true)} /> : null}
    </View>
  );
}

function ThreadRow({ ui, thread, onOpen }: { ui: Ui; thread: ConsoleThreadSummary; onOpen: () => void }) {
  const mark = threadMark(thread);
  const tone = STAGE_TONE[thread.stage];
  return (
    <Press
      ui={ui}
      role="button"
      label={`打开会话 ${thread.title}`}
      onPress={onOpen}
      style={[ui.card, { padding: 12, gap: 6 }]}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
          <Dot ui={ui} tone={tone} />
          <Text numberOfLines={1} style={[ui.bodyStrong, { flex: 1 }]}>{thread.projectName ? thread.projectName + " · " : ""}{thread.title}</Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pill ui={ui} tone={tone} label={mark.label} />
          <Text style={ui.label}>{when(thread.lastAt)}</Text>
        </View>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text numberOfLines={1} style={[ui.hint, { flex: 1 }]}>
          {thread.latest ? `${thread.latest.actor.name || thread.latest.actor.id}: ${thread.latest.preview}` : thread.source}
        </Text>
        {thread.tickets.length > 0 ? <Pill ui={ui} tone="muted" label={`${thread.tickets.length} 工单`} /> : null}
      </View>
    </Press>
  );
}

function ThreadHeader({
  ui,
  detail,
  refreshing,
  actionBusy,
  onBack,
  onRefresh,
  onUnsubscribe,
}: {
  ui: Ui;
  detail: ConsoleThreadDetail;
  refreshing: boolean;
  actionBusy: string | null;
  onBack: () => void;
  onRefresh: () => void;
  onUnsubscribe: () => void;
}) {
  const mark = threadMark(detail);
  const tone = STAGE_TONE[detail.stage];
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
          <Text style={ui.label}>消息线程</Text>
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
          {detail.url ? (
            <Button
              ui={ui}
              size="sm"
              title="打开原会话"
              variant="secondary"
              icon="ArrowUpRight"
              onPress={() => openExternalUrl(detail.url)}
            />
          ) : null}
          {detail.stage !== "unsubscribed" ? (
            <ConfirmPress
              ui={ui}
              title="退订此会话"
              confirmTitle="确认退订？工单将不再收到此会话的消息"
              disabled={actionBusy !== null}
              onConfirm={onUnsubscribe}
            />
          ) : null}
        </View>
      </View>

      <Text selectable style={ui.compact ? ui.heading : ui.hero}>{detail.title}</Text>

      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <Pill ui={ui} tone={tone} icon={mark.icon} label={mark.label} />
        <Pill ui={ui} tone="muted" label={detail.source} />
        {detail.pending > 0 ? (
          <Pill ui={ui} tone="warning" icon="Clock" label={`待评估 ${detail.pending}`} />
        ) : null}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Text style={ui.label}>· 最近活动于</Text>
          <When ui={ui} at={detail.lastAt} />
        </View>
      </View>
    </View>
  );
}

/** Human messages carry their own voice; automated runs collapse into one quiet line with a count. */
function TimelineRunItem({
  ui,
  run,
  divided,
  busy,
  onRequeue,
}: {
  ui: Ui;
  run: { kind: "human" | "automated"; triggers: ConsoleTrigger[] };
  divided: boolean;
  busy?: boolean;
  onRequeue?: () => void;
}) {
  const trigger = run.kind === "human" ? run.triggers[0]! : run.triggers.at(-1)!;
  const d = trigger.disposition;
  const parts: string[] = [];
  if (d.filtered) parts.push(`来源过滤：${d.filtered}`);
  if (d.queued) parts.push("排队等待评估");
  if (d.evaluating) parts.push("评估中");
  if (d.delivered) parts.push("已由工单接手");
  if (d.fanout.length && !d.delivered) parts.push(`投递到 ${d.fanout.length} 个工单`);
  if (d.handbacks.length) parts.push(`被退回 ${d.handbacks.length} 次`);
  if (d.decision) {
    const dMark = decisionMark({ outcome: d.decision.outcome as ConsoleDecision["outcome"] });
    parts.push(`判决：${dMark.label}`);
  }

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
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap", flex: 1 }}>
          <Text style={ui.bodyStrong}>{trigger.actor.name || trigger.actor.id}</Text>
          {run.kind === "automated" ? (
            <Pill ui={ui} tone="muted" label={run.triggers.length > 1 ? `自动消息 × ${run.triggers.length}` : "自动消息"} />
          ) : null}
        </View>
        <When ui={ui} at={trigger.at} />
      </View>

      {trigger.text ? <ExpandableText ui={ui} text={trigger.text} collapsedLines={4} thresholdChars={200} /> : null}

      {run.kind === "human" && (parts.length > 0 || (trigger.actions.requeue && onRequeue)) ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          {parts.length > 0 ? <Text style={[ui.hint, { flex: 1 }]}>{parts.join(" · ")}</Text> : null}
          {trigger.actions.requeue && onRequeue ? (
            <Button ui={ui} size="sm" title="送回评估" icon="RefreshCw" variant="secondary" disabled={busy} onPress={onRequeue} />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function SubscribedTicketRow({
  ui,
  ticket,
  divided,
  onOpen,
}: {
  ui: Ui;
  ticket: ConsoleTicketRow;
  divided: boolean;
  onOpen: () => void;
}) {
  const tMark = ticketMark(ticket);
  return (
    <Press
      ui={ui}
      role="button"
      label={`打开工单 ${ticket.title}`}
      onPress={onOpen}
      style={{
        padding: 14,
        gap: 6,
        borderTopWidth: divided ? 1 : 0,
        borderTopColor: ui.c.border,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
          <Dot ui={ui} tone={tMark.tone} />
          <Text numberOfLines={1} style={[ui.bodyStrong, { flex: 1 }]}>{ticket.title}</Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pill ui={ui} tone={tMark.tone} icon={tMark.icon} label={tMark.label} />
          <When ui={ui} at={ticket.updatedAt} />
        </View>
      </View>
      {(ticket.note?.text || ticket.summary) ? (
        <Text numberOfLines={2} style={ticket.note?.error ? ui.error : ui.hint}>
          {ticket.note?.text || ticket.summary}
        </Text>
      ) : null}
    </Press>
  );
}

function DecisionItemRow({
  ui,
  decision,
  divided,
}: {
  ui: Ui;
  decision: ConsoleDecision;
  divided: boolean;
}) {
  const dMark = decisionMark(decision);
  const matchedRules = decision.rules.filter((rule) => rule.matched);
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
          <Pill ui={ui} tone={dMark.tone} icon={dMark.icon} label={dMark.label} />
          <Pill ui={ui} tone="muted" label={valueLabel("strength", decision.strength)} />
          {decision.ticketTitle ? <Text style={ui.label}>· {decision.ticketTitle}</Text> : null}
        </View>
        <When ui={ui} at={decision.at} />
      </View>

      {decision.reason ? <Text selectable style={ui.body}>{decision.reason}</Text> : null}
      {decision.preview ? <ExpandableText ui={ui} text={decision.preview} collapsedLines={2} thresholdChars={140} style="hint" /> : null}

      {matchedRules.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {matchedRules.map((rule) => (
            <Pill key={rule.id} ui={ui} tone="muted" label={rule.name} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function ThreadDetail({ ui, setId, threadKey, onBack, onOpenTicket, onOpenThread }: {
  ui: Ui;
  setId: string;
  threadKey: string;
  onBack: () => void;
  onOpenTicket: (id: string, title: string) => void;
  onOpenThread?: (key: string, title: string) => void;
}) {
  const thread = useRpc(consoleThreadRpc);
  const requeue = useRpc(consoleTriggerRequeueRpc);
  const unsubscribe = useRpc(consoleThreadUnsubscribeRpc);
  const action = useAction();
  const [data, setData] = useState<{ thread: ConsoleThreadDetail | null } | null>(null);
  /** Older pages fetched through the `before` cursor; polls only refresh the newest page, so history stays put. */
  const [older, setOlder] = useState<ConsoleTrigger[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [recordTab, setRecordTab] = useState<ThreadRecordTab>("timeline");
  const [pages, setPages] = useState<Record<ThreadRecordTab, number>>({
    timeline: 1,
    tickets: 1,
    decisions: 1,
  });

  useEffect(() => {
    setOlder([]);
    setCursor(null);
    setRecordTab("timeline");
    setPages({ timeline: 1, tickets: 1, decisions: 1 });
  }, [threadKey]);

  const load = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    try {
      setData(await thread({ setId, key: threadKey, limit: 50 }));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      if (manual) setRefreshing(false);
    }
  }, [thread, setId, threadKey]);

  const loadEarlier = useCallback(async () => {
    const nextCursor = cursor ?? data?.thread?.earlier;
    if (!nextCursor || loadingEarlier) return;
    setLoadingEarlier(true);
    try {
      const page = await thread({ setId, key: threadKey, limit: 50, before: nextCursor });
      if (page.thread) {
        const seen = new Set([...older, ...(data?.thread?.timeline ?? [])].map((item) => item.id));
        setOlder((prev) => [...page.thread!.timeline.filter((item) => !seen.has(item.id)), ...prev]);
        setCursor(page.thread.earlier);
      }
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoadingEarlier(false);
    }
  }, [thread, setId, threadKey, cursor, older, data, loadingEarlier]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => { void load(); }, 10000);
    return () => clearInterval(timer);
  }, [load]);

  if (!data) {
    return (
      <View style={{ gap: 16 }}>
        <BackBar ui={ui} onBack={onBack} title="消息线程" />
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

  const detail = data.thread;
  if (!detail) {
    return (
      <View style={{ gap: 14 }}>
        <BackBar ui={ui} onBack={onBack} title="消息线程" />
        <Notice ui={ui} icon="SearchX" title="未找到该会话" message="该会话可能已被移除，或不属于当前查看范围。">
          <Button ui={ui} size="sm" title="返回列表" icon="ArrowLeft" onPress={onBack} />
        </Notice>
      </View>
    );
  }

  const timelineIds = new Set(detail.timeline.map((item) => item.id));
  const timeline = [...older.filter((item) => !timelineIds.has(item.id)), ...detail.timeline];
  const runs = automatedRuns(timeline).reverse();
  const earlierCursor = cursor ?? detail.earlier;

  const totalByTab: Record<ThreadRecordTab, number> = {
    timeline: runs.length,
    tickets: detail.tickets.length,
    decisions: detail.decisions.length,
  };
  const currentTotal = totalByTab[recordTab];
  const currentTotalPages = Math.max(1, Math.ceil(currentTotal / RECORD_PAGE_SIZE));
  const currentPage = Math.min(Math.max(1, pages[recordTab]), currentTotalPages);
  const pageStart = (currentPage - 1) * RECORD_PAGE_SIZE;
  const setTabPage = (tab: ThreadRecordTab, nextPage: number) =>
    setPages((prev) => ({ ...prev, [tab]: nextPage }));

  const visibleRuns = runs.slice(pageStart, pageStart + RECORD_PAGE_SIZE);
  const visibleTickets = detail.tickets.slice(pageStart, pageStart + RECORD_PAGE_SIZE);
  const visibleDecisions = detail.decisions.slice(pageStart, pageStart + RECORD_PAGE_SIZE);

  const recordTabs: Array<{ id: ThreadRecordTab; label: string; count: number }> = [
    { id: "timeline", label: "时间线", count: runs.length },
    { id: "tickets", label: "订阅工单", count: detail.tickets.length },
    { id: "decisions", label: "判决记录", count: detail.decisions.length },
  ];

  const factEntries = Object.entries(detail.facts);
  const metaRows: { key: string; value: string; mono?: boolean }[] = [
    { key: "线程 Key", value: detail.key, mono: true },
    { key: "创建时间", value: fullTime(detail.createdAt) },
    ...(detail.context.length > 0 ? [{ key: "上下文关联", value: `${detail.context.length} 个工单` }] : []),
  ];

  return (
    <View style={{ gap: 20 }}>
      <ThreadHeader
        ui={ui}
        detail={detail}
        refreshing={refreshing}
        actionBusy={action.busy}
        onBack={onBack}
        onRefresh={() => void load(true)}
        onUnsubscribe={() => action.run("unsubscribe", async () => { await unsubscribe({ setId, key: threadKey }); await load(); })}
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
          {detail.pollError ? (
            <DetailCallout
              ui={ui}
              tone="danger"
              icon="CircleAlert"
              title="轮询失败"
              message={detail.pollError}
            />
          ) : null}

          {detail.evaluating ? (
            <DetailCallout
              ui={ui}
              tone="warning"
              icon="Activity"
              title="评估进行中"
              message={`${valueLabel("strength", detail.evaluating.strength)} · ${detail.evaluating.triggers} 条待评估触发 · 截止 ${when(detail.evaluating.deadline)}`}
            />
          ) : null}

          <View style={[ui.card, { overflow: "hidden" }]}>
            <RecordTabBar ui={ui} tabs={recordTabs} value={recordTab} onChange={setRecordTab} />

            {recordTab === "timeline" ? (
              runs.length === 0 ? (
                <View style={{ padding: 20 }}>
                  <Text style={[ui.hint, { textAlign: "center" }]}>此会话还没有消息。</Text>
                </View>
              ) : (
                <View>
                  {visibleRuns.map((run, index) => {
                    const head = run.kind === "human" ? run.triggers[0]! : run.triggers.at(-1)!;
                    return (
                      <TimelineRunItem
                        key={`${head.id}:${pageStart + index}`}
                        ui={ui}
                        run={run}
                        divided={index > 0}
                        busy={action.busy === `requeue:${head.id}`}
                        onRequeue={run.kind === "human" && head.actions.requeue ? () =>
                          action.run(`requeue:${head.id}`, async () => { await requeue({ setId, triggerId: head.id }); await load(); })
                        : undefined}
                      />
                    );
                  })}
                  {(runs.length > RECORD_PAGE_SIZE || earlierCursor) ? (
                    <View style={{ paddingHorizontal: 14, paddingBottom: 12, paddingTop: 4, borderTopWidth: 1, borderTopColor: ui.c.border, gap: 8 }}>
                      <PaginationBar
                        ui={ui}
                        page={currentPage}
                        total={runs.length}
                        onChange={(nextPage) => setTabPage("timeline", nextPage)}
                      />
                      {earlierCursor ? (
                        <View style={{ alignItems: "flex-end" }}>
                          <Button
                            ui={ui}
                            size="sm"
                            title="加载更早服务端历史"
                            icon="History"
                            variant="ghost"
                            busy={loadingEarlier}
                            disabled={loadingEarlier}
                            onPress={() => void loadEarlier()}
                          />
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              )
            ) : null}

            {recordTab === "tickets" ? (
              detail.tickets.length === 0 ? (
                <View style={{ padding: 20 }}>
                  <Text style={[ui.hint, { textAlign: "center" }]}>没有订阅此会话的工单。</Text>
                </View>
              ) : (
                <View>
                  {visibleTickets.map((ticket, index) => (
                    <SubscribedTicketRow
                      key={ticket.id}
                      ui={ui}
                      ticket={ticket}
                      divided={index > 0}
                      onOpen={() => onOpenTicket(ticket.id, ticket.title)}
                    />
                  ))}
                  {detail.tickets.length > RECORD_PAGE_SIZE ? (
                    <View style={{ paddingHorizontal: 14, paddingBottom: 12, paddingTop: 4, borderTopWidth: 1, borderTopColor: ui.c.border }}>
                      <PaginationBar
                        ui={ui}
                        page={currentPage}
                        total={detail.tickets.length}
                        onChange={(nextPage) => setTabPage("tickets", nextPage)}
                      />
                    </View>
                  ) : null}
                </View>
              )
            ) : null}

            {recordTab === "decisions" ? (
              detail.decisions.length === 0 ? (
                <View style={{ padding: 20 }}>
                  <Text style={[ui.hint, { textAlign: "center" }]}>此会话还没有判决。</Text>
                </View>
              ) : (
                <View>
                  {visibleDecisions.map((decision, index) => (
                    <DecisionItemRow
                      key={decision.id}
                      ui={ui}
                      decision={decision}
                      divided={index > 0}
                    />
                  ))}
                  {detail.decisions.length > RECORD_PAGE_SIZE ? (
                    <View style={{ paddingHorizontal: 14, paddingBottom: 12, paddingTop: 4, borderTopWidth: 1, borderTopColor: ui.c.border }}>
                      <PaginationBar
                        ui={ui}
                        page={currentPage}
                        total={detail.decisions.length}
                        onChange={(nextPage) => setTabPage("decisions", nextPage)}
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
            <Text accessibilityRole="header" style={ui.title}>线程属性</Text>
            <PropertyRows ui={ui} rows={metaRows} />
          </View>

          {factEntries.length > 0 ? (
            <View style={{ padding: 14, gap: 10, borderTopWidth: 1, borderTopColor: ui.c.border }}>
              <Text accessibilityRole="header" style={ui.title}>状态标签</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {factEntries.map(([key, fact]) => (
                  <Pill
                    key={key}
                    ui={ui}
                    tone={fact.problem ? "danger" : "muted"}
                    label={fact.label ? `${fact.label}: ${fact.value}` : fact.value}
                  />
                ))}
              </View>
            </View>
          ) : null}

          {detail.correlated.length > 0 ? (
            <View style={{ padding: 14, gap: 10, borderTopWidth: 1, borderTopColor: ui.c.border }}>
              <Text accessibilityRole="header" style={ui.title}>关联线程</Text>
              <View style={{ gap: 8 }}>
                {detail.correlated.map((other) =>
                  onOpenThread ? (
                    <Press
                      key={other.key}
                      ui={ui}
                      role="button"
                      label={`打开关联会话 ${other.title}`}
                      onPress={() => onOpenThread(other.key, other.title)}
                      style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}
                    >
                      <Text numberOfLines={1} style={[ui.body, { flex: 1, color: ui.c.accent }]}>{other.title}</Text>
                    </Press>
                  ) : (
                    <Text key={other.key} numberOfLines={1} style={ui.body}>{other.title}</Text>
                  ),
                )}
              </View>
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}
