import { useRpc } from "@getpaseo/plugin/client";
import { Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text, View } from "react-native";
import { createSessionRpc, setListenerSessionRpc } from "../shared/rpc";
import type { WorkspaceSet } from "../shared/schema";
import type { SessionScope } from "./SessionScope";
import { Button, errorMessage, Glyph, Pill, Press, useAction, type Ui } from "./ui";

export function SessionPicker({ ui, set, scope, onSelect, onCreated, onUpdated, onReplaceCoordinator }: {
  ui: Ui; set: WorkspaceSet; scope: SessionScope; onSelect(scope: SessionScope): void;
  onCreated(set: WorkspaceSet): void; onUpdated(): Promise<void>;
  onReplaceCoordinator(): void;
}) {
  const create = useRpc(createSessionRpc), listen = useRpc(setListenerSessionRpc);
  const action = useAction();
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const [picker, setPicker] = useState<"session" | "scope" | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const sessions = set.sessions ?? [];
  const session = sessions.find(item => item.id === set.selectedSessionId) ?? sessions.find(item => item.id === set.defaultSessionId) ?? sessions[0];
  const listener = set.listenerSessionId === undefined ? set.defaultSessionId : set.listenerSessionId;
  const listenerName = sessions.find(item => item.id === listener)?.name;
  const rootLabel = session?.mode === "collection" ? "总协调器" : "主协调器";
  const projects = Object.keys(session?.projects ?? {}).map(id => ({
    id,
    name: (set.collectionMembers ?? set.members).find(member => member.workspaceId === id)?.alias ?? id,
  }));
  const currentProject = projects.find(project => project.id === scope.projectId);
  const scopeLabel = currentProject?.name ?? rootLabel;

  const select = (next: SessionScope) => {
    setPicker(null);
    if (next.sessionId === session?.id && next.projectId === scope.projectId) return;
    setSettingsOpen(false);
    onSelect(next);
  };
  const closeCreate = () => {
    if (action.busy === "create") return;
    setCreating(false);
    setName("");
    setCreateError("");
  };
  const submitCreate = () => {
    const title = name.trim();
    if (!title || action.busy !== null) return;
    void action.run("create", async () => {
      setCreateError("");
      const result = await create({ setId: set.id, name: title }).catch(error => {
        setCreateError(errorMessage(error));
        return null;
      });
      if (!result) return;
      setCreating(false);
      setName("");
      if (result.warning) action.toast.show(result.warning, { variant: "warning" });
      onCreated(result);
    });
  };

  const choices = picker === "session" ? sessions.map(item => ({
    id: item.id,
    label: item.name,
    detail: listener === item.id ? "接收 GitHub 新任务" : undefined,
    current: item.id === session?.id,
    scope: { sessionId: item.id },
  })) : session ? [{
    id: "root",
    label: rootLabel,
    detail: "查看整个协调会话",
    current: !scope.projectId,
    scope: { sessionId: session.id },
  }, ...projects.map(project => ({
    id: project.id,
    label: project.name,
    detail: "项目协调器",
    current: project.id === scope.projectId,
    scope: { sessionId: session.id, projectId: project.id },
  }))] : [];

  return <View style={{ gap: 8 }}>
    {session ? <>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <View style={{ flex: 1.25, minWidth: 138, gap: 4 }}>
          <Text style={ui.label}>协调会话</Text>
          <SelectionField ui={ui} value={session.name} icon="MessagesSquare" onPress={sessions.length > 1 ? () => setPicker("session") : undefined} accessibilityLabel={`切换会话，当前为 ${session.name}`} />
        </View>
        <View style={{ flex: 1, minWidth: 122, gap: 4 }}>
          <Text style={ui.label}>查看范围</Text>
          <SelectionField ui={ui} value={scopeLabel} icon="Network" onPress={projects.length > 0 ? () => setPicker("scope") : undefined} accessibilityLabel={`切换查看范围，当前为 ${scopeLabel}`} />
        </View>
        <View style={{ flexDirection: "row", gap: 6, alignSelf: "flex-end", alignItems: "center", minHeight: 36 }}>
          <Button ui={ui} size="sm" title={settingsOpen ? "收起设置" : "会话设置"} icon="Settings2" variant="ghost" onPress={() => setSettingsOpen(open => !open)} />
          <Button ui={ui} size="sm" title="新建会话" icon="Plus" disabled={action.busy !== null} onPress={() => setCreating(true)} />
        </View>
      </View>
      {settingsOpen ? (
        <View style={[ui.inset, { padding: 12, gap: 10 }]}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <Text style={ui.hint}>本会话并发 {set.effectiveMaxWorkers ?? set.maxConcurrentWorkers} · {session.workspaceIds.map(id => {
              const archived = session.archivedMembers?.find(m => m.workspaceId === id);
              const name = (set.collectionMembers ?? set.members).find(m => m.workspaceId === id)?.alias;
              return archived ? archived.alias + "（已移出）" : name ?? "历史项目";
            }).join("、")}</Text>
            <Text style={[ui.hint, { flexGrow: 1 }]}>{listenerName ? `GitHub 新任务接收会话：${listenerName}` : "暂无会话接收 GitHub 新任务"}</Text>
            <Button ui={ui} size="sm" title={listener === session.id ? "停止接收" : "设为接收会话"} busy={action.busy === "listen"} disabled={action.busy !== null} onPress={() => action.run("listen", async () => {
              await listen({ setId: set.id, sessionId: listener === session.id ? null : session.id });
              await onUpdated();
            })} />
          </View>
          <View style={{ alignItems: "flex-start" }}>
            <Button ui={ui} size="sm" title="更换主协调器" icon="Link" variant="ghost" onPress={onReplaceCoordinator} />
          </View>
        </View>
      ) : null}
    </> : (
      <View style={{ alignItems: "flex-start", gap: 10 }}>
        <Text style={ui.hint}>创建协调会话后，即可向团队派发任务。</Text>
        <Button ui={ui} title="创建第一个协调会话" icon="Plus" variant="primary" onPress={() => setCreating(true)} />
      </View>
    )}
    <Modal open={creating} title="创建协调会话" onOpenChange={open => { if (!open) closeCreate(); }}>
      <Modal.Content>
        <Text style={ui.body}>自动创建主协调器。{(set.collectionMembers ?? set.members).length > 1 ? "项目协调器在首次收到该会话的委派时创建。" : "主协调器会直接向项目派发工单。"}</Text>
        <View style={{ gap: 6 }}>
          <Text style={ui.label}>会话名称</Text>
          <TextInput autoFocus accessibilityLabel="会话名称" placeholder="例如：订单功能开发" maxLength={100} editable={action.busy !== "create"} value={name} onChangeText={setName} onSubmitEditing={submitCreate} returnKeyType="done" style={ui.input} />
          {createError ? <Text accessibilityRole="alert" style={ui.error}>{createError}</Text> : null}
        </View>
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
          <Button ui={ui} title="取消" variant="ghost" disabled={action.busy === "create"} onPress={closeCreate} />
          <Button ui={ui} title={action.busy === "create" ? "正在创建…" : "创建会话"} variant="primary" disabled={!name.trim() || action.busy !== null} busy={action.busy === "create"} onPress={submitCreate} />
        </View>
      </Modal.Content>
    </Modal>
    <Modal open={picker !== null} title={picker === "session" ? "切换协调会话" : "切换查看范围"} onOpenChange={open => { if (!open) setPicker(null); }}>
      <Modal.Content>
        {choices.map(choice => (
          <Press key={choice.id} ui={ui} role="button" label={choice.label} state={{ selected: choice.current }} onPress={() => select(choice.scope)} style={[ui.inset, { padding: 12, gap: 8, flexDirection: "row", alignItems: "center", borderColor: choice.current ? ui.c.accent : ui.c.border }]}>
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <Text style={ui.bodyStrong}>{choice.label}</Text>
              {choice.detail ? <Text style={ui.hint}>{choice.detail}</Text> : null}
            </View>
            {choice.current ? <Pill ui={ui} tone="success" label="当前" /> : null}
          </Press>
        ))}
      </Modal.Content>
    </Modal>
  </View>;
}

function SelectionField({ ui, value, icon, accessibilityLabel, onPress }: {
  ui: Ui; value: string; icon: string; accessibilityLabel: string; onPress?: () => void;
}) {
  const style = [ui.inset, { flexDirection: "row" as const, alignItems: "center" as const, minHeight: ui.compact ? 42 : 36, paddingHorizontal: 10, gap: 8 }];
  const content = <>
    <Glyph name={icon} size={15} color={ui.c.accent} />
    <Text numberOfLines={1} style={[ui.bodyStrong, { flex: 1, minWidth: 0 }]}>{value}</Text>
  </>;
  return onPress ? (
    <Press ui={ui} role="button" label={accessibilityLabel} onPress={onPress} style={style}>
      {content}
      <Glyph name="ChevronDown" size={15} color={ui.c.foregroundMuted} />
    </Press>
  ) : <View style={style}>{content}</View>;
}
