/** Console building blocks shared by every tab: tone colors, status dot, relative time, section,
 * single-choice filter chips, load-more, and a two-step confirm press. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { Button, Chip, Pill, Press } from "../ui";
import type { PillTone, Ui } from "../ui";
import { fullTime, when } from "./marks";

/** Detail-page header: back affordance on the left, optional title/eyebrow beside it, and right-aligned actions. */
export function BackBar({
  ui,
  onBack,
  title,
  eyebrow,
  right,
}: {
  ui: Ui;
  onBack: () => void;
  title: string;
  eyebrow?: string;
  right?: ReactNode;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      <Button ui={ui} size="sm" title="返回" icon="ArrowLeft" onPress={onBack} />
      <View style={{ flex: 1, minWidth: 0 }}>
        {eyebrow ? <Text numberOfLines={1} style={ui.eyebrow}>{eyebrow}</Text> : null}
        <Text numberOfLines={1} style={ui.heading}>{title}</Text>
      </View>
      {right ? <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>{right}</View> : null}
    </View>
  );
}

export type Tone = PillTone;

/** Foreground colour for a status tone, used for text labels instead of pill chrome. */
export function toneColor(ui: Ui, tone: Tone): string {
  return tone === "danger" ? ui.c.statusDanger
    : tone === "warning" ? ui.c.statusWarning
    : tone === "success" ? ui.c.statusSuccess
    : tone === "neutral" ? ui.c.foreground
    : ui.c.foregroundMuted;
}

/** An 8px status dot; the colour carries the tone vocabulary. */
export function Dot({ ui, tone }: { ui: Ui; tone: Tone }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: 8, height: 8, borderRadius: 999, backgroundColor: toneColor(ui, tone), marginTop: 6 }}
    />
  );
}

/** Relative timestamp with the absolute time as its accessibility label. */
export function When({ ui, at }: { ui: Ui; at: string }) {
  return (
    <Text style={ui.hint} accessibilityLabel={fullTime(at)}>
      {when(at)}
    </Text>
  );
}

/** A titled block; the count keeps the heading honest about the list length below it. */
export function Section({ ui, title, count, right, children }: {
  ui: Ui;
  title: string;
  count?: number;
  right?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text accessibilityRole="header" style={ui.title}>
            {title}
          </Text>
          {count !== undefined ? <Pill ui={ui} tone="muted" label={String(count)} /> : null}
        </View>
        {right ?? null}
      </View>
      {children}
    </View>
  );
}

/** A small muted group caption, used to label search result groups and meta lines. */
export function Caption({ ui, children }: { ui: Ui; children: ReactNode }) {
  return <Text style={ui.eyebrow}>{children}</Text>;
}

/** Single-choice filter group built on the app's Chip control, so filters never read as actions. */
export function FilterChips<V extends string>({
  ui,
  options,
  value,
  onChange,
  label,
}: {
  ui: Ui;
  options: [V, string][];
  value: V;
  onChange: (next: V) => void;
  label: string;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {options.map(([option, optionLabel]) => (
        <Chip key={option} ui={ui} label={optionLabel} selected={option === value} onPress={() => onChange(option)} />
      ))}
    </View>
  );
}

/** A quiet text-style load-more affordance, centred; not a bordered action button. */
export function LoadMore({ ui, onPress, busy }: { ui: Ui; onPress: () => void; busy?: boolean }) {
  return (
    <Press
      ui={ui}
      role="button"
      label="加载更多"
      onPress={onPress}
      disabled={busy}
      style={{ alignItems: "center", minHeight: ui.compact ? 44 : 36, justifyContent: "center" }}
    >
      <Text style={[ui.body, { color: ui.c.accent, fontWeight: "500" }]}>{busy ? "加载中…" : "加载更多"}</Text>
    </Press>
  );
}

/** A destructive press that asks for a second tap; the armed state resets after three seconds. */
export function ConfirmPress({
  ui,
  title,
  confirmTitle,
  onConfirm,
  disabled,
}: {
  ui: Ui;
  title: string;
  confirmTitle: string;
  onConfirm: () => void;
  disabled?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <Press
      ui={ui}
      role="button"
      label={armed ? confirmTitle : title}
      state={{ checked: armed }}
      onPress={() => {
        if (!armed) {
          setArmed(true);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => setArmed(false), 3000);
          return;
        }
        if (timer.current) clearTimeout(timer.current);
        setArmed(false);
        onConfirm();
      }}
      disabled={disabled}
      style={{
        minHeight: ui.compact ? 38 : 30,
        paddingHorizontal: 12,
        borderWidth: 1,
        borderRadius: 8,
        alignItems: "center",
        justifyContent: "center",
        borderColor: armed ? ui.c.statusDanger : ui.c.border,
        backgroundColor: armed ? ui.c.surface2 : "transparent",
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text style={[ui.button.label, { color: armed ? ui.c.statusDanger : ui.c.foreground }]}>{armed ? confirmTitle : title}</Text>
    </Press>
  );
}

/** Read-only key-value rows used for mandate facts and identifiers. */
export function KeyValues({ ui, rows }: { ui: Ui; rows: { key: string; value: string; mono?: boolean }[] }) {
  if (!rows.length) return null;
  return (
    <View style={[ui.inset, { padding: 12, gap: 8 }]}>
      {rows.map((row) => (
        <View key={row.key} style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
          <Text style={[ui.label, { width: ui.compact ? 76 : 88, flexShrink: 0, paddingTop: 2 }]}>{row.key}</Text>
          <Text
            selectable
            style={[
              ui.body,
              { flex: 1, minWidth: 0 },
              row.mono ? { fontSize: 12, lineHeight: 18 } : undefined,
            ]}
          >
            {row.value}
          </Text>
        </View>
      ))}
    </View>
  );
}
