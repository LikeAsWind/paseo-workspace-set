import { createElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { Animated, Easing, Platform, ScrollView, Text, View, type LayoutChangeEvent } from "react-native";
import type { BlackboardPost, BlackboardPostType, FlowKind, RuntimeEventEnvelope } from "../shared/events";
import type { WorkspaceMember, WorkspaceSet } from "../shared/schema";
import { selectedSession } from "../shared/sessions";
import { SharedContractsList } from "./SharedContractsList";
import { flowVisual, MOTION_TOKENS, usePageVisible, useReducedMotion } from "./tokens";
import {
  AnimatedNumber,
  Button,
  DeterminateProgress,
  DonutChart,
  EmptyIllustration,
  ErrorIconPop,
  Glyph,
  IndeterminateBar,
  Notice,
  Pill,
  Press,
  ProgressBar,
  Switch,
  type Ui,
} from "./ui";
import { WebGLTopologyStage, type RealWebGLSignal } from "./webgl-manager";

export interface TopologyCanvasProps {
  ui: Ui;
  set: WorkspaceSet;
  events: RuntimeEventEnvelope[];
  blackboardPosts?: BlackboardPost[];
  blackboardTotal: number | null;
  onPostBlackboard?: (input: { type: BlackboardPostType; title?: string; body: string; mentions?: string[] }) => Promise<void>;
  mode: "live" | "replay";
  onModeChange: (mode: "live" | "replay") => void;
  onJumpWorkspace: (member: WorkspaceMember) => void;
  onToggleWire: (workspaceId: string, nextEnabled: boolean) => void;
  onUnbindOrchestrator?: () => void;
  onDispatch?: (workspaceId?: string) => void;
  onOpenAgent?: (agentId: string) => void;
  onInspectProject?: (workspaceId: string) => void;
  onOpenTicket?: (ticketId: string, title: string) => void;
  onOpenTaskboard: () => void;
  onOpenApprovals: () => void;
}

const TICKET_LABELS: Record<NonNullable<WorkspaceSet["runtimeTickets"]>[number]["status"], string> = {
  working: "执行中",
  queued: "排队中",
  waiting: "等待输入",
  delivery: "投递失败",
  answer: "待回复",
  blocked: "受阻",
  failed: "失败",
  review: "待验收",
  completed: "已完成",
  merged: "已合并",
  closed: "已关闭",
  stopped: "已停止",
  dropped: "无需处理",
};

const PROJECT_WIRE_COLORS = ["#2878C5", "#008A72", "#8654C7", "#B44E95", "#1689A8", "#708524", "#7462BB", "#9B6948"];
const EVENT_PAGE_SIZE = 5;

type Rect = { x: number; y: number; width: number; height: number };
type Point = { x: number; y: number };

type CanvasWheelEvent = {
  ctrlKey: boolean;
  metaKey: boolean;
  deltaY: number;
  preventDefault(): void;
  stopPropagation(): void;
};
type CanvasWheelTarget = {
  addEventListener(type: "wheel", listener: (event: CanvasWheelEvent) => void, options: { passive: boolean }): void;
  removeEventListener(type: "wheel", listener: (event: CanvasWheelEvent) => void): void;
};

type FullscreenNode = { requestFullscreen?: () => Promise<void> };
type FullscreenDocument = {
  fullscreenEnabled?: boolean;
  fullscreenElement?: unknown;
  exitFullscreen?: () => Promise<void>;
  addEventListener: (type: "fullscreenchange", listener: () => void) => void;
  removeEventListener: (type: "fullscreenchange", listener: () => void) => void;
};
type VisualQuality = "high" | "balanced" | "minimal";

interface Canvas2DContextLike {
  clearRect(x: number, y: number, w: number, h: number): void;
  save(): void;
  restore(): void;
  scale(x: number, y: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void;
  arc(x: number, y: number, r: number, startAngle: number, endAngle: number): void;
  stroke(): void;
  fill(): void;
  setLineDash(segments: number[]): void;
  lineDashOffset: number;
  strokeStyle: string;
  fillStyle: string;
  lineWidth: number;
  lineCap: string;
  globalAlpha: number;
  shadowColor: string;
  shadowBlur: number;
}

interface HtmlCanvasLike {
  width: number;
  height: number;
  getContext(type: "2d"): Canvas2DContextLike | null;
}

function evalCubic(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  return {
    x: uu * u * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + tt * t * p3.x,
    y: uu * u * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + tt * t * p3.y,
  };
}

function bezierControls(p0: Point, p3: Point): [Point, Point] {
  const dx = Math.max(36, Math.abs(p3.x - p0.x) * 0.52);
  return [{ x: p0.x + dx, y: p0.y }, { x: p3.x - dx, y: p3.y }];
}

function offsetRect(r: Rect | undefined, off: Point | undefined): Rect | undefined {
  if (!r) return undefined;
  if (!off) return r;
  return { ...r, x: r.x + off.x, y: r.y + off.y };
}

function NodePulseBeacon({ color, active, reducedMotion, size = 7 }: { color: string; active: boolean; reducedMotion: boolean; size?: number }) {
  const scale = useRef(new Animated.Value(1)).current;
  const opacity = useRef(new Animated.Value(0.75)).current;

  useEffect(() => {
    if (!active || reducedMotion) {
      scale.setValue(1);
      opacity.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.parallel([
        Animated.timing(scale, { toValue: 2.2, duration: 1400, easing: Easing.out(Easing.ease), useNativeDriver: false }),
        Animated.timing(opacity, { toValue: 0, duration: 1400, easing: Easing.out(Easing.ease), useNativeDriver: false }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [active, reducedMotion, scale, opacity]);

  return (
    <View style={{ width: size * 2, height: size * 2, alignItems: "center", justifyContent: "center" }}>
      {active && !reducedMotion ? (
        <Animated.View
          style={{
            position: "absolute",
            width: size,
            height: size,
            borderRadius: 999,
            backgroundColor: color,
            opacity,
            transform: [{ scale }],
          }}
        />
      ) : null}
      <View style={{ width: size, height: size, borderRadius: 999, backgroundColor: color }} />
    </View>
  );
}

/** Compact real-event cadence sparkline rendered with SVG (no synthetic data). */
function EventCadenceSparkline({ events, color, width = 88, height = 22 }: { events: RuntimeEventEnvelope[]; color: string; width?: number; height?: number }) {
  if (Platform.OS !== "web" || events.length < 2) return null;
  const buckets = 12;
  const counts = new Array<number>(buckets).fill(0);
  const slice = events.slice(-48);
  const minSeq = slice[0]!.sequence;
  const maxSeq = slice[slice.length - 1]!.sequence;
  const span = Math.max(1, maxSeq - minSeq);
  for (const evt of slice) {
    const idx = Math.min(buckets - 1, Math.floor(((evt.sequence - minSeq) / span) * (buckets - 1)));
    counts[idx] = (counts[idx] ?? 0) + 1;
  }
  const peak = Math.max(1, ...counts);
  const pts = counts
    .map((val, i) => {
      const x = (i / (buckets - 1)) * width;
      const y = height - 2 - (val / peak) * (height - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return createElement(
    "svg",
    { width, height, viewBox: `0 0 ${width} ${height}`, style: { display: "block", overflow: "visible" } },
    createElement("polyline", {
      fill: "none",
      stroke: color,
      strokeWidth: 1.6,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      points: pts,
    }),
  );
}

interface EventParticle {
  memberId: string;
  segment: "L" | "R" | "B";
  anchorKey?: "blackboard" | "contracts" | "attentions" | "taskboard";
  t: number;
  speed: number;
  size: number;
  reverse: boolean;
  color: string;
  trail: number;
}

interface ArrivalRipple {
  x: number;
  y: number;
  color: string;
  progress: number;
}

function EventFlowCanvas({
  ui,
  stageSize,
  hubRect,
  ruleRects,
  workerRects,
  anchorRects,
  members,
  projectColors,
  selectedNodeId,
  hoveredId,
  eventQueue,
  activeFlows,
  eventCountsByMember,
  pathTraceMode,
  matchedMemberIds,
  entranceProgress,
  quality,
  reducedMotion,
  pageVisible,
}: {
  ui: Ui;
  stageSize: { width: number; height: number };
  hubRect: Rect | null;
  ruleRects: Record<string, Rect>;
  workerRects: Record<string, Rect>;
  anchorRects: Record<string, Rect>;
  members: WorkspaceMember[];
  projectColors: ReadonlyMap<string, string>;
  selectedNodeId: string | null;
  hoveredId: string | null;
  eventQueue: Array<{ memberId: string; kind: FlowKind; reverse: boolean; anchorKey?: "blackboard" | "contracts" | "attentions" | "taskboard" }>;
  activeFlows: Record<string, FlowKind>;
  eventCountsByMember: Record<string, number>;
  pathTraceMode: boolean;
  matchedMemberIds: Set<string> | null;
  entranceProgress: number;
  quality: VisualQuality;
  reducedMotion: boolean;
  pageVisible: boolean;
}) {
  const canvasRef = useRef<HtmlCanvasLike | null>(null);
  const particlesRef = useRef<EventParticle[]>([]);
  const ripplesRef = useRef<ArrivalRipple[]>([]);
  const latestRef = useRef({
    ui,
    stageSize,
    hubRect,
    ruleRects,
    workerRects,
    anchorRects,
    members,
    projectColors,
    focusId: hoveredId || (selectedNodeId && selectedNodeId !== "hub" ? selectedNodeId : null),
    activeFlows,
    eventCountsByMember,
    pathTraceMode,
    matchedMemberIds,
    entranceProgress,
    quality,
    reducedMotion,
  });

  latestRef.current = {
    ui,
    stageSize,
    hubRect,
    ruleRects,
    workerRects,
    anchorRects,
    members,
    projectColors,
    focusId: hoveredId || (selectedNodeId && selectedNodeId !== "hub" ? selectedNodeId : null),
    activeFlows,
    eventCountsByMember,
    pathTraceMode,
    matchedMemberIds,
    entranceProgress,
    quality,
    reducedMotion,
  };

  // Spawn particles strictly from real RuntimeEventEnvelope arrivals.
  useEffect(() => {
    if (reducedMotion || quality === "minimal" || eventQueue.length === 0 || Platform.OS !== "web") return;
    const curUi = latestRef.current.ui;
    for (const item of eventQueue) {
      const visual = flowVisual(curUi, item.kind);
      const speed = MOTION_TOKENS.particle.speedByKind[item.kind];
      particlesRef.current.push({
        memberId: item.memberId,
        segment: item.anchorKey ? "B" : item.reverse ? "R" : "L",
        anchorKey: item.anchorKey,
        t: item.reverse ? 1 : 0,
        speed,
        size: 3.2,
        reverse: item.reverse,
        color: visual.color,
        trail: 0.14,
      });
    }
    if (particlesRef.current.length > MOTION_TOKENS.particle.maxActive) {
      particlesRef.current = particlesRef.current.slice(-MOTION_TOKENS.particle.maxActive);
    }
  }, [eventQueue, quality, reducedMotion]);

  useEffect(() => {
    if (Platform.OS !== "web" || !pageVisible) return;
    const g = globalThis as unknown as {
      requestAnimationFrame?: (cb: (ts: number) => void) => number;
      cancelAnimationFrame?: (id: number) => void;
      devicePixelRatio?: number;
    };
    if (!g.requestAnimationFrame || !g.cancelAnimationFrame) return;

    let rafId = 0;
    let tick = 0;

    const drawStaticOrAnimated = () => {
      tick += 1;
      const canvas = canvasRef.current;
      const {
        ui: curUi,
        stageSize: size,
        hubRect: hub,
        ruleRects: rRects,
        workerRects: wRects,
        anchorRects: aRects,
        members: curMembers,
        projectColors: colors,
        focusId,
        activeFlows: flows,
        eventCountsByMember: countsMap,
        pathTraceMode: traceOnly,
        matchedMemberIds: searchMatches,
        entranceProgress: entProg,
        quality: curQuality,
        reducedMotion: reduced,
      } = latestRef.current;

      const animate = !reduced && curQuality !== "minimal";

      if (canvas && hub && size.width > 0 && size.height > 0) {
        const dpr = Math.min(g.devicePixelRatio || 1, 2);
        const targetW = Math.round(size.width * dpr);
        const targetH = Math.round(size.height * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);
          ctx.clearRect(0, 0, size.width, size.height);

          const c = curUi.c;
          const hubOut: Point = { x: hub.x + hub.width, y: hub.y + hub.height / 2 };

          for (const m of curMembers) {
            const rRect = rRects[m.workspaceId];
            const wRect = wRects[m.workspaceId];
            if (!wRect) continue;

            const rIn: Point = rRect ? { x: rRect.x, y: rRect.y + rRect.height / 2 } : hubOut;
            const rOut: Point = rRect ? { x: rRect.x + rRect.width, y: rIn.y } : hubOut;
            const wIn: Point = { x: wRect.x, y: wRect.y + wRect.height / 2 };

            const evtCount = countsMap[m.workspaceId] ?? 0;
            const focused = focusId === m.workspaceId;
            if (traceOnly && evtCount === 0 && !focused) continue;
            const searchDimmed = searchMatches !== null && !searchMatches.has(m.workspaceId);
            const dimmed = (focusId !== null && !focused) || searchDimmed;
            const paused = m.wireEnabled && m.manuallyStopped;
            const working = m.wireEnabled && !paused && m.status === "working";
            const flowKind = flows[m.workspaceId];
            const visual = flowKind ? flowVisual(curUi, flowKind) : null;
            const wireColor = !m.wireEnabled
              ? c.border
              : paused
                ? c.statusWarning
                : flowKind === "error" || m.status === "blocked"
                  ? c.statusDanger
                  : colors.get(m.workspaceId) ?? c.accent;

            const trafficBoost = Math.min(1.4, evtCount * 0.12);
            const baseWidth = (focused ? 2.4 : working ? 2.0 : 1.4) + (evtCount > 0 ? trafficBoost * 0.5 : 0);
            const alpha = dimmed ? 0.14 : !m.wireEnabled ? 0.28 : focused || (traceOnly && evtCount > 0) ? 0.96 : 0.72;

            const drawCurve = (p0: Point, p3: Point) => {
              const [cp1, cp2] = bezierControls(p0, p3);
              const segEnd = entProg < 1 ? evalCubic(p0, cp1, cp2, p3, Math.max(0.05, entProg)) : p3;
              ctx.save();
              ctx.beginPath();
              ctx.moveTo(p0.x, p0.y);
              if (entProg < 1) {
                const mid = evalCubic(p0, cp1, cp2, p3, Math.max(0.02, entProg * 0.5));
                ctx.bezierCurveTo(mid.x, mid.y, segEnd.x, segEnd.y, segEnd.x, segEnd.y);
              } else {
                ctx.bezierCurveTo(cp1.x, cp1.y, cp2.x, cp2.y, p3.x, p3.y);
              }
              ctx.strokeStyle = wireColor;
              ctx.lineWidth = baseWidth;
              ctx.globalAlpha = alpha;
              ctx.lineCap = "round";
              if (curQuality === "high" && !dimmed && (focused || working || evtCount > 0)) {
                ctx.shadowColor = wireColor;
                ctx.shadowBlur = focused ? 10 : 6;
              }
              if (!m.wireEnabled) {
                ctx.setLineDash([3, 6]);
              } else if (paused) {
                ctx.setLineDash([6, 5]);
              } else {
                ctx.setLineDash(visual ? visual.dash : [10, 6]);
                if (animate && (working || particlesRef.current.some((p) => p.memberId === m.workspaceId))) {
                  const dir = m.flowDirection === "inbound" ? 1 : -1;
                  ctx.lineDashOffset = dir * tick * 0.65;
                }
              }
              ctx.stroke();
              ctx.restore();
            };

            if (rRect) {
              drawCurve(hubOut, rIn);
              drawCurve(rOut, wIn);
            } else {
              drawCurve(hubOut, wIn);
            }

            const wOut: Point = { x: wRect.x + wRect.width, y: wRect.y + wRect.height / 2 };
            const taskRect = aRects["taskboard"];
            const bbRect = aRects["blackboard"];
            const contractRect = aRects["contracts"];
            const attRect = aRects["attentions"];
            const rightTargets: Point[] = [];
            if (bbRect && m.wireEnabled) {
              const bIn: Point = { x: bbRect.x, y: bbRect.y + bbRect.height / 2 };
              drawCurve(wOut, bIn);
              rightTargets.push(wOut, bIn);
            }
            if (taskRect && m.wireEnabled) {
              const tIn: Point = { x: taskRect.x, y: taskRect.y + taskRect.height / 2 };
              drawCurve(wOut, tIn);
              rightTargets.push(wOut, tIn);
            }
            if (contractRect && m.wireEnabled) {
              const cIn: Point = { x: contractRect.x, y: contractRect.y + contractRect.height / 2 };
              drawCurve(wOut, cIn);
              rightTargets.push(cIn);
            }
            if (attRect && m.status === "blocked") {
              const aIn: Point = { x: attRect.x, y: attRect.y + attRect.height / 2 };
              drawCurve(wOut, aIn);
              rightTargets.push(aIn);
            }

            for (const pt of [...(rRect ? [rIn, rOut, wIn] : [wIn]), ...rightTargets]) {
              ctx.save();
              ctx.beginPath();
              ctx.arc(pt.x, pt.y, focused ? 4.0 : 2.8, 0, Math.PI * 2);
              ctx.fillStyle = wireColor;
              ctx.globalAlpha = alpha;
              ctx.fill();
              ctx.restore();
            }
          }

          if (animate) {
            const nextParticles: EventParticle[] = [];
            for (const p of particlesRef.current) {
              const rRect = rRects[p.memberId];
              const wRect = wRects[p.memberId];
              if (!wRect) continue;

              const rIn: Point = rRect ? { x: rRect.x, y: rRect.y + rRect.height / 2 } : hubOut;
              const rOut: Point = rRect ? { x: rRect.x + rRect.width, y: rIn.y } : hubOut;
              const wIn: Point = { x: wRect.x, y: wRect.y + wRect.height / 2 };
              const wOut: Point = { x: wRect.x + wRect.width, y: wRect.y + wRect.height / 2 };
              const anchorRect = p.anchorKey ? aRects[p.anchorKey] : undefined;
              const aIn: Point = anchorRect ? { x: anchorRect.x, y: anchorRect.y + anchorRect.height / 2 } : wOut;

              p.t += p.reverse ? -p.speed : p.speed;
              if (!p.reverse && p.t >= 1) {
                if (p.segment === "L" && rRect) {
                  p.segment = "R";
                  p.t = 0;
                  if (curQuality === "high") ripplesRef.current.push({ x: rIn.x, y: rIn.y, color: p.color, progress: 0 });
                } else if (p.segment === "B") {
                  if (curQuality === "high") ripplesRef.current.push({ x: aIn.x, y: aIn.y, color: p.color, progress: 0 });
                  continue;
                } else {
                  if (curQuality === "high") ripplesRef.current.push({ x: wIn.x, y: wIn.y, color: p.color, progress: 0 });
                  continue;
                }
              } else if (p.reverse && p.t <= 0) {
                if (p.segment === "R" && rRect) {
                  p.segment = "L";
                  p.t = 1;
                  if (curQuality === "high") ripplesRef.current.push({ x: rOut.x, y: rOut.y, color: p.color, progress: 0 });
                } else if (p.segment === "B") {
                  if (curQuality === "high") ripplesRef.current.push({ x: wOut.x, y: wOut.y, color: p.color, progress: 0 });
                  continue;
                } else {
                  if (curQuality === "high") ripplesRef.current.push({ x: hubOut.x, y: hubOut.y, color: p.color, progress: 0 });
                  continue;
                }
              }

              const p0 = p.segment === "B" ? wOut : rRect && p.segment === "R" ? rOut : hubOut;
              const p3 = p.segment === "B" ? aIn : rRect && p.segment === "L" ? rIn : wIn;
              const [cp1, cp2] = bezierControls(p0, p3);
              const dimmed = focusId !== null && focusId !== p.memberId;

              for (let s = 3; s >= 0; s--) {
                const offsetT = p.t + (p.reverse ? 1 : -1) * (s * (p.trail / 3));
                if (offsetT < 0 || offsetT > 1) continue;
                const pt = evalCubic(p0, cp1, cp2, p3, offsetT);
                const ratio = 1 - s / 4;
                ctx.save();
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, Math.max(1, p.size * ratio), 0, Math.PI * 2);
                ctx.fillStyle = s === 0 ? c.foreground : p.color;
                ctx.globalAlpha = (dimmed ? 0.2 : 1) * (s === 0 ? 0.95 : ratio * 0.5);
                if (s === 0 && curQuality === "high") {
                  ctx.shadowColor = p.color;
                  ctx.shadowBlur = 8;
                }
                ctx.fill();
                ctx.restore();
              }
              nextParticles.push(p);
            }
            particlesRef.current = nextParticles;

            // Draw arrival shockwave ripples on target ports.
            const nextRipples: ArrivalRipple[] = [];
            for (const rp of ripplesRef.current) {
              rp.progress += 0.045;
              if (rp.progress >= 1) continue;
              ctx.save();
              ctx.beginPath();
              ctx.arc(rp.x, rp.y, 4 + rp.progress * 14, 0, Math.PI * 2);
              ctx.strokeStyle = rp.color;
              ctx.lineWidth = 1.6;
              ctx.globalAlpha = (1 - rp.progress) * 0.7;
              ctx.stroke();
              ctx.restore();
              nextRipples.push(rp);
            }
            ripplesRef.current = nextRipples;
          }

          ctx.restore();
        }
      }

      if (animate) {
        rafId = g.requestAnimationFrame!(drawStaticOrAnimated);
      }
    };

    rafId = g.requestAnimationFrame!(drawStaticOrAnimated);
    return () => {
      g.cancelAnimationFrame?.(rafId);
    };
  }, [pageVisible, reducedMotion, quality, members, projectColors, selectedNodeId, hoveredId, hubRect, ruleRects, workerRects, anchorRects, stageSize, pathTraceMode, entranceProgress, activeFlows, eventCountsByMember, matchedMemberIds]);

  if (Platform.OS !== "web" || stageSize.width <= 0 || stageSize.height <= 0) return null;

  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        width: stageSize.width,
        height: stageSize.height,
        zIndex: 0,
      }}
    >
      {createElement("canvas", {
        ref: (el: HtmlCanvasLike | null) => {
          canvasRef.current = el;
        },
        style: { width: stageSize.width, height: stageSize.height, display: "block", pointerEvents: "none" },
      })}
    </View>
  );
}

/** Overview of node positions and the visible canvas area. */
function TopologyMinimap({
  ui,
  stageSize,
  hubRect,
  ruleRects,
  workerRects,
  anchorRects,
  pan,
  zoom,
  onRecenter,
}: {
  ui: Ui;
  stageSize: { width: number; height: number };
  hubRect: Rect | null;
  ruleRects: Record<string, Rect>;
  workerRects: Record<string, Rect>;
  anchorRects: Record<string, Rect>;
  pan: Point;
  zoom: number;
  onRecenter: () => void;
}) {
  if (Platform.OS !== "web" || stageSize.width <= 0 || stageSize.height <= 0) return null;
  const mapW = 128;
  const mapH = Math.max(64, Math.min(96, Math.round((stageSize.height / Math.max(1, stageSize.width)) * mapW)));
  const sx = mapW / Math.max(1, stageSize.width);
  const sy = mapH / Math.max(1, stageSize.height);
  const allRects = [
    ...(hubRect ? [{ rect: hubRect, color: ui.c.accent }] : []),
    ...Object.values(ruleRects).map((rect) => ({ rect, color: ui.c.statusSuccess })),
    ...Object.values(workerRects).map((rect) => ({ rect, color: ui.c.foregroundMuted })),
    ...Object.values(anchorRects).map((rect) => ({ rect, color: ui.c.foregroundMuted })),
  ];

  return (
    <Press
      ui={ui}
      role="button"
      label="拓扑缩略图，点击恢复默认视角"
      onPress={onRecenter}
      style={{
        width: mapW,
        height: mapH,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: ui.c.border,
        backgroundColor: ui.c.surface0,
        overflow: "hidden",
      }}
    >
      {allRects.map((item, idx) => (
        <View
          key={idx}
          style={{
            position: "absolute",
            left: Math.max(2, item.rect.x * sx),
            top: Math.max(2, item.rect.y * sy),
            width: Math.max(6, item.rect.width * sx),
            height: Math.max(4, item.rect.height * sy),
            borderRadius: 2,
            backgroundColor: item.color,
            opacity: 0.75,
          }}
        />
      ))}
      <View
        style={{
          position: "absolute",
          left: Math.max(0, (-pan.x / zoom) * sx),
          top: Math.max(0, (-pan.y / zoom) * sy),
          width: Math.min(mapW, (mapW / zoom)),
          height: Math.min(mapH, (mapH / zoom)),
          borderWidth: 1,
          borderColor: ui.c.accent,
          borderRadius: 3,
        }}
      />
    </Press>
  );
}

export function TopologyCanvas({
  ui,
  set,
  events,
  blackboardPosts = [],
  blackboardTotal,
  onPostBlackboard,
  mode,
  onModeChange,
  onJumpWorkspace,
  onToggleWire,
  onUnbindOrchestrator,
  onDispatch,
  onOpenAgent,
  onInspectProject,
  onOpenTicket,
  onOpenTaskboard,
  onOpenApprovals,
}: TopologyCanvasProps) {
  const c = ui.c;
  const toast = useToast();
  const reducedMotion = useReducedMotion();
  const pageVisible = usePageVisible();
  const session = selectedSession(set, set.selectedSessionId);
  const collection = !set.projectWorkspaceId && (session ? session.mode === "collection" : set.members.length > 1);
  const hubTitle = set.projectWorkspaceId ? "项目协调器" : collection ? "团队协调器" : "主协调器";
  const projects = session?.projects ?? {};
  const tickets = set.runtimeTickets ?? [];
  const coordinatorTickets = tickets.filter(ticket => ticket.coordinator);
  const workerCount = new Set(tickets.flatMap(ticket => ticket.agentId ? [ticket.agentId] : [])).size;
  const wired = set.members.filter((m) => m.wireEnabled).length;
  const working = set.members.filter((m) => m.status === "working").length;
  const collectionMembers = set.collectionMembers ?? set.members;
  const projectColors = useMemo(() => new Map(collectionMembers.map((member, index) => [
    member.workspaceId, PROJECT_WIRE_COLORS[index % PROJECT_WIRE_COLORS.length]!,
  ])), [collectionMembers]);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [flowFilter, setFlowFilter] = useState<FlowKind | "all">("all");
  const [feedPage, setFeedPage] = useState<{ index: number; through?: number }>({ index: 0 });
  const [contractsOpen, setContractsOpen] = useState(false);
  const [blackboardOpen, setBlackboardOpen] = useState(false);
  const [bbTitle, setBbTitle] = useState("");
  const [bbBody, setBbBody] = useState("");
  const [bbType, setBbType] = useState<BlackboardPostType>("update");

  // Interactive canvas state: zoom, pan, node drag offsets, position locks, search, collapse, trace mode, quality.
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const [minimapOpen, setMinimapOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const fullscreenRef = useRef<FullscreenNode | null>(null);
  const fullscreenDoc = Platform.OS === "web" ? (globalThis as { document?: FullscreenDocument }).document : undefined;
  useEffect(() => {
    if (!fullscreenDoc) return;
    const syncFullscreen = () => setFullscreen(Boolean(fullscreenRef.current && fullscreenDoc.fullscreenElement === fullscreenRef.current));
    fullscreenDoc.addEventListener("fullscreenchange", syncFullscreen);
    return () => fullscreenDoc.removeEventListener("fullscreenchange", syncFullscreen);
  }, [fullscreenDoc]);
  const [nodeOffsets, setNodeOffsets] = useState<Record<string, Point>>({});
  const [lockedNodes, setLockedNodes] = useState<Record<string, boolean>>({});
  const [collapsedWorkers, setCollapsedWorkers] = useState<Record<string, boolean>>({});
  const [nodeSearch, setNodeSearch] = useState("");
  const [pathTraceMode, setPathTraceMode] = useState(false);
  const [quality, setQuality] = useState<VisualQuality>("high");
  const [shakingNodes, setShakingNodes] = useState<Record<string, boolean>>({});

  const [entranceProgress, setEntranceProgress] = useState(reducedMotion ? 1 : 0);
  const [draggingGhost, setDraggingGhost] = useState<{ key: string; label: string; x: number; y: number } | null>(null);
  const [hubTilt, setHubTilt] = useState<{ rx: number; ry: number }>({ rx: 0, ry: 0 });

  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replayIndex, setReplayIndex] = useState(0);
  const [replaySpeed, setReplaySpeed] = useState<1 | 2>(1);

  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [colOffsets, setColOffsets] = useState<{ hub?: Point; rules?: Point; workers?: Point; anchors?: Point }>({});
  const [hubLocal, setHubLocal] = useState<Rect | null>(null);
  const [ruleLocals, setRuleLocals] = useState<Record<string, Rect>>({});
  const [workerLocals, setWorkerLocals] = useState<Record<string, Rect>>({});
  const [anchorLocals, setAnchorLocals] = useState<Record<string, Rect>>({});

  const lastSeqRef = useRef<number>(0);
  const lastErrorSeqRef = useRef<number>(0);
  const [eventQueue, setEventQueue] = useState<Array<{ memberId: string; kind: FlowKind; reverse: boolean; anchorKey?: "blackboard" | "contracts" | "attentions" | "taskboard" }>>([]);
  const [webglSignals, setWebglSignals] = useState<RealWebGLSignal[]>([]);

  // Web pointer drag and pan.
  const dragMovedRef = useRef(false);
  const dragStateRef = useRef<
    | { kind: "node"; key: string; startX: number; startY: number; baseOffset: Point }
    | { kind: "pan"; startX: number; startY: number; basePan: Point }
    | null
  >(null);

  const effectiveQuality: VisualQuality = reducedMotion ? "minimal" : quality;

  const orderedEvents = useMemo(
    () => [...events].sort((a, b) => a.sequence - b.sequence),
    [events],
  );

  // In replay mode, step forward on timer when playing.
  useEffect(() => {
    if (mode !== "replay" || !replayPlaying || orderedEvents.length === 0) return;
    const timer = setInterval(() => {
      setReplayIndex((prev) => {
        if (prev + 1 >= orderedEvents.length) {
          setReplayPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, replaySpeed === 2 ? 450 : 900);
    return () => clearInterval(timer);
  }, [mode, replayPlaying, replaySpeed, orderedEvents.length]);

  useEffect(() => {
    if (mode === "replay") {
      setReplayIndex(0);
      setReplayPlaying(false);
    }
  }, [mode, set.id, set.selectedSessionId]);

  useEffect(() => {
    if (reducedMotion || Platform.OS !== "web") {
      setEntranceProgress(1);
      return;
    }
    setEntranceProgress(0);
    const delayTimer = setTimeout(() => {
      const started = Date.now();
      const dur = 420;
      const g = globalThis as { requestAnimationFrame?: (cb: () => void) => number; cancelAnimationFrame?: (id: number) => void };
      let raf = 0;
      const tick = () => {
        const p = Math.min(1, (Date.now() - started) / dur);
        setEntranceProgress(p);
        if (p < 1 && g.requestAnimationFrame) raf = g.requestAnimationFrame(tick);
      };
      if (g.requestAnimationFrame) raf = g.requestAnimationFrame(tick);
      else setEntranceProgress(1);
      return () => g.cancelAnimationFrame?.(raf);
    }, 180);
    return () => {
      clearTimeout(delayTimer);
    };
  }, [set.id, reducedMotion, working]);

  useEffect(() => {
    setFeedPage({ index: 0 });
  }, [mode, flowFilter, selectedNodeId]);

  // Convert real incoming events (or replay step) into edge particle triggers and error-shake pulses.
  useEffect(() => {
    if (mode === "replay") {
      const evt = orderedEvents[replayIndex];
      if (!evt) return;
      const member = set.members.find(
        (m) => m.workspaceId === evt.target || m.workspaceId === evt.source || m.workspaceId === evt.projectId,
      );
      if (member) {
        const reverse = evt.source === member.workspaceId;
        setEventQueue([{ memberId: member.workspaceId, kind: evt.flowKind, reverse }]);
      }
      return;
    }

    const fresh = orderedEvents.filter((e) => e.sequence > lastSeqRef.current);
    if (fresh.length === 0) return;
    lastSeqRef.current = fresh[fresh.length - 1]!.sequence;

    const batch: Array<{ memberId: string; kind: FlowKind; reverse: boolean; anchorKey?: "blackboard" | "contracts" | "attentions" | "taskboard" }> = [];
    const glSignals: RealWebGLSignal[] = [];
    const newErrors: string[] = [];
    for (const evt of fresh.slice(-8)) {
      const anchorKey =
        evt.eventType === "blackboard.posted" || evt.eventType === "blackboard.read"
          ? "blackboard"
          : evt.eventType === "contracts.synced"
            ? "contracts"
            : evt.eventType === "brief.submitted"
              ? "attentions"
              : evt.eventType.startsWith("ticket.")
                ? "taskboard"
                : undefined;
      const targets = set.members.filter(
        (m) => m.workspaceId === evt.target || m.workspaceId === evt.source || m.workspaceId === evt.projectId,
      );
      const matched = targets.length > 0 ? targets : anchorKey ? set.members.filter((m) => m.wireEnabled) : [];
      const reverse = evt.eventType === "blackboard.read" || (evt.source !== "blackboard" && evt.source === matched[0]?.workspaceId && !anchorKey);
      for (const m of matched) {
        batch.push({ memberId: m.workspaceId, kind: evt.flowKind, reverse, anchorKey });
        glSignals.push({
          memberId: m.workspaceId,
          color: flowVisual(ui, evt.flowKind).color,
          reverse,
          burst: evt.status === "error" || evt.eventType === "ticket.ended" || evt.eventType === "blackboard.posted",
        });
        if ((evt.status === "error" || evt.flowKind === "error") && evt.sequence > lastErrorSeqRef.current) {
          newErrors.push(m.workspaceId);
        }
      }
    }
    if (batch.length > 0) {
      setEventQueue(batch);
      setWebglSignals(glSignals);
    }
    if (newErrors.length > 0 && !reducedMotion) {
      lastErrorSeqRef.current = lastSeqRef.current;
      setShakingNodes((prev) => {
        const next = { ...prev };
        for (const id of newErrors) next[id] = true;
        return next;
      });
      setTimeout(() => {
        setShakingNodes((prev) => {
          const next = { ...prev };
          for (const id of newErrors) delete next[id];
          return next;
        });
      }, 240);
    }
  }, [mode, orderedEvents, replayIndex, set.members, reducedMotion]);

  // Global window pointer listeners for smooth node dragging and canvas panning on Web.
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const win = globalThis as unknown as {
      addEventListener?: (type: string, fn: (e: { clientX: number; clientY: number }) => void) => void;
      removeEventListener?: (type: string, fn: (e: { clientX: number; clientY: number }) => void) => void;
    };
    if (!win.addEventListener || !win.removeEventListener) return;

    const onMove = (e: { clientX: number; clientY: number }) => {
      const active = dragStateRef.current;
      if (!active) return;
      const dx = e.clientX - active.startX;
      const dy = e.clientY - active.startY;
      if (Math.hypot(dx, dy) > 4) dragMovedRef.current = true;
      if (active.kind === "node") {
        if (Math.hypot(dx, dy) > 4) {
          setDraggingGhost({ key: active.key, label: active.key === "hub" ? "总协调器" : active.key.replace(/^(rule|worker):/, ""), x: e.clientX, y: e.clientY });
        }
        setNodeOffsets((prev) => ({
          ...prev,
          [active.key]: {
            x: active.baseOffset.x + dx / zoom,
            y: active.baseOffset.y + dy / zoom,
          },
        }));
      } else {
        setPan({ x: active.basePan.x + dx, y: active.basePan.y + dy });
      }
    };

    const onUp = () => {
      dragStateRef.current = null;
      setDraggingGhost(null);
      setTimeout(() => {
        dragMovedRef.current = false;
      }, 40);
    };

    win.addEventListener("pointermove", onMove);
    win.addEventListener("pointerup", onUp);
    return () => {
      win.removeEventListener?.("pointermove", onMove);
      win.removeEventListener?.("pointerup", onUp);
    };
  }, [zoom]);

  const activeFlows = useMemo(() => {
    const map: Record<string, FlowKind> = {};
    const windowEvents = mode === "replay" ? orderedEvents.slice(0, replayIndex + 1) : orderedEvents;
    for (const evt of windowEvents.slice(-20)) {
      const member = set.members.find(
        (m) => m.workspaceId === evt.target || m.workspaceId === evt.source || m.workspaceId === evt.projectId,
      );
      if (member) map[member.workspaceId] = evt.flowKind;
    }
    return map;
  }, [mode, orderedEvents, replayIndex, set.members]);

  const eventCountsByMember = useMemo(() => {
    const counts: Record<string, number> = {};
    const windowEvents = mode === "replay" ? orderedEvents.slice(0, replayIndex + 1) : orderedEvents;
    for (const evt of windowEvents) {
      for (const m of set.members) {
        if (m.workspaceId === evt.target || m.workspaceId === evt.source || m.workspaceId === evt.projectId) {
          counts[m.workspaceId] = (counts[m.workspaceId] ?? 0) + 1;
        }
      }
    }
    return counts;
  }, [mode, orderedEvents, replayIndex, set.members]);

  const matchedMemberIds = useMemo(() => {
    const q = nodeSearch.trim().toLowerCase();
    if (!q) return null;
    const setIds = new Set<string>();
    for (const m of set.members) {
      const hitMember = m.alias.toLowerCase().includes(q) || m.intentRule.toLowerCase().includes(q) || m.cwd.toLowerCase().includes(q);
      const hitTicket = tickets.some(ticket => !ticket.coordinator && ticket.workspaceId === m.workspaceId && ticket.title.toLowerCase().includes(q));
      if (hitMember || hitTicket) setIds.add(m.workspaceId);
    }
    return setIds;
  }, [nodeSearch, set.members, tickets]);

  const matchingEvents = useMemo(() => {
    const base = mode === "replay" ? orderedEvents.slice(0, replayIndex + 1) : orderedEvents;
    return base
      .filter((evt) => {
        if (flowFilter !== "all" && evt.flowKind !== flowFilter) return false;
        if (selectedNodeId && selectedNodeId !== "hub") {
          return (
            evt.source === selectedNodeId ||
            evt.target === selectedNodeId ||
            evt.projectId === selectedNodeId
          );
        }
        return true;
      })
      .reverse();
  }, [mode, orderedEvents, replayIndex, flowFilter, selectedNodeId]);

  const through = feedPage.through;
  const historicalEvents = through === undefined ? matchingEvents : matchingEvents.filter(event => event.sequence <= through);
  const canKeepHistoryPage = historicalEvents.length > EVENT_PAGE_SIZE;
  const feedEvents = canKeepHistoryPage ? historicalEvents : matchingEvents;
  const feedPageCount = Math.max(1, Math.ceil(feedEvents.length / EVENT_PAGE_SIZE));
  const feedPageIndex = canKeepHistoryPage ? Math.min(feedPage.index, feedPageCount - 1) : 0;
  const pageEvents = feedPageIndex === 0 ? matchingEvents : feedEvents;
  const firstOnPage = feedPageIndex * EVENT_PAGE_SIZE;
  const visibleEvents = pageEvents.slice(firstOnPage, firstOnPage + EVENT_PAGE_SIZE);
  const moveFeedPage = (index: number) => setFeedPage({
    index,
    through: index > 0 && mode === "live" ? (canKeepHistoryPage ? through : undefined) ?? matchingEvents[0]?.sequence : undefined,
  });

  const selectedMember = selectedNodeId && selectedNodeId !== "hub"
    ? set.members.find((m) => m.workspaceId === selectedNodeId) ?? null
    : null;

  const flowBreakdown = useMemo(() => {
    let control = 0;
    let data = 0;
    let error = 0;
    for (const evt of orderedEvents) {
      if (evt.flowKind === "error" || evt.status === "error") error += 1;
      else if (evt.flowKind === "data") data += 1;
      else control += 1;
    }
    return [
      { key: "control", value: control, color: c.accent },
      { key: "data", value: data, color: c.statusSuccess },
      { key: "error", value: error, color: c.statusDanger },
    ];
  }, [orderedEvents, c.accent, c.statusSuccess, c.statusDanger]);

  const runningTickets = tickets.filter(ticket => ticket.status === "working").length;
  const completedTickets = tickets.filter(ticket => ticket.status === "completed" || ticket.status === "merged").length;
  const otherEndedTickets = tickets.filter(ticket => ticket.status === "closed" || ticket.status === "dropped" || ticket.status === "stopped").length;
  const pendingTickets = tickets.length - runningTickets - completedTickets - otherEndedTickets;

  const onColLayout = useCallback((col: "hub" | "rules" | "workers" | "anchors") => (e: LayoutChangeEvent) => {
    const { x, y } = e.nativeEvent.layout;
    setColOffsets((prev) => ({ ...prev, [col]: { x, y } }));
  }, []);

  const hubRect: Rect | null = useMemo(() => {
    if (!hubLocal || !colOffsets.hub) return null;
    return offsetRect({ ...hubLocal, x: colOffsets.hub.x + hubLocal.x, y: colOffsets.hub.y + hubLocal.y }, nodeOffsets["hub"]) ?? null;
  }, [hubLocal, colOffsets.hub, nodeOffsets]);

  const ruleRects = useMemo(() => {
    const out: Record<string, Rect> = {};
    if (collection && colOffsets.rules) {
      for (const [id, r] of Object.entries(ruleLocals)) {
        const rect = offsetRect({ ...r, x: colOffsets.rules.x + r.x, y: colOffsets.rules.y + r.y }, nodeOffsets[`rule:${id}`]);
        if (rect) out[id] = rect;
      }
    }
    return out;
  }, [collection, colOffsets.rules, ruleLocals, nodeOffsets]);

  const workerRects = useMemo(() => {
    const out: Record<string, Rect> = {};
    if (colOffsets.workers) {
      for (const [id, r] of Object.entries(workerLocals)) {
        const rect = offsetRect({ ...r, x: colOffsets.workers.x + r.x, y: colOffsets.workers.y + r.y }, nodeOffsets[`worker:${id}`]);
        if (rect) out[id] = rect;
      }
    }
    return out;
  }, [colOffsets.workers, workerLocals, nodeOffsets]);

  const anchorRects = useMemo(() => {
    const out: Record<string, Rect> = {};
    if (colOffsets.anchors) {
      for (const [id, r] of Object.entries(anchorLocals)) {
        out[id] = { ...r, x: colOffsets.anchors.x + r.x, y: colOffsets.anchors.y + r.y };
      }
    }
    return out;
  }, [colOffsets.anchors, anchorLocals]);

  const pendingAttentionsCount = set.attentions.filter((a) => a.status === "pending").length;

  const showCanvas = Platform.OS === "web" && !ui.compact;
  const canvasWheelRef = useRef<CanvasWheelTarget | null>(null);
  useEffect(() => {
    const canvas = canvasWheelRef.current;
    if (!showCanvas || !canvas) return;
    const zoomWithWheel = (event: CanvasWheelEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || !event.deltaY) return;
      event.preventDefault();
      event.stopPropagation();
      const delta = event.deltaY > 0 ? -0.06 : 0.06;
      setZoom(value => Math.max(0.65, Math.min(1.5, Number((value + delta).toFixed(2)))));
    };
    canvas.addEventListener("wheel", zoomWithWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", zoomWithWheel);
  }, [showCanvas]);
  const hasTransforms = zoom !== 1 || pan.x !== 0 || pan.y !== 0 || Object.keys(nodeOffsets).length > 0;

  const toggleFullscreen = async () => {
    try {
      if (fullscreen) await fullscreenDoc?.exitFullscreen?.();
      else await fullscreenRef.current?.requestFullscreen?.();
    } catch {
      toast.error("无法切换拓扑全屏，请重试。");
    }
  };

  const openOutsideFullscreen = async (open: () => void) => {
    if (fullscreenDoc?.fullscreenElement === fullscreenRef.current && fullscreenRef.current) {
      try {
        await fullscreenDoc?.exitFullscreen?.();
      } catch {
        toast.error("请先退出拓扑全屏，再打开此操作。");
        return;
      }
    }
    open();
  };

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const resetLayout = () => {
    resetView();
    setNodeOffsets({});
  };

  const fitCanvas = () => {
    setPan({ x: 0, y: 0 });
    setZoom(set.members.length > 4 ? 0.86 : 1);
  };

  const startNodeDrag = (nodeKey: string) => (e: { nativeEvent?: { clientX?: number; clientY?: number }; stopPropagation?: () => void }) => {
    if (!showCanvas || lockedNodes[nodeKey]) return;
    const cx = e.nativeEvent?.clientX;
    const cy = e.nativeEvent?.clientY;
    if (typeof cx !== "number" || typeof cy !== "number") return;
    e.stopPropagation?.();
    dragMovedRef.current = false;
    dragStateRef.current = {
      kind: "node",
      key: nodeKey,
      startX: cx,
      startY: cy,
      baseOffset: nodeOffsets[nodeKey] ?? { x: 0, y: 0 },
    };
  };

  const toggleLock = (nodeKey: string) => {
    setLockedNodes((prev) => ({ ...prev, [nodeKey]: !prev[nodeKey] }));
  };

  const handleSelectNode = (nodeId: string) => {
    if (dragMovedRef.current) return;
    setSelectedNodeId(selectedNodeId === nodeId ? null : nodeId);
  };

  const dotGridStyle = Platform.OS === "web" && effectiveQuality !== "minimal"
    ? ({ backgroundImage: `radial-gradient(${c.border} 1px, transparent 1px)`, backgroundSize: "18px 18px" } as unknown as Record<string, unknown>)
    : undefined;

  return (
    <View style={{ gap: 14 }}>
      <View
        ref={(node) => { fullscreenRef.current = node as FullscreenNode | null; }}
        style={{
          flexDirection: "column", gap: 14, alignItems: "stretch",
          ...(fullscreen ? { backgroundColor: c.surface0, padding: ui.compact ? 12 : 20, overflowY: "auto" as const } : {}),
        }}
      >
        <View
          style={[
            ui.cardElevated,
            dotGridStyle as never,
            { padding: ui.compact ? 14 : 20, gap: 14, overflow: "hidden", position: "relative" },
          ]}
        >
          {Platform.OS === "web" && effectiveQuality === "high" ? (
            <View
              pointerEvents="none"
              {...({ className: "ws-topology-glow" } as object)}
              style={{
                position: "absolute",
                inset: 0,
                opacity: 0.12,
                backgroundImage: `radial-gradient(ellipse 58% 85% at 12% 4%, ${c.accent}, transparent), radial-gradient(ellipse 52% 67% at 90% 88%, ${c.accent}, transparent)`,
              } as never}
            />
          ) : null}

          {/* Canvas Toolbar */}
          <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8, zIndex: 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Glyph name="Waypoints" size={16} color={c.accent} />
              <Text style={ui.eyebrow}>{collection ? "三层全栈协同拓扑" : "协同调度拓扑"}</Text>
              <Pill ui={ui} tone={mode === "live" ? "success" : "warning"} label={mode === "live" ? "实时事件驱动" : "历史回放"} />
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, borderWidth: 1, borderColor: c.border }}>
                <AnimatedNumber value={wired} style={[ui.hint, { color: c.foreground, fontWeight: "600" }]} />
                <Text style={ui.hint}>/{set.members.length} 项目启用路由</Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, borderWidth: 1, borderColor: c.border }}>
                <AnimatedNumber value={tickets.length} style={[ui.hint, { color: c.foreground, fontWeight: "600" }]} />
                <Text style={ui.hint}>工单</Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, borderWidth: 1, borderColor: c.border }}>
                <AnimatedNumber value={workerCount} style={[ui.hint, { color: c.foreground, fontWeight: "600" }]} />
                <Text style={ui.hint}>已启动 Worker</Text>
              </View>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <Button
                ui={ui}
                size="sm"
                title={pathTraceMode ? "退出追踪" : "路径追踪"}
                icon="Route"
                variant={pathTraceMode ? "primary" : "secondary"}
                onPress={() => setPathTraceMode((v) => !v)}
              />
              <Button
                ui={ui}
                size="sm"
                title={mode === "live" ? "切换回放" : "返回实时"}
                icon={mode === "live" ? "History" : "Activity"}
                variant="secondary"
                onPress={() => onModeChange(mode === "live" ? "replay" : "live")}
              />
              {showCanvas ? (
                <>
                  <Button
                    ui={ui}
                    size="sm"
                    title={quality === "high" ? "高画质" : quality === "balanced" ? "均衡" : "极简"}
                    variant="ghost"
                    onPress={() => setQuality((q) => (q === "high" ? "balanced" : q === "balanced" ? "minimal" : "high"))}
                  />
                  <Button ui={ui} size="sm" title="-" variant="ghost" onPress={() => setZoom((z) => Math.max(0.65, Number((z - 0.1).toFixed(2))))} />
                  <Text style={ui.hint}>{Math.round(zoom * 100)}%</Text>
                  <Button ui={ui} size="sm" title="+" variant="ghost" onPress={() => setZoom((z) => Math.min(1.5, Number((z + 0.1).toFixed(2))))} />
                  <Button ui={ui} size="sm" title="适应画布" variant="ghost" onPress={fitCanvas} />
                  {hasTransforms ? <Button ui={ui} size="sm" title="重置布局" variant="ghost" onPress={resetLayout} /> : null}
                  <Button ui={ui} size="sm" title={minimapOpen ? "收起缩略图" : "显示缩略图"} variant="ghost" onPress={() => setMinimapOpen(open => !open)} />
                </>
              ) : null}
              {fullscreenDoc?.fullscreenEnabled ? (
                <Button ui={ui} size="sm" title={fullscreen ? "退出全屏" : "全屏"} icon={fullscreen ? "Minimize2" : "Maximize2"} onPress={toggleFullscreen} />
              ) : null}
            </View>
          </View>

          {/* Search & Flow Legend Bar */}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, alignItems: "center", justifyContent: "space-between", zIndex: 2 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
              {showCanvas ? <Text style={ui.hint}>连线颜色对应项目，异常和暂停使用状态色</Text> : null}
              {selectedNodeId ? (
                <Button ui={ui} size="sm" title="取消节点选中" variant="ghost" onPress={() => setSelectedNodeId(null)} />
              ) : (
                showCanvas ? <Text style={ui.hint}>在画布内按住 Ctrl 或 ⌘ 滚动可缩放</Text> : null
              )}
            </View>
            <View style={{ minWidth: 190, maxWidth: 260, flex: 1 }}>
              <TextInput
                value={nodeSearch}
                onChangeText={setNodeSearch}
                placeholder="定位仓库或工单节点…"
                placeholderTextColor={c.foregroundMuted}
                style={[ui.input, { minHeight: 30, paddingVertical: 4, fontSize: 12 }]}
              />
            </View>
          </View>

          {/* Replay Bar */}
          {mode === "replay" ? (
            <View style={[ui.inset, { padding: 10, gap: 8, zIndex: 2 }]}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                <Button
                  ui={ui}
                  size="sm"
                  title={replayPlaying ? "暂停" : "播放"}
                  icon={replayPlaying ? "Pause" : "Play"}
                  variant="primary"
                  disabled={orderedEvents.length === 0}
                  onPress={() => setReplayPlaying((p) => !p)}
                />
                <Button
                  ui={ui}
                  size="sm"
                  title="单步"
                  variant="secondary"
                  disabled={replayIndex + 1 >= orderedEvents.length}
                  onPress={() => setReplayIndex((i) => Math.min(orderedEvents.length - 1, i + 1))}
                />
                <Button
                  ui={ui}
                  size="sm"
                  title={`${replaySpeed}x`}
                  variant="ghost"
                  onPress={() => setReplaySpeed((s) => (s === 1 ? 2 : 1))}
                />
                <Text style={ui.hint}>
                  {orderedEvents.length === 0
                    ? "暂无历史事件可回放"
                    : `事件 ${replayIndex + 1} / ${orderedEvents.length} · #${orderedEvents[replayIndex]?.sequence ?? 0}`}
                </Text>
              </View>
              {orderedEvents.length > 0 ? (
                <ProgressBar ui={ui} progress={(replayIndex + 1) / orderedEvents.length} tone="warning" />
              ) : null}
            </View>
          ) : null}

          {/* Interactive 2D Graph Stage */}
          <View
            ref={node => { canvasWheelRef.current = node as unknown as CanvasWheelTarget | null; }}
            onLayout={(e) => setStageSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
            {...(showCanvas
              ? ({
                  onPointerDown: (e: { nativeEvent?: { clientX?: number; clientY?: number } }) => {
                    const cx = e.nativeEvent?.clientX;
                    const cy = e.nativeEvent?.clientY;
                    if (typeof cx !== "number" || typeof cy !== "number") return;
                    dragStateRef.current = { kind: "pan", startX: cx, startY: cy, basePan: pan };
                  },
                } as object)
              : {})}
            style={{
              position: "relative",
              minHeight: ui.compact ? undefined : 260,
              overflow: "hidden",
              zIndex: 1,
            }}
          >
            <View
              style={{
                position: "relative",
                flexDirection: ui.compact ? "column" : "row",
                alignItems: ui.compact ? "stretch" : "center",
                gap: ui.compact ? 10 : 44,
                ...(Platform.OS === "web"
                  ? ({
                      transform: [{ translateX: pan.x }, { translateY: pan.y }, { scale: zoom }],
                      transformOrigin: "top left",
                    } as never)
                  : {}),
              }}
            >
              {showCanvas ? (
                <>
                  <WebGLTopologyStage
                    id={`topo-${set.id}`}
                    routeKey="routing"
                    width={stageSize.width}
                    height={stageSize.height}
                    accentColor={c.accent}
                    signals={webglSignals}
                    enabled={effectiveQuality === "high" && pageVisible}
                  />
                  <EventFlowCanvas
                    ui={ui}
                    stageSize={stageSize}
                    hubRect={hubRect}
                    ruleRects={ruleRects}
                    workerRects={workerRects}
                    anchorRects={anchorRects}
                    members={set.members}
                    projectColors={projectColors}
                    selectedNodeId={selectedNodeId}
                    hoveredId={hoveredId}
                    eventQueue={eventQueue}
                    activeFlows={activeFlows}
                    eventCountsByMember={eventCountsByMember}
                    pathTraceMode={pathTraceMode}
                    matchedMemberIds={matchedMemberIds}
                    entranceProgress={entranceProgress}
                    quality={effectiveQuality}
                    reducedMotion={reducedMotion}
                    pageVisible={pageVisible}
                  />
                </>
              ) : null}

              {/* Layer 1: Collection Main Coordinator */}
              <View onLayout={onColLayout("hub")} style={{ flex: ui.compact ? undefined : 1, zIndex: 1 }}>
                <View
                  onLayout={(e) => setHubLocal(e.nativeEvent.layout)}
                  {...(showCanvas
                    ? ({
                        className: [
                          effectiveQuality === "high" ? "ws-liquid-glass ws-edge-light ws-node-breathe" : "",
                          "ws-fade-in",
                        ]
                          .filter(Boolean)
                          .join(" "),
                        onPointerDown: startNodeDrag("hub"),
                        onPointerMove: (e: { nativeEvent?: { offsetX?: number; offsetY?: number } }) => {
                          if (effectiveQuality !== "high" || !hubLocal) return;
                          const ox = ((e.nativeEvent?.offsetX ?? hubLocal.width / 2) / Math.max(1, hubLocal.width) - 0.5) * 6;
                          const oy = ((e.nativeEvent?.offsetY ?? hubLocal.height / 2) / Math.max(1, hubLocal.height) - 0.5) * -6;
                          setHubTilt({ rx: oy, ry: ox });
                        },
                        onPointerLeave: () => setHubTilt({ rx: 0, ry: 0 }),
                      } as object)
                    : {})}
                  style={{
                    position: "relative",
                    borderRadius: 12,
                    ...(Platform.OS === "web"
                      ? ({
                          transform: [
                            { translateX: nodeOffsets["hub"]?.x ?? 0 },
                            { translateY: nodeOffsets["hub"]?.y ?? 0 },
                            ...(effectiveQuality === "high" ? [{ perspective: 900 }, { rotateX: `${hubTilt.rx.toFixed(1)}deg` }, { rotateY: `${hubTilt.ry.toFixed(1)}deg` }] : []),
                          ],
                        } as never)
                      : {}),
                  }}
                >
                  <Press
                    ui={ui}
                    role="button"
                    label={`选中${hubTitle}`}
                    onPress={() => handleSelectNode("hub")}
                    style={[
                      ui.card,
                      {
                        padding: 12,
                        gap: 10,
                        backgroundColor: c.surface1,
                        borderColor: selectedNodeId === "hub" ? c.accent : c.border,
                        borderWidth: selectedNodeId === "hub" ? 2 : 1,
                      },
                    ]}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 }}>
                        <View style={{ width: 28, height: 28, borderRadius: 8, backgroundColor: c.surface2, alignItems: "center", justifyContent: "center" }}>
                          <Glyph name="Waypoints" size={15} color={c.accent} />
                        </View>
                        <Text style={[ui.label, { flexShrink: 1 }]}>{hubTitle}</Text>
                      </View>
                      {showCanvas ? (
                        <Press ui={ui} role="button" label="锁定或解锁协调器位置" onPress={() => toggleLock("hub")} style={{ padding: 2 }}>
                          <Glyph name={lockedNodes["hub"] ? "Lock" : "Unlock"} size={12} color={lockedNodes["hub"] ? c.accent : c.foregroundMuted} />
                        </Press>
                      ) : null}
                    </View>
                    <View style={{ gap: 4 }}>
                      <Text style={ui.title}>{session?.name || set.name}</Text>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                        <NodePulseBeacon color={set.orchestratorAgentId ? c.statusSuccess : c.statusWarning} active={Boolean(set.orchestratorAgentId && working > 0)} reducedMotion={reducedMotion} size={6} />
                        <Text style={[ui.hint, { flexShrink: 1 }]}>{set.orchestratorAgentId ? "已绑定" : session ? "未绑定协调器" : "未创建协调会话"}</Text>
                      </View>
                    </View>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: c.border }}>
                      <Button ui={ui} size="sm" title={`契约 ${set.contracts.length}`} icon="FileText" variant="ghost" onPress={() => openOutsideFullscreen(() => setContractsOpen(true))} />
                      {onDispatch ? <Button ui={ui} size="sm" title="派发" icon="Send" variant="primary" onPress={() => openOutsideFullscreen(() => onDispatch())} /> : null}
                    </View>
                    {collection ? <Text style={ui.hint}>{coordinatorTickets.length} 张总协调器工单</Text> : null}
                  </Press>
                </View>
              </View>

              {/* Layer 2: Project Coordinators (in multi-repo collection mode) */}
              {collection ? (
                <View onLayout={onColLayout("rules")} style={{ flex: ui.compact ? undefined : 1.05, gap: 10, zIndex: 1 }}>
                  <Text style={ui.eyebrow}>项目协调器（按仓库隔离）</Text>
                  {set.members.map((m) => {
                    const agentId = projects[m.workspaceId];
                    const focused = hoveredId === m.workspaceId || selectedNodeId === m.workspaceId;
                    const dimmed = matchedMemberIds !== null && !matchedMemberIds.has(m.workspaceId);
                    const off = nodeOffsets[`rule:${m.workspaceId}`];
                    const shaking = Boolean(shakingNodes[m.workspaceId]);
                    return (
                      <View
                        key={`project-${m.workspaceId}`}
                        onLayout={(e) => {
                          const layout = e.nativeEvent.layout;
                          setRuleLocals((prev) => ({ ...prev, [m.workspaceId]: layout }));
                        }}
                        {...(Platform.OS === "web"
                          ? ({
                              className: shaking ? "ws-shake" : undefined,
                              onPointerDown: startNodeDrag(`rule:${m.workspaceId}`),
                            } as object)
                          : {})}
                        style={off ? ({ transform: [{ translateX: off.x }, { translateY: off.y }] } as never) : undefined}
                      >
                        <Press
                          ui={ui}
                          role="button"
                          label={`选中项目协调器 ${m.alias}`}
                          onPress={() => handleSelectNode(m.workspaceId)}
                          onHoverIn={() => setHoveredId(m.workspaceId)}
                          onHoverOut={() => setHoveredId(null)}
                          style={[
                            ui.card,
                            {
                              padding: 12,
                              gap: 6,
                              opacity: dimmed ? 0.35 : 1,
                              borderColor: shaking ? c.statusDanger : focused ? c.accent : c.border,
                              borderWidth: selectedNodeId === m.workspaceId || shaking ? 2 : 1,
                            },
                          ]}
                        >
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                            <Glyph name="Network" size={15} color={projectColors.get(m.workspaceId) ?? c.accent} />
                            <Text numberOfLines={1} style={[ui.bodyStrong, { flex: 1 }]}>{m.alias}</Text>
                            {showCanvas ? (
                              <Press ui={ui} role="button" label={`锁定 ${m.alias} 节点位置`} onPress={() => toggleLock(`rule:${m.workspaceId}`)} style={{ padding: 2 }}>
                                <Glyph name={lockedNodes[`rule:${m.workspaceId}`] ? "Lock" : "Unlock"} size={12} color={lockedNodes[`rule:${m.workspaceId}`] ? c.accent : c.foregroundMuted} />
                              </Press>
                            ) : null}
                            <Pill ui={ui} tone={!m.wireEnabled ? "muted" : agentId ? "success" : "neutral"} label={!m.wireEnabled ? "已断开" : agentId ? "已创建" : "待委派"} />
                          </View>
                          <Text numberOfLines={2} style={ui.hint}>{m.intentRule}</Text>
                        </Press>
                      </View>
                    );
                  })}
                </View>
              ) : null}

              {/* Layer 3: Ticket Workers */}
              <View onLayout={onColLayout("workers")} style={{ flex: ui.compact ? undefined : 1.25, gap: 10, zIndex: 1 }}>
                <Text style={ui.eyebrow}>{collection ? "项目工单" : "工单"}</Text>
                {set.members.map((m) => {
                  const projectTickets = tickets.filter(ticket => !ticket.coordinator && ticket.workspaceId === m.workspaceId);
                  const focused = hoveredId === m.workspaceId || selectedNodeId === m.workspaceId;
                  const dimmed = matchedMemberIds !== null && !matchedMemberIds.has(m.workspaceId);
                  const off = nodeOffsets[`worker:${m.workspaceId}`];
                  const collapsed = Boolean(collapsedWorkers[m.workspaceId]);
                  const shaking = Boolean(shakingNodes[m.workspaceId]);
                  return (
                    <View
                      key={`workers-${m.workspaceId}`}
                      onLayout={(e) => {
                        const layout = e.nativeEvent.layout;
                        setWorkerLocals((prev) => ({ ...prev, [m.workspaceId]: layout }));
                      }}
                      {...(Platform.OS === "web"
                        ? ({
                            className: shaking ? "ws-shake" : undefined,
                            onPointerDown: startNodeDrag(`worker:${m.workspaceId}`),
                          } as object)
                        : {})}
                      style={off ? ({ transform: [{ translateX: off.x }, { translateY: off.y }] } as never) : undefined}
                    >
                      <Press
                        ui={ui}
                        role="button"
                        label={`查看工作区 ${m.alias}`}
                        onPress={() => handleSelectNode(m.workspaceId)}
                        onHoverIn={() => setHoveredId(m.workspaceId)}
                        onHoverOut={() => setHoveredId(null)}
                        style={[
                          ui.card,
                          {
                            padding: 12,
                            gap: 8,
                            opacity: dimmed ? 0.35 : 1,
                            borderColor: shaking ? c.statusDanger : focused ? c.accent : c.border,
                            borderWidth: selectedNodeId === m.workspaceId || shaking ? 2 : 1,
                          },
                        ]}
                      >
                        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: projectColors.get(m.workspaceId) ?? c.accent }} />
                            {projectTickets.some(ticket => ticket.status === "failed" || ticket.status === "blocked") ? (
                              <ErrorIconPop color={c.statusDanger} size={14} />
                            ) : null}
                            <Text numberOfLines={1} style={[ui.bodyStrong, { flex: 1 }]}>{m.alias}</Text>
                          </View>
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                            {showCanvas ? (
                              <Press ui={ui} role="button" label={`锁定 ${m.alias} 工单组位置`} onPress={() => toggleLock(`worker:${m.workspaceId}`)} style={{ padding: 2 }}>
                                <Glyph name={lockedNodes[`worker:${m.workspaceId}`] ? "Lock" : "Unlock"} size={12} color={lockedNodes[`worker:${m.workspaceId}`] ? c.accent : c.foregroundMuted} />
                              </Press>
                            ) : null}
                            {projectTickets.length > 0 ? (
                              <Press
                                ui={ui}
                                role="button"
                                label={collapsed ? "展开工单" : "折叠工单"}
                                onPress={() => setCollapsedWorkers((prev) => ({ ...prev, [m.workspaceId]: !prev[m.workspaceId] }))}
                                style={{ padding: 2 }}
                              >
                                <Glyph name={collapsed ? "ChevronDown" : "ChevronUp"} size={14} color={c.foregroundMuted} />
                              </Press>
                            ) : null}
                            <Pill ui={ui} tone="neutral" label={`${projectTickets.length} 工单`} />
                          </View>
                        </View>
                        {!collapsed ? (
                          projectTickets.length > 0 ? (
                            <View style={{ gap: 6 }}>
                              {projectTickets.map((ticket) => (
                                <View key={ticket.ticketId} style={[ui.inset, { flexDirection: "row", alignItems: "center" }]}>
                                  <Press ui={ui} role="button" label={`打开工单 ${ticket.title}`}
                                    onPress={() => openOutsideFullscreen(() => onOpenTicket?.(ticket.ticketId, ticket.title))}
                                    style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6, padding: 8 }}>
                                    <Glyph name="FileText" size={14} color={c.accent} />
                                    <Text numberOfLines={1} style={[ui.body, { flex: 1 }]}>{ticket.title}</Text>
                                    <Pill
                                      ui={ui}
                                      tone={ticket.status === "failed" || ticket.status === "delivery" ? "danger" : ticket.status === "blocked" ? "warning" : ticket.status === "working" ? "success" : "neutral"}
                                      label={TICKET_LABELS[ticket.status]}
                                    />
                                  </Press>
                                  {ticket.agentId && onOpenAgent ? (
                                    <Press ui={ui} role="button" label={`打开 Worker ${ticket.title}`}
                                      onPress={() => openOutsideFullscreen(() => onOpenAgent(ticket.agentId!))} style={{ padding: 8 }}>
                                      <Glyph name="Bot" size={14} color={c.accent} />
                                    </Press>
                                  ) : null}
                                </View>
                              ))}
                            </View>
                          ) : (
                            <Text style={ui.hint}>{m.wireEnabled ? "暂无工单" : "路由已断开"}</Text>
                          )
                        ) : (
                          <Text style={ui.hint}>已折叠 {projectTickets.length} 个工单</Text>
                        )}
                      </Press>
                    </View>
                  );
                })}
              </View>

              {/* Layer 4 (Orca-style Right Collaboration Anchors): Shared Contracts, Task Board, Pending Attentions */}
              {!ui.compact ? (
                <View onLayout={onColLayout("anchors")} style={{ flex: 1.05, gap: 10, zIndex: 1 }}>
                  <Text style={ui.eyebrow}>共享协作面板</Text>
                  <Press
                    ui={ui}
                    role="button"
                    label="打开团队黑板"
                    onPress={() => openOutsideFullscreen(() => setBlackboardOpen(true))}
                    onLayout={(e) => {
                      const layout = e.nativeEvent.layout;
                      setAnchorLocals((prev) => ({ ...prev, blackboard: layout }));
                    }}
                    style={[ui.card, { padding: 12, gap: 4, borderColor: blackboardPosts.length > 0 ? c.accent : c.border }]}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Glyph name="MessageSquareText" size={14} color={c.accent} />
                        <Text style={ui.bodyStrong}>团队黑板</Text>
                      </View>
                      <Pill ui={ui} tone={blackboardTotal ? "success" : "muted"} label={blackboardTotal === null ? "待同步" : `${blackboardTotal} 帖`} />
                    </View>
                    <Text numberOfLines={1} style={ui.hint}>
                      {blackboardPosts.length > 0
                        ? `#${blackboardPosts[blackboardPosts.length - 1]!.seq} ${blackboardPosts[blackboardPosts.length - 1]!.author}：${blackboardPosts[blackboardPosts.length - 1]!.title || blackboardPosts[blackboardPosts.length - 1]!.body}`
                        : "点击发帖或查看跨仓讨论"}
                    </Text>
                  </Press>

                  <Press
                    ui={ui}
                    role="button"
                    label="查看共享契约"
                    onPress={() => openOutsideFullscreen(() => setContractsOpen(true))}
                    onLayout={(e) => {
                      const layout = e.nativeEvent.layout;
                      setAnchorLocals((prev) => ({ ...prev, contracts: layout }));
                    }}
                    style={[ui.card, { padding: 12, gap: 4 }]}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Glyph name="FileText" size={14} color={c.accent} />
                        <Text style={ui.bodyStrong}>共享契约</Text>
                      </View>
                      <Pill ui={ui} tone="neutral" label={`${set.contracts.length} 条`} />
                    </View>
                    <Text numberOfLines={1} style={ui.hint}>
                      {set.contracts.length > 0 ? `最新：${set.contracts[0]!.key}` : "暂无共享契约，点击查看"}
                    </Text>
                  </Press>

                  <Press
                    ui={ui}
                    role="button"
                    label="打开共享任务板"
                    onPress={() => openOutsideFullscreen(onOpenTaskboard)}
                    onLayout={(e) => {
                      const layout = e.nativeEvent.layout;
                      setAnchorLocals((prev) => ({ ...prev, taskboard: layout }));
                    }}
                    style={[ui.card, { padding: 12, gap: 6 }]}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Glyph name="LayoutList" size={14} color={c.statusSuccess} />
                        <Text style={ui.bodyStrong}>共享任务板</Text>
                      </View>
                    </View>
                    <Text style={ui.hint}>
                      {runningTickets} 进行中 · {pendingTickets} 待处理 · {completedTickets + otherEndedTickets} 已结束
                      {otherEndedTickets > 0 ? `（${completedTickets} 已完成）` : ""}
                    </Text>
                    <ProgressBar ui={ui} progress={tickets.length > 0 ? completedTickets / tickets.length : 0} tone="success" />
                  </Press>

                  <Press
                    ui={ui}
                    role="button"
                    label="打开计划与权限审批"
                    onPress={() => openOutsideFullscreen(onOpenApprovals)}
                    onLayout={(e) => {
                      const layout = e.nativeEvent.layout;
                      setAnchorLocals((prev) => ({ ...prev, attentions: layout }));
                    }}
                    style={[
                      ui.card,
                      {
                        padding: 12,
                        gap: 4,
                        borderColor: pendingAttentionsCount > 0 ? c.statusWarning : c.border,
                      },
                    ]}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Glyph name="ShieldAlert" size={14} color={pendingAttentionsCount > 0 ? c.statusWarning : c.foregroundMuted} />
                        <Text style={ui.bodyStrong}>计划与权限审批</Text>
                      </View>
                      <Pill
                        ui={ui}
                        tone={pendingAttentionsCount > 0 ? "warning" : "muted"}
                        label={pendingAttentionsCount > 0 ? `${pendingAttentionsCount} 待决` : "无待决"}
                      />
                    </View>
                    <Text style={ui.hint}>
                      {pendingAttentionsCount > 0 ? "查看并处理审批" : "暂无待审批事项"}
                    </Text>
                  </Press>
                </View>
              ) : null}
            </View>

            {showCanvas && draggingGhost ? (
              <>
                <View
                  pointerEvents="none"
                  style={{
                    position: "fixed",
                    left: draggingGhost.x + 12,
                    top: draggingGhost.y + 12,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderStyle: "dashed",
                    borderColor: c.accent,
                    backgroundColor: c.surface1,
                    opacity: 0.72,
                    zIndex: 40,
                  } as never}
                >
                  <Text style={[ui.hint, { color: c.accent }]}>移动节点：{draggingGhost.label}</Text>
                </View>
                <View
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    top: "50%",
                    height: 1,
                    backgroundColor: c.accent,
                    opacity: 0.25,
                    zIndex: 0,
                  }}
                />
              </>
            ) : null}

          </View>
          {showCanvas && minimapOpen ? (
            <View style={{ alignSelf: "flex-end", alignItems: "flex-end", gap: 4 }}>
              <TopologyMinimap
                ui={ui}
                stageSize={stageSize}
                hubRect={hubRect}
                ruleRects={ruleRects}
                workerRects={workerRects}
                anchorRects={anchorRects}
                pan={pan}
                zoom={zoom}
                onRecenter={resetView}
              />
              <Text style={ui.hint}>点击缩略图恢复默认视角</Text>
            </View>
          ) : null}
        </View>

        <View style={[ui.card, { padding: 16, gap: 12 }]}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={ui.eyebrow}>属性检查器</Text>
            {selectedNodeId ? <Button ui={ui} size="sm" title="清除" variant="ghost" onPress={() => setSelectedNodeId(null)} /> : null}
          </View>

          {!selectedNodeId ? (
            <View style={{ gap: 12 }}>
              <Notice ui={ui} icon="MousePointerClick" message="选中上方拓扑中的节点，即可查看职责、工单和快捷操作。" />
              <View style={[ui.inset, { padding: 12, flexDirection: "row", alignItems: "center", gap: 12 }]}>
                <DonutChart
                  segments={flowBreakdown}
                  trackColor={c.surface2}
                  centerLabel={`${orderedEvents.length}`}
                  centerColor={c.foreground}
                />
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={ui.label}>事件流分布</Text>
                  <Text style={ui.hint}>控制 {flowBreakdown[0]?.value ?? 0} · 数据 {flowBreakdown[1]?.value ?? 0} · 异常 {flowBreakdown[2]?.value ?? 0}</Text>
                  {tickets.length > 0 ? (
                    <DeterminateProgress ui={ui} completed={completedTickets} total={tickets.length} label="工单完成度" />
                  ) : working > 0 ? (
                    <IndeterminateBar ui={ui} label="协调器正在分析任务…" />
                  ) : null}
                </View>
              </View>
            </View>
          ) : selectedNodeId === "hub" ? (
            <View style={{ gap: 10 }}>
              <Text style={ui.title}>{hubTitle}</Text>
              <Text style={ui.hint}>负责识别全栈需求、项目归属拆分与跨仓库契约对齐。</Text>
              <Text style={ui.hint}>当前会话：{session?.name || "未创建"}</Text>
              <Text style={ui.hint}>Agent ID：{set.orchestratorAgentId || "未绑定"}</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 }}>
                {set.orchestratorAgentId && onOpenAgent ? (
                  <Button ui={ui} size="sm" title="打开协调会话" icon="ArrowUpRight" variant="primary" onPress={() => openOutsideFullscreen(() => onOpenAgent(set.orchestratorAgentId!))} />
                ) : null}
                {set.orchestratorAgentId && onUnbindOrchestrator ? (
                  <Button ui={ui} size="sm" title="解绑" variant="danger" onPress={() => openOutsideFullscreen(onUnbindOrchestrator)} />
                ) : null}
              </View>
            </View>
          ) : selectedMember ? (
            <View style={{ gap: 10 }}>
              <Text style={ui.title}>{selectedMember.alias}</Text>
              <Text numberOfLines={2} style={ui.hint}>{selectedMember.cwd}</Text>
              <View style={{ gap: 4 }}>
                <Text style={ui.label}>路由职责</Text>
                <Text style={ui.body}>{selectedMember.intentRule}</Text>
              </View>
              <Text style={ui.hint}>累计关联事件：{eventCountsByMember[selectedMember.workspaceId] ?? 0} 条</Text>
              <Switch
                ui={ui}
                value={selectedMember.wireEnabled}
                accessibilityLabel={`${selectedMember.alias} 路由开关`}
                label="参与团队调度"
                onChange={(enabled) => onToggleWire(selectedMember.workspaceId, enabled)}
              />
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                <Button ui={ui} size="sm" title="打开仓库" icon="ArrowUpRight" onPress={() => openOutsideFullscreen(() => onJumpWorkspace({ ...selectedMember, workerAgentId: null }))} />
                {projects[selectedMember.workspaceId] && onOpenAgent ? (
                  <Button ui={ui} size="sm" title="项目协调器" icon="Network" onPress={() => openOutsideFullscreen(() => onOpenAgent(projects[selectedMember.workspaceId]!))} />
                ) : null}
                {onInspectProject ? (
                  <Button ui={ui} size="sm" title="查看工单" onPress={() => openOutsideFullscreen(() => onInspectProject(selectedMember.workspaceId))} />
                ) : null}
                {onDispatch && selectedMember.wireEnabled ? (
                  <Button ui={ui} size="sm" title="派发任务" icon="Send" variant="primary" onPress={() => openOutsideFullscreen(() => onDispatch(selectedMember.workspaceId))} />
                ) : null}
              </View>
            </View>
          ) : null}
        </View>
      </View>

      {/* Bottom: Real-Time Event / Dataflow Feed (ORCA-inspired, strictly backed by RuntimeEventBus) */}
      <View style={[ui.card, { padding: 14, gap: 10 }]}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Glyph name="Activity" size={15} color={c.accent} />
            <Text style={ui.bodyStrong}>最近的数据流</Text>
            <Pill ui={ui} tone="neutral" label={`${matchingEvents.length} 条`} />
            <EventCadenceSparkline events={orderedEvents} color={c.accent} />
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {(["all", "control", "data", "error"] as const).map((kind) => (
              <Button
                key={kind}
                ui={ui}
                size="sm"
                title={kind === "all" ? "全部" : flowVisual(ui, kind).label}
                variant={flowFilter === kind ? "primary" : "ghost"}
                onPress={() => setFlowFilter(kind)}
              />
            ))}
          </View>
        </View>

        {visibleEvents.length === 0 ? (
          <EmptyIllustration
            ui={ui}
            kind="events"
            message="暂无真实运行时事件。派发任务、委派项目或广播契约后，事件流将实时显示在此处。"
          />
        ) : (
          <View style={{ gap: 6 }}>
            {visibleEvents.map((evt) => {
                const v = flowVisual(ui, evt.flowKind);
                const rowStyle = [ui.inset, { paddingHorizontal: 10, paddingVertical: 8, flexDirection: "row" as const, alignItems: "center" as const, gap: 8 }];
                const row = <>
                    <View style={{ width: 6, height: 6, borderRadius: 999, backgroundColor: v.color }} />
                    <Pill ui={ui} tone={evt.status === "error" ? "danger" : evt.status === "warning" ? "warning" : "neutral"} label={v.label} />
                    <Text numberOfLines={1} style={[ui.body, { flex: 1, minWidth: 0 }]}>{evt.summary}</Text>
                    <Text style={ui.hint}>#{evt.sequence}</Text>
                </>;
                const ticketId = evt.ticketId;
                return ticketId && onOpenTicket ? (
                  <Press key={evt.eventId} ui={ui} role="button" label={evt.summary} onPress={() => onOpenTicket(ticketId, `工单 ${ticketId.slice(0, 8)}`)} style={rowStyle}>{row}</Press>
                ) : (
                  <View key={evt.eventId} style={rowStyle}>{row}</View>
                );
            })}
            {feedPageCount > 1 ? (
              <View style={{ flexDirection: "row", justifyContent: "flex-end", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <Button ui={ui} size="sm" title="上一页" disabled={feedPageIndex === 0} onPress={() => moveFeedPage(feedPageIndex - 1)} />
                <Text style={ui.hint}>第 {feedPageIndex + 1} / {feedPageCount} 页</Text>
                <Button ui={ui} size="sm" title="下一页" disabled={feedPageIndex + 1 >= feedPageCount} onPress={() => moveFeedPage(feedPageIndex + 1)} />
              </View>
            ) : null}
          </View>
        )}
      </View>

      <Modal open={contractsOpen} onOpenChange={setContractsOpen} title={`共享契约 · ${set.name}`}>
        <Modal.Content>
          <Text style={ui.hint}>保存后供新会话读取，广播会将已保存内容加入未结束工单的输入队列。</Text>
          <SharedContractsList key={set.id} ui={ui} contracts={set.contracts} />
        </Modal.Content>
      </Modal>

      <Modal open={blackboardOpen} onOpenChange={setBlackboardOpen} title={`团队黑板 · ${session?.name || set.name}`}>
        <Modal.Content>
          <View style={{ gap: 10 }}>
            <Text style={ui.hint}>会话级只追加公共空间（#1, #2…），用于跨仓库同步接口发现、提问与阻塞。</Text>
            {blackboardPosts.length === 0 ? (
              <EmptyIllustration ui={ui} kind="events" message="当前会话暂无黑板帖。协调器或开发者可在此发布跨仓协同信息。" />
            ) : (
              <ScrollView style={{ maxHeight: 280 }} contentContainerStyle={{ gap: 8 }}>
                {blackboardPosts.map((post) => (
                  <View key={post.id} style={[ui.inset, { padding: 10, gap: 4 }]}>
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Pill ui={ui} tone={post.type === "blocker" || post.type === "issue" ? "danger" : post.type === "decision" ? "success" : "neutral"} label={`#${post.seq} · ${post.type}`} />
                        <Text style={ui.bodyStrong}>{post.author}</Text>
                      </View>
                      <Text style={ui.hint}>已读 {post.readBy.length}</Text>
                    </View>
                    {post.title ? <Text style={ui.bodyStrong}>{post.title}</Text> : null}
                    <Text style={ui.body}>{post.body}</Text>
                    {post.mentions.length > 0 ? (
                      <Text style={ui.hint}>@{post.mentions.join(" @")}</Text>
                    ) : null}
                  </View>
                ))}
              </ScrollView>
            )}
            {onPostBlackboard ? (
              <View style={{ gap: 8, paddingTop: 6 }}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {(["update", "finding", "question", "decision", "blocker"] as BlackboardPostType[]).map((t) => (
                    <Button key={t} ui={ui} size="sm" title={t} variant={bbType === t ? "primary" : "ghost"} onPress={() => setBbType(t)} />
                  ))}
                </View>
                <TextInput
                  value={bbTitle}
                  onChangeText={setBbTitle}
                  placeholder="可选标题（例如：登录接口返回结构）"
                  placeholderTextColor={c.foregroundMuted}
                  style={ui.input}
                />
                <TextInput
                  value={bbBody}
                  onChangeText={setBbBody}
                  placeholder="输入要同步给全栈团队的内容…"
                  placeholderTextColor={c.foregroundMuted}
                  multiline
                  style={[ui.input, { minHeight: 64 }]}
                />
                <Button
                  ui={ui}
                  title="发布到团队黑板"
                  icon="Send"
                  variant="primary"
                  disabled={!bbBody.trim()}
                  onPress={async () => {
                    const body = bbBody.trim();
                    if (!body) return;
                    await onPostBlackboard({ type: bbType, title: bbTitle.trim() || undefined, body });
                    setBbTitle("");
                    setBbBody("");
                  }}
                />
              </View>
            ) : null}
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}
