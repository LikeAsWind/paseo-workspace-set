import { useState } from "react";
import { Text, View } from "react-native";
import type { WorkspaceSet } from "../shared/schema";
import { Button, type Ui } from "./ui";

type Contract = WorkspaceSet["contracts"][number];

/** Reading a saved contract never modifies the editor's draft. */
export function SharedContractsList({ ui, contracts, onEdit }: {
  ui: Ui;
  contracts: Contract[];
  onEdit?: (contract: Contract) => void;
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  return <View style={{ gap: 8 }}>
    <Text style={ui.label}>已保存契约（{contracts.length}）</Text>
    {contracts.length === 0 ? <Text style={ui.hint}>暂无已保存契约。</Text> : contracts.map(contract =>
      <View key={contract.id} style={[ui.inset, { padding: 12, gap: 8 }]}>
        <Text selectable style={ui.bodyStrong}>{contract.key}</Text>
        <Text style={ui.hint}>{contract.updatedBy} · {new Date(contract.updatedAt).toLocaleString()}</Text>
        <Text selectable={!!expanded[contract.id]} numberOfLines={expanded[contract.id] ? undefined : 3} style={ui.body}>{contract.body}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button ui={ui} size="sm" title={expanded[contract.id] ? "收起" : "展开全文"}
            onPress={() => setExpanded(previous => ({ ...previous, [contract.id]: !previous[contract.id] }))} />
          {onEdit ? <Button ui={ui} size="sm" title="编辑" onPress={() => onEdit(contract)} /> : null}
        </View>
      </View>)}
  </View>;
}
