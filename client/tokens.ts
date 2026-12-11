import { useEffect, useState } from "react";
import { Platform } from "react-native";
import type { FlowKind } from "../shared/events";
import type { Ui } from "./ui";

export const MOTION_TOKENS = {
  duration: {
    fast: 140,
    normal: 200,
    slow: 320,
  },
  easing: {
    standard: "cubic-bezier(0.22, 1, 0.36, 1)",
    decelerate: "cubic-bezier(0, 0, 0.2, 1)",
  },
  particle: {
    maxActive: 64,
    maxPerEvent: 4,
    speedByKind: {
      control: 0.024,
      data: 0.02,
      event: 0.018,
      dependency: 0.016,
      metric: 0.022,
      error: 0.028,
    } satisfies Record<FlowKind, number>,
  },
} as const;

export function flowVisual(ui: Ui, kind: FlowKind): {
  label: string;
  color: string;
  dash: number[];
  icon: "Send" | "ArrowLeftRight" | "Activity" | "GitBranch" | "Gauge" | "AlertTriangle";
} {
  switch (kind) {
    case "control":
      return { label: "控制流", color: ui.c.accent, dash: [10, 6], icon: "Send" };
    case "data":
      return { label: "数据流", color: ui.c.statusSuccess, dash: [6, 5], icon: "ArrowLeftRight" };
    case "error":
      return { label: "异常流", color: ui.c.statusDanger, dash: [4, 4], icon: "AlertTriangle" };
    case "dependency":
      return { label: "依赖流", color: ui.c.foregroundMuted, dash: [3, 5], icon: "GitBranch" };
    case "metric":
      return { label: "指标流", color: ui.c.statusWarning, dash: [8, 4], icon: "Gauge" };
    case "event":
    default:
      return { label: "事件流", color: ui.c.accent, dash: [6, 6], icon: "Activity" };
  }
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const media = globalThis as { matchMedia?: (query: string) => {
      matches: boolean;
      addEventListener?: (type: "change", listener: (event: { matches: boolean }) => void) => void;
      removeEventListener?: (type: "change", listener: (event: { matches: boolean }) => void) => void;
    } };
    if (Platform.OS !== "web" || typeof media.matchMedia !== "function") return;
    const mq = media.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const onChange = (e: { matches: boolean }) => setReduced(e.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);
  return reduced;
}

export function usePageVisible(): boolean {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const doc = (globalThis as { document?: { hidden?: boolean; addEventListener?: Function; removeEventListener?: Function } }).document;
    if (Platform.OS !== "web" || !doc?.addEventListener) return;
    setVisible(!doc.hidden);
    const onVis = () => setVisible(!doc.hidden);
    doc.addEventListener("visibilitychange", onVis);
    return () => doc.removeEventListener?.("visibilitychange", onVis);
  }, []);
  return visible;
}
