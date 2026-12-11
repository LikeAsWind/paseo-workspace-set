import { usePaseo, useRpc, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, Text, View } from "react-native";
import { listStateRpc, resolveAttentionRpc, toggleWireRpc } from "../shared/rpc";
import type { PluginState } from "../shared/schema";
import { DispatchModal } from "./ActionModals";
import { DeleteSetModal } from "./DeleteSetModal";
import { SessionScopeContext } from "./SessionScope";
import {
  Button,
  Glyph,
  Notice,
  Pill,
  Press,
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
  const resolveAttention = useRpc(resolveAttentionRpc);
  const ui = useUi(theme, layout);
  const action = useAction();

  const [state, setState] = useState<PluginState>({ activeSetId: null, sets: [] });
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attentionNotes, setAttentionNotes] = useState<Record<string, string>>({});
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

  const pendingAttentions = activeSet.attentions.filter((a) => a.status === "pending");
  const focusHost = Boolean(navigation?.supportsFocusHost);

  return (
    <SessionScopeContext.Provider value={{ sessionId: activeSet.selectedSessionId }}>
      <View {...(Platform.OS === "web" ? ({ className: "ws-sidebar-enter ws-theme-root" } as object) : {})} style={{ flex: 1, backgroundColor: ui.c.surface0 }}>
        <WebMotionStyles ui={ui} />
        <View style={{ padding, gap: 10, borderBottomWidth: 1, borderBottomColor: ui.c.border }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <Text numberOfLines={1} style={[ui.title, { flex: 1 }]}>{activeSet.name}</Text>
            <Pill ui={ui} tone={activeSet.orchestratorAgentId ? "success" : "warning"} label={activeSet.orchestratorAgentId ? "已协调" : "未绑定"} />
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            <Button ui={ui} size="sm" title="打开主工作台" variant="primary" icon="Waypoints" onPress={() => openScreen?.({ screenId: "workspace-set-router" })} />
            <Button ui={ui} size="sm" title="派发任务" icon="Send" onPress={() => setDispatchOpen(true)} />
            <Button ui={ui} size="sm" title="刷新" icon="RefreshCw" variant="ghost" onPress={() => action.run("refresh", refresh)} />
          </View>
        </View>

        <ScrollView contentContainerStyle={{ padding, gap: 12 }}>
          {pendingAttentions.length > 0 ? (
            <View style={{ gap: 8 }}>
              <Text style={ui.eyebrow}>待决审批（{pendingAttentions.length}）</Text>
              {pendingAttentions.map((att) => (
                <View key={att.id} style={[ui.card, { padding: 12, gap: 8, borderColor: ui.c.statusWarning }]}>
                  <Text style={ui.bodyStrong}>{att.title}</Text>
                  <Text style={ui.hint}>{att.detail}</Text>
                  {att.inConversationOnly ? (
                    <Button ui={ui} size="sm" title="在对话中处理" icon="ArrowUpRight" onPress={() => navigation?.openAgent?.({ agentId: att.agentId, focusHost })} />
                  ) : <>
                  <TextInput
                    accessibilityLabel={`审批备注 ${att.title}`}
                    placeholder="可选备注…"
                    placeholderTextColor={ui.c.foregroundMuted}
                    style={ui.input}
                    value={attentionNotes[att.id] ?? ""}
                    onChangeText={(value) => setAttentionNotes((prev) => ({ ...prev, [att.id]: value }))}
                  />
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <Button
                      ui={ui}
                      size="sm"
                      title="允许"
                      variant="primary"
                      icon="Check"
                      disabled={action.busy !== null}
                      onPress={() =>
                        action.run(`allow:${att.id}`, async () => {
                          await resolveAttention({ setId: activeSet.id, sessionId: activeSet.selectedSessionId, attentionId: att.id, decision: "allow", message: attentionNotes[att.id]?.trim() || undefined });
                          await refresh();
                        })
                      }
                    />
                    <Button
                      ui={ui}
                      size="sm"
                      title="拒绝"
                      variant="danger"
                      icon="X"
                      disabled={action.busy !== null}
                      onPress={() =>
                        action.run(`deny:${att.id}`, async () => {
                          await resolveAttention({ setId: activeSet.id, sessionId: activeSet.selectedSessionId, attentionId: att.id, decision: "deny", message: attentionNotes[att.id]?.trim() || undefined });
                          await refresh();
                        })
                      }
                    />
                  </View>
                  </>}
                </View>
              ))}
            </View>
          ) : null}

          <View style={{ gap: 8 }}>
            <Text style={ui.eyebrow}>成员仓库状态（{activeSet.members.length}）</Text>
            {activeSet.members.map((m) => {
              const status = memberStatus(m);
              return (
                <View key={m.workspaceId} style={[ui.card, { padding: 12, gap: 6 }]}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                    <Text numberOfLines={1} style={[ui.bodyStrong, { flex: 1 }]}>{m.alias}</Text>
                    <Pill ui={ui} tone={status.tone} label={status.label} />
                  </View>
                  <Text numberOfLines={2} style={ui.hint}>{m.lastReport || "等待派发"}</Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                    <Press
                      ui={ui}
                      role="button"
                      label={`打开 ${m.alias}`}
                      onPress={() => {
                        if (m.workerAgentId) navigation?.openAgent?.({ agentId: m.workerAgentId, focusHost });
                        else if (navigation?.openWorkspace) void action.run("open-project", async () => {
                          const workspace = await paseo.workspaces.open(m.cwd);
                          navigation.openWorkspace({ workspaceId: workspace.id, focusHost });
                        });
                      }}
                      style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 30 }}
                    >
                      <Text style={[ui.button.label, { color: ui.c.accent }]}>{m.workerAgentId ? "打开对话" : "打开目录"}</Text>
                      <Glyph name="ArrowUpRight" size={14} color={ui.c.accent} />
                    </Press>
                    <Button
                      ui={ui}
                      size="sm"
                      title={m.wireEnabled ? "断开" : "接通"}
                      variant="ghost"
                      disabled={action.busy !== null}
                      onPress={() =>
                        action.run(`wire:${m.workspaceId}`, async () => {
                          await toggleWire({ setId: activeSet.id, workspaceId: m.workspaceId, enabled: !m.wireEnabled });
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
