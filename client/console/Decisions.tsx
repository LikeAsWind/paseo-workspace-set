import { useSessionRpc as useRpc } from "../SessionScope";
/** Console decisions (with kinds + 24h window filters) and sources (with inline GitHub config & executor pause). */

import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import type { ConsoleDecision, ConsoleSettings, ConsoleSourceStatus } from "../../shared/console";
import {
  consoleDecisionDismissRpc,
  consoleDecisionsRpc,
  consoleExecutorPauseRpc,
  consoleSourcesRpc,
} from "../../shared/rpc";
import type { WorkspaceSet } from "../../shared/schema";
import { GithubSettingsPanel } from "../GithubSettingsPanel";
import { Button, Notice, Pill, Switch, errorMessage, useAction, type Ui } from "../ui";
import { Management, SettingsEditor, SourceActions } from "./Management";
import { decisionMark, sourceMark } from "./marks";
import { ConfirmPress, LoadMore, Section, When, toneColor } from "./widgets";

type KindFilter = "work" | "stop" | "ignore" | "unavailable";
const KINDS: [KindFilter, string][] = [
  ["work", "接单"],
  ["stop", "停止"],
  ["ignore", "忽略"],
  ["unavailable", "未完成"],
];

const OUTCOME_TONE: Record<ConsoleDecision["outcome"], "success" | "danger" | "warning" | "muted"> = {
  accept: "success", reopen: "success", stop: "danger", unavailable: "warning", wouldAccept: "warning", ignore: "muted",
};

export function Decisions({ ui, setId, onOpenThread }: { ui: Ui; setId: string; onOpenThread: (key: string, title: string) => void }) {
  const decisions = useRpc(consoleDecisionsRpc);
  const dismiss = useRpc(consoleDecisionDismissRpc);
  const action = useAction();
  const [kinds, setKinds] = useState<KindFilter[]>([]);
  const [window24h, setWindow24h] = useState(false);
  const [items, setItems] = useState<ConsoleDecision[]>([]);
  const [offset, setOffset] = useState(0);
  const [more, setMore] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (nextKinds: KindFilter[], nextWindow24h: boolean, nextOffset: number, append: boolean) => {
    try {
      const page = await decisions({ setId, kinds: nextKinds, window24h: nextWindow24h, offset: nextOffset, limit: 30 });
      setItems((prev) => (append ? [...prev, ...page.items] : page.items));
      setMore(page.next_offset);
      setOffset(nextOffset);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [decisions, setId]);

  useEffect(() => {
    void load(kinds, window24h, 0, false);
    const timer = setInterval(() => { void load(kinds, window24h, 0, false); }, 15000);
    return () => clearInterval(timer);
  }, [load, kinds, window24h]);

  if (error) return <Notice ui={ui} icon="CircleAlert" message={error} danger />;

  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <View accessibilityRole="radiogroup" accessibilityLabel="判决过滤" style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {KINDS.map(([value, label]) => {
            const active = kinds.includes(value);
            return (
              <Button
                key={value}
                ui={ui}
                size="sm"
                title={active ? `${label} ✓` : label}
                variant={active ? "primary" : "secondary"}
                onPress={() => setKinds((prev) => prev.includes(value) ? prev.filter((item) => item !== value) : [...prev, value])}
              />
            );
          })}
        </View>
        <Switch
          ui={ui}
          value={window24h}
          accessibilityLabel="仅看近 24 小时"
          label="仅看近 24 小时"
          onChange={setWindow24h}
        />
      </View>

      {items.length === 0 ? (
        <Notice ui={ui} icon="Scale" message="没有符合条件的判决。" />
      ) : (
        <View style={{ gap: 8 }}>
          {items.map((decision) => (
            <DecisionRow
              key={decision.id}
              ui={ui}
              decision={decision}
              onOpenThread={onOpenThread}
              onDismiss={() =>
                action.run(`dismiss:${decision.id}`, async () => {
                  await dismiss({ setId, decisionId: decision.id });
                  await load(kinds, window24h, 0, false);
                })
              }
            />
          ))}
        </View>
      )}
      {more !== null ? <LoadMore ui={ui} onPress={() => void load(kinds, window24h, offset + 30, true)} /> : null}
    </View>
  );
}

function DecisionRow({ ui, decision, onOpenThread, onDismiss }: {
  ui: Ui;
  decision: ConsoleDecision;
  onOpenThread: (key: string, title: string) => void;
  onDismiss: () => void;
}) {
  const mark = decisionMark(decision);
  const matchedRules = decision.rules.filter((rule) => rule.matched);
  return (
    <View style={[ui.card, { padding: 12, gap: 6 }]}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
          <Pill ui={ui} tone={OUTCOME_TONE[decision.outcome]} icon={mark.icon} label={mark.label} />
          {decision.threadTitle ? <Text numberOfLines={1} style={[ui.bodyStrong, { flex: 1 }]}>{decision.threadTitle}</Text> : null}
        </View>
        <When ui={ui} at={decision.at} />
      </View>
      {decision.ticketId ? <Text numberOfLines={1} style={ui.label}>关联工单：{decision.ticketTitle || decision.ticketId}</Text> : null}
      {decision.preview ? <Text numberOfLines={2} style={ui.hint}>{decision.preview}</Text> : null}
      {decision.reason ? <Text style={ui.hint}>{decision.reason}</Text> : null}
      {matchedRules.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {matchedRules.map((rule) => (
            <Pill key={rule.id} ui={ui} tone="muted" label={rule.name} />
          ))}
        </View>
      ) : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 2 }}>
        <Button ui={ui} size="sm" title="打开会话" icon="MessagesSquare" variant="ghost" onPress={() => onOpenThread(decision.thread, decision.threadTitle || decision.thread)} />
        {decision.kind === "unavailable" && !decision.ticketId ? (
          <ConfirmPress ui={ui} title="忽略此问题" confirmTitle="确认忽略？不再提示" onConfirm={onDismiss} />
        ) : null}
      </View>
    </View>
  );
}

export function Sources({
  ui,
  setId,
  activeSet,
  onSetUpdated,
}: {
  ui: Ui;
  setId: string;
  activeSet?: WorkspaceSet;
  onSetUpdated?: () => Promise<void>;
}) {
  const sources = useRpc(consoleSourcesRpc);
  const pause = useRpc(consoleExecutorPauseRpc);
  const action = useAction();
  const [items, setItems] = useState<ConsoleSourceStatus[]>([]);
  const [settings, setSettings] = useState<ConsoleSettings | null>(null);
  const [showGithubConfig, setShowGithubConfig] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const page = await sources({ setId });
      setItems(page.items);
      setSettings(page.settings);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [sources, setId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => { void load(); }, 15000);
    return () => clearInterval(timer);
  }, [load]);

  if (!settings) return <Notice ui={ui} icon={error ? "CircleAlert" : "spinner"} message={error || "正在加载来源…"} danger={!!error} />;

  return (
    <View style={{ gap: 20 }}>
      {error ? <Notice ui={ui} icon="CircleAlert" message={error} danger /> : null}
      <Section
        ui={ui}
        title="事件来源"
        count={items.length}
        right={
          activeSet ? (
            <Button
              ui={ui}
              size="sm"
              title={showGithubConfig ? "收起 GitHub 配置" : "配置 GitHub 监听"}
              icon={showGithubConfig ? "ChevronUp" : "Settings"}
              variant={showGithubConfig ? "secondary" : "primary"}
              onPress={() => setShowGithubConfig((v) => !v)}
            />
          ) : null
        }
      >
        {items.length === 0 ? (
          <Notice ui={ui} icon="GitBranch" message="尚未配置外部事件来源，可点击右上角配置 GitHub 仓库监听。" />
        ) : (
          <View style={{ gap: 10 }}>
            {items.map((source) => <View key={source.id} style={{ gap: 8 }}><SourceRow ui={ui} source={source} />{source.enabled && source.repository && source.login ? <SourceActions ui={ui} setId={setId} sourceId={source.id} /> : null}</View>)}
          </View>
        )}
      </Section>

      {showGithubConfig && activeSet ? (
        <View style={[ui.inset, { padding: 14 }]}>
          <GithubSettingsPanel
            set={activeSet}
            ui={ui}
            onSaved={async () => {
              await load();
              await onSetUpdated?.();
            }}
          />
        </View>
      ) : null}

      <Section
        ui={ui}
        title="执行器与策略配置"
        right={
          <Button
            ui={ui}
            size="sm"
            title={settings.paused ? "恢复执行器" : "暂停执行器"}
            icon={settings.paused ? "Play" : "Pause"}
            variant={settings.paused ? "primary" : "secondary"}
            busy={action.busy === "pause"}
            disabled={action.busy !== null}
            onPress={() =>
              action.run("pause", async () => {
                await pause({ setId, paused: !settings.paused });
                await load();
              })
            }
          />
        }
      >
        <SettingsEditor key={setId} ui={ui} setId={setId} initial={settings} onSaved={async () => { await load(); await onSetUpdated?.(); }} />
      </Section>
      <Management key={setId} ui={ui} setId={setId} />
    </View>
  );
}

function SourceRow({ ui, source }: { ui: Ui; source: ConsoleSourceStatus }) {
  const mark = sourceMark(source.state);
  return (
    <View style={[ui.card, { padding: 14, gap: 6 }]}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Pill ui={ui} tone={mark.tone} label={mark.label} />
          <Text style={ui.bodyStrong}>{source.title}</Text>
          {source.login ? <Text style={ui.hint}>@{source.login}</Text> : null}
        </View>
        <Text style={ui.label}>
          24h 收到 {source.stats.received} · 过滤 {source.stats.filtered}
        </Text>
      </View>
      {source.health.some((item) => item.detail) ? (
        <Text style={source.state === "error" ? ui.error : ui.hint}>{source.health.find((item) => item.detail)?.detail}</Text>
      ) : null}
      {source.stats.lastAt ? (
        <Text style={ui.hint}>最近事件：{source.stats.lastAt.slice(0, 19).replace("T", " ")}</Text>
      ) : null}
      {source.filtered.length ? (
        <View style={[ui.inset, { padding: 10, gap: 4 }]}>
          <Text style={ui.label}>最近被过滤</Text>
          {source.filtered.map((item) => (
            <Text key={item.id} style={ui.hint} numberOfLines={2}>
              {item.reason ? `（${item.reason}）` : ""}{item.preview}
            </Text>
          ))}
        </View>
      ) : null}
      {source.dropped.length ? (
        <Text style={ui.error}>有 {source.dropped.length} 条回复被丢弃，见工单详情。</Text>
      ) : null}
    </View>
  );
}
