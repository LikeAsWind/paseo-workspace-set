import { Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { useCallback, useContext, useEffect, useState } from "react";
import { Text, View } from "react-native";
import type { ConsoleSettings } from "../../shared/console";
import type { HistoryEntry, TeamSections } from "../../shared/management";
import {
  consoleExecutorPauseRpc, consolePolicyHistoryRpc, consolePromptsPreviewRpc, consolePromptsRpc,
  consolePromptsSaveRpc, consoleSettingsRpc, consoleSettingsSaveRpc,
} from "../../shared/rpc";
import { ContextHelp } from "../ContextHelp";
import { SessionScopeContext, useSessionRpc as useRpc } from "../SessionScope";
import { Button, Notice, Pill, Press, SectionHeader, Switch, errorMessage, useAction, type Ui } from "../ui";
import { FilterChips } from "./widgets";

const SETTINGS_TABS = [
  ["execution", "执行器与策略"],
  ["prompts", "团队提示词"],
  ["history", "变更历史"],
] as const;
type SettingsTab = typeof SETTINGS_TABS[number][0];
type SettingsProps = { ui: Ui; setId: string };

export function SettingsPage({ ui, setId, onSetUpdated }: SettingsProps & { onSetUpdated(): Promise<void> }) {
  const [tab, setTab] = useState<SettingsTab>("execution");
  return <View style={{ gap: 16 }}>
    <SectionHeader ui={ui} title="会话设置" right={
      <ContextHelp ui={ui} title="会话设置说明"
        body={"设置跟随上方的协调会话和查看范围。执行器与策略负责接单和调度，团队提示词约定协作方式，变更历史可以回查设置的前后值。\n\n表单修改通过保存生效。重新加载会放弃当前草稿。"} />
    } />
    <View accessibilityRole="tablist" accessibilityLabel="设置分类" style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, padding: 4, borderRadius: 12, backgroundColor: ui.c.surface1 }}>
      {SETTINGS_TABS.map(([id, title]) => <Press key={id} ui={ui} role="tab" state={{ selected: tab === id }}
        onPress={() => setTab(id)} style={[ui.tab, { borderColor: tab === id ? ui.c.border : "transparent", backgroundColor: tab === id ? ui.c.surface0 : "transparent" }]}>
        <Text style={[ui.tabText, { color: tab === id ? ui.c.foreground : ui.c.foregroundMuted }]}>{title}</Text>
      </Press>)}
    </View>
    <View style={{ display: tab === "execution" ? "flex" : "none" }}>
      <SettingsEditor ui={ui} setId={setId} onSaved={onSetUpdated} />
    </View>
    <View style={{ display: tab === "prompts" ? "flex" : "none" }}>
      <PromptsEditor ui={ui} setId={setId} />
    </View>
    {tab === "history" ? <PolicyHistory ui={ui} setId={setId} /> : null}
  </View>;
}

const MODES: [ConsoleSettings["evalMode"], string][] = [["off", "关闭"], ["observe", "观察"], ["auto", "自动"]];
const MODE_DETAILS: Record<ConsoleSettings["evalMode"], string> = {
  off: "关闭主动评估。",
  observe: "记录评估结果，不根据主动规则自动接单。",
  auto: "根据主动规则评估并接单。",
};

function settingsDraft(settings: ConsoleSettings) {
  return { revision: settings.revision, evalMode: settings.evalMode, timeout: String(settings.evalTimeoutSeconds), workers: String(settings.maxWorkers), rules: settings.rules };
}

function SettingsEditor({ ui, setId, onSaved }: SettingsProps & { onSaved(): Promise<void> }) {
  const { projectId } = useContext(SessionScopeContext);
  const read = useRpc(consoleSettingsRpc), save = useRpc(consoleSettingsSaveRpc), pause = useRpc(consoleExecutorPauseRpc);
  const [saved, setSaved] = useState<ConsoleSettings | null>(null);
  const [draft, setDraft] = useState<ReturnType<typeof settingsDraft> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openRule, setOpenRule] = useState<string | null>(null);
  const action = useAction();
  const replace = useCallback((settings: ConsoleSettings) => {
    setSaved(settings);
    setDraft(settingsDraft(settings));
    setError(null);
  }, []);

  const load = useCallback(async () => {
    try { replace(await read({ setId })); }
    catch (cause) { setError(errorMessage(cause)); }
  }, [read, replace, setId]);
  useEffect(() => { void load(); }, [load]);

  if (!saved || !draft) return <Notice ui={ui} icon={error ? "CircleAlert" : "spinner"} message={error ?? "正在读取会话设置…"} danger={!!error}>
    {error ? <Button ui={ui} title="重试" onPress={load} /> : null}
  </Notice>;

  const dirty = JSON.stringify({ ...draft, revision: saved.revision }) !== JSON.stringify(settingsDraft(saved));
  const stale = draft.revision !== saved.revision;
  const timeout = Number(draft.timeout), workers = Number(draft.workers);
  const validTimeout = /^\d+$/.test(draft.timeout) && timeout >= 30 && timeout <= 600;
  const validWorkers = /^\d+$/.test(draft.workers) && workers >= 1 && workers <= 16;
  const updateRule = (id: string, change: Partial<Pick<ConsoleSettings["rules"][number], "enabled" | "instruction">>) =>
    setDraft({ ...draft, rules: draft.rules.map(rule => rule.id === id ? { ...rule, ...change } : rule) });

  return <View style={{ gap: 14 }}>
    <View style={[ui.card, { padding: 16, gap: 14 }]}>
      <SectionHeader ui={ui} title="执行器" right={<>
        <Pill ui={ui} tone={saved.paused ? "warning" : "success"} label={saved.paused ? "已暂停" : "已启用"} />
        <Button ui={ui} size="sm" title={saved.paused ? "恢复执行器" : "暂停执行器"} icon={saved.paused ? "Play" : "Pause"}
          variant={saved.paused ? "primary" : "secondary"} busy={action.busy === "pause"} disabled={!!action.busy}
          onPress={() => action.run("pause", async () => {
            await pause({ setId, paused: !saved.paused });
            const latest = await read({ setId });
            if (!dirty) replace(latest);
            else {
              setSaved(latest);
              if (!stale && JSON.stringify(settingsDraft({ ...latest, revision: saved.revision })) === JSON.stringify(settingsDraft(saved))) {
                setDraft({ ...draft, revision: latest.revision });
              }
            }
          })} />
        <ContextHelp ui={ui} title="执行器说明"
          body={"并发上限决定同一会话最多有多少个工单 Worker 同时执行。多项目共享上限，由主协调器设置。\n\n暂停会暂缓启动排队中的 Worker，恢复后继续调度。"} />
      </>} />
      <View style={{ gap: 6, maxWidth: 280 }}>
        <Text style={ui.label}>最大并发 Worker</Text>
        <TextInput accessibilityLabel="最大并发 Worker" style={ui.input} value={draft.workers} onChangeText={value => setDraft({ ...draft, workers: value })}
          keyboardType="numeric" editable={!action.busy && !projectId} />
        <Text style={validWorkers ? ui.hint : ui.error}>{projectId ? "由主协调器设置，所有项目共享。" : "允许 1–16 个 Worker 同时执行。"}</Text>
      </View>
    </View>
    <View style={[ui.card, { padding: 16, gap: 14 }]}>
      <SectionHeader ui={ui} title="接单策略" right={
        <ContextHelp ui={ui} title="接单策略说明"
          body={"接单模式控制主动评估。关闭时停用主动评估，观察会记录评估结果，自动可按规则接单。明确授权的请求仍按原流程处理。\n\n评估超时限制单次判断等待的时间，工单执行时长另算。"} />
      } />
      <View style={{ flexDirection: ui.compact ? "column" : "row", gap: 16 }}>
        <View style={{ flex: 1, gap: 8 }}>
          <Text style={ui.label}>接单模式</Text>
          <FilterChips ui={ui} label="接单模式" options={MODES} value={draft.evalMode}
            onChange={mode => { if (!action.busy) setDraft({ ...draft, evalMode: mode }); }} />
          <Text style={ui.hint}>{MODE_DETAILS[draft.evalMode]}</Text>
        </View>
        <View style={{ flex: 1, gap: 6, maxWidth: 280 }}>
          <Text style={ui.label}>评估超时（秒）</Text>
          <TextInput accessibilityLabel="评估超时（秒）" style={ui.input} value={draft.timeout} onChangeText={value => setDraft({ ...draft, timeout: value })}
            keyboardType="numeric" editable={!action.busy} />
          <Text style={validTimeout ? ui.hint : ui.error}>允许 30–600 秒。</Text>
        </View>
      </View>
    </View>
    <View style={[ui.card, { padding: 16, gap: 10 }]}>
      <SectionHeader ui={ui} title="主动规则" count={draft.rules.length} right={
        <ContextHelp ui={ui} title="主动规则说明"
          body={"主动规则描述哪些未明确指派的事件值得跟进。开启的规则会参与评估，观察模式可以用来核对判断结果。\n\n可以展开查看或编辑规则指令，修改会在保存配置后生效。"} />
      } />
      {draft.rules.length ? draft.rules.map(rule => <View key={rule.id} style={[ui.inset, { padding: 12, gap: 10 }]}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
          <Switch ui={ui} value={rule.enabled} label={rule.name} accessibilityLabel={`启用 ${rule.name}`}
            disabled={!!action.busy} onChange={enabled => updateRule(rule.id, { enabled })} />
          <Button ui={ui} size="sm" title={openRule === rule.id ? "收起指令" : "编辑指令"}
            icon={openRule === rule.id ? "ChevronUp" : "Pencil"} variant="ghost" onPress={() => setOpenRule(openRule === rule.id ? null : rule.id)} />
        </View>
        {openRule === rule.id ? <TextInput accessibilityLabel={`${rule.name} 指令`} multiline
          style={[ui.input, { minHeight: 120, textAlignVertical: "top" }]} value={rule.instruction} editable={!action.busy}
          onChangeText={instruction => updateRule(rule.id, { instruction })} /> : null}
      </View>) : <Text style={ui.hint}>当前没有主动规则。</Text>}
    </View>
    {error ? <Notice ui={ui} icon="CircleAlert" message={error} danger /> : null}
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
      <Text style={stale ? ui.error : ui.hint}>{stale ? "配置已更新，请重新加载。" : dirty ? "有未保存的修改" : ""}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Button ui={ui} title="重新加载配置" icon="RefreshCw" busy={action.busy === "reload"} disabled={!!action.busy}
          onPress={() => action.run("reload", load)} />
        <Button ui={ui} title="保存配置" icon="Save" variant="primary" busy={action.busy === "save"}
          disabled={!!action.busy || stale || !dirty || !validTimeout || !validWorkers}
          onPress={() => action.run("save", async () => {
            replace(await save({ setId, revision: draft.revision, evalMode: draft.evalMode, evalTimeoutSeconds: timeout, maxWorkers: workers, rules: draft.rules }));
            action.toast.show("配置已保存", { variant: "success" });
            await onSaved();
          })} />
      </View>
    </View>
  </View>;
}

const PROMPT_SECTIONS: [keyof TeamSections, string][] = [
  ["team/communication", "沟通规范"], ["team/scope", "工单范围"], ["team/delivery", "交付要求"],
];
const PREVIEW_ROLES: ["orchestrator" | "worker", string][] = [["orchestrator", "协调器"], ["worker", "Worker"]];

function PromptsEditor({ ui, setId }: SettingsProps) {
  const read = useRpc(consolePromptsRpc), save = useRpc(consolePromptsSaveRpc), previewPrompts = useRpc(consolePromptsPreviewRpc);
  const [saved, setSaved] = useState<Awaited<ReturnType<typeof read>> | null>(null);
  const [sections, setSections] = useState<TeamSections | null>(null);
  const [section, setSection] = useState<keyof TeamSections>("team/communication");
  const [preview, setPreview] = useState<{ orchestrator: string; worker: string } | null>(null);
  const [role, setRole] = useState<"orchestrator" | "worker">("orchestrator");
  const [error, setError] = useState<string | null>(null);
  const action = useAction();

  const load = useCallback(async () => {
    try {
      const data = await read({ setId });
      setSaved(data); setSections(data.sections); setPreview(null); setError(null);
    } catch (cause) { setError(errorMessage(cause)); }
  }, [read, setId]);
  useEffect(() => { void load(); }, [load]);

  if (!saved || !sections) return <Notice ui={ui} icon={error ? "CircleAlert" : "spinner"} message={error ?? "正在读取团队提示词…"} danger={!!error}>
    {error ? <Button ui={ui} title="重试" onPress={load} /> : null}
  </Notice>;

  const dirty = PROMPT_SECTIONS.some(([key]) => saved.sections[key] !== sections[key]);
  const sectionTitle = PROMPT_SECTIONS.find(([key]) => key === section)![1];

  return <View style={[ui.card, { padding: 16, gap: 14 }]}>
    <SectionHeader ui={ui} title="团队提示词" right={<>
      <Button ui={ui} size="sm" title="重新加载" icon="RefreshCw" busy={action.busy === "reload"} disabled={!!action.busy}
        onPress={() => action.run("reload", load)} />
      <ContextHelp ui={ui} title="团队提示词说明"
        body={"沟通规范规定如何汇报和交接。工单范围约束可处理的工作。交付要求约定验收和 PR 标准。\n\n预览使用当前草稿，可以分别查看协调器和 Worker 收到的插件指令。保存后会重载关联会话。"} />
    </>} />
    <FilterChips ui={ui} label="提示词段落" options={PROMPT_SECTIONS} value={section} onChange={setSection} />
    <TextInput accessibilityLabel={sectionTitle} multiline editable={!action.busy}
      style={[ui.input, { minHeight: 220, textAlignVertical: "top" }]} value={sections[section]}
      onChangeText={text => setSections({ ...sections, [section]: text })} />
    {error ? <Notice ui={ui} icon="CircleAlert" message={error} danger /> : null}
    <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
      <Button ui={ui} title="恢复默认草稿" icon="RotateCcw" variant="ghost" disabled={!!action.busy} onPress={() => setSections(saved.defaults)} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Button ui={ui} title="预览" icon="Eye" disabled={!!action.busy} busy={action.busy === "preview"}
          onPress={() => action.run("preview", async () => { setRole("orchestrator"); setPreview(await previewPrompts({ setId, sections })); })} />
        <Button ui={ui} title="保存提示词" icon="Save" variant="primary" disabled={!!action.busy || !dirty} busy={action.busy === "save"}
          onPress={() => action.run("save", async () => {
            const result = await save({ setId, revision: saved.revision, sections });
            setSaved(result); setSections(result.sections); setPreview(null); setError(null);
            action.toast.show("提示词已保存", { variant: "success" });
          })} />
      </View>
    </View>
    <Modal open={preview !== null} onOpenChange={open => { if (!open) setPreview(null); }} title="提示词预览">
      <Modal.Content contentContainerStyle={{ padding: 16, gap: 12 }}>
        <FilterChips ui={ui} label="预览角色" options={PREVIEW_ROLES} value={role} onChange={setRole} />
        <Text style={ui.hint}>这里展示插件追加的指令。</Text>
        <Text selectable style={ui.body}>{preview?.[role]}</Text>
      </Modal.Content>
    </Modal>
  </View>;
}

const HISTORY_PAGE_SIZE = 8;
const HISTORY_FIELDS: Record<string, string> = {
  paused: "暂停状态", mode: "接单模式", timeout: "评估超时", maxWorkers: "并发上限", rules: "主动规则", sources: "来源允许名单",
};
const HISTORY_SOURCES: Record<string, string> = { panel: "面板", sync: "同步", internal: "内部配置" };
const valueText = (value: unknown) => value === undefined ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value);

function PolicyHistory({ ui, setId }: SettingsProps) {
  const read = useRpc(consolePolicyHistoryRpc);
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const action = useAction();

  const load = useCallback(async () => {
    try {
      setHistory((await read({ setId })).items); setPage(0); setExpanded(null); setError(null);
    } catch (cause) { setError(errorMessage(cause)); }
  }, [read, setId]);
  useEffect(() => { void load(); }, [load]);

  const start = page * HISTORY_PAGE_SIZE;
  return <View style={{ gap: 10 }}>
    <SectionHeader ui={ui} title="策略变更历史" right={<>
      <Button ui={ui} size="sm" title="刷新历史" icon="RefreshCw" busy={action.busy === "refresh"} onPress={() => action.run("refresh", load)} />
      <ContextHelp ui={ui} title="策略变更历史说明"
        body={"查看最近 50 次设置变更的时间、版本和来源。展开明细可对比接单模式、并发上限、暂停状态等设置的前后值。\n\n来源记录变更经由面板、同步或内部配置写入。"} />
    </>} />
    {error ? <Notice ui={ui} icon="CircleAlert" message={error} danger /> : null}
    {history?.length ? <>
      {history.slice(start, start + HISTORY_PAGE_SIZE).map(item => <View key={item.revision} style={[ui.card, { padding: 14, gap: 8 }]}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <View style={{ flex: 1, minWidth: 170, gap: 3 }}>
            <Text style={ui.bodyStrong}>{item.changes.map(change => HISTORY_FIELDS[change.field] ?? change.field).join("、") || "设置更新"}</Text>
            <Text style={ui.hint}>{new Date(item.savedAt).toLocaleString()} · 版本 {item.revision} · {HISTORY_SOURCES[item.source] ?? item.source}</Text>
          </View>
          {item.changes.length ? <Button ui={ui} size="sm" variant="ghost" title={expanded === item.revision ? "收起明细" : "查看明细"}
            icon={expanded === item.revision ? "ChevronUp" : "ChevronDown"} onPress={() => setExpanded(expanded === item.revision ? null : item.revision)} /> : null}
        </View>
        {expanded === item.revision ? <View style={[ui.inset, { padding: 10, gap: 8 }]}>
          {item.changes.map(change => <View key={change.field} style={{ gap: 4 }}>
            <Text style={ui.bodyStrong}>{HISTORY_FIELDS[change.field] ?? change.field}</Text>
            <Text selectable style={ui.hint}>修改前 {valueText(change.from)}</Text>
            <Text selectable style={ui.body}>修改后 {valueText(change.to)}</Text>
          </View>)}
        </View> : null}
      </View>)}
      {history.length > HISTORY_PAGE_SIZE ? <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text style={ui.hint}>{start + 1}–{Math.min(start + HISTORY_PAGE_SIZE, history.length)} / {history.length}</Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button ui={ui} size="sm" title="上一页" disabled={page === 0} onPress={() => { setPage(page - 1); setExpanded(null); }} />
          <Button ui={ui} size="sm" title="下一页" disabled={start + HISTORY_PAGE_SIZE >= history.length} onPress={() => { setPage(page + 1); setExpanded(null); }} />
        </View>
      </View> : null}
    </> : !error ? <Notice ui={ui} icon={history ? "History" : "spinner"} message={history ? "暂无变更记录。" : "正在读取变更历史…"} /> : null}
  </View>;
}
