import { useCallback, useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import type { ConsoleSourceStatus } from "../../shared/console";
import { consolePolicySyncRpc, consoleSourceLabelsRpc, consoleSourcesRpc } from "../../shared/rpc";
import type { WorkspaceMember, WorkspaceSet } from "../../shared/schema";
import { ContextHelp } from "../ContextHelp";
import { GithubRepositoryForm } from "../GithubRepositoryForm";
import { useSessionRpc as useRpc } from "../SessionScope";
import { Button, Glyph, Notice, Pill, SectionHeader, StatTile, errorMessage, useAction, type Ui } from "../ui";
import { sourceMark } from "./marks";
import { When } from "./widgets";

export function Listening({ ui, set, onSetUpdated }: { ui: Ui; set: WorkspaceSet; onSetUpdated(): Promise<void> }) {
  const sources = useRpc(consoleSourcesRpc);
  const action = useAction();
  const [items, setItems] = useState<ConsoleSourceStatus[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestVersion = useRef(0);
  const setId = set.id;

  const load = useCallback(async () => {
    const version = ++requestVersion.current;
    try {
      const page = await sources({ setId });
      if (version !== requestVersion.current) return;
      setItems(page.items);
      setError(null);
    } catch (cause) {
      if (version === requestVersion.current) setError(errorMessage(cause));
    }
  }, [sources, setId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => { void load(); }, 15000);
    return () => { clearInterval(timer); ++requestVersion.current; };
  }, [load]);

  const repositories = items?.filter(source => source.workspaceId) ?? [];
  const internal = items?.filter(source => !source.workspaceId) ?? [];
  const ready = repositories.filter(source => source.state === "ready").length;
  const errors = repositories.filter(source => source.state === "error").length;
  const received = repositories.reduce((sum, source) => sum + source.stats.received, 0);

  return (
    <View style={{ gap: 20 }}>
      <SectionHeader ui={ui} title="事件监听" right={<>
        <Button ui={ui} size="sm" title="刷新状态" icon="RefreshCw" busy={action.busy === "refresh"}
          onPress={() => action.run("refresh", load)} />
        <ContextHelp ui={ui} title="事件监听说明"
          body={"查看当前范围内各仓库的监听状态、接收和过滤数量。事件接收后，还要经过接单策略才可能生成工单。\n\n刷新状态会重新读取状态和统计。"} />
      </>} />
      {error ? <Notice ui={ui} icon="CircleAlert" message={error} danger /> : null}
      {items ? <>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
          <StatTile ui={ui} label="监听中的仓库" value={ready} icon="Radio" tone={ready ? "success" : "neutral"} />
          <StatTile ui={ui} label="监听异常" value={errors} icon="CircleAlert" tone={errors ? "danger" : "neutral"} />
          <StatTile ui={ui} label="近 24 小时 GitHub 事件" value={received} icon="Activity" />
        </View>
        <View style={{ gap: 10 }}>
          <SectionHeader ui={ui} title="GitHub 仓库" count={repositories.length} />
          {repositories.length ? repositories.map(source => (
            <SourceCard key={source.id} ui={ui} setId={setId} source={source}
              member={set.members.find(member => member.workspaceId === source.workspaceId)}
              onSaved={async () => { await Promise.all([load(), onSetUpdated()]); }} />
          )) : <Notice ui={ui} icon="GitBranch" message="当前查看范围内暂无项目仓库。" />}
        </View>
        {internal.length ? <View style={{ gap: 10 }}>
          <SectionHeader ui={ui} title="内部来源" right={
            <ContextHelp ui={ui} title="内部来源说明"
              body="工作区派发记录从协同工作台或协调器发起的内部任务，独立于 GitHub 仓库监听。" />
          } />
          {internal.map(source => <SourceCard key={source.id} ui={ui} setId={setId} source={source} />)}
        </View> : null}
      </> : !error ? <Notice ui={ui} icon="spinner" message="正在读取监听状态…" /> : null}
    </View>
  );
}

function SourceCard({ ui, setId, source, member, onSaved }: {
  ui: Ui;
  setId: string;
  source: ConsoleSourceStatus;
  member?: WorkspaceMember;
  onSaved?: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<boolean | null>(null);
  const [details, setDetails] = useState(false);
  const mark = sourceMark(source.state);
  const canOperate = source.enabled && !!source.repository && !!source.login;
  const canInspect = canOperate || source.filtered.length > 0 || source.dropped.length > 0;
  const health = source.health.find(item => item.detail)?.detail;
  const heading = member?.alias ?? source.title;
  const secondary = member ? [source.repository || "未配置仓库", source.login && `@${source.login}`].filter(Boolean).join(" · ") : null;

  return (
    <View style={[ui.card, { padding: 16, gap: 12 }]}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, flex: 1, minWidth: 156 }}>
          <View style={{ padding: 8, borderRadius: 8, backgroundColor: ui.c.surface2 }}>
            <Glyph name={member ? "GitBranch" : "Send"} size={16} color={ui.c.accent} />
          </View>
          <View style={{ gap: 3, flex: 1 }}>
            <Text accessibilityRole="header" style={ui.title}>{heading}</Text>
            {secondary ? <Text style={ui.hint} selectable>{secondary}</Text> : null}
          </View>
        </View>
        <Pill ui={ui} tone={mark.tone} label={mark.label} />
      </View>

      {health ? <Text style={source.state === "error" ? ui.error : ui.hint}>{health}</Text> : null}

      <View style={{ flexDirection: ui.compact ? "column" : "row", flexWrap: "wrap", alignItems: ui.compact ? "flex-start" : "center", justifyContent: "space-between", gap: 10, borderTopWidth: 1, borderTopColor: ui.c.border, paddingTop: 10 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <Text style={ui.label}>近 24 小时</Text>
          <Text style={ui.body}>接收 {source.stats.received} · 过滤 {source.stats.filtered}</Text>
          {source.stats.lastAt ? <When ui={ui} at={source.stats.lastAt} /> : null}
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {canInspect ? <Button ui={ui} size="sm" title={details ? "收起详情" : "监听详情"}
            icon={details ? "ChevronUp" : "ChevronDown"} variant="ghost" onPress={() => setDetails(open => !open)} /> : null}
          {member && onSaved ? <Button ui={ui} size="sm" title={editing ? "收起配置" : "配置监听"}
            icon={editing ? "ChevronUp" : "Settings"} variant={editing ? "secondary" : "primary"}
            onPress={() => setEditing(open => !open)} /> : null}
        </View>
      </View>

      {details && canInspect ? <View style={[ui.inset, { padding: 12, gap: 12 }]}>
        {canOperate ? <SourceActions ui={ui} setId={setId} sourceId={source.id} /> : null}
        {source.filtered.length ? <View style={{ gap: 6 }}>
          <Text style={ui.bodyStrong}>最近被过滤</Text>
          {source.filtered.map(item => <Text key={item.id} style={ui.hint} numberOfLines={2}>
            {item.reason ? `（${item.reason}）` : ""}{item.preview}
          </Text>)}
        </View> : null}
        {source.dropped.length ? <Text style={ui.error}>有 {source.dropped.length} 条回复被丢弃，见工单详情。</Text> : null}
      </View> : null}

      {member && onSaved && editing !== null ? <View style={{ display: editing ? "flex" : "none" }}>
        <GithubRepositoryForm key={JSON.stringify(member.github)} setId={setId} member={member} ui={ui} onSaved={onSaved} />
      </View> : null}
    </View>
  );
}

function SourceActions({ ui, setId, sourceId }: { ui: Ui; setId: string; sourceId: string }) {
  const refresh = useRpc(consoleSourceLabelsRpc), sync = useRpc(consolePolicySyncRpc);
  const [labels, setLabels] = useState<string[] | null>(null), [result, setResult] = useState("");
  const action = useAction();
  return <View style={{ gap: 8 }}>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      <Button ui={ui} size="sm" title="刷新仓库标签" icon="Tag" disabled={!!action.busy} busy={action.busy === "labels"} onPress={() => action.run("labels", async () => {
        const page = await refresh({ setId, sourceId }); setLabels(page.labels.map(label => label.name));
      })} />
      <Button ui={ui} size="sm" title="同步已保存策略" icon="RefreshCw" disabled={!!action.busy} busy={action.busy === "sync"} onPress={() => action.run("sync", async () => {
        const page = await sync({ setId, sourceId }); setResult(`已同步 ${page.allowed.length} 个允许账号 · ${new Date(page.syncedAt).toLocaleString()}`);
      })} />
      <ContextHelp ui={ui} title="监听操作说明"
        body={"刷新仓库标签会读取当前仓库的 Issue 标签。\n\n同步已保存策略会把此仓库已保存的允许账号名单重新应用到当前策略。"} />
    </View>
    {labels ? <Text selectable style={ui.hint}>仓库标签：{labels.join("、") || "无"}</Text> : null}
    {result ? <Text style={ui.hint}>{result}</Text> : null}
  </View>;
}
