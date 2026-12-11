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
    @keyframes wsPulseRing {
      0% { transform: scale(0.95); opacity: 0.7; }
      70% { transform: scale(1.65); opacity: 0; }
      100% { transform: scale(1.65); opacity: 0; }
    }
    .ws-fade-in {
      animation: wsFadeSlide 240ms cubic-bezier(0.22, 1, 0.36, 1) both;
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
    .ws-card-interactive:focus-visible {
      outline: 2px solid ${ui.c.accent};
      outline-offset: 2px;
    }
    @media (prefers-reduced-motion: reduce) {
      .ws-fade-in, .ws-card-interactive {
        animation: none !important;
        transition: none !important;
      }
      .ws-card-interactive:hover {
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
