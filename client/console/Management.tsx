import { useSessionRpc as useRpc, SessionScopeContext } from "../SessionScope";

import { TextInput } from "@getpaseo/plugin/client/ui";
import { useCallback, useContext, useEffect, useState } from "react";
import { Text, View } from "react-native";
import type { ConsoleSettings } from "../../shared/console";
import type { HistoryEntry, TeamSections } from "../../shared/management";
import { consoleSettingsSaveRpc, consolePolicyHistoryRpc, consolePromptsRpc, consolePromptsSaveRpc,
  consolePromptsPreviewRpc, consoleSourcesRpc, consoleSourceLabelsRpc, consolePolicySyncRpc } from "../../shared/rpc";
import { Button, Notice, Switch, errorMessage, useAction, type Ui } from "../ui";
import { Section } from "./widgets";

export function SettingsEditor({ ui, setId, initial, onSaved }: { ui: Ui; setId: string; initial: ConsoleSettings; onSaved(): Promise<void> }) {
  const { projectId } = useContext(SessionScopeContext);
  const save = useRpc(consoleSettingsSaveRpc), sources = useRpc(consoleSourcesRpc);
  const [draft, setDraft] = useState(initial);
  const [timeout, setTimeoutText] = useState(String(initial.evalTimeoutSeconds));
  const [workers, setWorkers] = useState(String(initial.maxWorkers));
  const action = useAction();
  const replace = (settings: ConsoleSettings) => { setDraft(settings); setTimeoutText(String(settings.evalTimeoutSeconds)); setWorkers(String(settings.maxWorkers)); };
  return <View style={{ gap: 12 }}>
    <Text style={ui.label}>接单模式</Text>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {([['off', '关闭'], ['observe', '观察'], ['auto', '自动']] as const).map(([mode, title]) =>
        <Button key={mode} ui={ui} title={title} variant={draft.evalMode === mode ? "primary" : "secondary"} disabled={!!action.busy} onPress={() => setDraft({ ...draft, evalMode: mode })} />)}
    </View>
    <Text style={ui.label}>评估超时（30–600 秒）</Text>
    <TextInput accessibilityLabel="评估超时（秒）" style={ui.input} value={timeout} onChangeText={setTimeoutText} keyboardType="numeric" editable={!action.busy} />
    <Text style={ui.label}>最大并发 Worker（1–16）</Text>
    <TextInput accessibilityLabel="最大并发 Worker" style={ui.input} value={workers} onChangeText={setWorkers} keyboardType="numeric" editable={!action.busy && !projectId} />
    {projectId ? <Text style={ui.hint}>各项目共享本会话的并发上限，请在主协调器视图修改。</Text> : null}
    {draft.rules.map((rule, index) => <View key={rule.id} style={[ui.inset, { padding: 12, gap: 8 }]}>
      <Switch ui={ui} value={rule.enabled} label={rule.name} accessibilityLabel={`启用 ${rule.name}`} disabled={!!action.busy}
        onChange={enabled => setDraft({ ...draft, rules: draft.rules.map((r, i) => i === index ? { ...r, enabled } : r) })} />
      <TextInput accessibilityLabel={`${rule.name} 指令`} multiline style={[ui.input, { minHeight: 100, textAlignVertical: "top" }]} value={rule.instruction} editable={!action.busy}
        onChangeText={instruction => setDraft({ ...draft, rules: draft.rules.map((r, i) => i === index ? { ...r, instruction } : r) })} />
    </View>)}
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      <Button ui={ui} title="保存配置" variant="primary" busy={action.busy === "save"} disabled={!!action.busy}
        onPress={() => action.run("save", async () => {
          replace(await save({ setId, revision: draft.revision, evalMode: draft.evalMode, evalTimeoutSeconds: Number(timeout), maxWorkers: Number(workers), rules: draft.rules }));
          action.toast.show("配置已保存", { variant: "success" }); await onSaved();
        })} />
      <Button ui={ui} title="重新加载配置" disabled={!!action.busy} onPress={() => action.run("reload", async () => replace((await sources({ setId })).settings))} />
    </View>
  </View>;
}

const FIELDS: Record<string, string> = { paused: "暂停状态", mode: "接单模式", timeout: "评估超时", maxWorkers: "并发上限", rules: "主动规则", sources: "来源允许名单" };
const valueText = (value: unknown) => typeof value === "object" ? JSON.stringify(value) : String(value);
export function Management({ ui, setId }: { ui: Ui; setId: string }) {
  const getHistory = useRpc(consolePolicyHistoryRpc), getPrompts = useRpc(consolePromptsRpc);
  const savePrompts = useRpc(consolePromptsSaveRpc), previewPrompts = useRpc(consolePromptsPreviewRpc);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [state, setState] = useState<Awaited<ReturnType<typeof getPrompts>> | null>(null);
  const [sections, setSections] = useState<TeamSections | null>(null);
  const [preview, setPreview] = useState<{ orchestrator: string; worker: string } | null>(null);
  const [role, setRole] = useState<"orchestrator" | "worker">("orchestrator");
  const [error, setError] = useState<string | null>(null);
  const action = useAction();
  const load = useCallback(async () => {
    try {
      const [h, p] = await Promise.all([getHistory({ setId }), getPrompts({ setId })]);
      setHistory(h.items); setState(p); setSections(p.sections); setPreview(null); setError(null);
    } catch (e) { setError(errorMessage(e)); }
  }, [getHistory, getPrompts, setId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const timer = setInterval(() => { void getHistory({ setId }).then(h => setHistory(h.items)).catch(e => setError(errorMessage(e))); }, 15000);
    return () => clearInterval(timer);
  }, [getHistory, setId]);
  return <View style={{ gap: 20 }}>
    <Section ui={ui} title="策略变更历史" right={<Button ui={ui} title="刷新历史" onPress={() => action.run("history", async () => setHistory((await getHistory({ setId })).items))} />}>
      <Text style={ui.hint}>最近 50 次变更；来源区分面板、同步和内部配置，不代表已验证的用户身份。</Text>
      {!history.length ? <Text style={ui.hint}>暂无变更记录</Text> : history.map(item => <View key={item.revision} style={[ui.inset, { padding: 12, gap: 4 }]}>
        <Text style={ui.bodyStrong}>#{item.revision} · {new Date(item.savedAt).toLocaleString()} · {({ panel: "面板", sync: "同步", internal: "内部配置" } as Record<string, string>)[item.source] ?? item.source}</Text>
        {item.changes.map(change => <Text key={change.field} selectable style={ui.hint}>{FIELDS[change.field] ?? change.field}：{valueText(change.from)} → {valueText(change.to)}</Text>)}
      </View>)}
    </Section>
    <Section ui={ui} title="团队提示词">
      <Text style={ui.hint}>保存后重载关联智能体。预览展示插件追加的指令；Worker 还会继承宿主指令和仓库 AGENTS.md。</Text>
      {state && sections ? <>
        {(Object.keys(sections) as (keyof TeamSections)[]).map(key => <View key={key} style={{ gap: 6 }}>
          <Text style={ui.label}>{key}</Text>
          <TextInput accessibilityLabel={key} multiline editable={!action.busy} style={[ui.input, { minHeight: 140, textAlignVertical: "top" }]} value={sections[key]}
            onChangeText={text => { setSections({ ...sections, [key]: text }); setPreview(null); }} />
        </View>)}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button ui={ui} title="保存提示词" variant="primary" disabled={!!action.busy} busy={action.busy === "prompts"} onPress={() => action.run("prompts", async () => {
            const saved = await savePrompts({ setId, revision: state.revision, sections }); setState(saved); setSections(saved.sections); setPreview(null); action.toast.show("提示词已保存", { variant: "success" });
          })} />
          <Button ui={ui} title="预览" disabled={!!action.busy} onPress={() => action.run("preview", async () => setPreview(await previewPrompts({ setId, sections })))} />
          <Button ui={ui} title="恢复默认草稿" disabled={!!action.busy} onPress={() => { setSections(state.defaults); setPreview(null); }} />
          <Button ui={ui} title="重新加载提示词" disabled={!!action.busy} onPress={() => action.run("reload", load)} />
        </View>
        {preview ? <View style={[ui.inset, { padding: 12, gap: 8 }]}>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button ui={ui} title="协调者" onPress={() => setRole("orchestrator")} />
            <Button ui={ui} title="Worker" onPress={() => setRole("worker")} />
          </View>
          <Text selectable style={ui.body}>{preview[role]}</Text>
        </View> : null}
      </> : <Text style={ui.hint}>正在加载提示词…</Text>}
    </Section>
    {error ? <Notice ui={ui} danger message={error} /> : null}
  </View>;
}

export function SourceActions({ ui, setId, sourceId }: { ui: Ui; setId: string; sourceId: string }) {
  const refresh = useRpc(consoleSourceLabelsRpc), sync = useRpc(consolePolicySyncRpc);
  const [labels, setLabels] = useState<string[] | null>(null), [result, setResult] = useState("");
  const action = useAction();
  return <View style={{ gap: 8 }}>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      <Button ui={ui} title="刷新仓库标签" disabled={!!action.busy} busy={action.busy === "labels"} onPress={() => action.run("labels", async () => {
        const page = await refresh({ setId, sourceId }); setLabels(page.labels.map(label => label.name));
      })} />
      <Button ui={ui} title="同步已保存策略" disabled={!!action.busy} busy={action.busy === "sync"} onPress={() => action.run("sync", async () => {
        const page = await sync({ setId, sourceId }); setResult(`已同步 ${page.allowed.length} 个允许账号 · ${new Date(page.syncedAt).toLocaleString()}`);
      })} />
    </View>
    {labels ? <Text style={ui.hint}>仓库标签：{labels.join("、") || "无"}</Text> : null}
    {result ? <Text style={ui.hint}>{result}</Text> : null}
  </View>;
}
