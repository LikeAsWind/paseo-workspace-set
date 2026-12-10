import { Modal, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text, View } from "react-native";
import { ROLE_DEFAULT_RULES, type WorkspaceRole, type WorkspaceSet } from "../shared/schema";
import { Button, Chip, Checkbox, Switch, useAction, type Ui } from "./ui";

interface HostWorkspaceItem {
  id: string;
  name?: string | null;
  directory?: string;
  cwd?: string;
}

interface SetEditorModalProps {
  open: boolean;
  initialSet?: WorkspaceSet;
  hostWorkspaces: HostWorkspaceItem[];
  onOpenChange: (open: boolean) => void;
  onSave: (payload: {
    id?: string;
    name: string;
    orchestratorWorkspaceId: string;
    backgroundWorkers: boolean;
    members: Array<{
      workspaceId: string;
      alias: string;
      cwd: string;
      role: WorkspaceRole;
      intentRule?: string;
    }>;
  }) => Promise<void>;
}

const ROLES: WorkspaceRole[] = ["frontend", "backend", "mobile", "agent", "shared"];

// The form mounts only while the modal is open, so every open starts from `initialSet`.
function EditorForm({
  ui,
  initialSet,
  hostWorkspaces,
  onOpenChange,
  onSave,
}: {
  ui: Ui;
  initialSet?: WorkspaceSet;
  hostWorkspaces: HostWorkspaceItem[];
  onOpenChange: SetEditorModalProps["onOpenChange"];
  onSave: SetEditorModalProps["onSave"];
}) {
  const [name, setName] = useState(initialSet?.name ?? "");
  const [backgroundWorkers, setBackgroundWorkers] = useState(initialSet?.backgroundWorkers ?? true);
  const [selected, setSelected] = useState<Record<string, WorkspaceRole>>(() => {
    const map: Record<string, WorkspaceRole> = {};
    for (const m of initialSet?.members ?? []) {
      map[m.workspaceId] = m.role;
    }
    return map;
  });
  const [submitted, setSubmitted] = useState(false);
  const action = useAction();

  const members = Object.entries(selected).map(([workspaceId, role]) => {
    const ws = hostWorkspaces.find((w) => w.id === workspaceId);
    return {
      workspaceId,
      alias: ws?.name || workspaceId,
      cwd: ws?.directory || ws?.cwd || "",
      role,
      intentRule: ROLE_DEFAULT_RULES[role],
    };
  });
  const nameError = submitted && !name.trim() ? "请输入集合名称。" : "";
  const membersError = submitted && members.length === 0 ? "请至少选择一个工作区。" : "";
  // A workspace without a directory cannot be saved; the contract requires a non-empty `cwd`.
  const cwdMissing = submitted && members.some((m) => !m.cwd);

  const handleSave = async () => {
    setSubmitted(true);
    const trimmed = name.trim();
    if (!trimmed || members.length === 0 || members.some((m) => !m.cwd)) return;
    const saved = await action.run("save", () =>
      onSave({
        id: initialSet?.id,
        name: trimmed,
        orchestratorWorkspaceId: initialSet?.orchestratorWorkspaceId || hostWorkspaces[0]?.id || "",
        backgroundWorkers,
        members,
      }),
    );
    if (saved) onOpenChange(false);
  };

  return (
    <Modal.Content scrollable={false} contentContainerStyle={{ padding: 0, gap: 0 }}>
      <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ padding: 16, gap: 12 }}>
        <View style={{ gap: 4 }}>
          <Text style={ui.label}>集合名称</Text>
          <TextInput
            accessibilityLabel="集合名称"
            placeholder="输入集合名称（例如：医药电商全栈重构）"
            placeholderTextColor={ui.c.foregroundMuted}
            style={[ui.input, nameError ? { borderColor: ui.c.statusDanger } : null]}
            value={name}
            onChangeText={setName}
          />
          {nameError ? (
            <Text accessibilityLiveRegion="polite" style={ui.error}>
              {nameError}
            </Text>
          ) : null}
        </View>

        <Switch
          ui={ui}
          value={backgroundWorkers}
          accessibilityLabel="后台静默运行 Worker"
          label="后台静默运行 Worker"
          detail="(background: true)"
          onChange={setBackgroundWorkers}
        />

        <View style={{ gap: 8 }}>
          <Text style={ui.label}>参与调度的工作区</Text>
          {/* Above the list, where a narrow screen shows it without scrolling. */}
          {membersError ? (
            <Text accessibilityLiveRegion="polite" style={ui.error}>
              {membersError}
            </Text>
          ) : null}
          {cwdMissing ? (
            <Text accessibilityLiveRegion="polite" style={ui.error}>
              有工作区没有可用目录，请取消选择后再保存。
            </Text>
          ) : null}
          {hostWorkspaces.map((ws) => {
            const role = selected[ws.id];
            const isChecked = Boolean(role);
            return (
              <View
                key={ws.id}
                style={[ui.inset, { padding: 8, gap: 4 }, isChecked && { borderColor: ui.c.accent }]}
              >
                <Checkbox
                  ui={ui}
                  checked={isChecked}
                  accessibilityLabel={`选择工作区 ${ws.name || ws.id}`}
                  onChange={() =>
                    setSelected((prev) => {
                      const next = { ...prev };
                      if (next[ws.id]) {
                        delete next[ws.id];
                      } else {
                        next[ws.id] = "shared";
                      }
                      return next;
                    })
                  }
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={ui.body}>{ws.name || ws.id}</Text>
                    <Text numberOfLines={1} style={ui.hint}>
                      {ws.directory || ws.cwd || "没有可用目录"}
                    </Text>
                  </View>
                </Checkbox>
                {isChecked ? (
                  <View
                    accessibilityRole="radiogroup"
                    accessibilityLabel={`工作区 ${ws.name || ws.id} 的角色`}
                    style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingVertical: 4 }}
                  >
                    {ROLES.map((r) => (
                      <Chip
                        key={r}
                        ui={ui}
                        label={r}
                        selected={role === r}
                        onPress={() => setSelected({ ...selected, [ws.id]: r })}
                      />
                    ))}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      </ScrollView>

      <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8, padding: 16 }}>
        <Button ui={ui} title="取消" onPress={() => onOpenChange(false)} disabled={action.busy !== null} />
        <Button
          ui={ui}
          title="保存集合"
          variant="primary"
          busy={action.busy === "save"}
          disabled={action.busy !== null}
          onPress={handleSave}
        />
      </View>
    </Modal.Content>
  );
}

export function SetEditorModal({
  open,
  initialSet,
  hostWorkspaces,
  onOpenChange,
  onSave,
  ui,
}: SetEditorModalProps & { ui: Ui }) {
  return (
    <Modal
      open={open}
      title={initialSet ? "调整 Workspace Set 作用域" : "新建 Workspace Set"}
      onOpenChange={onOpenChange}
    >
      {open ? (
        <EditorForm
          key={initialSet?.id ?? "new"}
          ui={ui}
          initialSet={initialSet}
          hostWorkspaces={hostWorkspaces}
          onOpenChange={onOpenChange}
          onSave={onSave}
        />
      ) : null}
    </Modal>
  );
}
