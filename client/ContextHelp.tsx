/// <reference lib="dom" />
import { Modal } from "@getpaseo/plugin/client/ui";
import { useLayoutEffect, useRef, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { Glyph, type Ui } from "./ui";

function mountContextHint(
  anchor: HTMLElement,
  body: string,
  compact: boolean,
  colors: Pick<Ui["c"], "surface1" | "border" | "foregroundMuted">,
) {
  const document = anchor.ownerDocument;
  const viewport = document.defaultView;
  if (!viewport) return;

  const layer = document.createElement("div");
  layer.textContent = body;
  layer.setAttribute("aria-hidden", "true");
  Object.assign(layer.style, {
    position: "fixed",
    inset: "auto",
    margin: "0",
    boxSizing: "border-box",
    pointerEvents: "none",
    zIndex: "2147483647",
    padding: "12px",
    border: `1px solid ${colors.border}`,
    borderRadius: "16px",
    background: colors.surface1,
    color: colors.foregroundMuted,
    boxShadow: "0 8px 24px rgba(0, 0, 0, 0.16)",
    fontSize: "12px",
    lineHeight: "17px",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    overflow: "hidden",
  });

  document.body.append(layer);
  // The browser top layer escapes ancestor clipping and sibling stacking contexts.
  if (typeof layer.showPopover === "function") {
    layer.setAttribute("popover", "manual");
    layer.showPopover();
  }

  const place = () => {
    const { clientWidth, clientHeight } = document.documentElement;
    const margin = 8, gap = 4;
    const width = Math.min(compact ? 220 : 280, clientWidth - margin * 2);
    Object.assign(layer.style, { width: `${width}px`, maxHeight: `${clientHeight - margin * 2}px` });
    const rect = anchor.getBoundingClientRect();
    const { height } = layer.getBoundingClientRect();
    const below = rect.bottom + gap, above = rect.top - gap - height;
    const maxTop = clientHeight - margin - height;
    const top = below <= maxTop ? below : above;
    layer.style.left = `${Math.max(margin, Math.min(rect.right - width, clientWidth - margin - width))}px`;
    layer.style.top = `${Math.max(margin, Math.min(top, maxTop))}px`;
    layer.style.visibility = rect.bottom > 0 && rect.top < clientHeight ? "visible" : "hidden";
  };
  place();
  viewport.addEventListener("scroll", place, true);
  viewport.addEventListener("resize", place);
  return () => {
    viewport.removeEventListener("scroll", place, true);
    viewport.removeEventListener("resize", place);
    layer.remove();
  };
}

export function ContextHelp({ ui, title, body }: { ui: Ui; title: string; body: string }) {
  const anchor = useRef<View>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);
  const showHint = Platform.OS === "web" && (hovered || focused) && !open;
  const { surface1, border, foregroundMuted } = ui.c;
  useLayoutEffect(() => {
    const element = anchor.current as unknown as HTMLElement | null;
    if (showHint && element?.ownerDocument) {
      return mountContextHint(element, body, ui.compact, { surface1, border, foregroundMuted });
    }
  }, [showHint, body, ui.compact, surface1, border, foregroundMuted]);

  return <View ref={anchor} style={{ alignSelf: "center" }}>
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint="打开说明"
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPress={() => setOpen(true)}
      style={{
        minWidth: ui.compact ? 44 : 32,
        minHeight: ui.compact ? 44 : 32,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Glyph name="Info" size={16} color={ui.c.foregroundMuted} />
    </Pressable>
    <Modal open={open} onOpenChange={setOpen} title={title}>
      <Modal.Content><Text selectable style={ui.body}>{body}</Text></Modal.Content>
    </Modal>
  </View>;
}
