import {type PluginScreenProps, usePaseo, useRpc} from "@getpaseo/plugin/client";
import {ScrollView, TextInput} from "@getpaseo/plugin/client/ui";
import {useCallback, useEffect, useRef, useState} from "react";
import {Platform, Text, View} from "react-native";
import type {ConsoleSearch} from "../shared/console";
import type {BlackboardPost, RuntimeEventEnvelope} from "../shared/events";
import {projectPathKey} from "../shared/project-path";
import {
  blackboardListRpc,
  blackboardPostRpc,
  consoleEventsRpc,
  consoleSearchRpc,
  listStateRpc,
  pauseSetWorkersRpc,
  resolveAttentionRpc,
  saveSetRpc,
  setActiveSetRpc,
  syncSetContractsRpc,
  toggleWireRpc,
  unbindOrchestratorRpc,
  upsertContractRpc,
} from "../shared/rpc";
import type {PluginState, WorkspaceMember} from "../shared/schema";
import {BindOrchestratorModal, DispatchModal, SetPicker} from "./ActionModals";
import {Decisions} from "./console/Decisions";
import {Listening} from "./console/Listening";
import {SettingsPage} from "./console/Management";
import {Overview} from "./console/Overview";
import {ThreadDetail, Threads} from "./console/Threads";
import {TicketDetail, Tickets} from "./console/Tickets";
import {Caption} from "./console/widgets";
import {TopologyCanvas} from "./TopologyCanvas";
import {webglPool} from "./webgl-manager";
import {SetEditorModal} from "./SetEditorModal";
import {SharedContractsList} from "./SharedContractsList";
import {type SessionScope, SessionScopeContext} from "./SessionScope";
import {DeleteSetModal} from "./DeleteSetModal";
import {SessionPicker} from "./SessionPicker";
import {ContractHelp} from "./ContractHelp";
import {
  Button,
  errorMessage,
  Glyph,
  Notice,
  Pill,
  Press,
  SectionHeader,
  SkeletonBlock,
  useAction,
  useUi,
  WebMotionStyles,
} from "./ui";

interface HostWorkspaceItem {
  id: string;
  name?: string | null;
  directory?: string;
  cwd?: string;
}

type NavTab = "routing" | "overview" | "tickets" | "threads" | "decisions" | "sources" | "settings";
type Detail = { kind: "thread"; key: string; title: string; projectId?: string } | { kind: "ticket"; id: string; title: string };
type SearchResult = { type: "thread" | "ticket" | "trigger"; ref: string; title: string };

const NAV_TABS: Array<[NavTab, string]> = [
  ["routing", "调度拓扑"],
  ["overview", "运行总览"],
  ["tickets", "工单"],
  ["threads", "消息线程"],
  ["decisions", "路由记录"],
  ["sources", "监听"],
  ["settings", "设置"],
];

export function RouterScreen({
  theme,
  layout,
  navigation,
  initialNav = "routing",
}: PluginScreenProps & { initialNav?: NavTab }) {
  const paseo = usePaseo();
  const listState = useRpc(listStateRpc);
  const pauseSetWorkers = useRpc(pauseSetWorkersRpc);
  const setActiveSet = useRpc(setActiveSetRpc);
  const toggleWire = useRpc(toggleWireRpc);
  const saveSet = useRpc(saveSetRpc);
  const upsertContract = useRpc(upsertContractRpc);
  const syncSetContracts = useRpc(syncSetContractsRpc);
  const resolveAttention = useRpc(resolveAttentionRpc);
  const searchRpc = useRpc(consoleSearchRpc);
  const eventsRpc = useRpc(consoleEventsRpc);
  const bbListRpc = useRpc(blackboardListRpc);
  const bbPostRpc = useRpc(blackboardPostRpc);
  const unbindOrchestrator = useRpc(unbindOrchestratorRpc);
  const ui = useUi(theme, layout);
  const action = useAction();

  const [scope, setScope] = useState<SessionScope>({});
  const [state, setState] = useState<PluginState>({ activeSetId: null, sets: [] });
  const [hostWorkspaces, setHostWorkspaces] = useState<HostWorkspaceItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [nav, setNav] = useState<NavTab>(initialNav);
  const [stack, setStack] = useState<Detail[]>([]);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ConsoleSearch | null>(null);
  const [events, setEvents] = useState<RuntimeEventEnvelope[]>([]);
  const [blackboard, setBlackboard] = useState<{ items: BlackboardPost[]; total: number } | null>(null);
  const [topoMode, setTopoMode] = useState<"live" | "replay">("live");
  const latestSeqRef = useRef(0);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingCurrent, setEditingCurrent] = useState(false);
  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [dispatchTargetId, setDispatchTargetId] = useState<string | undefined>(undefined);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [bindOpen, setBindOpen] = useState(false);

  const [contractKey, setContractKey] = useState("");
  const [contractBody, setContractBody] = useState("");
  const [contractSubmitted, setContractSubmitted] = useState(false);
  const [attentionNotes, setAttentionNotes] = useState<Record<string, string>>({});

  const loadVersion = useRef(0);
  const loadData = useCallback(async () => {
    const version = ++loadVersion.current;
    const [nextState, wsPage] = await Promise.all([
      listState(scope),
      paseo.workspaces.list({ page: { limit: 50 } }),
    ]);
    if (version !== loadVersion.current) return;
    setState(nextState);
    setHostWorkspaces(
      (wsPage.entries ?? []).filter(ws => ws.metadata?.["workspace-set/role"] !== "coordinator").map((ws) => ({
        id: ws.id,
        name: ws.name ?? undefined,
        directory: ws.workspaceDirectory ?? ws.projectRootPath ?? undefined,
      })),
    );
    setLoaded(true);
    setLoadError(null);
  }, [listState, paseo, scope]);

  useEffect(() => {
    loadData().catch((error: unknown) => setLoadError(errorMessage(error)));
  }, [loadData]);

  const activeSet = state.sets.find((s) => s.id === state.activeSetId) ?? state.sets[0];
  const hasSession = Boolean(activeSet?.selectedSessionId && !activeSet.deletion);
  useEffect(() => {
    latestSeqRef.current = 0;
    setEvents([]);
    setBlackboard(null);
  }, [activeSet?.id, activeSet?.selectedSessionId, scope.projectId]);

  useEffect(() => {
    if (!loaded || nav !== "routing" || !activeSet?.selectedSessionId || activeSet.deletion || action.busy || editorOpen || dispatchOpen || bindOpen || deleteOpen) return;
    let current = true, running = false;
    const fetchEvents = async () => {
      try {
        const [res, bb] = await Promise.all([
          eventsRpc({
            setId: activeSet.id,
            sessionId: activeSet.selectedSessionId,
            projectId: scope.projectId,
            sinceSeq: latestSeqRef.current,
            limit: 120,
          }),
          bbListRpc({
            setId: activeSet.id,
            sessionId: activeSet.selectedSessionId,
            limit: 50,
          }),
        ]);
        if (!current) return;
        setBlackboard(bb);
        if (res.items.length > 0) {
          latestSeqRef.current = res.latestSeq;
          setEvents(prev => {
            const seen = new Set(prev.map(e => e.eventId));
            const merged = [...prev, ...res.items.filter(e => !seen.has(e.eventId))];
            return merged.slice(-200);
          });
        }
      } catch { /* Keep existing event buffer on transient failure. */ }
    };
    void fetchEvents();
    const timer = setInterval(async () => {
      if (running) return;
      running = true;
      const version = loadVersion.current;
      try {
        const [next] = await Promise.all([
          listState(scope),
          topoMode === "live" ? fetchEvents() : Promise.resolve(),
        ]);
        if (!current || version !== loadVersion.current) return;
        if (next.sets.some(set => set.id === activeSet.id)) setState({ ...next, activeSetId: activeSet.id });
        else { ++loadVersion.current; setScope({}); setStack([]); setState(next); }
      } catch { /* Keep the current view; manual refresh reports request failures. */ }
      finally { running = false; }
    }, 3000);
    return () => { current = false; clearInterval(timer); };
  }, [loaded, nav, topoMode, activeSet?.id, activeSet?.selectedSessionId, activeSet?.deletion, scope, listState, eventsRpc, bbListRpc, action.busy, editorOpen, dispatchOpen, bindOpen, deleteOpen]);


  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed || !activeSet || !hasSession) {
      setResults(null);
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      searchRpc({ setId: activeSet.id, ...scope, q: trimmed })
        .then(value => { if (current) setResults(value); })
        .catch(() => { if (current) setResults(null); });
    }, 280);
    return () => { current = false; clearTimeout(timer); };
  }, [query, activeSet?.id, hasSession, searchRpc, scope]);

  const openEditor = (current: boolean) => {
    setEditingCurrent(current);
    setEditorOpen(true);
  };

  const openAgent = useCallback(
    (agentId: string) => {
      navigation?.openAgent?.({ agentId, focusHost: Boolean(navigation?.supportsFocusHost) });
    },
    [navigation],
  );

  const push = (detail: Detail) => {
    setStack((prev) => [...prev, detail]);
    setQuery("");
    setResults(null);
  };
  const pop = () => setStack((prev) => prev.slice(0, -1));
  const openThread = (key: string, title: string, projectId?: string) => push({ kind: "thread", key, title, projectId });
  const openTicket = (id: string, title: string) => push({ kind: "ticket", id, title });

  const containerStyle = {
    width: "100%" as const,
    maxWidth: 1180,
    alignSelf: "center" as const,
    padding: ui.compact ? 16 : 28,
    gap: 20,
  };

  const detail = stack.at(-1) ?? null;
  useEffect(() => {
    if (nav !== "routing" || detail) webglPool.disposeByRoute("routing");
  }, [nav, detail]);

  if (loadError) {
    return (
      <View style={{ flex: 1, backgroundColor: ui.c.surface0 }}>
        <View style={containerStyle}>
          <Notice ui={ui} icon="CircleAlert" title="无法加载协同工作台" message={loadError} danger>
            <Button
              ui={ui}
              title="重试"
              icon="RefreshCw"
              onPress={() => {
                loadData().catch((error: unknown) => setLoadError(errorMessage(error)));
              }}
            />
          </Notice>
        </View>
      </View>
    );
  }

  if (!loaded) {
    return (
      <View style={{ flex: 1, backgroundColor: ui.c.surface0 }}>
        <WebMotionStyles ui={ui} />
        <View style={containerStyle}>
          <View style={[ui.card, { padding: 18, gap: 14 }]}>
            <SkeletonBlock ui={ui} height={24} width="38%" />
            <SkeletonBlock ui={ui} height={14} width="64%" />
            <View style={{ flexDirection: "row", gap: 12 }}>
              <SkeletonBlock ui={ui} height={84} width="32%" />
              <SkeletonBlock ui={ui} height={84} width="32%" />
              <SkeletonBlock ui={ui} height={84} width="32%" />
            </View>
          </View>
          <View style={[ui.card, { padding: 18, gap: 12 }]}>
            <SkeletonBlock ui={ui} height={18} width="26%" />
            <SkeletonBlock ui={ui} height={180} width="100%" />
          </View>
        </View>
      </View>
    );
  }

  const boundIds = new Set(activeSet?.members.map((m) => m.workspaceId) ?? []);
  const boundPaths = new Set(activeSet?.members.map((m) => projectPathKey(m.cwd)) ?? []);
  const isolatedWorkspaces = hostWorkspaces.filter((w) =>
    !boundIds.has(w.id) && (!w.directory || !boundPaths.has(projectPathKey(w.directory))),
  );
  const wired = activeSet?.members.filter((m) => m.wireEnabled).length ?? 0;
  const pendingAttentions = activeSet?.attentions.filter((a) => a.status === "pending") ?? [];

  const handleJumpWorkspace = (member: WorkspaceMember) => {
    const focusHost = Boolean(navigation?.supportsFocusHost);
    if (member.workerAgentId) {
      navigation?.openAgent?.({ agentId: member.workerAgentId, focusHost });
    } else if (navigation?.openWorkspace) {
      void action.run("open-project", async () => {
        const workspace = await paseo.workspaces.open(member.cwd);
        navigation.openWorkspace({ workspaceId: workspace.id, focusHost });
      });
    }
  };

  const keyError = contractSubmitted && !contractKey.trim() ? "请输入契约名称。" : "";
  const bodyError = contractSubmitted && !contractBody.trim() ? "请输入契约内容。" : "";

  const searchRows: SearchResult[] = results
    ? [
        ...results.tickets.map((ticket) => ({ type: "ticket" as const, ref: ticket.id, title: ticket.title })),
        ...results.threads.map((thread) => ({ type: "thread" as const, ref: thread.key, title: thread.title })),
        ...results.items.slice(0, 6).map((item) => ({ type: "trigger" as const, ref: item.threads[0] ?? "", title: item.preview })),
      ]
    : [];
  const searchGroups: [string, SearchResult["type"]][] = [
    ["工单", "ticket"],
    ["会话", "thread"],
    ["消息", "trigger"],
  ];

  return (
    <SessionScopeContext.Provider key={activeSet?.id + ":" + activeSet?.selectedSessionId + ":" + scope.projectId} value={{ sessionId: activeSet?.selectedSessionId, projectId: scope.projectId }}>
    <View {...(Platform.OS === "web" ? ({ className: "ws-theme-root" } as object) : {})} style={{ flex: 1, backgroundColor: ui.c.surface0 }}>
      <WebMotionStyles ui={ui} />
      <ScrollView contentContainerStyle={containerStyle}>
        {detail && activeSet && hasSession ? (
          <View {...(Platform.OS === "web" ? ({ className: "ws-modal-enter" } as object) : {})} style={{ gap: 14 }}>
            {detail.kind === "thread" ? (
            <SessionScopeContext.Provider value={{ sessionId: activeSet.selectedSessionId, projectId: detail.projectId ?? scope.projectId }}>
              <ThreadDetail
                ui={ui}
                setId={activeSet.id}
                threadKey={detail.key}
                onBack={pop}
                onOpenTicket={openTicket}
                onOpenThread={openThread}
              />
            </SessionScopeContext.Provider>
          ) : (
            <TicketDetail
              ui={ui}
              setId={activeSet.id}
              ticketId={detail.id}
              onBack={pop}
              onOpenThread={openThread}
              onOpenAgent={openAgent}
            />
            )}
          </View>
        ) : (
          <>
            <View
              style={{
                flexDirection: ui.compact ? "column" : "row",
                justifyContent: "space-between",
                alignItems: ui.compact ? "stretch" : "flex-end",
                gap: 14,
              }}
            >
              <View style={{ gap: 4, flex: 1 }}>
                <Text style={ui.eyebrow}>多项目协同调度台</Text>
                <Text accessibilityRole="header" style={ui.hero}>
                  {activeSet ? activeSet.name : "协同工作台"}
                </Text>
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                <Button ui={ui} size="sm" title="刷新状态" icon="RefreshCw" busy={action.busy === "refresh"} disabled={action.busy !== null} onPress={() => action.run("refresh", loadData)} />
                <Button ui={ui} size="sm" title="新建团队" icon="Plus" onPress={() => openEditor(false)} />
                {activeSet ? (
                  <>
                    <Button ui={ui} size="sm" title="编辑团队" icon="Pencil" disabled={!!activeSet.deletion} onPress={() => openEditor(true)} />
                    <Button ui={ui} size="sm" title={activeSet.deletion ? "重试删除" : "删除团队"} icon="Trash2" variant="danger" onPress={() => setDeleteOpen(true)} />
                    {hasSession ? <>
                    <Button
                      ui={ui}
                      size="sm"
                      title="暂停本会话"
                      icon="Pause"
                      variant="danger"
                      busy={action.busy === "pause"}
                      disabled={action.busy !== null}
                      onPress={() =>
                        action.run("pause", async () => {
                          await pauseSetWorkers({ setId: activeSet.id, ...scope });
                          await loadData();
                          action.toast.show("已暂停本会话 Worker", { variant: "info" });
                        })
                      }
                    />
                    <Button
                      ui={ui}
                      size="sm"
                      title="派发任务"
                      disabled={!!scope.projectId}
                      variant="primary"
                      icon="Send"
                      onPress={() => {
                        setDispatchTargetId(undefined);
                        setDispatchOpen(true);
                      }}
                    />
                    </> : null}
                  </>
                ) : null}
              </View>
            </View>

            {activeSet?.deletion ? (
              <View style={{ gap: 14 }}>
                <Notice ui={ui} title="集合删除尚未完成" icon="CircleAlert" danger message={activeSet.deletion.error || "集合已停用，正在清理所属运行；请稍后刷新。"}>
                  <Button ui={ui} title="重试删除" variant="danger" onPress={() => setDeleteOpen(true)} />
                </Notice>
                <SetPicker ui={ui} sets={state.sets} activeSetId={activeSet.id} disabled={false} onCreate={() => openEditor(false)} onSelect={nextSetId => action.run("activate", async () => { ++loadVersion.current; setScope({}); setState(await setActiveSet({ setId: nextSetId })); setStack([]); })} />
              </View>
            ) : activeSet ? (
              <>
                {/* Set Switcher + Search */}
                <View
                  style={{
                    flexDirection: ui.compact ? "column" : "row",
                    alignItems: ui.compact ? "stretch" : "center",
                    justifyContent: "space-between",
                    gap: 10,
                  }}
                >
                  <SetPicker
                    ui={ui}
                    sets={state.sets}
                    activeSetId={activeSet.id}
                    disabled={action.busy !== null}
                    onCreate={() => openEditor(false)}
                    onSelect={(nextSetId) =>
                      action.run("activate", async () => {
                        ++loadVersion.current; setScope({});
                        setState(await setActiveSet({ setId: nextSetId }));
                        setStack([]);
                      })
                    }
                  />
                  {hasSession ? <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minWidth: ui.compact ? undefined : 270 }}>
                    <TextInput
                      accessibilityLabel="全局搜索"
                      placeholder="搜索工单、会话、消息或 #12…"
                      placeholderTextColor={ui.c.foregroundMuted}
                      value={query}
                      onChangeText={setQuery}
                      style={[ui.input, { flex: 1 }]}
                    />
                    {query ? (
                      <Button ui={ui} size="sm" title="清除" variant="ghost" onPress={() => { setQuery(""); setResults(null); }} />
                    ) : null}
                  </View> : null}
                </View>

                <SessionPicker
                  key={activeSet.id}
                  ui={ui}
                  set={activeSet}
                  scope={scope}
                  onSelect={next => { ++loadVersion.current; setLoaded(false); setStack([]); setQuery(""); setScope(next); }}
                  onCreated={next => { ++loadVersion.current; setLoaded(false); setStack([]); setQuery(""); setResults(null); setNav("routing"); setTopoMode("live"); setScope({ sessionId: next.selectedSessionId }); }}
                  onUpdated={loadData}
                  onReplaceCoordinator={() => setBindOpen(true)}
                />
                {hasSession ? <>
                {/* Search Results Drawer */}
                {searchRows.length > 0 ? (
                  <View style={[ui.card, { padding: 14, gap: 12 }]}>
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                      <Text style={ui.title}>搜索结果</Text>
                      <Button ui={ui} size="sm" title="收起" variant="ghost" onPress={() => { setQuery(""); setResults(null); }} />
                    </View>
                    {searchGroups.map(([groupLabel, type]) => {
                      const rows = searchRows.filter((row) => row.type === type);
                      if (!rows.length) return null;
                      return (
                        <View key={type} style={{ gap: 6 }}>
                          <Caption ui={ui}>{groupLabel}</Caption>
                          {rows.map((row, index) => (
                            <Press
                              key={`${row.ref}:${index}`}
                              ui={ui}
                              role="button"
                              label={row.title}
                              onPress={() => {
                                if (row.type === "ticket") openTicket(row.ref, row.title);
                                else if (row.ref) openThread(row.ref, row.title);
                              }}
                              style={[ui.inset, { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, minHeight: ui.compact ? 42 : 34 }]}
                            >
                              <Glyph
                                name={row.type === "ticket" ? "Square" : row.type === "thread" ? "MessagesSquare" : "MessageSquare"}
                                size={14}
                                color={ui.c.foregroundMuted}
                              />
                              <Text numberOfLines={1} style={[ui.body, { flex: 1 }]}>{row.title || row.ref}</Text>
                            </Press>
                          ))}
                        </View>
                      );
                    })}
                  </View>
                ) : null}

                {/* Single Unified Navigation Tabs */}
                <View
                  accessibilityRole="tablist"
                  style={{
                    flexDirection: "row",
                    flexWrap: "wrap",
                    borderBottomWidth: 1,
                    borderBottomColor: ui.c.border,
                    gap: 4,
                  }}
                >
                  {NAV_TABS.map(([id, label]) => {
                    const selected = nav === id;
                    return (
                      <Press
                        key={id}
                        ui={ui}
                        role="tab"
                        state={{ selected }}
                        onPress={() => setNav(id)}
                        style={[ui.tab, { borderBottomColor: selected ? ui.c.accent : "transparent" }]}
                      >
                        <Text
                          style={[
                            ui.tabText,
                            { color: selected ? ui.c.foreground : ui.c.foregroundMuted, fontWeight: selected ? "600" : "500" },
                          ]}
                        >
                          {label}
                        </Text>
                      </Press>
                    );
                  })}
                </View>

                {/* Active View */}
                {nav === "routing" ? (
                  <View style={{ gap: 20 }}>
                    <TopologyCanvas
                      ui={ui}
                      set={activeSet}
                      events={events}
                      blackboardPosts={blackboard?.items}
                      blackboardTotal={blackboard?.total ?? null}
                      onPostBlackboard={async (input) => {
                        const created = await bbPostRpc({
                          setId: activeSet.id,
                          sessionId: activeSet.selectedSessionId,
                          author: "Developer",
                          authorRole: "human",
                          type: input.type,
                          title: input.title,
                          body: input.body,
                          mentions: input.mentions ?? [],
                        });
                        setBlackboard(prev => ({
                          items: [...(prev?.items.filter(post => post.id !== created.id) ?? []), created].sort((a, b) => a.seq - b.seq).slice(-50),
                          total: Math.max(prev?.total ?? 0, created.seq),
                        }));
                        action.toast.show(`已发布黑板帖 #${created.seq}`, { variant: "success" });
                      }}
                      mode={topoMode}
                      onModeChange={setTopoMode}
                      onOpenAgent={openAgent}
                      onOpenTicket={openTicket}
                      onInspectProject={workspaceId => { ++loadVersion.current; setLoaded(false); setStack([]); setQuery(""); setScope({ sessionId: activeSet.selectedSessionId, projectId: workspaceId }); setNav("tickets"); }}
                      onJumpWorkspace={handleJumpWorkspace}
                      onUnbindOrchestrator={activeSet.selectedSessionId && !scope.projectId ? () => action.run("unbind", async () => {
                        await unbindOrchestrator({ setId: activeSet.id, sessionId: activeSet.selectedSessionId });
                        await loadData();
                        action.toast.show("已解绑协调者并暂停本会话自动派发", { variant: "info" });
                      }) : undefined}
                      onDispatch={!scope.projectId && activeSet.selectedSessionId ? (workspaceId) => {
                        setDispatchTargetId(workspaceId);
                        setDispatchOpen(true);
                      } : undefined}
                      onToggleWire={(workspaceId, enabled) =>
                        action.run("wire", async () => {
                          await toggleWire({ setId: activeSet.id, workspaceId, enabled });
                          await loadData();
                        })
                      }
                    />

                    {/* 2-Column Collaboration Grid */}
                    <View style={{ flexDirection: ui.compact ? "column" : "row", alignItems: "stretch", gap: 16 }}>
                      {/* Shared Contracts */}
                      <View style={[ui.card, { flex: 1, padding: 16, gap: 14 }]}>
                        <View style={{ position: "relative", zIndex: 10 }}>
                        <SectionHeader
                          ui={ui}
                          title="共享契约"
                          count={activeSet.contracts.length}
                          right={
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, zIndex: 2 }}>
                            <Button
                              ui={ui}
                              size="sm"
                              title="广播"
                              accessibilityLabel="广播已保存的共享契约"
                              icon="Send"
                              busy={action.busy === "sync"}
                              disabled={action.busy !== null || activeSet.contracts.length === 0}
                              onPress={() =>
                                action.run("sync", async () => {
                                  const { notifiedWorkers } = await syncSetContracts({ setId: activeSet.id, ...scope });
                                  await loadData();
                                  action.toast.show(
                                    notifiedWorkers > 0
                                      ? `已为 ${notifiedWorkers} 个项目的未结束工单排队广播`
                                      : "暂无已连线的未结束工单需要广播",
                                    { variant: notifiedWorkers > 0 ? "success" : "info" },
                                  );
                                })
                              }
                            />
                            <ContractHelp ui={ui} />
                            </View>
                          }
                        />
                        </View>
                        {activeSet.contracts.length > 0 ? <SharedContractsList key={activeSet.id} ui={ui} contracts={activeSet.contracts} onEdit={contract => {
                          setContractKey(contract.key);
                          setContractBody(contract.body);
                          setContractSubmitted(false);
                        }} /> : null}
                        <View style={{ gap: 10 }}>
                          <Text style={ui.label}>名称</Text>
                          <TextInput
                            accessibilityLabel="契约名称"
                            placeholder="如：提交规范"
                            placeholderTextColor={ui.c.foregroundMuted}
                            style={[ui.input, keyError ? { borderColor: ui.c.statusDanger } : null]}
                            value={contractKey}
                            onChangeText={setContractKey}
                          />
                          {keyError ? <Text style={ui.error}>{keyError}</Text> : null}
                          <Text style={ui.label}>内容</Text>
                          <TextInput
                            accessibilityLabel="契约内容"
                            placeholder="填写各项目共同遵守的约定"
                            placeholderTextColor={ui.c.foregroundMuted}
                            multiline
                            style={[ui.input, { minHeight: 68 }, bodyError ? { borderColor: ui.c.statusDanger } : null]}
                            value={contractBody}
                            onChangeText={setContractBody}
                          />
                          {bodyError ? <Text style={ui.error}>{bodyError}</Text> : null}
                          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
                            {contractKey || contractBody ? (
                              <Button
                                ui={ui}
                                size="sm"
                                title="清空"
                                variant="ghost"
                                onPress={() => {
                                  setContractKey("");
                                  setContractBody("");
                                  setContractSubmitted(false);
                                }}
                              />
                            ) : null}
                            <Button
                              ui={ui}
                              size="sm"
                              title="保存"
                              variant="primary"
                              icon="Save"
                              busy={action.busy === "contract"}
                              disabled={action.busy !== null}
                              onPress={() =>
                                action.run("contract", async () => {
                                  setContractSubmitted(true);
                                  const key = contractKey.trim();
                                  const body = contractBody.trim();
                                  if (!key || !body) return;
                                  await upsertContract({ setId: activeSet.id, key, body, updatedBy: "Developer" });
                                  setContractKey("");
                                  setContractBody("");
                                  setContractSubmitted(false);
                                  await loadData();
                                  action.toast.show("共享契约已保存", { variant: "success" });
                                })
                              }
                            />
                          </View>
                        </View>
                      </View>

                      {/* Pending Attentions */}
                      <View style={[ui.card, { flex: 1, padding: 16, gap: 14 }]}>
                        <SectionHeader ui={ui} title="待决审批" count={pendingAttentions.length} />
                        {pendingAttentions.length === 0 ? (
                          <Notice ui={ui} icon="ShieldCheck" message="当前查看范围内没有待处理的审批。" />
                        ) : (
                          <View style={{ gap: 10 }}>
                            {pendingAttentions.map((att) => (
                              <View key={att.id} style={[ui.inset, { padding: 12, gap: 8, borderColor: ui.c.statusWarning }]}>
                                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                                  <Text style={ui.bodyStrong}>{att.title}</Text>
                                  <Pill ui={ui} tone="warning" label="待审批" />
                                </View>
                                <Text style={ui.body}>{att.detail}</Text>
                                {att.inConversationOnly ? (
                                  <Button ui={ui} size="sm" title="在对话中处理" icon="ArrowUpRight" onPress={() => openAgent(att.agentId)} />
                                ) : <>
                                <TextInput
                                  accessibilityLabel={`审批备注 ${att.title}`}
                                  placeholder="可选：填写审批备注或拒绝原因…"
                                  placeholderTextColor={ui.c.foregroundMuted}
                                  style={ui.input}
                                  value={attentionNotes[att.id] ?? ""}
                                  onChangeText={(value) => setAttentionNotes((prev) => ({ ...prev, [att.id]: value }))}
                                />
                                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                                  <Button
                                    ui={ui}
                                    size="sm"
                                    title="允许并继续"
                                    variant="primary"
                                    icon="Check"
                                    busy={action.busy === `resolve:${att.id}:allow`}
                                    disabled={action.busy !== null}
                                    onPress={() =>
                                      action.run(`resolve:${att.id}:allow`, async () => {
                                        await resolveAttention({
                                          setId: activeSet.id,
                                          sessionId: activeSet.selectedSessionId,
                                          projectId: scope.projectId,
                                          attentionId: att.id,
                                          decision: "allow",
                                          message: attentionNotes[att.id]?.trim() || undefined,
                                        });
                                        await loadData();
                                      })
                                    }
                                  />
                                  <Button
                                    ui={ui}
                                    size="sm"
                                    title="拒绝并退回"
                                    variant="danger"
                                    icon="X"
                                    busy={action.busy === `resolve:${att.id}:deny`}
                                    disabled={action.busy !== null}
                                    onPress={() =>
                                      action.run(`resolve:${att.id}:deny`, async () => {
                                        await resolveAttention({
                                          setId: activeSet.id,
                                          sessionId: activeSet.selectedSessionId,
                                          projectId: scope.projectId,
                                          attentionId: att.id,
                                          decision: "deny",
                                          message: attentionNotes[att.id]?.trim() || undefined,
                                        });
                                        await loadData();
                                      })
                                    }
                                  />
                                </View>
                                </>}
                              </View>
                            ))}
                          </View>
                        )}
                      </View>
                    </View>

                    {/* Isolated Workspaces */}
                    <View style={[ui.card, { padding: 14, gap: 10 }]}>
                      <SectionHeader
                        ui={ui}
                        title="未纳入工作区"
                        count={isolatedWorkspaces.length}
                        subtitle="目录未加入当前团队"
                      />
                      {isolatedWorkspaces.length === 0 ? (
                        <Text style={ui.hint}>当前所有工作区均已纳入调度范围。</Text>
                      ) : (
                        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                          {isolatedWorkspaces.map((w) => (
                            <Pill key={w.id} ui={ui} tone="muted" label={w.name || w.id} />
                          ))}
                        </View>
                      )}
                    </View>
                  </View>
                ) : null}

                {nav === "overview" ? (
                  <Overview
                    ui={ui}
                    setId={activeSet.id}
                    onOpenThread={openThread}
                    onOpenTicket={openTicket}
                    onOpenRouter={() => setNav("routing")}
                  />
                ) : null}
                {nav === "tickets" ? <Tickets ui={ui} setId={activeSet.id} onOpenTicket={openTicket} /> : null}
                {nav === "threads" ? <Threads ui={ui} setId={activeSet.id} onOpenThread={openThread} /> : null}
                {nav === "decisions" ? <Decisions ui={ui} setId={activeSet.id} onOpenThread={openThread} /> : null}
                {nav === "sources" ? <Listening ui={ui} set={activeSet} onSetUpdated={loadData} /> : null}
                {nav === "settings" ? <SettingsPage ui={ui} setId={activeSet.id} onSetUpdated={loadData} /> : null}
                </> : null}
              </>
            ) : (
              <Notice
                ui={ui}
                icon="Waypoints"
                title="尚未创建协同工作台"
                message="新建一个集合，把参与调度的多个工作区交由一个 Super-agent 统一调度。"
              >
                <Button ui={ui} title="新建团队" variant="primary" icon="Plus" onPress={() => openEditor(false)} />
              </Notice>
            )}
          </>
        )}
      </ScrollView>

      <SetEditorModal
        open={editorOpen}
        initialSet={editingCurrent && activeSet ? { ...activeSet, members: activeSet.collectionMembers || activeSet.members } : undefined}
        ui={ui}
        onOpenChange={setEditorOpen}
        onSave={async (payload) => {
          const { warning, ...saved } = await saveSet(payload);
          setState(previous => ({ ...previous, activeSetId: saved.id, sets: [saved, ...previous.sets.filter(set => set.id !== saved.id)] }));
          if (warning) action.toast.show(warning, { variant: "warning" });
          try { await loadData(); }
          catch (error) { action.toast.error("集合已保存，列表刷新失败：" + errorMessage(error)); }
        }}
      />

      {activeSet ? (
        <>
          <DeleteSetModal open={deleteOpen} ui={ui} set={activeSet} onOpenChange={setDeleteOpen} onFailed={loadData} onDeleted={async next => {
            ++loadVersion.current; setScope({}); setStack([]); setQuery(""); setResults(null); setState(next);
            action.toast.show("集合已删除，项目和历史数据已保留", { variant: "success" });
          }} />
          <DispatchModal
            open={hasSession && dispatchOpen}
            ui={ui}
            set={activeSet}
            initialWorkspaceId={dispatchTargetId}
            onOpenChange={setDispatchOpen}
            onDispatched={(res) => {
              void loadData();
              openTicket(res.ticketId, `工单 ${res.ticketId.slice(0, 8)}`);
            }}
          />
          <BindOrchestratorModal
            open={hasSession && bindOpen}
            ui={ui}
            set={activeSet}
            hostWorkspaces={hostWorkspaces}
            onOpenChange={setBindOpen}
            onBound={loadData}
          />
        </>
      ) : null}
    </View>
    </SessionScopeContext.Provider>
  );
}
