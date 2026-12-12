import { usePaseo, useRpc, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, Text, View } from "react-native";
import { listStateRpc, toggleWireRpc } from "../shared/rpc";
import { selectedSession } from "../shared/sessions";
import type { PluginState } from "../shared/schema";
import { DispatchModal } from "./ActionModals";
import { DeleteSetModal } from "./DeleteSetModal";
import { PendingApprovals } from "./PendingApprovals";
import { SessionScopeContext } from "./SessionScope";
import {
  Button,
  Glyph,
  Notice,
  Pill,
  Press,
  SectionHeader,
  WebMotionStyles,
  errorMessage,
  memberStatus,
  useAction,
  useUi,
} from "./ui";

/**
 * Focused workspace-context sidebar panel.
 * Full topology, session management, contracts, and GitHub settings live in RouterScreen.
 */
export function SetWorkspacePanel({ theme, layout, navigation, openScreen }: PluginWorkspacePanelProps) {
  const paseo = usePaseo();
  const listState = useRpc(listStateRpc);
  const toggleWire = useRpc(toggleWireRpc);
  const ui = useUi(theme, layout);
  const action = useAction();

  const [state, setState] = useState<PluginState>({ activeSetId: null, sets: [] });
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const refreshVersion = useRef(0);
  const refresh = useCallback(async () => {
    const version = ++refreshVersion.current;
    const next = await listState({});
    if (version !== refreshVersion.current) return;
    setState(next);
    setLoaded(true);
    setLoadError(null);
  }, [listState]);

  useEffect(() => {
    refresh().catch((error: unknown) => setLoadError(errorMessage(error)));
  }, [refresh]);

  const activeSet = state.sets.find((s) => s.id === state.activeSetId) ?? state.sets[0];
  const padding = ui.compact ? 12 : 16;

  if (loadError) {
    return (
      <View style={{ flex: 1, padding, backgroundColor: ui.c.surface0 }}>
        <Notice ui={ui} icon="CircleAlert" title="无法加载协同状态" message={loadError} danger>
          <Button ui={ui} title="重试" icon="RefreshCw" onPress={() => refresh().catch((e) => setLoadError(errorMessage(e)))} />
        </Notice>
      </View>
    );
  }

  if (!loaded) {
    return (
      <View style={{ flex: 1, padding, backgroundColor: ui.c.surface0 }}>
        <Notice ui={ui} icon="spinner" message="正在加载协同工作台…" />
      </View>
    );
  }

  if (!activeSet) {
    return (
      <View style={{ flex: 1, padding, backgroundColor: ui.c.surface0 }}>
        <Notice
          ui={ui}
          icon="Layers"
          title="尚未加入任何集合"
          message="在主工作台创建全栈集合后，可在此快速查看当前仓库状态与审批。"
        >
          <Button ui={ui} title="打开协同工作台" variant="primary" icon="Waypoints" onPress={() => openScreen({ screenId: "workspace-set-router" })} />
        </Notice>
      </View>
    );
  }

  if (activeSet.deletion) {
    return (
      <View style={{ padding, gap: 12 }}>
        <Notice ui={ui} danger title="集合删除尚未完成" message={activeSet.deletion.error || "正在清理运行实例，请在主工作台重试。"}>
          <Button ui={ui} title="重试删除" variant="danger" onPress={() => setDeleteOpen(true)} />
          <Button ui={ui} title="打开主工作台" onPress={() => openScreen({ screenId: "workspace-set-router" })} />
        </Notice>
        <DeleteSetModal
          open={deleteOpen}
          ui={ui}
          set={activeSet}
          onOpenChange={setDeleteOpen}
          onFailed={refresh}
          onDeleted={async (next) => {
            ++refreshVersion.current;
            setState(next);
          }}
        />
      </View>
    );
  }

  const session = selectedSession(activeSet, activeSet.selectedSessionId);
  const pendingAttentions = activeSet.attentions.filter((a) => a.status === "pending");
  const focusHost = Boolean(navigation?.supportsFocusHost);

  return (
    <SessionScopeContext.Provider value={{ sessionId: activeSet.selectedSessionId }}>
      <View {...(Platform.OS === "web" ? ({ className: "ws-sidebar-enter ws-theme-root" } as object) : {})} style={{ flex: 1, backgroundColor: ui.c.surface0 }}>
        <WebMotionStyles ui={ui} />
        <View style={{ padding, gap: 10, borderBottomWidth: 1, borderBottomColor: ui.c.border }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <View style={{ padding: 7, borderRadius: 9, backgroundColor: ui.c.accent }}>
              <Glyph name="Layers" size={16} color={ui.c.accentForeground} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text numberOfLines={1} style={ui.title}>{activeSet.name}</Text>
              <Text numberOfLines={1} style={ui.hint}>{session ? "默认会话 · " + session.name : "未创建协调会话"}</Text>
            </View>
            <Pill ui={ui} tone={activeSet.orchestratorAgentId ? "success" : "warning"} label={activeSet.orchestratorAgentId ? "已绑定" : "未绑定"} />
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            <Button ui={ui} size="sm" title="主工作台" icon="Waypoints" disabled={!openScreen} onPress={() => openScreen?.({ screenId: "workspace-set-router" })} />
            {session ? <Button ui={ui} size="sm" title="派发任务" variant="primary" icon="Send" onPress={() => setDispatchOpen(true)} /> : null}
            <Button ui={ui} size="sm" title="刷新" icon="RefreshCw" variant="ghost" busy={action.busy === "refresh"} onPress={() => action.run("refresh", refresh)} />
          </View>
        </View>

        <ScrollView contentContainerStyle={{ padding, gap: 12 }}>
          {pendingAttentions.length > 0 ? (
            <View style={{ gap: 8 }}>
              <SectionHeader ui={ui} title="待决审批" count={pendingAttentions.length} />
              <PendingApprovals ui={ui} setId={activeSet.id} items={pendingAttentions} action={action}
                onRefresh={refresh} onOpenAgent={agentId => navigation?.openAgent?.({ agentId, focusHost })} />
            </View>
          ) : null}

          <View style={{ gap: 8 }}>
            <SectionHeader ui={ui} title="项目" count={activeSet.members.length} />
            {activeSet.members.map((m) => {
              const status = memberStatus(m);
              const coordinator = session?.projects[m.workspaceId];
              return (
                <View key={m.workspaceId} style={[ui.card, { padding: 12, gap: 6 }]}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                    <Text numberOfLines={1} style={[ui.bodyStrong, { flex: 1 }]}>{m.alias}</Text>
                    <Pill ui={ui} tone={status.tone} label={status.label} />
                  </View>
                  {session?.mode === "collection" ? (
                    <Text style={ui.hint}>项目协调器 · {coordinator ? "已创建" : m.wireEnabled ? "待委派" : "路由已停用"}</Text>
                  ) : null}
                  {m.lastReport ? <Text numberOfLines={2} style={ui.hint}>{m.lastReport}</Text> : null}
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                    {coordinator && navigation?.openAgent ? (
                      <Button ui={ui} size="sm" title="项目协调器" icon="Network"
                        onPress={() => navigation.openAgent?.({ agentId: coordinator, focusHost })} />
                    ) : null}
                    <Press
                      ui={ui}
                      role="button"
                      disabled={!navigation?.openWorkspace}
                      label={`打开 ${m.alias} 目录`}
                      onPress={() => {
                        if (navigation?.openWorkspace) void action.run("open-project", async () => {
                          const workspace = await paseo.workspaces.open(m.cwd);
                          navigation.openWorkspace({ workspaceId: workspace.id, focusHost });
                        });
                      }}
                      style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 30 }}
                    >
                      <Text style={[ui.button.label, { color: ui.c.accent }]}>打开目录</Text>
                      <Glyph name="ArrowUpRight" size={14} color={ui.c.accent} />
                    </Press>
                    {navigation?.openAgent ? activeSet.runtimeTickets?.filter(ticket => !ticket.coordinator && ticket.workspaceId === m.workspaceId && ticket.agentId)
                      .map(ticket => <Button key={ticket.ticketId} ui={ui} size="sm" title={"Worker · " + ticket.title.slice(0, 22)}
                        onPress={() => navigation.openAgent?.({ agentId: ticket.agentId!, focusHost })} />) : null}
                    <Button
                      ui={ui}
                      size="sm"
                      title={m.archived ? "已移出团队" : m.wireEnabled ? "暂停接收新任务" : "恢复接收新任务"}
                      variant="ghost"
                      disabled={!session || !!m.archived || action.busy !== null}
                      onPress={() =>
                        action.run(`wire:${m.workspaceId}`, async () => {
                          await toggleWire({ setId: activeSet.id, sessionId: session?.id, workspaceId: m.workspaceId, enabled: !m.wireEnabled });
                          await refresh();
                        })
                      }
                    />
                  </View>
                </View>
              );
            })}
          </View>
        </ScrollView>

        <DispatchModal open={dispatchOpen} ui={ui} set={activeSet} onOpenChange={setDispatchOpen} onDispatched={() => void refresh()} />
      </View>
    </SessionScopeContext.Provider>
  );
}
