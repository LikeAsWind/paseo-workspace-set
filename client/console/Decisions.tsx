import { useSessionRpc as useRpc } from "../SessionScope";
/** Console decisions with kind and time filters. */

import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import type { ConsoleDecision } from "../../shared/console";
import { consoleDecisionDismissRpc, consoleDecisionsRpc } from "../../shared/rpc";
import { Button, Notice, Pill, Switch, errorMessage, useAction, type Ui } from "../ui";
import { decisionMark } from "./marks";
import { ConfirmPress, LoadMore, When } from "./widgets";

type KindFilter = "work" | "stop" | "ignore" | "unavailable";
const KINDS: [KindFilter, string][] = [
  ["work", "接单"],
  ["stop", "停止"],
  ["ignore", "忽略"],
  ["unavailable", "未完成"],
];

const OUTCOME_TONE: Record<ConsoleDecision["outcome"], "success" | "danger" | "warning" | "muted"> = {
  accept: "success", reopen: "success", stop: "danger", unavailable: "warning", wouldAccept: "warning", ignore: "muted",
};

export function Decisions({ ui, setId, onOpenThread }: { ui: Ui; setId: string; onOpenThread: (key: string, title: string, projectId?: string) => void }) {
  const decisions = useRpc(consoleDecisionsRpc);
  const dismiss = useRpc(consoleDecisionDismissRpc);
  const action = useAction();
  const [kinds, setKinds] = useState<KindFilter[]>([]);
  const [window24h, setWindow24h] = useState(false);
  const [items, setItems] = useState<ConsoleDecision[]>([]);
  const [offset, setOffset] = useState(0);
  const [more, setMore] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (nextKinds: KindFilter[], nextWindow24h: boolean, nextOffset: number, append: boolean) => {
    try {
      const page = await decisions({ setId, kinds: nextKinds, window24h: nextWindow24h, offset: nextOffset, limit: 30 });
      setItems((prev) => (append ? [...prev, ...page.items] : page.items));
      setMore(page.next_offset);
      setOffset(nextOffset);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [decisions, setId]);

  useEffect(() => {
    void load(kinds, window24h, 0, false);
    const timer = setInterval(() => { void load(kinds, window24h, 0, false); }, 15000);
    return () => clearInterval(timer);
  }, [load, kinds, window24h]);

  if (error) return <Notice ui={ui} icon="CircleAlert" message={error} danger />;

  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <View accessibilityRole="radiogroup" accessibilityLabel="判决过滤" style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {KINDS.map(([value, label]) => {
            const active = kinds.includes(value);
            return (
              <Button
                key={value}
                ui={ui}
                size="sm"
                title={active ? `${label} ✓` : label}
                variant={active ? "primary" : "secondary"}
                onPress={() => setKinds((prev) => prev.includes(value) ? prev.filter((item) => item !== value) : [...prev, value])}
              />
            );
          })}
        </View>
        <Switch
          ui={ui}
          value={window24h}
          accessibilityLabel="仅看近 24 小时"
          label="仅看近 24 小时"
          onChange={setWindow24h}
        />
      </View>

      {items.length === 0 ? (
        <Notice ui={ui} icon="Scale" message="没有符合条件的判决。" />
      ) : (
        <View style={{ gap: 8 }}>
          {items.map((decision) => (
            <DecisionRow
              key={decision.id}
              ui={ui}
              decision={decision}
              onOpenThread={onOpenThread}
              onDismiss={() =>
                action.run(`dismiss:${decision.id}`, async () => {
                  await dismiss({ setId, projectId: decision.projectId, decisionId: decision.id });
                  await load(kinds, window24h, 0, false);
                })
              }
            />
          ))}
        </View>
      )}
      {more !== null ? <LoadMore ui={ui} onPress={() => void load(kinds, window24h, offset + 30, true)} /> : null}
    </View>
  );
}

function DecisionRow({ ui, decision, onOpenThread, onDismiss }: {
  ui: Ui;
  decision: ConsoleDecision;
  onOpenThread: (key: string, title: string, projectId?: string) => void;
  onDismiss: () => void;
}) {
  const mark = decisionMark(decision);
  const matchedRules = decision.rules.filter((rule) => rule.matched);
  return (
    <View style={[ui.card, { padding: 12, gap: 6 }]}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
          <Pill ui={ui} tone={OUTCOME_TONE[decision.outcome]} icon={mark.icon} label={mark.label} />
          {decision.threadTitle ? <Text numberOfLines={1} style={[ui.bodyStrong, { flex: 1 }]}>{decision.projectName ? decision.projectName + " · " : ""}{decision.threadTitle}</Text> : null}
        </View>
        <When ui={ui} at={decision.at} />
      </View>
      {decision.ticketId ? <Text numberOfLines={1} style={ui.label}>关联工单：{decision.ticketTitle || decision.ticketId}</Text> : null}
      {decision.preview ? <Text numberOfLines={2} style={ui.hint}>{decision.preview}</Text> : null}
      {decision.reason ? <Text style={ui.hint}>{decision.reason}</Text> : null}
      {matchedRules.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {matchedRules.map((rule) => (
            <Pill key={rule.id} ui={ui} tone="muted" label={rule.name} />
          ))}
        </View>
      ) : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 2 }}>
        <Button ui={ui} size="sm" title="打开会话" icon="MessagesSquare" variant="ghost" onPress={() => onOpenThread(decision.thread, decision.threadTitle || decision.thread, decision.projectId)} />
        {decision.kind === "unavailable" && !decision.ticketId ? (
          <ConfirmPress ui={ui} title="忽略此问题" confirmTitle="确认忽略？不再提示" onConfirm={onDismiss} />
        ) : null}
      </View>
    </View>
  );
}
