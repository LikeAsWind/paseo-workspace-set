import { useSessionRpc as useRpc } from "../SessionScope";
/** Console overview: 24h flow & executor status, person queue, and actionable problem cards. */

import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import type { ConsoleOverview, ConsoleProblem, ConsoleTicketRow } from "../../shared/console";
import {
  consoleDecisionDismissRpc,
  consoleExecutorPauseRpc,
  consoleOverviewRpc,
  consoleTicketRetryRpc,
  consoleTriggerRequeueRpc,
} from "../../shared/rpc";
import { Button, Notice, Pill, Press, StatTile, errorMessage, useAction, type Ui } from "../ui";
import { ticketMark } from "./marks";
import { Section, When, toneColor, type Tone } from "./widgets";

interface OverviewProps {
  ui: Ui;
  setId: string;
  onOpenThread: (key: string, title: string, projectId?: string) => void;
  onOpenTicket: (id: string, title: string) => void;
  onOpenRouter: () => void;
  onSetUpdated: () => Promise<void>;
}

const PROBLEM_TONE = {
  "no-orchestrator": "warning",
  "no-allowed": "warning",
  "source-error": "danger",
  "executor-paused": "warning",
  "runtime-error": "danger",
  "eval-overdue": "warning",
  "eval-unavailable": "warning",
  outgoing: "warning",
} as const satisfies Record<ConsoleProblem["kind"], Tone>;

/** A queue row whose left edge carries the stage tone; the whole row opens the ticket. */
function PersonRow({ ui, row, onOpen, onRetry, retryBusy }: {
  ui: Ui;
  row: ConsoleTicketRow;
  onOpen: () => void;
  onRetry?: () => void;
  retryBusy?: boolean;
}) {
  const mark = ticketMark(row);
  return (
    <View style={[ui.card, { borderLeftWidth: 4, borderLeftColor: toneColor(ui, mark.tone), padding: 14, gap: 8 }]}>
      <Press ui={ui} role="button" label={`打开工单 ${row.title}`} onPress={onOpen} style={{ gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <Text numberOfLines={1} style={[ui.bodyStrong, { flex: 1 }]}>{row.title}</Text>
          <Pill ui={ui} tone={mark.tone} icon={mark.icon} label={mark.label} />
        </View>
        {row.note ? <Text style={row.note.error ? ui.error : ui.hint} numberOfLines={2}>{row.note.text}</Text> : null}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {row.summary ? <Text numberOfLines={1} style={[ui.hint, { flex: 1 }]}>{row.summary}</Text> : null}
          <When ui={ui} at={row.updatedAt} />
        </View>
      </Press>
      {row.actions.retry && onRetry ? (
        <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
          <Button ui={ui} size="sm" title="重试" icon="RefreshCw" variant="secondary" disabled={retryBusy} onPress={onRetry} />
        </View>
      ) : null}
    </View>
  );
}

/** One problem = one card = one clear next step. */
function ProblemRow({
  ui,
  problem,
  setId,
  onOpenThread,
  onOpenRouter,
  onPause,
  onRequeue,
  onDismiss,
  onRefresh,
  action,
}: {
  ui: Ui;
  problem: ConsoleProblem;
  setId: string;
  onOpenThread: (key: string, title: string, projectId?: string) => void;
  onOpenRouter: () => void;
  onPause: (input: { setId: string; paused: boolean }) => Promise<unknown>;
  onRequeue: (input: { setId: string; triggerId: string }) => Promise<unknown>;
  onDismiss: (input: { setId: string; decisionId: string }) => Promise<unknown>;
  onRefresh: () => Promise<void>;
  action: { run: (key: string, task: () => Promise<void>) => Promise<boolean>; busy: string | null };
}) {
  const tone = PROBLEM_TONE[problem.kind];
  const label = problem.kind === "no-orchestrator" ? "尚未绑定协调者"
    : problem.kind === "no-allowed" ? "没有能发起工作的账号"
    : problem.kind === "source-error" ? `来源出错：${problem.source.title}`
    : problem.kind === "executor-paused" ? "执行器已暂停"
    : problem.kind === "runtime-error" ? `运行组件出错：${problem.name}`
    : problem.kind === "eval-overdue" ? `评估超时：${problem.thread.title}`
    : problem.kind === "eval-unavailable" ? `评估无法完成：${problem.thread.title}`
    : `回复发送失败（已尝试 ${problem.outgoing.attempts} 次）`;
  const detail = problem.kind === "no-orchestrator" ? "请在协调会话卡片中设置主协调器，恢复任务评估和派发。"
    : problem.kind === "no-allowed" ? "在 GitHub 监听配置里填写允许发起工作的账号，或绑定协调者作为派发来源。"
    : problem.kind === "source-error" ? problem.source.detail
    : problem.kind === "runtime-error" ? problem.detail
    : problem.kind === "eval-unavailable" ? problem.reason
    : problem.kind === "outgoing" ? problem.outgoing.error
    : undefined;
  const run = (key: string, task: () => Promise<void>) => action.run(key, task);

  return (
    <View style={[ui.card, { borderLeftWidth: 4, borderLeftColor: toneColor(ui, tone), padding: 14, gap: 8 }]}>
      <Text style={[ui.bodyStrong, { color: toneColor(ui, tone) }]}>{problem.projectName ? problem.projectName + " · " : ""}{label}</Text>
      {detail ? <Text style={ui.hint}>{detail}</Text> : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {problem.kind === "no-orchestrator" ? (
          <Button ui={ui} size="sm" title="打开路由台" onPress={onOpenRouter} />
        ) : null}
        {problem.kind === "executor-paused" ? (
          <Button
            ui={ui}
            size="sm"
            title="恢复执行"
            variant="primary"
            icon="Play"
            busy={action.busy === "resume"}
            disabled={action.busy !== null}
            onPress={() => run("resume", async () => { await onPause({ setId, paused: false }); await onRefresh(); })}
          />
        ) : null}
        {problem.kind === "eval-overdue" ? (
          <Button ui={ui} size="sm" title="打开会话" icon="MessagesSquare" onPress={() => onOpenThread(problem.thread.key, problem.thread.title, problem.projectId)} />
        ) : null}
        {problem.kind === "eval-unavailable" ? (
          <>
            <Button
              ui={ui}
              size="sm"
              title="重新评估"
              variant="primary"
              icon="RefreshCw"
              busy={action.busy === "requeue"}
              disabled={action.busy !== null}
              onPress={() => run("requeue", async () => {
                await onRequeue({ setId, triggerId: problem.triggerId });
                await onDismiss({ setId, decisionId: problem.decisionId });
                await onRefresh();
              })}
            />
            <Button
              ui={ui}
              size="sm"
              title="忽略此问题"
              busy={action.busy === "dismiss"}
              disabled={action.busy !== null}
              onPress={() => run("dismiss", async () => { await onDismiss({ setId, decisionId: problem.decisionId }); await onRefresh(); })}
            />
          </>
        ) : null}
      </View>
    </View>
  );
}

export function Overview({ ui, setId, onOpenThread, onOpenTicket, onOpenRouter, onSetUpdated }: OverviewProps) {
  const overview = useRpc(consoleOverviewRpc);
  const pause = useRpc(consoleExecutorPauseRpc);
  const retryTrigger = useRpc(consoleTriggerRequeueRpc);
  const dismissDecision = useRpc(consoleDecisionDismissRpc);
  const retryTicket = useRpc(consoleTicketRetryRpc);
  const action = useAction();
  const [data, setData] = useState<ConsoleOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setData(await overview({ setId }));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [overview, setId]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  if (error) return <Notice ui={ui} icon="CircleAlert" message={error} danger />;
  if (!data) return <Notice ui={ui} icon="spinner" message="正在加载概览…" />;

  const isPaused = data.problems.some(p => p.kind === "executor-paused" && !p.projectId);

  return (
    <View style={{ gap: 22 }}>
      {data.sessionPaused ? <Notice ui={ui} icon="Pause" message="整个会话已暂停，请在主协调器视图恢复会话调度。" /> : null}
      <Section
        ui={ui}
        title="24 小时流量与执行器"
        right={
          <Button
            ui={ui}
            size="sm"
            title={isPaused ? "恢复调度" : "暂停调度"}
            icon={isPaused ? "Play" : "Pause"}
            variant={isPaused ? "primary" : "secondary"}
            busy={action.busy === "toggle-pause"}
            disabled={action.busy !== null}
            onPress={() =>
              action.run("toggle-pause", async () => {
                await pause({ setId, paused: !isPaused });
                await onSetUpdated();
                await refresh();
              })
            }
          />
        }
      >
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
          <StatTile ui={ui} label="收到事件" value={data.flow.received} hint={`过滤 ${data.flow.filtered}`} icon="Inbox" />
          <StatTile ui={ui} label="评估中" value={data.flow.evaluating} hint={`已判决 ${data.flow.judged}`} icon="Activity" />
          <StatTile ui={ui} label="已接单" value={data.flow.accepted} hint={`丢弃 ${data.flow.dropped}`} icon="CheckCircle" tone="success" />
          <StatTile
            ui={ui}
            label="执行器并发"
            value={`${data.executor.running}/${data.executor.maxWorkers}`}
            hint={isPaused ? "已暂停" : data.executor.queued > 0 ? `排队 ${data.executor.queued}` : `空闲槽位 ${data.executor.idle}`}
            icon="Cpu"
            tone={isPaused ? "warning" : "neutral"}
          />
        </View>
        <Text style={ui.hint}>当前策略版本：{data.policyVersion.slice(0, 12)}…</Text>
      </Section>

      <Section ui={ui} title="待我处理" count={data.person.length}>
        {data.person.length === 0 ? (
          <Notice ui={ui} icon="CheckCircle" message="没有等待人工处理的工单。" />
        ) : (
          <View style={{ gap: 10 }}>
            {data.person.map((row) => (
              <PersonRow
                key={row.id}
                ui={ui}
                row={row}
                onOpen={() => onOpenTicket(row.id, row.title)}
                retryBusy={action.busy === `retry:${row.id}`}
                onRetry={row.actions.retry ? () =>
                  action.run(`retry:${row.id}`, async () => { await retryTicket({ setId, ticketId: row.id }); await refresh(); })
                : undefined}
              />
            ))}
          </View>
        )}
      </Section>

      <Section ui={ui} title="系统问题" count={data.problems.length}>
        {data.problems.length === 0 ? (
          <Notice ui={ui} icon="ShieldCheck" message="系统运行正常，无异常问题。" />
        ) : (
          <View style={{ gap: 10 }}>
            {data.problems.map((problem, index) => (
              <ProblemRow
                key={`${problem.kind}:${index}`}
                ui={ui}
                problem={problem}
                setId={setId}
                onOpenThread={onOpenThread}
                onOpenRouter={onOpenRouter}
                onPause={async input => { await pause({ ...input, projectId: problem.projectId }); await onSetUpdated(); }}
                onRequeue={input => retryTrigger({ ...input, projectId: problem.projectId })}
                onDismiss={input => dismissDecision({ ...input, projectId: problem.projectId })}
                onRefresh={refresh}
                action={action}
              />
            ))}
          </View>
        )}
      </Section>
    </View>
  );
}
