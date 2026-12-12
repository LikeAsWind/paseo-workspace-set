/** Console building blocks shared by every tab: tone colors, status dot, relative time, section,
 * single-choice filter chips, load-more, and a two-step confirm press. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Linking, Text, View } from "react-native";
import { Button, Chip, Glyph, Pill, Press } from "../ui";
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
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
      <Button ui={ui} size="sm" title="返回" icon="ArrowLeft" onPress={onBack} />
      <View style={{ flex: 1, minWidth: 120 }}>
        {eyebrow ? <Text numberOfLines={1} style={ui.eyebrow}>{eyebrow}</Text> : null}
        <Text numberOfLines={1} style={ui.heading}>{title}</Text>
      </View>
      {right ? <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>{right}</View> : null}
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
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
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
      <PropertyRows ui={ui} rows={rows} labelWidth={ui.compact ? 76 : 88} />
    </View>
  );
}

export const RECORD_PAGE_SIZE = 5;

export function openExternalUrl(url?: string) {
  if (!url) return;
  void Linking.openURL(url).catch(() => {});
}

export function ExpandableText({
  ui,
  text,
  collapsedLines = 4,
  thresholdChars = 180,
  style,
}: {
  ui: Ui;
  text: string;
  collapsedLines?: number;
  thresholdChars?: number;
  style?: "body" | "hint";
}) {
  const [expanded, setExpanded] = useState(false);
  const lineCount = text.split("\n").length;
  const collapsible = text.length > thresholdChars || lineCount > collapsedLines;
  const textStyle = style === "hint" ? ui.hint : ui.body;
  return (
    <View style={{ gap: 4 }}>
      <Text selectable numberOfLines={collapsible && !expanded ? collapsedLines : undefined} style={textStyle}>
        {text}
      </Text>
      {collapsible ? (
        <Press
          ui={ui}
          role="button"
          label={expanded ? "收起内容" : "展开全文"}
          onPress={() => setExpanded((prev) => !prev)}
          style={{ alignSelf: "flex-start", paddingVertical: 2 }}
        >
          <Text style={[ui.label, { color: ui.c.accent }]}>{expanded ? "收起" : "展开全文"}</Text>
        </Press>
      ) : null}
    </View>
  );
}

export function DetailCallout({
  ui,
  tone,
  icon,
  title,
  message,
  children,
}: {
  ui: Ui;
  tone: "danger" | "warning" | "muted";
  icon: string;
  title: string;
  message: string;
  children?: ReactNode;
}) {
  const accent = toneColor(ui, tone);
  return (
    <View
      style={[
        ui.inset,
        {
          padding: 12,
          gap: 6,
          borderColor: tone === "muted" ? ui.c.border : accent,
          borderLeftWidth: 3,
          borderLeftColor: accent,
        },
      ]}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Glyph name={icon} size={14} color={accent} />
        <Text style={[ui.label, { color: accent, fontWeight: "600" }]}>{title}</Text>
      </View>
      <Text selectable style={tone === "danger" ? [ui.body, { color: ui.c.statusDanger }] : ui.body}>
        {message}
      </Text>
      {children}
    </View>
  );
}

export function PropertyRows({
  ui,
  rows,
  labelWidth,
}: {
  ui: Ui;
  rows: { key: string; value: string; mono?: boolean }[];
  labelWidth?: number;
}) {
  if (!rows.length) return null;
  const width = labelWidth ?? (ui.compact ? 72 : 80);
  return (
    <View style={{ gap: 10 }}>
      {rows.map((row) => (
        <View key={row.key} style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
          <Text style={[ui.label, { width, flexShrink: 0, paddingTop: 2 }]}>{row.key}</Text>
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

export function RecordTabBar<T extends string>({
  ui,
  tabs,
  value,
  onChange,
}: {
  ui: Ui;
  tabs: Array<{ id: T; label: string; count: number }>;
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <View
      accessibilityRole="tablist"
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        padding: 4,
        borderRadius: 12,
        backgroundColor: ui.c.surface1,
        gap: 4,
      }}
    >
      {tabs.map((tab) => {
        const selected = value === tab.id;
        return (
          <Press
            key={tab.id}
            ui={ui}
            role="tab"
            label={`${tab.label}（${tab.count}）`}
            state={{ selected }}
            onPress={() => onChange(tab.id)}
            style={[
              ui.tab,
              {
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                borderColor: selected ? ui.c.border : "transparent",
                backgroundColor: selected ? ui.c.surface0 : "transparent",
              },
            ]}
          >
            <Text
              style={[
                ui.tabText,
                {
                  color: selected ? ui.c.foreground : ui.c.foregroundMuted,
                  fontWeight: selected ? "600" : "500",
                },
              ]}
            >
              {tab.label}
            </Text>
            <Pill ui={ui} tone={selected ? "neutral" : "muted"} label={String(tab.count)} />
          </Press>
        );
      })}
    </View>
  );
}

function pageWindow(current: number, totalPages: number): Array<number | "ellipsis-left" | "ellipsis-right"> {
  if (totalPages <= 5) return Array.from({ length: totalPages }, (_, i) => i + 1);
  const pages: Array<number | "ellipsis-left" | "ellipsis-right"> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(totalPages - 1, current + 1);
  if (start > 2) pages.push("ellipsis-left");
  for (let p = start; p <= end; p++) pages.push(p);
  if (end < totalPages - 1) pages.push("ellipsis-right");
  pages.push(totalPages);
  return pages;
}

export function PaginationBar({
  ui,
  page,
  total,
  pageSize = RECORD_PAGE_SIZE,
  onChange,
}: {
  ui: Ui;
  page: number;
  total: number;
  pageSize?: number;
  onChange: (nextPage: number) => void;
}) {
  const totalPages = Math.ceil(total / pageSize);
  if (totalPages <= 1) return null;
  const current = Math.min(Math.max(1, page), totalPages);
  const items = pageWindow(current, totalPages);

  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        paddingTop: 6,
      }}
    >
      <Text style={ui.label}>第 {current} / {totalPages} 页 · 共 {total} 条</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        <Button
          ui={ui}
          size="sm"
          title="上一页"
          icon="ChevronLeft"
          variant="secondary"
          disabled={current <= 1}
          onPress={() => onChange(current - 1)}
        />
        {items.map((item) =>
          typeof item === "string" ? (
            <Text key={item} style={[ui.label, { paddingHorizontal: 4 }]}>…</Text>
          ) : (
            <Press
              key={item}
              ui={ui}
              role="button"
              label={`第 ${item} 页`}
              state={{ selected: item === current }}
              onPress={() => onChange(item)}
              style={{
                minWidth: ui.compact ? 38 : 30,
                minHeight: ui.compact ? 38 : 30,
                paddingHorizontal: 8,
                borderRadius: 8,
                borderWidth: 1,
                alignItems: "center",
                justifyContent: "center",
                borderColor: item === current ? ui.c.accent : ui.c.border,
                backgroundColor: item === current ? ui.c.accent : ui.c.surface1,
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "600",
                  color: item === current ? ui.c.accentForeground : ui.c.foreground,
                }}
              >
                {item}
              </Text>
            </Press>
          ),
        )}
        <Button
          ui={ui}
          size="sm"
          title="下一页"
          icon="ChevronRight"
          variant="secondary"
          disabled={current >= totalPages}
          onPress={() => onChange(current + 1)}
        />
      </View>
    </View>
  );
}
