import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { createElement, useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  Text,
  View,
  type AccessibilityRole,
  type AccessibilityState,
  type PressableProps,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import type { WorkspaceMember } from "../shared/schema";

type Variant = "primary" | "secondary" | "ghost" | "danger";
export type PillTone = "muted" | "neutral" | "success" | "warning" | "danger";
// Named types keep lowercase generic arguments out of the client audit.
type BusyKey = string | null;
type UseUi = typeof useUi;
// RN types only declare `pressed`; react-native-web also passes `focused`, which draws the focus ring.
type PressState = { pressed: boolean; focused?: boolean };

const STATUS_TONE = {
  idle: "muted",
  working: "neutral",
  completed: "success",
  blocked: "warning",
} as const;

const STATUS_LABEL = {
  idle: "空闲",
  working: "执行中",
  completed: "已完成",
  blocked: "已阻塞",
} as const;

const DECORATIVE = {
  accessible: false,
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
} as const;

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Status text and tone for a member. Pausing sets every status to `idle`, so a paused wired member shows the pause instead. */
export function memberStatus(member: WorkspaceMember): { label: string; tone: PillTone } {
  if (!member.wireEnabled) {
    return { label: "已停用路由", tone: "muted" };
  }
  if (member.manuallyStopped) {
    return { label: "已暂停执行", tone: "warning" };
  }
  return { label: STATUS_LABEL[member.status], tone: STATUS_TONE[member.status] };
}

/** Injects global CSS3 micro-animations & smooth cubic-bezier transitions on Web once. */
export function WebMotionStyles({ ui }: { ui: Ui }) {
  if (Platform.OS !== "web") return null;
  const css = `
    @keyframes wsFadeSlide {
      from { opacity: 0; transform: translateY(6px); }
      to { opacity: 1; transform: translateY(0); }
    }
    @keyframes wsTopologyGlow {
      0%, 100% { opacity: 0.10; }
      50% { opacity: 0.15; }
    }
    .ws-topology-glow {
      animation: wsTopologyGlow 12s ease-in-out infinite;
    }
    @keyframes wsPulseRing {
      0% { transform: scale(0.95); opacity: 0.7; }
      70% { transform: scale(1.65); opacity: 0; }
      100% { transform: scale(1.65); opacity: 0; }
    }
    @keyframes wsShimmer {
      0% { background-position: -200% 0; }
      100% { background-position: 200% 0; }
    }
    @keyframes wsShake {
      0%, 100% { transform: translateX(0); }
      20% { transform: translateX(-4px); }
      45% { transform: translateX(4px); }
      70% { transform: translateX(-2px); }
      85% { transform: translateX(2px); }
    }
    .ws-fade-in {
      animation: wsFadeSlide 220ms cubic-bezier(0.22, 1, 0.36, 1) both;
    }
    .ws-shake {
      animation: wsShake 200ms ease-in-out;
    }
    .ws-shimmer {
      background: linear-gradient(90deg, ${ui.c.surface1} 25%, ${ui.c.surface2} 50%, ${ui.c.surface1} 75%);
      background-size: 200% 100%;
      animation: wsShimmer 1.4s ease-in-out infinite;
    }
    .ws-pressable:active {
      transform: scale(0.97);
      transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1) !important;
    }
    .ws-card-interactive {
      transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1),
                  border-color 160ms ease,
                  opacity 160ms ease !important;
    }
    .ws-card-interactive:hover {
      transform: translateY(-1px);
      border-color: ${ui.c.accent} !important;
    }
    .ws-card-interactive:focus-visible, .ws-pressable:focus-visible {
      outline: 2px solid ${ui.c.accent};
      outline-offset: 2px;
    }
    @keyframes wsErrorPop {
      0% { opacity: 0; transform: scale(0.45) rotate(-8deg); }
      70% { opacity: 1; transform: scale(1.14) rotate(2deg); }
      100% { opacity: 1; transform: scale(1) rotate(0deg); }
    }
    @keyframes wsIndeterminate {
      0% { transform: translateX(-100%) scaleX(0.35); }
      50% { transform: translateX(30%) scaleX(0.65); }
      100% { transform: translateX(120%) scaleX(0.35); }
    }
    @keyframes wsEmptyFloat {
      0%, 100% { transform: translateY(0); }
      50% { transform: translateY(-4px); }
    }
    @keyframes wsNodeBreathe {
      0%, 100% { transform: translateY(0); }
      50% { transform: translateY(-2.5px); }
    }
    @keyframes wsEdgeSpin {
      0% { transform: rotate(0deg); }
      100% { transform: rotate(360deg); }
    }
    @keyframes wsSidebarIn {
      from { opacity: 0; transform: translateX(-14px); }
      to { opacity: 1; transform: translateX(0); }
    }
    @keyframes wsModalSpring {
      from { opacity: 0; transform: scale(0.94) translateY(8px); }
      to { opacity: 1; transform: scale(1) translateY(0); }
    }
    @keyframes wsHoverDimRecover {
      0% { opacity: 1; }
      30% { opacity: 0.84; }
      100% { opacity: 1; }
    }
    .ws-theme-root {
      transition: background-color 260ms ease, color 220ms ease, border-color 220ms ease;
    }
    .ws-error-pop {
      animation: wsErrorPop 280ms cubic-bezier(0.34, 1.56, 0.64, 1) both;
    }
    .ws-indeterminate-bar {
      animation: wsIndeterminate 1.35s cubic-bezier(0.4, 0, 0.2, 1) infinite;
      will-change: transform;
    }
    .ws-empty-float {
      animation: wsEmptyFloat 3.2s ease-in-out infinite;
    }
    .ws-node-breathe {
      animation: wsNodeBreathe 4.2s ease-in-out infinite;
    }
    .ws-edge-light::before {
      content: "";
      position: absolute;
      inset: -1px;
      border-radius: inherit;
      padding: 1.5px;
      background: conic-gradient(from 0deg, transparent 0%, ${ui.c.accent} 20%, transparent 40%);
      -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
      -webkit-mask-composite: xor;
      mask-composite: exclude;
      pointer-events: none;
      opacity: 0.72;
    }
    .ws-sidebar-enter {
      animation: wsSidebarIn 220ms cubic-bezier(0.22, 1, 0.36, 1) both;
    }
    .ws-modal-enter {
      animation: wsModalSpring 240ms cubic-bezier(0.34, 1.36, 0.64, 1) both;
      backdrop-filter: blur(12px);
    }
    .ws-hover-dim:hover {
      animation: wsHoverDimRecover 280ms ease;
    }
    .ws-card-interactive {
      position: relative;
    }
    .ws-card-interactive::after {
      content: "";
      position: absolute;
      inset: 0;
      border-radius: inherit;
      opacity: 0;
      pointer-events: none;
      filter: drop-shadow(0 6px 14px ${ui.c.accent}33);
      transition: opacity 180ms ease;
    }
    .ws-card-interactive:hover::after {
      opacity: 1;
    }
    .ws-liquid-glass {
      backdrop-filter: blur(14px) saturate(1.28);
      -webkit-backdrop-filter: blur(14px) saturate(1.28);
      transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    @media (prefers-reduced-motion: reduce) {
      .ws-fade-in, .ws-shake, .ws-shimmer, .ws-card-interactive,
      .ws-pressable, .ws-error-pop, .ws-indeterminate-bar,
      .ws-empty-float, .ws-node-breathe, .ws-sidebar-enter, .ws-modal-enter,
      .ws-hover-dim, .ws-theme-root, .ws-liquid-glass, .ws-topology-glow {
        animation: none !important;
        transition: none !important;
      }
      .ws-card-interactive:hover, .ws-pressable:active {
        transform: none !important;
      }
    }
  `;
  return createElement("style", { key: "ws-web-motion" }, css);
}

/** Theme-coloured styles shared by every Workspace Set surface. Recreated when the theme or layout changes. */
export function useUi(theme: PluginTheme, layout: { compact: boolean; platform: string }) {
  const c = theme.colors;
  const { compact, platform } = layout;
  return useMemo(() => {
    const body = { color: c.foreground, fontSize: 14, lineHeight: 20 } satisfies TextStyle;
    const control = { minHeight: compact ? 44 : 36, borderRadius: 10 };
    const webTransition =
      Platform.OS === "web"
        ? ({ transitionProperty: "all", transitionDuration: "180ms", transitionTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)" } as unknown as ViewStyle)
        : {};
    return {
      c,
      compact,
      // 36px controls reach a 44px hit area on pointer layouts; 44px reaches 48dp on Android.
      hitSlop: compact ? (platform === "android" ? 2 : 0) : 4,
      hero: { color: c.foreground, fontSize: 22, lineHeight: 28, fontWeight: "700", letterSpacing: -0.3 } satisfies TextStyle,
      heading: { color: c.foreground, fontSize: 18, lineHeight: 24, fontWeight: "600" } satisfies TextStyle,
      title: { ...body, fontSize: 15, lineHeight: 22, fontWeight: "600" } satisfies TextStyle,
      body,
      bodyStrong: { ...body, fontWeight: "600" } satisfies TextStyle,
      // Muted text needs surface0 or surface1; it drops below 4.5:1 on light surface2.
      label: { color: c.foregroundMuted, fontSize: 12, lineHeight: 16, fontWeight: "500" } satisfies TextStyle,
      eyebrow: {
        color: c.foregroundMuted,
        fontSize: 11,
        lineHeight: 16,
        fontWeight: "600",
        letterSpacing: 0.7,
        textTransform: "uppercase",
      } satisfies TextStyle,
      hint: { color: c.foregroundMuted, fontSize: 12, lineHeight: 17 } satisfies TextStyle,
      error: { color: c.statusDanger, fontSize: 12, lineHeight: 16 } satisfies TextStyle,
      card: {
        backgroundColor: c.surface1,
        borderColor: c.border,
        borderWidth: 1,
        borderRadius: 12,
        ...webTransition,
      } satisfies ViewStyle,
      cardElevated: {
        backgroundColor: c.surface1,
        borderColor: c.border,
        borderWidth: 1,
        borderRadius: 16,
        ...webTransition,
      } satisfies ViewStyle,
      inset: {
        backgroundColor: c.surface0,
        borderColor: c.border,
        borderWidth: 1,
        borderRadius: 10,
        ...webTransition,
      } satisfies ViewStyle,
      // TextInput also takes text properties such as `color`.
      input: ({
        ...control,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surface2,
        color: c.foreground,
        paddingHorizontal: 12,
        paddingVertical: 8,
        fontSize: 14,
        ...webTransition,
      } satisfies ViewStyle & TextStyle),
      button: {
        base: {
          ...control,
          alignSelf: "flex-start",
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          paddingHorizontal: 14,
          borderWidth: 1,
          ...webTransition,
        } satisfies ViewStyle,
        sm: {
          minHeight: compact ? 38 : 30,
          paddingHorizontal: 10,
          borderRadius: 8,
        } satisfies ViewStyle,
        label: { fontSize: 13, fontWeight: "500" } satisfies TextStyle,
        primary: { backgroundColor: c.accent, borderColor: c.accent } satisfies ViewStyle,
        primaryText: { color: c.accentForeground } satisfies TextStyle,
        secondary: { backgroundColor: c.surface2, borderColor: c.border } satisfies ViewStyle,
        secondaryText: { color: c.foreground } satisfies TextStyle,
        ghost: { backgroundColor: "transparent", borderColor: "transparent" } satisfies ViewStyle,
        ghostText: { color: c.foreground } satisfies TextStyle,
        danger: { backgroundColor: "transparent", borderColor: c.statusDanger } satisfies ViewStyle,
        dangerText: { color: c.statusDanger } satisfies TextStyle,
        pressed: { opacity: 0.72, transform: [{ scale: 0.98 }] } satisfies ViewStyle,
        // Same ring as the host controls: it keeps keyboard focus visible.
        focused: { outlineColor: c.accent, outlineOffset: 2, outlineStyle: "solid", outlineWidth: 2 } satisfies ViewStyle,
        disabled: { opacity: 0.45 } satisfies ViewStyle,
      },
      chip: {
        minHeight: compact ? 40 : 32,
        justifyContent: "center",
        paddingHorizontal: 12,
        paddingVertical: 5,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surface1,
        maxWidth: "100%",
        ...webTransition,
      } satisfies ViewStyle,
      chipText: { fontSize: 13, fontWeight: "500" } satisfies TextStyle,
      tab: { paddingHorizontal: 14, paddingVertical: compact ? 12 : 10, borderBottomWidth: 2, ...webTransition } satisfies ViewStyle,
      tabText: { fontSize: 14 } satisfies TextStyle,
      // Same-colour text and border: a tinted background would drop below 4.5:1 in dark themes.
      pill: {
        muted: { color: c.foregroundMuted, border: c.border },
        neutral: { color: c.foreground, border: c.foregroundMuted },
        success: { color: c.statusSuccess, border: c.statusSuccess },
        warning: { color: c.statusWarning, border: c.statusWarning },
        danger: { color: c.statusDanger, border: c.statusDanger },
      },
    };
  }, [c, compact, platform]);
}

export type Ui = ReturnType<UseUi>;

/** A Lucide icon that only decorates visible text, so it is hidden from screen readers. */
export function Glyph({ name, size = 16, color }: { name: string; size?: number; color: string }) {
  return (
    <View {...DECORATIVE}>
      <Icon name={name} size={size} color={color} />
    </View>
  );
}

function Spinner({ color }: { color: string }) {
  return (
    <View style={{ height: 18, alignItems: "center", justifyContent: "center" }}>
      <ActivityIndicator
        accessibilityRole="progressbar"
        accessibilityLabel="正在加载"
        color={color}
        size="small"
      />
    </View>
  );
}

/** A press control with press feedback, a focus ring, and the state that react-native-web reads from `aria-*` props. */
export function Press({
  ui,
  role,
  label,
  state,
  onPress,
  onLayout,
  onHoverIn,
  onHoverOut,
  disabled,
  style,
  children,
}: {
  ui: Ui;
  role: AccessibilityRole;
  label?: string;
  state?: AccessibilityState;
  onPress: () => void;
  onLayout?: PressableProps["onLayout"];
  onHoverIn?: PressableProps["onHoverIn"];
  onHoverOut?: PressableProps["onHoverOut"];
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityState={state}
      aria-busy={state?.busy}
      aria-checked={state?.checked}
      aria-selected={state?.selected}
      aria-disabled={disabled}
      disabled={disabled}
      hitSlop={ui.hitSlop}
      onPress={onPress}
      onLayout={onLayout}
      onHoverIn={onHoverIn}
      onHoverOut={onHoverOut}
      style={({ pressed, focused }: PressState) => [
        style,
        pressed && !disabled && ui.button.pressed,
        focused && !disabled && ui.button.focused,
      ]}
    >
      {children}
    </Pressable>
  );
}

export function Button({
  ui,
  title,
  onPress,
  variant = "secondary",
  size = "md",
  icon,
  accessibilityLabel,
  disabled,
  busy,
  style,
}: {
  ui: Ui;
  title: string;
  onPress: () => void;
  variant?: Variant;
  size?: "sm" | "md";
  icon?: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const b = ui.button;
  const text = b[`${variant}Text`];
  const off = Boolean(disabled || busy);
  return (
    <Press
      ui={ui}
      role="button"
      label={accessibilityLabel ?? title}
      state={{ disabled: off, busy: Boolean(busy) }}
      onPress={onPress}
      disabled={off}
      style={[b.base, size === "sm" && b.sm, b[variant], off && b.disabled, style]}
    >
      {busy ? (
        <View {...DECORATIVE}>
          <Spinner color={text.color} />
        </View>
      ) : icon ? (
        <Glyph name={icon} size={size === "sm" ? 14 : 15} color={text.color} />
      ) : null}
      <Text numberOfLines={1} style={[b.label, text]}>{title}</Text>
    </Press>
  );
}

/** A single-choice pill. Put the choices of one group in a `radiogroup` view. */
export function Chip({
  ui,
  label,
  selected,
  onPress,
}: {
  ui: Ui;
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  const c = ui.c;
  return (
    <Press
      ui={ui}
      role="radio"
      label={label}
      state={{ checked: selected }}
      onPress={onPress}
      style={[ui.chip, selected && { backgroundColor: c.accent, borderColor: c.accent }]}
    >
      <Text
        numberOfLines={1}
        style={[ui.chipText, { color: selected ? c.accentForeground : c.foreground }]}
      >
        {label}
      </Text>
    </Press>
  );
}

/** A themed on/off control. Without `label` only the track is drawn, so pass a descriptive `accessibilityLabel`. */
export function Switch({
  ui,
  value,
  onChange,
  accessibilityLabel,
  label,
  detail,
  disabled,
}: {
  ui: Ui;
  value: boolean;
  onChange: (next: boolean) => void;
  accessibilityLabel: string;
  label?: string;
  detail?: string;
  disabled?: boolean;
}) {
  const c = ui.c;
  return (
    <Press
      ui={ui}
      role="switch"
      label={accessibilityLabel}
      state={{ checked: value, disabled: Boolean(disabled) }}
      onPress={() => onChange(!value)}
      disabled={disabled}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        minHeight: ui.compact ? 40 : 32,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <View
        {...DECORATIVE}
        style={{
          width: 36,
          height: 20,
          padding: 2,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: value ? c.accent : c.border,
          backgroundColor: value ? c.accent : "transparent",
        }}
      >
        <View
          style={{
            width: 14,
            height: 14,
            borderRadius: 999,
            backgroundColor: value ? c.accentForeground : c.foregroundMuted,
            transform: [{ translateX: value ? 16 : 0 }],
          }}
        />
      </View>
      {label ? (
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={ui.bodyStrong}>{label}</Text>
          {detail ? <Text style={ui.hint}>{detail}</Text> : null}
        </View>
      ) : null}
    </Press>
  );
}

/** A themed checkbox. The box is decorative; pass the visible label as `children`. */
export function Checkbox({
  ui,
  checked,
  onChange,
  accessibilityLabel,
  children,
}: {
  ui: Ui;
  checked: boolean;
  onChange: (next: boolean) => void;
  accessibilityLabel: string;
  children: ReactNode;
}) {
  const c = ui.c;
  return (
    <Press
      ui={ui}
      role="checkbox"
      label={accessibilityLabel}
      state={{ checked }}
      onPress={() => onChange(!checked)}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: ui.compact ? 44 : 36 }}
    >
      <View
        {...DECORATIVE}
        style={{
          width: 18,
          height: 18,
          borderRadius: 5,
          borderWidth: 1,
          borderColor: checked ? c.accent : c.foregroundMuted,
          backgroundColor: checked ? c.accent : "transparent",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {checked ? <Glyph name="Check" size={12} color={c.accentForeground} /> : null}
      </View>
      {children}
    </Press>
  );
}

export function Pill({
  ui,
  tone,
  label,
  icon,
}: {
  ui: Ui;
  tone: PillTone;
  label: string;
  icon?: string;
}) {
  const look = ui.pill[tone];
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: look.border,
      }}
    >
      {icon ? <Glyph name={icon} size={11} color={look.color} /> : null}
      <Text style={{ color: look.color, fontSize: 11, lineHeight: 15, fontWeight: "600" }}>
        {label}
      </Text>
    </View>
  );
}

/** Compact KPI metric card for headers and overview dashboards. */
export function StatTile({
  ui,
  label,
  value,
  hint,
  tone = "neutral",
  icon,
}: {
  ui: Ui;
  label: string;
  value: string | number;
  hint?: string;
  tone?: PillTone;
  icon?: string;
}) {
  const color =
    tone === "danger"
      ? ui.c.statusDanger
      : tone === "warning"
        ? ui.c.statusWarning
        : tone === "success"
          ? ui.c.statusSuccess
          : ui.c.foreground;
  return (
    <View style={[ui.card, { flex: 1, minWidth: 132, padding: 14, gap: 4 }]}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <Text style={ui.label}>{label}</Text>
        {icon ? <Glyph name={icon} size={14} color={ui.c.foregroundMuted} /> : null}
      </View>
      <Text style={{ color, fontSize: 22, lineHeight: 28, fontWeight: "700", fontVariant: ["tabular-nums"] }}>
        {value}
      </Text>
      {hint ? <Text numberOfLines={1} style={ui.hint}>{hint}</Text> : null}
    </View>
  );
}

/** Section header with optional count badge and right-aligned action slot. */
export function SectionHeader({
  ui,
  title,
  subtitle,
  count,
  right,
}: {
  ui: Ui;
  title: string;
  subtitle?: string;
  count?: number;
  right?: ReactNode;
}) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8, flexShrink: 1 }}>
        <Text accessibilityRole="header" style={ui.title}>{title}</Text>
        {count !== undefined ? <Pill ui={ui} tone="muted" label={String(count)} /> : null}
        {subtitle ? <Text style={ui.hint}>{subtitle}</Text> : null}
      </View>
      {right ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{right}</View> : null}
    </View>
  );
}

/** A centred loading, empty, or error message with an optional action. */
export function Notice({
  ui,
  icon,
  title,
  message,
  danger,
  children,
}: {
  ui: Ui;
  icon?: string | "spinner";
  title?: string;
  message: string;
  danger?: boolean;
  children?: ReactNode;
}) {
  return (
    <View
      style={{
        alignItems: "center",
        gap: 10,
        padding: ui.compact ? 18 : 28,
        borderWidth: 1,
        borderStyle: "dashed",
        borderColor: danger ? ui.c.statusDanger : ui.c.border,
        borderRadius: 12,
        backgroundColor: ui.c.surface1,
      }}
    >
      {icon === "spinner" ? (
        <Spinner color={ui.c.foregroundMuted} />
      ) : icon ? (
        <Glyph name={icon} size={24} color={danger ? ui.c.statusDanger : ui.c.foregroundMuted} />
      ) : null}
      {title ? <Text style={ui.bodyStrong}>{title}</Text> : null}
      <Text style={[danger ? ui.error : ui.hint, { textAlign: "center", maxWidth: 460 }]}>{message}</Text>
      {children}
    </View>
  );
}

/** Runs one mutating action at a time and reports a failure as an error toast. Resolves to whether it succeeded. */
export function useAction() {
  const toast = useToast();
  const current = useRef<BusyKey>(null);
  const [busy, setBusy] = useState<BusyKey>(null);
  const run = useCallback(
    async (key: string, task: () => Promise<void>) => {
      if (current.current) return false;
      current.current = key;
      setBusy(key);
      try {
        await task();
        return true;
      } catch (error) {
        toast.error(errorMessage(error));
        return false;
      } finally {
        current.current = null;
        setBusy(null);
      }
    },
    [toast],
  );
  return { busy, run, toast };
}

export function AnimatedNumber({ value, style }: { value: number; style?: StyleProp<TextStyle> }) {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);
  useMemo(() => {
    if (Platform.OS !== "web" || typeof globalThis.requestAnimationFrame !== "function") {
      prevRef.current = value;
      return;
    }
    const start = prevRef.current;
    const diff = value - start;
    if (diff === 0) return;
    const startedAt = Date.now();
    const duration = 260;
    let raf = 0;
    const step = () => {
      const t = Math.min(1, (Date.now() - startedAt) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(Math.round(start + diff * eased));
      if (t < 1) raf = globalThis.requestAnimationFrame(step);
      else prevRef.current = value;
    };
    raf = globalThis.requestAnimationFrame(step);
    return () => globalThis.cancelAnimationFrame?.(raf);
  }, [value]);
  return <Text style={style}>{Platform.OS === "web" ? display : value}</Text>;
}

export function SkeletonBlock({ ui, height = 18, width = "100%" }: { ui: Ui; height?: number; width?: number | `${number}%` }) {
  return (
    <View
      {...(Platform.OS === "web" ? ({ className: "ws-shimmer" } as object) : {})}
      style={{
        height,
        width,
        borderRadius: 8,
        backgroundColor: ui.c.surface2,
      }}
    />
  );
}

export function ProgressBar({ ui, progress, tone = "accent" }: { ui: Ui; progress: number; tone?: "accent" | "success" | "warning" | "danger" }) {
  const clamped = Math.max(0, Math.min(1, progress));
  const color = tone === "success" ? ui.c.statusSuccess : tone === "warning" ? ui.c.statusWarning : tone === "danger" ? ui.c.statusDanger : ui.c.accent;
  return (
    <View style={{ height: 4, width: "100%", borderRadius: 999, backgroundColor: ui.c.surface2, overflow: "hidden" }}>
      <View
        style={{
          height: "100%",
          width: "100%",
          backgroundColor: color,
          transformOrigin: "left center",
          transform: [{ scaleX: clamped }],
        } as ViewStyle}
      />
    </View>
  );
}

export function DonutChart({
  segments,
  size = 68,
  strokeWidth = 8,
  trackColor,
  centerLabel,
  centerColor,
}: {
  segments: Array<{ key: string; value: number; color: string }>;
  size?: number;
  strokeWidth?: number;
  trackColor: string;
  centerLabel?: string;
  centerColor?: string;
}) {
  if (Platform.OS !== "web") return null;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const total = segments.reduce((acc, s) => acc + Math.max(0, s.value), 0);
  let offset = 0;

  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center", position: "relative" }}>
      {createElement(
        "svg",
        { width: size, height: size, viewBox: `0 0 ${size} ${size}`, style: { transform: "rotate(-90deg)", display: "block" } },
        createElement("circle", {
          cx: size / 2,
          cy: size / 2,
          r: radius,
          fill: "none",
          stroke: trackColor,
          strokeWidth,
        }),
        ...(total > 0
          ? segments
              .filter((s) => s.value > 0)
              .map((s) => {
                const len = (s.value / total) * circumference;
                const dashArray = `${len.toFixed(2)} ${(circumference - len).toFixed(2)}`;
                const dashOffset = -offset;
                offset += len;
                return createElement("circle", {
                  key: s.key,
                  cx: size / 2,
                  cy: size / 2,
                  r: radius,
                  fill: "none",
                  stroke: s.color,
                  strokeWidth,
                  strokeLinecap: "round",
                  strokeDasharray: dashArray,
                  strokeDashoffset: dashOffset,
                  style: { transition: "stroke-dasharray 420ms cubic-bezier(0.22, 1, 0.36, 1), stroke-dashoffset 420ms cubic-bezier(0.22, 1, 0.36, 1)" },
                });
              })
          : []),
      )}
      {centerLabel ? (
        <Text style={{ position: "absolute", fontSize: 12, fontWeight: "700", color: centerColor ?? trackColor, fontVariant: ["tabular-nums"] }}>
          {centerLabel}
        </Text>
      ) : null}
    </View>
  );
}

export function DeterminateProgress({
  ui,
  completed,
  total,
  label,
}: {
  ui: Ui;
  completed: number;
  total: number;
  label?: string;
}) {
  const ratio = total > 0 ? Math.max(0, Math.min(1, completed / total)) : 0;
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={ui.hint}>{label ?? "任务进度"}</Text>
        <Text style={[ui.hint, { fontVariant: ["tabular-nums"] }]}>{completed}/{total}</Text>
      </View>
      <ProgressBar ui={ui} progress={ratio} tone={completed >= total && total > 0 ? "success" : "accent"} />
    </View>
  );
}

export function IndeterminateBar({ ui, label }: { ui: Ui; label?: string }) {
  return (
    <View style={{ gap: 4 }}>
      {label ? <Text style={ui.hint}>{label}</Text> : null}
      <View style={{ height: 4, width: "100%", borderRadius: 999, backgroundColor: ui.c.surface2, overflow: "hidden" }}>
        <View
          {...(Platform.OS === "web" ? ({ className: "ws-indeterminate-bar" } as object) : {})}
          style={{
            height: "100%",
            width: "100%",
            borderRadius: 999,
            backgroundColor: ui.c.accent,
          }}
        />
      </View>
    </View>
  );
}

export function ErrorIconPop({ color, size = 14 }: { color: string; size?: number }) {
  return (
    <View {...(Platform.OS === "web" ? ({ className: "ws-error-pop" } as object) : {})}>
      <Glyph name="AlertTriangle" size={size} color={color} />
    </View>
  );
}

export function EmptyIllustration({
  ui,
  kind,
  title,
  message,
}: {
  ui: Ui;
  kind: "topology" | "events" | "tickets" | "contracts";
  title?: string;
  message: string;
}) {
  return (
    <View
      style={{
        alignItems: "center",
        gap: 10,
        padding: ui.compact ? 16 : 24,
        borderWidth: 1,
        borderStyle: "dashed",
        borderColor: ui.c.border,
        borderRadius: 12,
        backgroundColor: ui.c.surface0,
      }}
    >
      {Platform.OS === "web" ? (
        <View {...({ className: "ws-empty-float" } as object)}>
          {createElement(
            "svg",
            { width: 64, height: 48, viewBox: "0 0 64 48", style: { display: "block" } },
            kind === "topology"
              ? [
                  createElement("circle", { key: "c1", cx: 14, cy: 24, r: 6, fill: "none", stroke: ui.c.accent, strokeWidth: 1.8 }),
                  createElement("circle", { key: "c2", cx: 50, cy: 14, r: 5, fill: "none", stroke: ui.c.foregroundMuted, strokeWidth: 1.6 }),
                  createElement("circle", { key: "c3", cx: 50, cy: 34, r: 5, fill: "none", stroke: ui.c.foregroundMuted, strokeWidth: 1.6 }),
                  createElement("path", { key: "p1", d: "M20 24 C 32 24, 32 14, 45 14", fill: "none", stroke: ui.c.border, strokeWidth: 1.5, strokeDasharray: "3 3" }),
                  createElement("path", { key: "p2", d: "M20 24 C 32 24, 32 34, 45 34", fill: "none", stroke: ui.c.border, strokeWidth: 1.5, strokeDasharray: "3 3" }),
                ]
              : [
                  createElement("rect", { key: "r1", x: 10, y: 10, width: 44, height: 8, rx: 4, fill: ui.c.surface2 }),
                  createElement("rect", { key: "r2", x: 10, y: 22, width: 34, height: 8, rx: 4, fill: ui.c.surface2 }),
                  createElement("rect", { key: "r3", x: 10, y: 34, width: 24, height: 6, rx: 3, fill: ui.c.accent, opacity: 0.45 }),
                ],
          )}
        </View>
      ) : (
        <Glyph name="Sparkles" size={22} color={ui.c.foregroundMuted} />
      )}
      {title ? <Text style={ui.bodyStrong}>{title}</Text> : null}
      <Text style={[ui.hint, { textAlign: "center", maxWidth: 420 }]}>{message}</Text>
    </View>
  );
}
