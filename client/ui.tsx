import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { createElement, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import { useReducedMotion } from "./tokens";
import type { WorkspaceMember } from "../shared/schema";

type Variant = "primary" | "secondary" | "ghost" | "danger";
export type PillTone = "muted" | "neutral" | "success" | "warning" | "danger";
// Named types keep lowercase generic arguments out of the client audit.
type BusyKey = string | null;
type UseUi = typeof useUi;
// RN types only declare `pressed`; react-native-web also passes `focused`, which draws the focus ring.
type PressState = { pressed: boolean; focused?: boolean; hovered?: boolean };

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

/** Keep motion scoped to the plugin. Never animate the transforms used to position nodes. */
export function WebMotionStyles({ ui }: { ui: Ui }) {
  if (Platform.OS !== "web") return null;
  return createElement("style", null, `
    @keyframes wsEnter { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }
    @keyframes wsPulse { 50% { opacity: .45; } }
    @media (prefers-reduced-motion: no-preference) {
      .ws-modal-enter, .ws-sidebar-enter { animation: wsEnter 180ms ease-out; }
      .ws-error-pop { animation: wsPulse 360ms ease-out; }
      .ws-shimmer { animation: wsPulse 1.25s ease-in-out infinite; }
    }
    .ws-theme-root input:focus, .ws-theme-root textarea:focus {
      outline: 2px solid ${ui.c.accent};
      outline-offset: 1px;
    }
    @media (prefers-reduced-motion: reduce) {
      .ws-theme-root *, .ws-theme-root *::after { transition: none !important; animation: none !important; }
    }
  `);
}

/** Theme-coloured styles shared by every Workspace Set surface. Recreated when the theme or layout changes. */
export function useUi(theme: PluginTheme, layout: { compact: boolean; platform: string }) {
  const c = theme.colors;
  const { compact, platform } = layout;
  return useMemo(() => {
    const body = { color: c.foreground, fontSize: 13, lineHeight: 20 } satisfies TextStyle;
    const control = { minHeight: compact ? 44 : 36, borderRadius: 9 };
    const webTransition =
      Platform.OS === "web"
        ? ({ transitionProperty: "background-color, border-color, opacity, color", transitionDuration: "140ms", transitionTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)" } as unknown as ViewStyle)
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
        backgroundColor: c.surface0,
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
        backgroundColor: c.surface1,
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
        backgroundColor: c.surface1,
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
          minHeight: compact ? 40 : 32,
          paddingHorizontal: 10,
          borderRadius: 8,
        } satisfies ViewStyle,
        label: { fontSize: 13, fontWeight: "500" } satisfies TextStyle,
        primary: { backgroundColor: c.accent, borderColor: c.accent } satisfies ViewStyle,
        primaryText: { color: c.accentForeground } satisfies TextStyle,
        secondary: { backgroundColor: c.surface0, borderColor: c.border } satisfies ViewStyle,
        secondaryText: { color: c.foreground } satisfies TextStyle,
        ghost: { backgroundColor: "transparent", borderColor: "transparent" } satisfies ViewStyle,
        ghostText: { color: c.foreground } satisfies TextStyle,
        danger: { backgroundColor: c.surface0, borderColor: c.border } satisfies ViewStyle,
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
      tab: { flexDirection: "row", gap: 6, alignItems: "center", paddingHorizontal: compact ? 10 : 14, minHeight: compact ? 42 : 36, borderRadius: 9, borderWidth: 1, borderColor: "transparent", ...webTransition } satisfies ViewStyle,
      tabText: { fontSize: 13 } satisfies TextStyle,
      pill: {
        muted: c.foregroundMuted, neutral: c.foreground, success: c.statusSuccess, warning: c.statusWarning, danger: c.statusDanger,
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
  onPress: NonNullable<PressableProps["onPress"]>;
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
      style={({ pressed, focused, hovered }: PressState) => [
        style,
        hovered && !disabled && { opacity: 0.84 },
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
  const ink = ui.pill[tone];
  const status = tone !== "neutral" && tone !== "muted";
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        maxWidth: "100%",
        paddingHorizontal: 7,
        paddingVertical: 3,
        borderRadius: 6,
        backgroundColor: ui.c.surface2,
      }}
    >
      {icon ? <Glyph name={icon} size={11} color={ink} /> : status ? (
        <View style={{ backgroundColor: ink, height: 6, width: 6, borderRadius: 3 }} />
      ) : null}
      <Text numberOfLines={1} style={{ flexShrink: 1, color: tone === "muted" ? ui.c.foregroundMuted : ui.c.foreground, fontSize: 11, lineHeight: 15, fontWeight: "500" }}>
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
    <View style={[ui.card, { flex: 1, minWidth: 132, padding: 16, gap: 7 }]}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <Text style={ui.label}>{label}</Text>
        {icon ? <Glyph name={icon} size={14} color={ui.c.foregroundMuted} /> : null}
      </View>
      {typeof value === "number" ? (
        <AnimatedNumber value={value} style={{ ...ui.hero, color, fontVariant: ["tabular-nums"] }} />
      ) : <Text style={[ui.hero, { color }]}>{value}</Text>}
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
  const previous = useRef(value);
  const reduced = useReducedMotion();
  useEffect(() => {
    const start = previous.current;
    if (reduced || Platform.OS !== "web" || !globalThis.requestAnimationFrame || start === value) {
      previous.current = value;
      setDisplay(value);
      return;
    }
    const startedAt = Date.now();
    let frame = 0;
    const step = () => {
      const t = Math.min(1, (Date.now() - startedAt) / 260);
      previous.current = Math.round(start + (value - start) * (1 - (1 - t) ** 3));
      setDisplay(previous.current);
      if (t < 1) frame = globalThis.requestAnimationFrame(step);
    };
    frame = globalThis.requestAnimationFrame(step);
    return () => globalThis.cancelAnimationFrame?.(frame);
  }, [value, reduced]);
  return <Text style={style}>{reduced || Platform.OS !== "web" ? value : display}</Text>;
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
    <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped * 100) }} style={{ height: 4, width: "100%", borderRadius: 999, backgroundColor: ui.c.border, overflow: "hidden" }}>
      <View
        style={{
          height: "100%",
          backgroundColor: color,
          width: `${clamped * 100}%`,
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
        <View>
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
