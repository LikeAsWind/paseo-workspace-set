import { useRpc } from "@getpaseo/plugin/client";
import { Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import { deleteSetInfoRpc, deleteSetRpc } from "../shared/rpc";
import type { PluginState, WorkspaceSet } from "../shared/schema";
import { Button, Checkbox, errorMessage, type Ui } from "./ui";

function DeleteForm({ ui, set, onOpenChange, onDeleted, onFailed }: DeleteSetModalProps) {
  const preview = useRpc(deleteSetInfoRpc), remove = useRpc(deleteSetRpc);
  const [info, setInfo] = useState<{ sessions: number; openTickets: number; canArchiveCoordinator: boolean } | null>(null);
  const [name, setName] = useState("");
  const [archive, setArchive] = useState(set.deletion?.archiveCoordinator ?? false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(set.deletion?.error || "");
  const load = useCallback(async () => { setInfo(await preview({ setId: set.id })); }, [preview, set.id]);
  useEffect(() => { load().catch(error => setError(errorMessage(error))); }, [load]);
  return <Modal open title={`删除集合「${set.name}」`} onOpenChange={next => { if (!busy) onOpenChange(next); }}>
    <Modal.Content>
      <Text style={ui.body}>将停止整个集合的监听、协调会话和未结束工单，并解除插件绑定。</Text>
      {info ? <Text style={ui.label}>{info.sessions} 个协调会话 · {info.openTickets} 个未结束工单（含总任务）</Text> : <Text style={ui.hint}>正在读取删除范围…</Text>}
      <Text style={ui.hint}>保留业务 Workspace、项目代码、工作树、聊天和工单历史；删除前保存集合配置快照。</Text>
      {info?.canArchiveCoordinator ? <Checkbox ui={ui} checked={archive} onChange={value => { if (!busy) setArchive(value); }} accessibilityLabel="同时归档自动协调中心">
        <Text style={[ui.body, { flex: 1 }]}>同时归档自动创建的协调中心（含其中会话，历史保留）</Text>
      </Checkbox> : null}
      <Text style={ui.label}>输入集合名称以确认：{set.name}</Text>
      <TextInput accessibilityLabel="确认删除的集合名称" value={name} onChangeText={setName} editable={!busy} style={ui.input} />
      {error ? <Text accessibilityRole="alert" style={ui.error}>{error}</Text> : null}
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        {!info ? <Button ui={ui} title="重新读取" disabled={busy} onPress={() => { load().catch(error => setError(errorMessage(error))); }} /> : null}
        <Button ui={ui} title="取消" disabled={busy} onPress={() => onOpenChange(false)} />
        <Button ui={ui} title={set.deletion ? "重试删除" : "删除集合"} variant="danger" busy={busy} disabled={busy || !info || name.trim() !== set.name.trim()} onPress={async () => {
          setBusy(true); setError("");
          try {
            const state = await remove({ setId: set.id, archiveCoordinator: archive });
            onOpenChange(false); await onDeleted(state);
          } catch (error) {
            setError(errorMessage(error));
            await onFailed().catch(() => {});
          } finally { setBusy(false); }
        }} />
      </View>
    </Modal.Content>
  </Modal>;
}
interface DeleteSetModalProps {
  open: boolean; ui: Ui; set: WorkspaceSet; onOpenChange(open: boolean): void;
  onDeleted(state: PluginState): Promise<void>; onFailed(): Promise<void>;
}
export function DeleteSetModal(props: DeleteSetModalProps) {
  return props.open ? <DeleteForm key={props.set.id} {...props} /> : null;
}
