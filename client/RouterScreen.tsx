import { usePaseo, useRpc, type PluginScreenProps } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import {
  listStateRpc,
  pauseSetWorkersRpc,
  saveSetRpc,
  setActiveSetRpc,
  toggleWireRpc,
} from "../shared/rpc";
import type { PluginState, WorkspaceMember } from "../shared/schema";
import { MagpieWireView } from "./MagpieWireView";
import { SetEditorModal } from "./SetEditorModal";
import { Button, Chip, errorMessage, Notice, Pill, useAction, useUi } from "./ui";

interface HostWorkspaceItem {
  id: string;
  name?: string | null;
  directory?: string;
  cwd?: string;
}

export function RouterScreen({ theme, layout, navigation }: PluginScreenProps) {
  const paseo = usePaseo();
  const listState = useRpc(listStateRpc);
  const pauseSetWorkers = useRpc(pauseSetWorkersRpc);
  const setActiveSet = useRpc(setActiveSetRpc);
  const toggleWire = useRpc(toggleWireRpc);
  const saveSet = useRpc(saveSetRpc);
  const ui = useUi(theme, layout);
  const action = useAction();
  const [state, setState] = useState<PluginState>({ activeSetId: null, sets: [] });
  const [hostWorkspaces, setHostWorkspaces] = useState<HostWorkspaceItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingCurrent, setEditingCurrent] = useState(false);

  const loadData = useCallback(async () => {
    const [nextState, wsPage] = await Promise.all([
      listState({}),
      paseo.workspaces.list({ page: { limit: 50 } }),
    ]);
    setState(nextState);
    setHostWorkspaces(
      (wsPage.entries ?? []).map((ws) => ({
        id: ws.id,
        name: ws.name ?? undefined,
        directory: ws.workspaceDirectory ?? ws.projectRootPath ?? undefined,
      }))
    );
    setLoaded(true);
    setLoadError(null);
  }, [listState, paseo]);

  useEffect(() => {
    loadData().catch((error: unknown) => setLoadError(errorMessage(error)));
  }, [loadData]);

  const openEditor = (current: boolean) => {
    setEditingCurrent(current);
    setEditorOpen(true);
  };

  if (loadError) {
    return (
      <View style={{ flex: 1, padding: ui.compact ? 16 : 24, backgroundColor: ui.c.surface0 }}>
        <Notice ui={ui} icon="CircleAlert" title="无法加载 Workspace Set" message={loadError} danger>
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
    );
  }

  if (!loaded) {
    return (
      <View style={{ flex: 1, padding: ui.compact ? 16 : 24, backgroundColor: ui.c.surface0 }}>
        <Notice ui={ui} icon="spinner" message="正在加载 Workspace Set…" />
      </View>
    );
  }

  const activeSet = state.sets.find((s) => s.id === state.activeSetId) ?? state.sets[0];
  const boundIds = new Set(activeSet?.members.map((m) => m.workspaceId) ?? []);
  const isolatedWorkspaces = hostWorkspaces.filter((w) => !boundIds.has(w.id));
  const wired = activeSet?.members.filter((m) => m.wireEnabled).length ?? 0;

  const handleJumpWorkspace = (member: WorkspaceMember) => {
    const focusHost = Boolean(navigation?.supportsFocusHost);
    if (member.workerAgentId) {
      navigation?.openAgent?.({ agentId: member.workerAgentId, focusHost });
    } else {
      navigation?.openWorkspace?.({ workspaceId: member.workspaceId, focusHost });
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: ui.c.surface0 }}>
      <ScrollView contentContainerStyle={{ padding: ui.compact ? 16 : 24, gap: 16 }}>
        <View>
          <Text accessibilityRole="header" style={ui.heading}>
            Workspace Set · Super-agent 路由台
          </Text>
          <Text style={ui.hint}>
            选定多端工作区集合，交由一个 Super-agent 统一调度并隔离无关工作区
          </Text>
        </View>

        {activeSet ? (
          <>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <View
                accessibilityRole="radiogroup"
                accessibilityLabel="Workspace Set 集合"
                style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}
              >
                {state.sets.map((s) => (
                  <Chip
                    key={s.id}
                    ui={ui}
                    label={`${s.name} (${s.members.length})`}
                    selected={s.id === activeSet.id}
                    onPress={() =>
                      action.run("activate", async () => {
                        setState(await setActiveSet({ setId: s.id }));
                      })
                    }
                  />
                ))}
              </View>
              <Button ui={ui} title="新建集合" icon="Plus" onPress={() => openEditor(false)} />
            </View>
            <View style={{ flexDirection: ui.compact ? "column" : "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <Text style={ui.title}>{activeSet.name}</Text>
              <Pill ui={ui} tone="muted" label={`${activeSet.members.length} 个工作区 · ${wired} 个已连线`} />
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <Button ui={ui} title="编辑" icon="Pencil" onPress={() => openEditor(true)} />
              <Button
                ui={ui}
                title="暂停全部 Worker"
                icon="Pause"
                busy={action.busy === "pause"}
                disabled={action.busy !== null}
                onPress={() =>
                  action.run("pause", async () => {
                    await pauseSetWorkers({ setId: activeSet.id });
                    await loadData();
                  })
                }
              />
            </View>
            <MagpieWireView
              ui={ui}
              set={activeSet}
              onJumpWorkspace={handleJumpWorkspace}
              onToggleWire={(workspaceId, enabled) =>
                action.run("wire", async () => {
                  await toggleWire({ setId: activeSet.id, workspaceId, enabled });
                  await loadData();
                })
              }
            />
          </>
        ) : (
          <Notice
            ui={ui}
            icon="Waypoints"
            title="尚未创建 Workspace Set"
            message="新建一个集合，把参与调度的多个工作区交由一个 Super-agent 统一调度。"
          >
            <Button ui={ui} title="新建集合" variant="primary" icon="Plus" onPress={() => openEditor(false)} />
          </Notice>
        )}

        <View style={{ gap: 8 }}>
          <Text style={ui.label}>
            已隔离工作区（{isolatedWorkspaces.length} 个不参与本次调度）
          </Text>
          {isolatedWorkspaces.length === 0 ? (
            <Text style={ui.hint}>没有不参与调度的工作区。</Text>
          ) : (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {isolatedWorkspaces.map((w) => (
                <Pill key={w.id} ui={ui} tone="muted" label={w.name || w.id} />
              ))}
            </View>
          )}
        </View>
      </ScrollView>

      <SetEditorModal
        open={editorOpen}
        initialSet={editingCurrent ? activeSet : undefined}
        ui={ui}
        hostWorkspaces={hostWorkspaces}
        onOpenChange={setEditorOpen}
        onSave={async (payload) => {
          await saveSet(payload);
          await loadData();
        }}
      />
    </View>
  );
}
