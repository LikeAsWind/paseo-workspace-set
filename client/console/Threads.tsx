import { useSessionRpc as useRpc } from "../SessionScope";
/** Console threads: card-based filtered list and timeline detail with incremental "load earlier" pagination. */

import { useCallback, useEffect, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import type { ConsoleThreadDetail, ConsoleThreadSummary, ConsoleTrigger } from "../../shared/console";
import { consoleThreadRpc, consoleThreadUnsubscribeRpc, consoleThreadsRpc, consoleTriggerRequeueRpc } from "../../shared/rpc";
import { Button, Notice, Pill, Press, errorMessage, useAction, type Ui } from "../ui";
import { threadMark, when } from "./marks";
import { BackBar, ConfirmPress, Dot, FilterChips, LoadMore, Section, When, toneColor } from "./widgets";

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

export function Threads({ ui, setId, onOpenThread }: { ui: Ui; setId: string; onOpenThread: (key: string, title: string) => void }) {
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
            <ThreadRow key={thread.key} ui={ui} thread={thread} onOpen={() => onOpenThread(thread.key, thread.title)} />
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
          <Text numberOfLines={1} style={[ui.bodyStrong, { flex: 1 }]}>{thread.title}</Text>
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

/** Human messages carry their own voice; automated runs collapse into one quiet line with a count. */
function TimelineRunRow({ ui, run }: { ui: Ui; run: { kind: "human" | "automated"; triggers: ConsoleTrigger[] } }) {
  const trigger = run.kind === "human" ? run.triggers[0]! : run.triggers.at(-1)!;
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={ui.bodyStrong}>{trigger.actor.name || trigger.actor.id}</Text>
        <When ui={ui} at={trigger.at} />
        {run.kind === "automated" && run.triggers.length > 1 ? (
          <Pill ui={ui} tone="muted" label={`自动消息 × ${run.triggers.length}`} />
        ) : null}
      </View>
      <Text style={ui.body}>{trigger.text}</Text>
    </View>
  );
}

function TriggerMeta({ ui, trigger, onRequeue, busy }: {
  ui: Ui;
  trigger: ConsoleTrigger;
  onRequeue?: () => void;
  busy?: boolean;
}) {
  const d = trigger.disposition;
  const parts: string[] = [];
  if (d.filtered) parts.push(`来源过滤：${d.filtered}`);
  if (d.queued) parts.push("排队等待评估");
  if (d.evaluating) parts.push("评估中");
  if (d.delivered) parts.push("已由工单接手");
  if (d.fanout.length && !d.delivered) parts.push(`投递到 ${d.fanout.length} 个工单`);
  if (d.handbacks.length) parts.push(`被退回 ${d.handbacks.length} 次`);
  if (d.decision) parts.push(`判决：${d.decision.outcome === "wouldAccept" ? "忽略（可接单，仅观察）" : d.decision.outcome}`);
  if (!parts.length && !trigger.actions.requeue) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
      {parts.length ? <Text style={[ui.hint, { flex: 1 }]}>{parts.join(" · ")}</Text> : null}
      {trigger.actions.requeue && onRequeue ? (
        <Button ui={ui} size="sm" title="送回评估" icon="RefreshCw" variant="secondary" disabled={busy} onPress={onRequeue} />
      ) : null}
    </View>
  );
}

export function ThreadDetail({ ui, setId, threadKey, onBack, onOpenTicket }: {
  ui: Ui;
  setId: string;
  threadKey: string;
  onBack: () => void;
  onOpenTicket: (id: string, title: string) => void;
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

  const load = useCallback(async () => {
    try {
      setData(await thread({ setId, key: threadKey, limit: 50 }));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [thread, setId, threadKey]);

  const loadEarlier = useCallback(async () => {
    if (!cursor) return;
    try {
      const page = await thread({ setId, key: threadKey, limit: 50, before: cursor });
      if (page.thread) {
        const seen = new Set([...older, ...(data?.thread?.timeline ?? [])].map((item) => item.id));
        setOlder((prev) => [...prev, ...page.thread!.timeline.filter((item) => !seen.has(item.id))]);
        setCursor(page.thread.earlier);
      }
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [thread, setId, threadKey, cursor, older, data]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => { void load(); }, 10000);
    return () => clearInterval(timer);
  }, [load]);

  const detail = data?.thread;
  if (!detail) {
    return (
      <View style={{ gap: 12 }}>
        <BackBar ui={ui} onBack={onBack} title="会话详情" />
        {error ? <Notice ui={ui} icon="CircleAlert" message={error} danger /> : <Notice ui={ui} icon="spinner" message="正在加载会话…" />}
      </View>
    );
  }

  const mark = threadMark(detail);
  const timeline = [...older, ...detail.timeline];
  const runs: { kind: "human" | "automated"; triggers: ConsoleTrigger[] }[] = [];
  for (const trigger of timeline) {
    const last = runs.at(-1);
    if (!trigger.human && last?.kind === "automated" && last.triggers[0]?.actor.id === trigger.actor.id) last.triggers.push(trigger);
    else runs.push({ kind: trigger.human ? "human" : "automated", triggers: [trigger] });
  }
  const earlierCursor = cursor ?? detail.earlier;

  return (
    <ScrollView contentContainerStyle={{ gap: 18 }}>
      <BackBar ui={ui} onBack={onBack} title={detail.title} />
      <View style={[ui.card, { padding: 14, gap: 8 }]}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Pill ui={ui} tone={STAGE_TONE[detail.stage]} label={mark.label} />
          <Pill ui={ui} tone="muted" label={detail.source} />
          {detail.evaluating ? <Text style={ui.label}>评估中，截止 {when(detail.evaluating.deadline)}</Text> : null}
        </View>
        {detail.url ? <Text numberOfLines={1} style={[ui.hint, { color: ui.c.accent }]}>{detail.url}</Text> : null}
        {detail.pollError ? <Text style={ui.error}>{detail.pollError}</Text> : null}
      </View>

      <Section ui={ui} title="订阅的工单" count={detail.tickets.length}>
        {detail.tickets.length === 0 ? <Text style={ui.hint}>没有订阅此会话的工单。</Text> : (
          <View style={{ gap: 8 }}>
            {detail.tickets.map((ticket) => (
              <Press key={ticket.id} ui={ui} role="button" label={`打开工单 ${ticket.title}`}
                onPress={() => onOpenTicket(ticket.id, ticket.title)}
                style={[ui.card, { flexDirection: "row", alignItems: "center", gap: 8, padding: 12 }]}>
                <Text numberOfLines={1} style={[ui.bodyStrong, { flex: 1 }]}>{ticket.title}</Text>
                <Pill
                  ui={ui}
                  tone={ticket.stage.stage === "ended" ? "muted" : ticket.stage.stage === "person" ? "warning" : "neutral"}
                  label={ticket.stage.stage === "ended" ? "已结束" : ticket.stage.action === "queued" ? "排队中" : ticket.stage.stage === "person" ? "待人工" : "执行中"}
                />
              </Press>
            ))}
          </View>
        )}
      </Section>

      <Section ui={ui} title="判决记录" count={detail.decisions.length}>
        {detail.decisions.length === 0 ? <Text style={ui.hint}>此会话还没有判决。</Text> : (
          <View style={{ gap: 8 }}>
            {detail.decisions.map((decision) => (
              <View key={decision.id} style={[ui.inset, { padding: 10, gap: 4 }]}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Text style={[ui.label, { color: toneColor(ui,
                    decision.outcome === "accept" || decision.outcome === "reopen" ? "success"
                    : decision.outcome === "stop" ? "danger"
                    : decision.outcome === "unavailable" || decision.outcome === "wouldAccept" ? "warning" : "muted") }]}>
                    {decision.outcome === "wouldAccept" ? "忽略（可接单，仅观察）" : decision.outcome}
                  </Text>
                  <Text style={ui.label}>{when(decision.at)}</Text>
                </View>
                {decision.preview ? <Text numberOfLines={2} style={ui.hint}>{decision.preview}</Text> : null}
              </View>
            ))}
          </View>
        )}
      </Section>

      <Section ui={ui} title="时间线" count={timeline.length}>
        {timeline.length === 0 ? <Text style={ui.hint}>此会话还没有消息。</Text> : (
          <View style={{ gap: 10 }}>
            {runs.map((run, index) => {
              const head = run.kind === "human" ? run.triggers[0]! : run.triggers.at(-1)!;
              return (
                <View key={`${head.id}:${index}`} style={[ui.card, { padding: 12, gap: 8 }]}>
                  <TimelineRunRow ui={ui} run={run} />
                  {run.kind === "human" ? (
                    <TriggerMeta ui={ui} trigger={head} busy={action.busy === `requeue:${head.id}`}
                      onRequeue={head.actions.requeue ? () =>
                        action.run(`requeue:${head.id}`, async () => { await requeue({ setId, triggerId: head.id }); await load(); })
                      : undefined} />
                  ) : null}
                </View>
              );
            })}
          </View>
        )}
        {earlierCursor ? <LoadMore ui={ui} onPress={() => void loadEarlier()} /> : null}
      </Section>

      <Section ui={ui} title="危险操作">
        <ConfirmPress ui={ui} title="退订此会话" confirmTitle="确认退订？工单将不再收到此会话的消息"
          onConfirm={() => action.run("unsubscribe", async () => { await unsubscribe({ setId, key: threadKey }); await load(); })} />
      </Section>
    </ScrollView>
  );
}
