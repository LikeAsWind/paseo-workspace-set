import { useRpc, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import {
  listStateRpc,
  resolveAttentionRpc,
  syncSetContractsRpc,
  toggleWireRpc,
  upsertContractRpc,
} from "../shared/rpc";
import type { PluginState, WorkspaceMember } from "../shared/schema";
import { Button, errorMessage, Glyph, memberStatus, Notice, Pill, Press, useAction, useUi } from "./ui";

type PanelTab = "workers" | "contracts" | "attention" | "github";

import { GithubSettingsPanel } from "./GithubSettingsPanel";

const TABS: Array<[PanelTab, string]> = [
  ["workers", "端侧状态"],
  ["contracts", "共享契约"],
  ["attention", "待决事项"],
  ["github", "GitHub 监听"],
];

export function SetWorkspacePanel({ theme, layout, navigation, openScreen }: PluginWorkspacePanelProps) {
  const listState = useRpc(listStateRpc);
  const syncSetContracts = useRpc(syncSetContractsRpc);
  const toggleWire = useRpc(toggleWireRpc);
  const upsertContract = useRpc(upsertContractRpc);
  const resolveAttention = useRpc(resolveAttentionRpc);
  const ui = useUi(theme, layout);
  const action = useAction();
  const [tab, setTab] = useState<PanelTab>("workers");
  const [state, setState] = useState<PluginState>({ activeSetId: null, sets: [] });
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [contractKey, setContractKey] = useState("");
  const [contractBody, setContractBody] = useState("");
  const [contractSubmitted, setContractSubmitted] = useState(false);

  const refresh = useCallback(async () => {
    const next = await listState({});
    setState(next);
    setLoaded(true);
    setLoadError(null);
  }, [listState]);

  useEffect(() => {
    refresh().catch((error: unknown) => setLoadError(errorMessage(error)));
  }, [refresh]);

  const activeSet = state.sets.find((s) => s.id === state.activeSetId) ?? state.sets[0];

  const handleJump = (member: WorkspaceMember) => {
    const focusHost = Boolean(navigation?.supportsFocusHost);
    if (member.workerAgentId) {
      navigation?.openAgent?.({ agentId: member.workerAgentId, focusHost });
    } else {
      navigation?.openWorkspace?.({ workspaceId: member.workspaceId, focusHost });
    }
  };

  const padding = ui.compact ? 12 : 16;

  if (loadError) {
    return (
      <View style={{ flex: 1, padding, backgroundColor: ui.c.surface0 }}>
        <Notice ui={ui} icon="CircleAlert" title="无法加载 Workspace Set" message={loadError} danger>
          <Button
            ui={ui}
            title="重试"
            icon="RefreshCw"
            onPress={() => {
              refresh().catch((error: unknown) => setLoadError(errorMessage(error)));
            }}
          />
        </Notice>
      </View>
    );
  }

  if (!loaded) {
    return (
      <View style={{ flex: 1, padding, backgroundColor: ui.c.surface0 }}>
        <Notice ui={ui} icon="spinner" message="正在加载 Workspace Set…" />
      </View>
    );
  }

  if (!activeSet) {
    return (
      <View style={{ flex: 1, padding, backgroundColor: ui.c.surface0 }}>
        <Notice
          ui={ui}
          icon="Layers"
          title="尚未配置 Workspace Set"
          message="请在左侧「Workspace Set」路由台中新建集合，或输入 /stack bind 绑定当前全栈项目的工作区。"
        >
          <Button
            ui={ui}
            title="打开路由台"
            variant="primary"
            icon="Route"
            onPress={() => openScreen({ screenId: "workspace-set-router" })}
          />
        </Notice>
      </View>
    );
  }

  const pendingAttentions = activeSet.attentions.filter((a) => a.status === "pending");
  const keyError = contractSubmitted && !contractKey.trim() ? "请输入契约标识。" : "";
  const bodyError = contractSubmitted && !contractBody.trim() ? "请输入契约内容。" : "";

  const handleSync = () =>
    action.run("sync", async () => {
      const { notifiedWorkers } = await syncSetContracts({ setId: activeSet.id });
      await refresh();
      action.toast.show(
        notifiedWorkers > 0
          ? `已向 ${notifiedWorkers} 个 Worker 广播共享契约`
          : "没有 Worker 接收广播：需要已连线且已派发任务的 Worker",
        { variant: notifiedWorkers > 0 ? "success" : "info" },
      );
    });

  const handleSaveContract = () =>
    action.run("contract", async () => {
      setContractSubmitted(true);
      const key = contractKey.trim();
      const body = contractBody.trim();
      if (!key || !body) return;
      await upsertContract({ setId: activeSet.id, key, body, updatedBy: "Developer" });
      setContractKey("");
      setContractBody("");
      setContractSubmitted(false);
      await refresh();
    });

  const handleResolve = (attentionId: string, decision: "allow" | "deny") =>
    action.run(`resolve:${attentionId}:${decision}`, async () => {
      await resolveAttention({ setId: activeSet.id, attentionId, decision });
      await refresh();
    });

  return (
    <View style={{ flex: 1, backgroundColor: ui.c.surface0 }}>
      <View
        accessibilityRole="tablist"
        style={{ flexDirection: "row", flexWrap: "wrap", borderBottomWidth: 1, borderBottomColor: ui.c.border, paddingHorizontal: 12 }}
      >
        {TABS.map(([id, label]) => {
          const selected = tab === id;
          return (
            <Press
              key={id}
              ui={ui}
              role="tab"
              state={{ selected }}
              onPress={() => setTab(id)}
              style={[ui.tab, { borderBottomColor: selected ? ui.c.accent : "transparent" }]}
            >
              <Text
                style={[
                  ui.tabText,
                  { color: selected ? ui.c.foreground : ui.c.foregroundMuted, fontWeight: selected ? "600" : "500" },
                ]}
              >
                {id === "attention" ? `${label} (${pendingAttentions.length})` : label}
              </Text>
            </Press>
          );
        })}
      </View>
      <ScrollView contentContainerStyle={{ padding, gap: 12 }}>
        {tab === "github" ? <GithubSettingsPanel set={activeSet} ui={ui} onSaved={refresh} /> : null}
        {tab === "workers" ? (
          <>
            <Button
              ui={ui}
              title="沿连线广播共享契约到所有 Worker"
              icon="Send"
              busy={action.busy === "sync"}
              disabled={action.busy !== null}
              onPress={handleSync}
            />
            {activeSet.members.map((m) => {
              const status = memberStatus(m);
              return (
                <View key={m.workspaceId} style={[ui.card, { padding: 12, gap: 8 }]}>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                    <Text style={ui.bodyStrong}>{m.alias}</Text>
                    <Pill ui={ui} tone="neutral" label={m.role} />
                    <Pill ui={ui} tone={status.tone} label={status.label} />
                  </View>
                  <Text style={ui.hint}>{m.lastReport || "等待路由派发"}</Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                    <Press
                      ui={ui}
                      role="button"
                      label={`跳转到工作空间 ${m.alias} 的对话`}
                      onPress={() => handleJump(m)}
                      style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: ui.compact ? 44 : 36 }}
                    >
                      <Text style={ui.body}>跳转到该工作空间对话</Text>
                      <Glyph name="ArrowUpRight" size={14} color={ui.c.foreground} />
                    </Press>
                    <Button
                      ui={ui}
                      title={m.wireEnabled ? "断开连线" : "接通连线"}
                      variant="ghost"
                      busy={action.busy === `wire:${m.workspaceId}`}
                      disabled={action.busy !== null}
                      onPress={() =>
                        action.run(`wire:${m.workspaceId}`, async () => {
                          await toggleWire({
                            setId: activeSet.id,
                            workspaceId: m.workspaceId,
                            enabled: !m.wireEnabled,
                          });
                          await refresh();
                        })
                      }
                    />
                  </View>
                </View>
              );
            })}
          </>
        ) : null}

        {tab === "contracts" ? (
          <>
            <View style={{ gap: 8 }}>
              <Text style={ui.label}>契约标识</Text>
              <TextInput
                accessibilityLabel="契约标识"
                placeholder="契约标识（如 API: POST /v1/rx/express-status）"
                placeholderTextColor={ui.c.foregroundMuted}
                style={[ui.input, keyError ? { borderColor: ui.c.statusDanger } : null]}
                value={contractKey}
                onChangeText={setContractKey}
              />
              {keyError ? (
                <Text accessibilityLiveRegion="polite" style={ui.error}>
                  {keyError}
                </Text>
              ) : null}
              <Text style={ui.label}>契约内容</Text>
              <TextInput
                accessibilityLabel="契约内容"
                placeholder="输入 Schema、字段约束或埋点属性..."
                placeholderTextColor={ui.c.foregroundMuted}
                multiline
                style={[ui.input, { minHeight: 64 }, bodyError ? { borderColor: ui.c.statusDanger } : null]}
                value={contractBody}
                onChangeText={setContractBody}
              />
              {bodyError ? (
                <Text accessibilityLiveRegion="polite" style={ui.error}>
                  {bodyError}
                </Text>
              ) : null}
              <Button
                ui={ui}
                title="保存共享契约"
                variant="primary"
                busy={action.busy === "contract"}
                disabled={action.busy !== null}
                onPress={handleSaveContract}
              />
            </View>
            {activeSet.contracts.length === 0 ? (
              <Notice ui={ui} icon="Waypoints" message="还没有共享契约。" />
            ) : (
              activeSet.contracts.map((c) => (
                <View key={c.id} style={[ui.card, { padding: 12, gap: 4 }]}>
                  <Text style={ui.bodyStrong}>{c.key}</Text>
                  <Text style={ui.hint}>来源：{c.updatedBy}</Text>
                  <Text style={ui.body}>{c.body}</Text>
                </View>
              ))
            )}
          </>
        ) : null}

        {tab === "attention" ? (
          pendingAttentions.length === 0 ? (
            <Notice ui={ui} icon="Waypoints" message="当前无待决阻塞项，Super-agent 正在自主推进。" />
          ) : (
            pendingAttentions.map((att) => (
              <View
                key={att.id}
                style={[ui.card, { padding: 12, gap: 8 }, { borderColor: ui.c.statusWarning }]}
              >
                <Text style={ui.title}>{att.title}</Text>
                <Text style={ui.body}>{att.detail}</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  <Button
                    ui={ui}
                    title="允许并继续"
                    variant="primary"
                    busy={action.busy === `resolve:${att.id}:allow`}
                    disabled={action.busy !== null}
                    onPress={() => handleResolve(att.id, "allow")}
                  />
                  <Button
                    ui={ui}
                    title="拒绝并退回"
                    variant="danger"
                    busy={action.busy === `resolve:${att.id}:deny`}
                    disabled={action.busy !== null}
                    onPress={() => handleResolve(att.id, "deny")}
                  />
                </View>
              </View>
            ))
          )
        ) : null}
      </ScrollView>
    </View>
  );
}
