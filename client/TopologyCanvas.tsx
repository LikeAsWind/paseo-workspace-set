import { createElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Modal } from "@getpaseo/plugin/client/ui";
import { Animated, Easing, Platform, ScrollView, Text, View, type LayoutChangeEvent } from "react-native";
import type { FlowKind, RuntimeEventEnvelope } from "../shared/events";
import type { WorkspaceMember, WorkspaceSet } from "../shared/schema";
import { selectedSession } from "../shared/sessions";
import { SharedContractsList } from "./SharedContractsList";
import { flowVisual, MOTION_TOKENS, usePageVisible, useReducedMotion } from "./tokens";
import { Button, Glyph, Notice, Pill, Press, Switch, type Ui } from "./ui";

export interface TopologyCanvasProps {
  ui: Ui;
  set: WorkspaceSet;
  events: RuntimeEventEnvelope[];
  mode: "live" | "replay";
  onModeChange: (mode: "live" | "replay") => void;
  onJumpWorkspace: (member: WorkspaceMember) => void;
  onToggleWire: (workspaceId: string, nextEnabled: boolean) => void;
  onBindOrchestrator?: () => void;
  onUnbindOrchestrator?: () => void;
  onDispatch?: (workspaceId?: string) => void;
  onOpenAgent?: (agentId: string) => void;
  onInspectProject?: (workspaceId: string) => void;
  onOpenTicket?: (ticketId: string, title: string) => void;
}

const WORKER_LABELS: Record<string, string> = {
  working: "执行中",
  progress: "执行中",
  waiting: "等待输入",
  blocked: "受阻",
  failed: "失败",
  ready: "待验收",
  completed: "已完成",
  merged: "已合并",
  closed: "已关闭",
  stopped: "已停止",
  dropped: "无需处理",
};

type Rect = { x: number; y: number; width: number; height: number };
type Point = { x: number; y: number };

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

interface EventParticle {
  memberId: string;
  segment: "L" | "R";
  t: number;
  speed: number;
  size: number;
  reverse: boolean;
  color: string;
  trail: number;
}

function EventFlowCanvas({
  ui,
  stageSize,
  hubRect,
  ruleRects,
  workerRects,
  members,
  selectedNodeId,
  hoveredId,
  eventQueue,
  activeFlows,
  reducedMotion,
  pageVisible,
}: {
  ui: Ui;
  stageSize: { width: number; height: number };
  hubRect: Rect | null;
  ruleRects: Record<string, Rect>;
  workerRects: Record<string, Rect>;
  members: WorkspaceMember[];
  selectedNodeId: string | null;
  hoveredId: string | null;
  eventQueue: Array<{ memberId: string; kind: FlowKind; reverse: boolean }>;
  activeFlows: Record<string, FlowKind>;
  reducedMotion: boolean;
  pageVisible: boolean;
}) {
  const canvasRef = useRef<HtmlCanvasLike | null>(null);
  const particlesRef = useRef<EventParticle[]>([]);
  const latestRef = useRef({
    ui,
    stageSize,
    hubRect,
    ruleRects,
    workerRects,
    members,
    focusId: hoveredId || (selectedNodeId && selectedNodeId !== "hub" ? selectedNodeId : null),
    activeFlows,
    reducedMotion,
  });

  latestRef.current = {
    ui,
    stageSize,
    hubRect,
    ruleRects,
    workerRects,
    members,
    focusId: hoveredId || (selectedNodeId && selectedNodeId !== "hub" ? selectedNodeId : null),
    activeFlows,
    reducedMotion,
  };

  // Spawn particles strictly from real RuntimeEventEnvelope arrivals.
  useEffect(() => {
    if (reducedMotion || eventQueue.length === 0 || Platform.OS !== "web") return;
    const curUi = latestRef.current.ui;
    for (const item of eventQueue) {
      const visual = flowVisual(curUi, item.kind);
      const speed = MOTION_TOKENS.particle.speedByKind[item.kind];
      particlesRef.current.push({
        memberId: item.memberId,
        segment: item.reverse ? "R" : "L",
        t: item.reverse ? 1 : 0,
        speed,
        size: 3.1,
        reverse: item.reverse,
        color: visual.color,
        trail: 0.14,
      });
    }
    if (particlesRef.current.length > MOTION_TOKENS.particle.maxActive) {
      particlesRef.current = particlesRef.current.slice(-MOTION_TOKENS.particle.maxActive);
    }
  }, [eventQueue, reducedMotion]);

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
        members: curMembers,
        focusId,
        activeFlows: flows,
        reducedMotion: reduced,
      } = latestRef.current;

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

            const focused = focusId === m.workspaceId;
            const dimmed = focusId !== null && !focused;
            const paused = m.wireEnabled && m.manuallyStopped;
            const working = m.wireEnabled && !paused && m.status === "working";
            const flowKind = flows[m.workspaceId];
            const visual = flowKind ? flowVisual(curUi, flowKind) : null;
            const wireColor = !m.wireEnabled
              ? c.border
              : paused
                ? c.statusWarning
                : visual
                  ? visual.color
                  : working
                    ? c.statusSuccess
                    : c.accent;

            const alpha = dimmed ? 0.16 : !m.wireEnabled ? 0.28 : focused ? 0.96 : 0.72;
            const drawCurve = (p0: Point, p3: Point) => {
              const [cp1, cp2] = bezierControls(p0, p3);
              ctx.save();
              ctx.beginPath();
              ctx.moveTo(p0.x, p0.y);
              ctx.bezierCurveTo(cp1.x, cp1.y, cp2.x, cp2.y, p3.x, p3.y);
              ctx.strokeStyle = wireColor;
              ctx.lineWidth = focused ? 2.4 : working ? 2.0 : 1.4;
              ctx.globalAlpha = alpha;
              ctx.lineCap = "round";
              if (!m.wireEnabled) {
                ctx.setLineDash([3, 6]);
              } else if (paused) {
                ctx.setLineDash([6, 5]);
              } else {
                ctx.setLineDash(visual ? visual.dash : [10, 6]);
                if (!reduced && (working || particlesRef.current.some((p) => p.memberId === m.workspaceId))) {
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

            for (const pt of rRect ? [rIn, rOut, wIn] : [wIn]) {
              ctx.save();
              ctx.beginPath();
              ctx.arc(pt.x, pt.y, focused ? 3.8 : 2.6, 0, Math.PI * 2);
              ctx.fillStyle = wireColor;
              ctx.globalAlpha = alpha;
              ctx.fill();
              ctx.restore();
            }
          }

          if (!reduced) {
            const nextParticles: EventParticle[] = [];
            for (const p of particlesRef.current) {
              p.t += p.reverse ? -p.speed : p.speed;
              if (!p.reverse && p.t >= 1) {
                if (p.segment === "L" && rRects[p.memberId]) {
                  p.segment = "R";
                  p.t = 0;
                } else {
                  continue;
                }
              } else if (p.reverse && p.t <= 0) {
                if (p.segment === "R" && rRects[p.memberId]) {
                  p.segment = "L";
                  p.t = 1;
                } else {
                  continue;
                }
              }

              const rRect = rRects[p.memberId];
              const wRect = wRects[p.memberId];
              if (!wRect) continue;

              const rIn: Point = rRect ? { x: rRect.x, y: rRect.y + rRect.height / 2 } : hubOut;
              const rOut: Point = rRect ? { x: rRect.x + rRect.width, y: rIn.y } : hubOut;
              const wIn: Point = { x: wRect.x, y: wRect.y + wRect.height / 2 };
              const p0 = rRect && p.segment === "R" ? rOut : hubOut;
              const p3 = rRect && p.segment === "L" ? rIn : wIn;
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
                ctx.fill();
                ctx.restore();
              }
              nextParticles.push(p);
            }
            particlesRef.current = nextParticles;
          }

          ctx.restore();
        }
      }

      if (!reduced) {
        rafId = g.requestAnimationFrame!(drawStaticOrAnimated);
      }
    };

    rafId = g.requestAnimationFrame!(drawStaticOrAnimated);
    return () => {
      g.cancelAnimationFrame?.(rafId);
    };
  }, [pageVisible, reducedMotion, members, selectedNodeId, hoveredId, hubRect, stageSize]);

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

export function TopologyCanvas({
  ui,
  set,
  events,
  mode,
  onModeChange,
  onJumpWorkspace,
  onToggleWire,
  onBindOrchestrator,
  onUnbindOrchestrator,
  onDispatch,
  onOpenAgent,
  onInspectProject,
  onOpenTicket,
}: TopologyCanvasProps) {
  const c = ui.c;
  const reducedMotion = useReducedMotion();
  const pageVisible = usePageVisible();
  const session = selectedSession(set, set.selectedSessionId);
  const collection = !set.projectWorkspaceId && (session ? session.mode === "collection" : set.members.length > 1);
  const hubTitle = set.projectWorkspaceId ? "项目协调器" : collection ? "集合总协调器" : "主协调器";
  const projects = session?.projects ?? {};
  const workers = set.runtimeWorkers ?? [];
  const wired = set.members.filter((m) => m.wireEnabled).length;
  const working = set.members.filter((m) => m.status === "working").length;

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [flowFilter, setFlowFilter] = useState<FlowKind | "all">("all");
  const [contractsOpen, setContractsOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replayIndex, setReplayIndex] = useState(0);
  const [replaySpeed, setReplaySpeed] = useState<1 | 2>(1);

  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [colOffsets, setColOffsets] = useState<{ hub?: Point; rules?: Point; workers?: Point }>({});
  const [hubLocal, setHubLocal] = useState<Rect | null>(null);
  const [ruleLocals, setRuleLocals] = useState<Record<string, Rect>>({});
  const [workerLocals, setWorkerLocals] = useState<Record<string, Rect>>({});

  const lastSeqRef = useRef<number>(0);
  const [eventQueue, setEventQueue] = useState<Array<{ memberId: string; kind: FlowKind; reverse: boolean }>>([]);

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

  // Convert real incoming events (or replay step) into edge particle triggers.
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

    const batch: Array<{ memberId: string; kind: FlowKind; reverse: boolean }> = [];
    for (const evt of fresh.slice(-8)) {
      const targets = set.members.filter(
        (m) => m.workspaceId === evt.target || m.workspaceId === evt.source || m.workspaceId === evt.projectId,
      );
      const matched = targets.length > 0 ? targets : evt.eventType === "contracts.synced" ? set.members.filter((m) => m.wireEnabled) : [];
      for (const m of matched) {
        batch.push({ memberId: m.workspaceId, kind: evt.flowKind, reverse: evt.source === m.workspaceId });
      }
    }
    if (batch.length > 0) setEventQueue(batch);
  }, [mode, orderedEvents, replayIndex, set.members]);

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

  const visibleEvents = useMemo(() => {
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
      .slice(-40)
      .reverse();
  }, [mode, orderedEvents, replayIndex, flowFilter, selectedNodeId]);

  const selectedMember = selectedNodeId && selectedNodeId !== "hub"
    ? set.members.find((m) => m.workspaceId === selectedNodeId) ?? null
    : null;

  const onColLayout = useCallback((col: "hub" | "rules" | "workers") => (e: LayoutChangeEvent) => {
    const { x, y } = e.nativeEvent.layout;
    setColOffsets((prev) => ({ ...prev, [col]: { x, y } }));
  }, []);

  const hubRect: Rect | null = hubLocal && colOffsets.hub
    ? { ...hubLocal, x: colOffsets.hub.x + hubLocal.x, y: colOffsets.hub.y + hubLocal.y }
    : null;

  const ruleRects: Record<string, Rect> = {};
  if (collection && colOffsets.rules) {
    for (const [id, r] of Object.entries(ruleLocals)) {
      ruleRects[id] = { ...r, x: colOffsets.rules.x + r.x, y: colOffsets.rules.y + r.y };
    }
  }

  const workerRects: Record<string, Rect> = {};
  if (colOffsets.workers) {
    for (const [id, r] of Object.entries(workerLocals)) {
      workerRects[id] = { ...r, x: colOffsets.workers.x + r.x, y: colOffsets.workers.y + r.y };
    }
  }

  const showCanvas = Platform.OS === "web" && !ui.compact;
  const dotGridStyle = Platform.OS === "web"
    ? ({ backgroundImage: `radial-gradient(${c.border} 1px, transparent 1px)`, backgroundSize: "18px 18px" } as unknown as Record<string, unknown>)
    : undefined;

  return (
    <View style={{ gap: 14 }}>
      {/* Main Split: Topology Stage + Context Property Inspector */}
      <View style={{ flexDirection: ui.compact ? "column" : "row", gap: 14, alignItems: "stretch" }}>
        {/* Left/Center: Topology Canvas */}
        <View
          style={[
            ui.cardElevated,
            dotGridStyle as never,
            { flex: 2.3, padding: ui.compact ? 14 : 20, gap: 14, overflow: "hidden" },
          ]}
        >
          {/* Canvas Toolbar */}
          <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Glyph name="Waypoints" size={16} color={c.accent} />
              <Text style={ui.eyebrow}>{collection ? "三层全栈协同拓扑" : "协同调度拓扑"}</Text>
              <Pill ui={ui} tone={mode === "live" ? "success" : "warning"} label={mode === "live" ? "实时事件驱动" : "历史回放"} />
              <Pill ui={ui} tone="neutral" label={`${wired}/${set.members.length} 已连线`} />
              <Pill ui={ui} tone="neutral" label={`${workers.length} Workers`} />
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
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
                  <Button ui={ui} size="sm" title="-" variant="ghost" onPress={() => setZoom((z) => Math.max(0.75, Number((z - 0.1).toFixed(2))))} />
                  <Text style={ui.hint}>{Math.round(zoom * 100)}%</Text>
                  <Button ui={ui} size="sm" title="+" variant="ghost" onPress={() => setZoom((z) => Math.min(1.25, Number((z + 0.1).toFixed(2))))} />
                  {zoom !== 1 ? <Button ui={ui} size="sm" title="重置" variant="ghost" onPress={() => setZoom(1)} /> : null}
                </>
              ) : null}
            </View>
          </View>

          {/* Replay Bar */}
          {mode === "replay" ? (
            <View style={[ui.inset, { padding: 10, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }]}>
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
          ) : null}

          {/* Flow Legend */}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
            {(["control", "data", "error"] as FlowKind[]).map((kind) => {
              const v = flowVisual(ui, kind);
              return (
                <View key={kind} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  <View style={{ width: 10, height: 3, borderRadius: 2, backgroundColor: v.color }} />
                  <Text style={ui.hint}>{v.label}</Text>
                </View>
              );
            })}
            {selectedNodeId ? (
              <Button ui={ui} size="sm" title="取消节点选中" variant="ghost" onPress={() => setSelectedNodeId(null)} />
            ) : (
              <Text style={ui.hint}>点击任意节点可在右侧查看属性并联动过滤数据流</Text>
            )}
          </View>

          {/* Graph Stage */}
          <View
            onLayout={(e) => setStageSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
            style={{
              position: "relative",
              flexDirection: ui.compact ? "column" : "row",
              alignItems: ui.compact ? "stretch" : "center",
              gap: ui.compact ? 10 : 32,
              ...(Platform.OS === "web" && zoom !== 1 ? ({ transform: [{ scale: zoom }], transformOrigin: "top left" } as never) : {}),
            }}
          >
            {showCanvas ? (
              <EventFlowCanvas
                ui={ui}
                stageSize={stageSize}
                hubRect={hubRect}
                ruleRects={ruleRects}
                workerRects={workerRects}
                members={set.members}
                selectedNodeId={selectedNodeId}
                hoveredId={hoveredId}
                eventQueue={eventQueue}
                activeFlows={activeFlows}
                reducedMotion={reducedMotion}
                pageVisible={pageVisible}
              />
            ) : null}

            {/* Layer 1: Collection Main Coordinator */}
            <View onLayout={onColLayout("hub")} style={{ flex: ui.compact ? undefined : 1, zIndex: 1 }}>
              <Press
                ui={ui}
                role="button"
                label={`选中${hubTitle}`}
                onPress={() => setSelectedNodeId(selectedNodeId === "hub" ? null : "hub")}
                onLayout={(e) => setHubLocal(e.nativeEvent.layout)}
                style={[
                  ui.card,
                  {
                    padding: 14,
                    gap: 8,
                    borderColor: selectedNodeId === "hub" ? c.accent : set.orchestratorAgentId ? c.accent : c.statusWarning,
                    borderWidth: selectedNodeId === "hub" ? 2 : 1.5,
                  },
                ]}
              >
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <NodePulseBeacon
                      color={working > 0 ? c.statusSuccess : set.orchestratorAgentId ? c.accent : c.statusWarning}
                      active={Boolean(set.orchestratorAgentId && working > 0)}
                      reducedMotion={reducedMotion}
                    />
                    <Text style={ui.eyebrow}>{hubTitle}</Text>
                  </View>
                  <Pill ui={ui} tone={set.orchestratorAgentId ? "success" : "warning"} label={set.orchestratorAgentId ? "已就绪" : "未绑定"} />
                </View>
                <Text style={ui.title}>{session?.name || set.name}</Text>
                <Text numberOfLines={1} style={ui.hint}>
                  {set.orchestratorAgentId ? `Agent: ${set.orchestratorAgentId.slice(0, 14)}…` : "请创建协调会话或绑定协调者"}
                </Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  <Button ui={ui} size="sm" title={`契约 ${set.contracts.length}`} onPress={() => setContractsOpen(true)} />
                  {onDispatch ? <Button ui={ui} size="sm" title="派发" icon="Send" variant="primary" onPress={() => onDispatch()} /> : null}
                </View>
              </Press>
            </View>

            {/* Layer 2: Project Coordinators (in multi-repo collection mode) */}
            {collection ? (
              <View onLayout={onColLayout("rules")} style={{ flex: ui.compact ? undefined : 1.05, gap: 10, zIndex: 1 }}>
                <Text style={ui.eyebrow}>项目协调器（按仓库隔离）</Text>
                {set.members.map((m) => {
                  const agentId = projects[m.workspaceId];
                  const focused = hoveredId === m.workspaceId || selectedNodeId === m.workspaceId;
                  return (
                    <Press
                      key={`project-${m.workspaceId}`}
                      ui={ui}
                      role="button"
                      label={`选中项目协调器 ${m.alias}`}
                      onPress={() => setSelectedNodeId(selectedNodeId === m.workspaceId ? null : m.workspaceId)}
                      onLayout={(e) => {
                        const layout = e.nativeEvent.layout;
                        setRuleLocals((prev) => ({ ...prev, [m.workspaceId]: layout }));
                      }}
                      onHoverIn={() => setHoveredId(m.workspaceId)}
                      onHoverOut={() => setHoveredId(null)}
                      style={[
                        ui.card,
                        {
                          padding: 12,
                          gap: 6,
                          borderColor: focused ? c.accent : c.border,
                          borderWidth: selectedNodeId === m.workspaceId ? 2 : 1,
                        },
                      ]}
                    >
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Glyph name="Network" size={15} color={c.accent} />
                        <Text numberOfLines={1} style={[ui.bodyStrong, { flex: 1 }]}>{m.alias}</Text>
                        <Pill ui={ui} tone={!m.wireEnabled ? "muted" : agentId ? "success" : "neutral"} label={!m.wireEnabled ? "已断开" : agentId ? "活跃" : "待委派"} />
                      </View>
                      <Text numberOfLines={2} style={ui.hint}>{m.intentRule}</Text>
                    </Press>
                  );
                })}
              </View>
            ) : null}

            {/* Layer 3: Ticket Workers */}
            <View onLayout={onColLayout("workers")} style={{ flex: ui.compact ? undefined : 1.25, gap: 10, zIndex: 1 }}>
              <Text style={ui.eyebrow}>工单 Workers（独立 Git 工作树）</Text>
              {set.members.map((m) => {
                const projectWorkers = workers.filter((w) => w.workspaceId === m.workspaceId);
                const focused = hoveredId === m.workspaceId || selectedNodeId === m.workspaceId;
                return (
                  <Press
                    key={`workers-${m.workspaceId}`}
                    ui={ui}
                    role="button"
                    label={`查看工作区 ${m.alias}`}
                    onPress={() => setSelectedNodeId(selectedNodeId === m.workspaceId ? null : m.workspaceId)}
                    onLayout={(e) => {
                      const layout = e.nativeEvent.layout;
                      setWorkerLocals((prev) => ({ ...prev, [m.workspaceId]: layout }));
                    }}
                    onHoverIn={() => setHoveredId(m.workspaceId)}
                    onHoverOut={() => setHoveredId(null)}
                    style={[
                      ui.card,
                      {
                        padding: 12,
                        gap: 8,
                        borderColor: focused ? c.accent : c.border,
                        borderWidth: selectedNodeId === m.workspaceId ? 2 : 1,
                      },
                    ]}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <Text numberOfLines={1} style={[ui.bodyStrong, { flex: 1 }]}>{m.alias}</Text>
                      <Pill ui={ui} tone="neutral" label={`${projectWorkers.length} 工单`} />
                    </View>
                    {projectWorkers.length > 0 ? (
                      <View style={{ gap: 6 }}>
                        {projectWorkers.map((worker) => (
                          <Press
                            key={worker.ticketId}
                            ui={ui}
                            role="button"
                            label={`打开 Worker：${worker.title}`}
                            onPress={() => onOpenAgent?.(worker.agentId)}
                            style={[ui.inset, { padding: 8, gap: 4 }]}
                          >
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                              <Glyph name="Bot" size={14} color={c.accent} />
                              <Text numberOfLines={1} style={[ui.body, { flex: 1 }]}>{worker.title}</Text>
                              <Pill
                                ui={ui}
                                tone={worker.state === "failed" ? "danger" : worker.state === "blocked" ? "warning" : worker.state === "working" ? "success" : "neutral"}
                                label={WORKER_LABELS[worker.state] || worker.state}
                              />
                            </View>
                          </Press>
                        ))}
                      </View>
                    ) : (
                      <Text style={ui.hint}>{m.wireEnabled ? "等待派发创建工单 Worker" : "路由已断开"}</Text>
                    )}
                  </Press>
                );
              })}
            </View>
          </View>
        </View>

        {/* Right: Context-Aware Property Inspector */}
        <View style={[ui.card, { flex: 1, minWidth: ui.compact ? undefined : 280, padding: 16, gap: 12 }]}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={ui.eyebrow}>属性检查器</Text>
            {selectedNodeId ? <Button ui={ui} size="sm" title="清除" variant="ghost" onPress={() => setSelectedNodeId(null)} /> : null}
          </View>

          {!selectedNodeId ? (
            <Notice ui={ui} icon="MousePointerClick" message="点击左侧拓扑中的总协调器、项目协调器或工作区节点，查看职责边界、当前工单与快捷操作。" />
          ) : selectedNodeId === "hub" ? (
            <View style={{ gap: 10 }}>
              <Text style={ui.title}>{hubTitle}</Text>
              <Text style={ui.hint}>负责识别全栈需求、项目归属拆分与跨仓库契约对齐。</Text>
              <Text style={ui.hint}>当前会话：{session?.name || "未创建"}</Text>
              <Text style={ui.hint}>Agent ID：{set.orchestratorAgentId || "未绑定"}</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 }}>
                {set.orchestratorAgentId && onOpenAgent ? (
                  <Button ui={ui} size="sm" title="打开协调会话" icon="ArrowUpRight" variant="primary" onPress={() => onOpenAgent(set.orchestratorAgentId!)} />
                ) : null}
                {onBindOrchestrator ? (
                  <Button ui={ui} size="sm" title={set.orchestratorAgentId ? "更换" : "绑定"} icon="Link" onPress={onBindOrchestrator} />
                ) : null}
                {set.orchestratorAgentId && onUnbindOrchestrator ? (
                  <Button ui={ui} size="sm" title="解绑" variant="danger" onPress={onUnbindOrchestrator} />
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
              <Switch
                ui={ui}
                value={selectedMember.wireEnabled}
                accessibilityLabel={`${selectedMember.alias} 路由开关`}
                label="参与集合调度"
                onChange={(enabled) => onToggleWire(selectedMember.workspaceId, enabled)}
              />
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                <Button ui={ui} size="sm" title="打开仓库" icon="ArrowUpRight" onPress={() => onJumpWorkspace({ ...selectedMember, workerAgentId: null })} />
                {projects[selectedMember.workspaceId] && onOpenAgent ? (
                  <Button ui={ui} size="sm" title="项目协调器" icon="Network" onPress={() => onOpenAgent(projects[selectedMember.workspaceId]!)} />
                ) : null}
                {onInspectProject ? (
                  <Button ui={ui} size="sm" title="查看工单" onPress={() => onInspectProject(selectedMember.workspaceId)} />
                ) : null}
                {onDispatch && selectedMember.wireEnabled ? (
                  <Button ui={ui} size="sm" title="派发任务" icon="Send" variant="primary" onPress={() => onDispatch(selectedMember.workspaceId)} />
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
            <Text style={ui.title}>最近的数据流</Text>
            <Pill ui={ui} tone="neutral" label={`${visibleEvents.length} 条`} />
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
          <Text style={ui.hint}>暂无真实运行时事件。派发任务、委派项目或广播契约后，事件流将实时显示在此处。</Text>
        ) : (
          <ScrollView style={{ maxHeight: 210 }} contentContainerStyle={{ gap: 6 }}>
            {visibleEvents.map((evt) => {
              const v = flowVisual(ui, evt.flowKind);
              return (
                <Press
                  key={evt.eventId}
                  ui={ui}
                  role="button"
                  label={evt.summary}
                  onPress={() => {
                    if (evt.ticketId && onOpenTicket) onOpenTicket(evt.ticketId, `工单 ${evt.ticketId.slice(0, 8)}`);
                  }}
                  style={[ui.inset, { paddingHorizontal: 10, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 8 }]}
                >
                  <View style={{ width: 6, height: 6, borderRadius: 999, backgroundColor: v.color }} />
                  <Pill ui={ui} tone={evt.status === "error" ? "danger" : evt.status === "warning" ? "warning" : "neutral"} label={v.label} />
                  <Text numberOfLines={1} style={[ui.body, { flex: 1 }]}>{evt.summary}</Text>
                  <Text style={ui.hint}>#{evt.sequence}</Text>
                </Press>
              );
            })}
          </ScrollView>
        )}
      </View>

      <Modal open={contractsOpen} onOpenChange={setContractsOpen} title={`共享契约 · ${set.name}`}>
        <Modal.Content>
          <Text style={ui.hint}>保存后供新会话读取，广播会将已保存内容加入未结束工单的输入队列。</Text>
          <SharedContractsList key={set.id} ui={ui} contracts={set.contracts} />
        </Modal.Content>
      </Modal>
    </View>
  );
}
