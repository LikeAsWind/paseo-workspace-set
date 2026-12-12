import { TextInput, Modal } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { resolveAttentionRpc } from "../shared/rpc";
import type { AttentionItem } from "../shared/schema";
import { approvalDetail } from "./approval-detail";
import { useSessionRpc } from "./SessionScope";
import { Button, Notice, Pill, type Ui, type useAction } from "./ui";

function RequestDetails({ ui, item }: { ui: Ui; item: AttentionItem }) {
  const [expanded, setExpanded] = useState(false);
  const { tool, summary, reason, fields, raw } = approvalDetail(item);
  return <>
    {tool || summary ? (
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
        {tool ? <Pill ui={ui} tone="neutral" label={tool} /> : null}
        {summary ? <Text selectable style={[ui.body, { flex: 1 }]}>{summary}</Text> : null}
      </View>
    ) : null}
    {reason ? <Text selectable style={ui.hint}>审批原因 · {reason}</Text> : null}
    {fields.map(({ label, value }) => (
      <View key={label} style={{ gap: 4 }}>
        <Text style={ui.label}>{label}</Text>
        <ScrollView nestedScrollEnabled style={{ maxHeight: 180, backgroundColor: ui.c.surface2, borderRadius: 8 }}>
          <Text selectable style={[ui.body, { padding: 10, fontSize: 13, fontFamily: "monospace" }]}>{value}</Text>
        </ScrollView>
      </View>
    ))}
    {raw ? (
      <View style={{ gap: 6 }}>
        <Button ui={ui} size="sm" variant="ghost" title={expanded ? "收起完整请求" : "查看完整请求"}
          icon={expanded ? "ChevronUp" : "ChevronDown"} onPress={() => setExpanded(!expanded)} />
        {expanded ? (
          <ScrollView nestedScrollEnabled style={{ maxHeight: 220 }}>
            <Text selectable style={ui.hint}>{raw}</Text>
          </ScrollView>
        ) : null}
      </View>
    ) : null}
  </>;
}

export function PendingApprovals({ ui, setId, items, action, onRefresh, onOpenAgent, modal }: {
  ui: Ui;
  setId: string;
  items: AttentionItem[];
  action: ReturnType<typeof useAction>;
  onRefresh: () => Promise<void>;
  onOpenAgent: (id: string) => void;
  modal?: { open: boolean; onOpenChange: (open: boolean) => void };
}) {
  const resolve = useSessionRpc(resolveAttentionRpc);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const decide = (attentionId: string, decision: "allow" | "deny") =>
    action.run(`resolve:${attentionId}:${decision}`, async () => {
      await resolve({ setId, attentionId, decision, message: notes[attentionId]?.trim() || undefined });
      await onRefresh();
    });

  const list = items.length === 0 ? (
    <Notice ui={ui} icon="ShieldCheck" message="当前查看范围内没有待处理的审批。" />
  ) : (
    <View style={{ gap: 10 }}>
      {items.map(item => (
        <View key={item.id} style={[ui.inset, { padding: 12, gap: 10, borderColor: ui.c.statusWarning }]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text style={[ui.bodyStrong, { flex: 1 }]}>{item.title}</Text>
            <Pill ui={ui} tone="warning" label={item.plan ? "计划审批" : item.source === "brief" ? "征求意见" : "待审批"} />
          </View>
          <RequestDetails ui={ui} item={item} />
          {item.inConversationOnly ? (
            <Button ui={ui} size="sm" title="在对话中处理" icon="ArrowUpRight"
              onPress={() => { modal?.onOpenChange(false); onOpenAgent(item.agentId); }} />
          ) : <>
            <TextInput accessibilityLabel={`审批备注 ${item.title}`} style={ui.input}
              placeholder={item.source === "brief" ? "审批备注（可选）" : "拒绝原因（可选）"}
              placeholderTextColor={ui.c.foregroundMuted} value={notes[item.id] ?? ""}
              onChangeText={value => setNotes(prev => ({ ...prev, [item.id]: value }))} />
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <Button ui={ui} size="sm" title="允许并继续" variant="primary" icon="Check"
                busy={action.busy === `resolve:${item.id}:allow`} disabled={action.busy !== null}
                onPress={() => decide(item.id, "allow")} />
              <Button ui={ui} size="sm" title="拒绝并退回" variant="danger" icon="X"
                busy={action.busy === `resolve:${item.id}:deny`} disabled={action.busy !== null}
                onPress={() => decide(item.id, "deny")} />
            </View>
          </>}
        </View>
      ))}
    </View>
  );
  return <>
    {list}
    {modal ? (
      <Modal {...modal} title={`待决审批（${items.length}）`}>
        <Modal.Content>{list}</Modal.Content>
      </Modal>
    ) : null}
  </>;
}
