import { Modal } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Glyph, type Ui } from "./ui";

const explanation = "契约可以填写任何共享约定，同名保存会更新原内容。\n\n保存：记录约定，后续新建或重开的会话会参考。\n\n广播：把已保存的约定补充给未结束的工单，等待 Worker 读取。";

export function ContractHelp({ ui }: { ui: Ui }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);
  return <View style={{ position: "relative", zIndex: 10 }}>
    <Pressable accessibilityRole="button" accessibilityLabel="共享契约说明" accessibilityHint="悬浮或点击查看保存与广播的区别"
      onHoverIn={() => setHovered(true)} onHoverOut={() => setHovered(false)}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onPress={() => setOpen(true)}
      style={{ minWidth: ui.compact ? 44 : 32, minHeight: ui.compact ? 44 : 32, alignItems: "center", justifyContent: "center" }}>
      <Glyph name="Info" size={16} color={ui.c.foregroundMuted} />
    </Pressable>
    {(hovered || focused) && !open ? <View pointerEvents="none" style={[ui.cardElevated, {
      position: "absolute", right: 0, top: ui.compact ? 46 : 34, width: ui.compact ? 220 : 260, padding: 12, zIndex: 20,
    }]}>
      <Text style={ui.hint}>{explanation}</Text>
    </View> : null}
    <Modal open={open} onOpenChange={setOpen} title="共享契约说明">
      <Modal.Content><Text style={ui.body}>{explanation}</Text></Modal.Content>
    </Modal>
  </View>;
}
