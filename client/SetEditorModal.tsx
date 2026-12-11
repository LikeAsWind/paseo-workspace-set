import { Modal, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text, View } from "react-native";
import { DEFAULT_WORKER_RULE, WORKER_RULE_TEMPLATE, type WorkspaceRole, type WorkspaceSet } from "../shared/schema";
import { Button, Checkbox, Pill, Switch, useAction, type Ui } from "./ui";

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
    backgroundWorkers: boolean;
    maxConcurrentWorkers?: number;
    members: Array<{
      workspaceId: string;
      alias: string;
      cwd: string;
      role: WorkspaceRole;
      intentRule?: string;
      workerRule?: string;
    }>;
  }) => Promise<void>;
}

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
  const [maxWorkers, setMaxWorkers] = useState(String(initialSet?.maxConcurrentWorkers ?? 4));
  const [selected, setSelected] = useState<Record<string, { intentRule: string; workerRule: string }>>(() => {
    const map: Record<string, { intentRule: string; workerRule: string }> = {};
    for (const m of initialSet?.members ?? []) {
      map[m.workspaceId] = {
        intentRule: m.intentRule || DEFAULT_WORKER_RULE,
        workerRule: m.workerRule ?? "",
      };
    }
    return map;
  });
  const [submitted, setSubmitted] = useState(false);
  const action = useAction();

  const members = Object.entries(selected).map(([workspaceId, cfg]) => {
    const ws = hostWorkspaces.find((w) => w.id === workspaceId);
    const prev = initialSet?.members.find((m) => m.workspaceId === workspaceId);
    return {
      workspaceId,
      alias: ws?.name || prev?.alias || workspaceId,
      cwd: ws?.directory || ws?.cwd || prev?.cwd || "",
      role: "worker" as const,
      intentRule: cfg.intentRule.trim() || DEFAULT_WORKER_RULE,
      workerRule: cfg.workerRule.trim(),
    };
  });
  const nameError = submitted && !name.trim() ? "请输入集合名称。" : "";
  const membersError = submitted && members.length === 0 ? "请至少选择一个 Worker 工作区。" : "";
  // A workspace without a directory cannot be saved; the contract requires a non-empty `cwd`.
  const cwdMissing = submitted && members.some((m) => !m.cwd);

  const handleSave = async () => {
    setSubmitted(true);
    const trimmed = name.trim();
    if (!trimmed || members.length === 0 || members.some((m) => !m.cwd)) return;
    const concurrency = Number(maxWorkers);
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16) {
      action.toast.error("最大并发 Worker 必须是 1–16 的整数");
      return;
    }
    const saved = await action.run("save", () =>
      onSave({
        id: initialSet?.id,
        name: trimmed,
        backgroundWorkers,
        maxConcurrentWorkers: concurrency,
        members,
      }),
    );
    if (saved) onOpenChange(false);
  };

  return (
    <Modal.Content scrollable={false} contentContainerStyle={{ padding: 0, gap: 0 }}>
      <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ padding: 16, gap: 16 }}>
        <View style={{ gap: 6 }}>
          <Text style={ui.label}>集合名称</Text>
          <TextInput
            accessibilityLabel="集合名称"
            placeholder="输入集合名称（例如：全栈协同工作区）"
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

        {!initialSet ? <Text style={ui.hint}>集合保存项目配置；新建协调会话时自动创建协调中心，可在左侧 Workspaces 查看。</Text> : null}

        <View style={{ gap: 6 }}>
          <Text style={ui.label}>最大并发 Worker（1–16）</Text>
          <TextInput accessibilityLabel="最大并发 Worker" keyboardType="numeric" style={ui.input} value={maxWorkers} onChangeText={setMaxWorkers} />
        </View>
        <View style={[ui.inset, { padding: 12 }]}>
          <Switch
            ui={ui}
            value={backgroundWorkers}
            accessibilityLabel="后台静默运行 Worker"
            label="后台静默运行 Worker"
            detail="启用后 Worker 在独立 Git 工作树中静默执行并通过报告回传进度"
            onChange={setBackgroundWorkers}
          />
        </View>

        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={ui.label}>参与协同的项目工作区</Text>
            <Pill ui={ui} tone="muted" label={`已选 ${members.length} 个`} />
          </View>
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
            const cfg = selected[ws.id];
            const isChecked = cfg !== undefined;
            return (
              <View
                key={ws.id}
                style={[ui.inset, { padding: 10, gap: 8 }, isChecked && { borderColor: ui.c.accent }]}
              >
                <Checkbox
                  ui={ui}
                  checked={isChecked}
                  accessibilityLabel={`选择工作区 ${ws.name || ws.id}`}
                  onChange={() =>
                    setSelected((prev) => {
                      const next = { ...prev };
                      if (next[ws.id] !== undefined) {
                        delete next[ws.id];
                      } else {
                        next[ws.id] = { intentRule: DEFAULT_WORKER_RULE, workerRule: "" };
                      }
                      return next;
                    })
                  }
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <Text style={ui.bodyStrong}>{ws.name || ws.id}</Text>
                      {isChecked ? <Pill ui={ui} tone="neutral" label="执行节点" /> : null}
                    </View>
                    <Text numberOfLines={1} style={ui.hint}>
                      {ws.directory || ws.cwd || "没有可用目录"}
                    </Text>
                  </View>
                </Checkbox>
                {isChecked ? (
                  <View style={{ gap: 10, paddingLeft: 4 }}>
                    <View style={{ gap: 4 }}>
                      <Text style={ui.label}>路由职责说明（供 Orchestrator 识别派发）</Text>
                      <TextInput
                        accessibilityLabel={`${ws.name || ws.id} 路由职责说明`}
                        placeholder={DEFAULT_WORKER_RULE}
                        placeholderTextColor={ui.c.foregroundMuted}
                        style={ui.input}
                        value={cfg.intentRule}
                        onChangeText={(nextRule) =>
                          setSelected({ ...selected, [ws.id]: { ...cfg, intentRule: nextRule } })
                        }
                      />
                    </View>
                    <View style={{ gap: 4 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                        <Text style={ui.label}>项目执行规范 / 兜底 AGENTS.md（选填，仅注入该项目的 Worker）</Text>
                        <Button
                          ui={ui}
                          size="sm"
                          variant="ghost"
                          title={cfg.workerRule.trim() ? "重置 6 段式模板" : "填入 6 段式模板"}
                          onPress={() =>
                            setSelected({ ...selected, [ws.id]: { ...cfg, workerRule: WORKER_RULE_TEMPLATE } })
                          }
                        />
                      </View>
                      <TextInput
                        multiline
                        accessibilityLabel={`${ws.name || ws.id} 项目执行规范`}
                        placeholder="留空则仅读取仓库 AGENTS.md；空仓库或无 AGENTS.md 时可在此填写项目定位、技术栈、命令、目录边界与验收门槛。"
                        placeholderTextColor={ui.c.foregroundMuted}
                        style={[ui.input, { minHeight: 110, textAlignVertical: "top" }]}
                        value={cfg.workerRule}
                        onChangeText={(nextWorkerRule) =>
                          setSelected({ ...selected, [ws.id]: { ...cfg, workerRule: nextWorkerRule } })
                        }
                      />
                    </View>
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      </ScrollView>

      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          justifyContent: "flex-end",
          gap: 8,
          padding: 16,
          borderTopWidth: 1,
          borderTopColor: ui.c.border,
        }}
      >
        <Button ui={ui} title="取消" onPress={() => onOpenChange(false)} disabled={action.busy !== null} />
        <Button
          ui={ui}
          title={initialSet ? "保存集合" : "创建集合"}
          variant="primary"
          icon="Check"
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
      title={initialSet ? "编辑 Workspace Set 作用域" : "新建 Workspace Set"}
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
