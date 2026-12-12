import { TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text, View } from "react-native";
import type { Delivery } from "../../shared/console";
import { acceptDeliveryRpc, consoleDeliveryRpc } from "../../shared/rpc";
import { useSessionRpc } from "../SessionScope";
import { Button, useAction, type Ui } from "../ui";

function Evidence({ ui, setId, item, reload }: { ui: Ui; setId: string; item: Delivery; reload: () => Promise<void> }) {
  const accept = useSessionRpc(acceptDeliveryRpc);
  const [verification, setVerification] = useState("");
  const [reason, setReason] = useState("");
  const action = useAction();
  const receipt = item.acceptance;
  const needsReason = !item.totalFiles;
  return (
    <View style={[ui.inset, { padding: 12, gap: 8 }]}>
      <Text style={ui.bodyStrong}>
        {item.project} · {item.title}
      </Text>
      <Text style={ui.hint}>
        {item.reported ? "已回报" : "等待回报"} · {receipt ? "已验收" : "待验收"} ·{" "}
        {item.integrated === undefined ? "集成状态未确认" : (item.integrated ? "已集成到 " : "未集成到 ") + item.targetBranch}
      </Text>
      {item.summary ? (
        <Text selectable style={ui.body}>
          {item.summary}
        </Text>
      ) : null}
      {item.directory ? (
        <Text selectable style={ui.hint}>
          {item.directory}
        </Text>
      ) : null}
      {item.error ? (
        <Text selectable style={ui.error}>
          {item.error}
        </Text>
      ) : (
        <>
          <Text selectable style={ui.body}>
            {item.branch || "分离的 HEAD"} · {item.base?.slice(0, 10) ?? "基准未知"} → {item.head?.slice(0, 10)}
          </Text>
          <Text style={ui.hint}>
            {item.totalFiles} 个改动文件{item.totalFiles > item.files.length ? "（仅列前 100 个）" : ""}
          </Text>
          {item.files.length ? (
            <Text selectable style={ui.body}>
              {item.files.join("\n")}
            </Text>
          ) : null}
          {item.dirty ? <Text style={ui.error}>存在未提交的改动，提交并刷新后才能验收。</Text> : null}
          {!item.base ? <Text style={ui.hint}>历史任务未记录基准提交，请手动核对。</Text> : null}
          {receipt ? (
            <>
              <Text selectable style={ui.body}>
                验证记录 · {receipt.verification}
              </Text>
              {receipt.noChangeReason ? <Text style={ui.body}>无需改动 · {receipt.noChangeReason}</Text> : null}
              <Text style={ui.hint}>验收于 {new Date(receipt.at).toLocaleString()}</Text>
            </>
          ) : item.reported && item.base && !item.dirty ? (
            <>
              <TextInput
                style={ui.input}
                accessibilityLabel="验证记录"
                placeholder="填写验证命令及结果，或人工核对结论"
                value={verification}
                maxLength={2000}
                onChangeText={setVerification}
              />
              {needsReason ? (
                <TextInput
                  style={ui.input}
                  accessibilityLabel="无需代码改动的原因"
                  placeholder="说明无需代码改动的原因"
                  maxLength={1000}
                  value={reason}
                  onChangeText={setReason}
                />
              ) : null}
              <Button
                ui={ui}
                size="sm"
                title="确认验收此版本"
                variant="primary"
                busy={!!action.busy}
                disabled={!verification.trim() || (needsReason && !reason.trim())}
                onPress={() =>
                  action.run("accept", async () => {
                    await accept({ setId, ticketId: item.ticketId, head: item.head!, verification, noChangeReason: reason });
                    await reload();
                  })
                }
              />
            </>
          ) : null}
        </>
      )}
    </View>
  );
}

export function DeliveryPanel({ ui, setId, ticketId }: { ui: Ui; setId: string; ticketId: string }) {
  const inspect = useSessionRpc(consoleDeliveryRpc);
  const [items, setItems] = useState<Delivery[]>();
  const action = useAction();
  const reload = async () => {
    setItems((await inspect({ setId, ticketId })).items);
  };
  return (
    <View style={[ui.card, { padding: 14, gap: 10 }]}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text style={ui.bodyStrong}>交付与验收</Text>
        <Button
          ui={ui}
          size="sm"
          title={items ? "刷新交付记录" : "查看交付记录"}
          busy={!!action.busy}
          onPress={() => action.run("inspect", reload)}
        />
      </View>
      <Text style={ui.hint}>验收记录对应具体提交。集成状态根据原项目当前分支判断，验收不会合并代码或清理工作树。</Text>
      {items?.length === 0 ? <Text style={ui.hint}>暂无项目工单。</Text> : null}
      {items?.map((item) => (
        <Evidence key={item.ticketId + item.head} ui={ui} setId={setId} item={item} reload={reload} />
      ))}
    </View>
  );
}
