import { Text, View } from "react-native";
import type { WorkspaceMember, WorkspaceSet } from "../shared/schema";
import { Glyph, memberStatus, Pill, Press, Switch, type Ui } from "./ui";

interface MagpieWireViewProps {
  ui: Ui;
  set: WorkspaceSet;
  onJumpWorkspace: (member: WorkspaceMember) => void;
  onToggleWire: (workspaceId: string, nextEnabled: boolean) => void;
}

export function MagpieWireView({ ui, set, onJumpWorkspace, onToggleWire }: MagpieWireViewProps) {
  const c = ui.c;
  const wired = set.members.filter((m) => m.wireEnabled).length;
  return (
    <View style={[ui.card, { padding: ui.compact ? 12 : 16, gap: 12 }]}>
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 8,
        }}
      >
        <Text style={ui.label}>MAGPIE ROUTING STAGE · {set.name}</Text>
        <Text style={ui.hint}>
          {wired}/{set.members.length} 已连线
        </Text>
      </View>

      {/* 3-Column Routing Flow */}
      <View
        style={{
          flexDirection: ui.compact ? "column" : "row",
          alignItems: ui.compact ? "stretch" : "center",
          gap: ui.compact ? 10 : 14,
        }}
      >
        {/* Col 1: Orchestrator Hub */}
        <View style={[ui.inset, { flex: ui.compact ? undefined : 1, padding: 12, gap: 4 }]}>
          <Text style={ui.label}>INPUT · GOAL</Text>
          <Text style={ui.bodyStrong}>Super-agent 协调者</Text>
          <Text style={ui.hint}>
            {set.orchestratorAgentId
              ? `Agent: ${set.orchestratorAgentId.slice(0, 8)}...`
              : "未绑定协调会话"}
          </Text>
        </View>

        {/* Col 2: Intent Rules */}
        <View style={[ui.inset, { flex: ui.compact ? undefined : 1.2, padding: 12, gap: 6 }]}>
          <Text style={ui.label}>PASEO HOOK ROUTER (BY INTENT)</Text>
          {set.members.map((m) => (
            <View
              key={`rule-${m.workspaceId}`}
              style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}
            >
              <Text style={[ui.body, m.wireEnabled ? null : { color: c.foregroundMuted }]}>
                {m.intentRule}
              </Text>
              <Text style={[ui.label, { color: m.wireEnabled ? c.foreground : c.foregroundMuted }]}>
                {m.wireEnabled ? `→ ${m.role}` : "→ 已断开"}
              </Text>
            </View>
          ))}
        </View>

        {/* Col 3: Target Workspaces */}
        <View style={{ flex: ui.compact ? undefined : 1.3, gap: 8 }}>
          {set.members.map((m) => {
            const status = memberStatus(m);
            const paused = m.wireEnabled && m.manuallyStopped;
            return (
              <View
                key={`target-${m.workspaceId}`}
                style={[
                  ui.inset,
                  { padding: 12, gap: 8 },
                  status.tone === "warning" && { borderColor: c.statusWarning },
                ]}
              >
                <Switch
                  ui={ui}
                  value={m.wireEnabled}
                  accessibilityLabel={`${m.alias} 的连线`}
                  label={m.alias}
                  detail={paused ? "断开后重新接通即可恢复派发。" : undefined}
                  onChange={(enabled) => onToggleWire(m.workspaceId, enabled)}
                />
                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                  <Pill ui={ui} tone="neutral" label={m.role} />
                  <Pill ui={ui} tone={status.tone} label={status.label} />
                  <Press
                    ui={ui}
                    role="button"
                    label={`跳转到工作空间 ${m.alias}`}
                    onPress={() => onJumpWorkspace(m)}
                    style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: ui.compact ? 44 : 36 }}
                  >
                    <Text style={ui.body}>跳转到工作空间</Text>
                    <Glyph name="ArrowUpRight" size={14} color={c.foreground} />
                  </Press>
                </View>
              </View>
            );
          })}
        </View>
      </View>
    </View>
  );
}
