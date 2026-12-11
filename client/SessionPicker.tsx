import { useRpc } from "@getpaseo/plugin/client";
import { TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text, View } from "react-native";
import { createSessionRpc, setListenerSessionRpc } from "../shared/rpc";
import type { WorkspaceSet } from "../shared/schema";
import type { SessionScope } from "./SessionScope";
import { Button, useAction, type Ui } from "./ui";

export function SessionPicker({ ui, set, scope, onSelect, onCreated, onUpdated }: {
  ui: Ui; set: WorkspaceSet; scope: SessionScope; onSelect(scope: SessionScope): void;
  onCreated(set: WorkspaceSet): void; onUpdated(): Promise<void>;
}) {
  const create = useRpc(createSessionRpc), listen = useRpc(setListenerSessionRpc);
  const action = useAction();
  const [name, setName] = useState("");
  const session = set.sessions?.find(item => item.id === set.selectedSessionId);
  const listener = set.listenerSessionId === undefined ? set.defaultSessionId : set.listenerSessionId;
  return <View style={[ui.card, { padding: 14, gap: 10 }]}>
    <Text style={ui.title}>协调会话</Text>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {set.sessions?.map(item => <Button key={item.id} ui={ui} size="sm" title={item.name + (listener === item.id ? " · 接收新任务" : "")} variant={item.id === set.selectedSessionId ? "primary" : "ghost"} onPress={() => onSelect({ sessionId: item.id })} />)}
      {!set.sessions?.length ? <Text style={ui.hint}>尚无会话，新建后即可开始调度。</Text> : null}
    </View>
    <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
      <TextInput accessibilityLabel="新会话名称" placeholder="会话名称" value={name} onChangeText={setName} style={[ui.input, { flex: 1 }]} />
      <Button ui={ui} size="sm" title="新建会话" disabled={!name.trim() || action.busy !== null} busy={action.busy === "create"} onPress={() => action.run("create", async () => {
        const result = await create({ setId: set.id, name: name.trim() }); setName(""); onCreated(result);
        if (result.warning) action.toast.show(result.warning, { variant: "warning" });
      })} />
    </View>
    {session ? <>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Button ui={ui} size="sm" title={session.mode === "collection" ? "总协调器" : "主协调器"} variant={!scope.projectId ? "primary" : "ghost"} onPress={() => onSelect({ sessionId: session.id })} />
        {Object.keys(session.projects).map(id => <Button key={id} ui={ui} size="sm" title={`${(set.collectionMembers || set.members).find(member => member.workspaceId === id)?.alias || id} · 项目协调器`} variant={scope.projectId === id ? "primary" : "ghost"} onPress={() => onSelect({ sessionId: session.id, projectId: id })} />)}
        <Button ui={ui} size="sm" title={listener === session.id ? "停止接收新任务" : "设为新任务接收者"} disabled={action.busy !== null} onPress={() => action.run("listen", async () => { await listen({ setId: set.id, sessionId: listener === session.id ? null : session.id }); await onUpdated(); })} />
      </View>
      <Text style={ui.hint}>{session.mode === "collection" ? "总协调器 → 项目协调器 → 多个 Worker" : "协调器 → 多个 Worker"} · 工单与历史按会话隔离</Text>
    </> : null}
  </View>;
}
