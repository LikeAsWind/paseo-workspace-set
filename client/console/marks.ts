/** Pure mappers from console domain states to UI status indicators and zh labels.
 * Label mappings ported from the upstream client locales (vendor src/client/locales.ts, zh column). */
import type { ConsoleDecision, ConsoleSourceStatus, ConsoleThreadSummary, ConsoleTicketStage, ConsoleTrigger } from "../../shared/console";
import type { PillTone } from "../ui";

export interface Mark { label: string; tone: PillTone; icon: string }

const STAGE_LABELS: Record<string, string> = {
  delivery: "输入未送达",
  answer: "待回答",
  review: "待验收",
  blocked: "待处理受阻",
  failed: "待处理失败",
  queued: "排队中",
  working: "执行中",
  idle: "等待新触发",
  ended: "已结束",
};

const OUTCOME_LABELS: Record<string, string> = {
  completed: "已完成",
  merged: "PR 已合并",
  closed: "PR 已关闭（未合并）",
  dropped: "无需处理",
  stopped: "人工停止",
};

const DECISION_LABELS: Record<string, string> = {
  accept: "接单",
  reopen: "续做",
  stop: "停止",
  ignore: "忽略",
  unavailable: "未完成",
  wouldAccept: "忽略（可接单，仅观察）",
};

const THREAD_LABELS: Record<ConsoleThreadSummary["stage"], (pending: number) => string> = {
  error: () => "轮询失败",
  evaluating: () => "评估进行中",
  queued: (pending) => `排队 ${pending}`,
  subscribed: () => "已订阅",
  dormant: () => "工单已结束",
  unsubscribed: () => "未订阅",
};

const SOURCE_LABELS: Record<ConsoleSourceStatus["state"], string> = {
  off: "已关闭",
  error: "出错",
  paused: "待处理",
  starting: "启动中",
  ready: "运行中",
};

/** Ticket stage → pill mark; failed rows turn danger, every person stage is a warning. */
export function ticketMark(ticket: { stage: ConsoleTicketStage; ended?: { outcome: string } | null }): Mark {
  switch (ticket.stage.stage) {
    case "ended":
      return { label: OUTCOME_LABELS[ticket.ended?.outcome ?? ""] ?? STAGE_LABELS.ended, tone: "neutral", icon: "Square" };
    case "person": {
      const action = ticket.stage.action!;
      return {
        label: STAGE_LABELS[action],
        tone: action === "failed" ? "danger" : "warning",
        icon: action === "review" ? "Eye" : action === "failed" ? "CircleAlert" : action === "blocked" ? "Ban"
          : action === "delivery" ? "Inbox" : "CircleHelp",
      };
    }
    case "working":
      return ticket.stage.action === "queued"
        ? { label: STAGE_LABELS.queued, tone: "muted", icon: "Clock" }
        : { label: STAGE_LABELS.working, tone: "neutral", icon: "Play" };
    default:
      return { label: STAGE_LABELS.idle, tone: "muted", icon: "Clock" };
  }
}

export function threadMark(thread: Pick<ConsoleThreadSummary, "stage" | "pending">): { label: string; icon: string } {
  const icons: Record<ConsoleThreadSummary["stage"], string> = {
    error: "CircleAlert", evaluating: "Play", queued: "Clock", subscribed: "Inbox", dormant: "Clock", unsubscribed: "Hash",
  };
  return { label: THREAD_LABELS[thread.stage](thread.pending), icon: icons[thread.stage] };
}

export function decisionMark(decision: Pick<ConsoleDecision, "outcome">): Mark {
  const marks: Record<ConsoleDecision["outcome"], { tone: PillTone; icon: string }> = {
    accept: { tone: "success", icon: "Check" },
    reopen: { tone: "success", icon: "RefreshCw" },
    stop: { tone: "danger", icon: "Square" },
    ignore: { tone: "muted", icon: "X" },
    unavailable: { tone: "warning", icon: "CircleAlert" },
    wouldAccept: { tone: "warning", icon: "X" },
  };
  return { label: DECISION_LABELS[decision.outcome] ?? decision.outcome, ...marks[decision.outcome] };
}

export const sourceMark = (state: ConsoleSourceStatus["state"]): { label: string; tone: PillTone } => ({
  label: SOURCE_LABELS[state],
  tone: state === "error" ? "danger" : state === "paused" ? "warning" : state === "ready" ? "success" : "muted",
});

const STRENGTH_LABELS: Record<string, string> = { explicit: "明确授权", inferred: "推断候选" };

export const valueLabel = (group: "decision" | "strength" | "outcome", value: string): string =>
  group === "decision" ? DECISION_LABELS[value] ?? value
  : group === "strength" ? STRENGTH_LABELS[value] ?? value
  : OUTCOME_LABELS[value] ?? value;

const KIND_LABELS: Record<string, string> = {
  trigger: "消息", "policy-changed": "策略变更", reopen: "重新打开", resumed: "恢复", text: "补充说明", note: "备注",
};
export const inputLabel = (kind: string): string => KIND_LABELS[kind] ?? kind;

const REPORT_MARKS: Record<"progress" | "waiting" | "ready" | "blocked" | "failed" | "dropped", Mark> = {
  progress: { label: "进展中", tone: "neutral", icon: "Activity" },
  waiting: { label: "等待中", tone: "warning", icon: "Clock" },
  ready: { label: "已就绪", tone: "success", icon: "Check" },
  blocked: { label: "受阻", tone: "warning", icon: "Ban" },
  failed: { label: "失败", tone: "danger", icon: "CircleAlert" },
  dropped: { label: "已放弃", tone: "muted", icon: "Minus" },
};
export const reportMark = (state: keyof typeof REPORT_MARKS): Mark => REPORT_MARKS[state];

const ENDED_REASON_LABELS: Record<string, string> = {
  completed: "正常完成",
  retried: "触发重试",
  stopped: "人工停止",
  interrupted: "执行中断",
  failed: "执行失败",
  dropped: "已放弃",
  timeout: "执行超时",
};
export const endedReasonLabel = (reason?: string): string =>
  reason ? (ENDED_REASON_LABELS[reason] ?? reason) : "";

export function durationText(startAt?: string, endAt?: string): string | null {
  if (!startAt || !endAt) return null;
  const start = Date.parse(startAt);
  const end = Date.parse(endAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  const seconds = Math.round((end - start) / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remSec = seconds % 60;
  if (minutes < 60) return remSec > 0 ? `${minutes}m ${remSec}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remMin = minutes % 60;
  return remMin > 0 ? `${hours}h ${remMin}m` : `${hours}h`;
}

/** Relative time in zh, falling back to the raw timestamp when unparseable. */
export function when(at: string, now = Date.now()): string {
  const time = Date.parse(at);
  if (!Number.isFinite(time)) return at;
  const diff = time - now;
  const minutes = Math.round(diff / 60_000);
  if (Math.abs(minutes) < 1) return "刚刚";
  if (Math.abs(minutes) < 60) return minutes > 0 ? `${minutes} 分钟后` : `${-minutes} 分钟前`;
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return hours > 0 ? `${hours} 小时后` : `${-hours} 小时前`;
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 30) return days > 0 ? `${days} 天后` : `${-days} 天前`;
  return new Date(time).toLocaleDateString("zh-CN");
}

export const fullTime = (at: string): string => {
  const time = Date.parse(at);
  return Number.isFinite(time) ? new Date(time).toLocaleString("zh-CN") : at;
};

/** Groups a timeline into runs: consecutive automated triggers of one sender collapse into a single row. */
export interface TimelineRun {
  kind: "human" | "automated";
  triggers: ConsoleTrigger[];
}
export function automatedRuns(timeline: ConsoleTrigger[]): TimelineRun[] {
  const runs: TimelineRun[] = [];
  for (const trigger of timeline) {
    const last = runs.at(-1);
    if (!trigger.human && last?.kind === "automated" && last.triggers[0]?.actor.id === trigger.actor.id) last.triggers.push(trigger);
    else runs.push({ kind: trigger.human ? "human" : "automated", triggers: [trigger] });
  }
  return runs;
}
