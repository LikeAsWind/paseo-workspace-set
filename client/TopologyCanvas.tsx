import { delegationLabel } from "./DelegationStatus";
import { createElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { Platform, ScrollView, Text, View, type LayoutChangeEvent } from "react-native";
import type { BlackboardPost, BlackboardPostType, FlowKind, RuntimeEventEnvelope } from "../shared/events";
import type { WorkspaceMember, WorkspaceSet } from "../shared/schema";
import { selectedSession } from "../shared/sessions";
import { SharedContractsList } from "./SharedContractsList";
import { flowVisual, usePageVisible, useReducedMotion } from "./tokens";
import {
  AnimatedNumber,
  Button,
  DeterminateProgress,
  DonutChart,
  EmptyIllustration,
  ErrorIconPop,
  Glyph,
  Notice,
  Pill,
  Press,
  ProgressBar,
  Switch,
  type Ui,
} from "./ui";
import { cadence, eventRoute, fitNodes, flightPose, traceEvents, type EventRoute } from "./topology";

export interface TopologyCanvasProps {
  ui: Ui;
  set: WorkspaceSet;
  events: RuntimeEventEnvelope[];
  liveEvents: RuntimeEventEnvelope[];
  sync: "loading" | "ok" | "error";
  blackboardPosts?: BlackboardPost[];
  blackboardTotal: number | null;
  onPostBlackboard?: (input: { type: BlackboardPostType; title?: string; body: string; mentions?: string[] }) => Promise<void>;
  mode: "live" | "replay";
  onModeChange: (mode: "live" | "replay") => void;
  onJumpWorkspace: (member: WorkspaceMember) => void;
  onToggleWire: (workspaceId: string, nextEnabled: boolean) => void;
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
  clientX: number;
  clientY: number;
  ctrlKey: boolean;
  metaKey: boolean;
  deltaY: number;
  preventDefault(): void;
  stopPropagation(): void;
};
type CanvasWheelTarget = {
  getBoundingClientRect(): { left: number; top: number };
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
type FlightBatch = { routes: EventRoute[]; started: number; duration: number };

interface Canvas2DContextLike {
  clearRect(x: number, y: number, w: number, h: number): void;
  save(): void;
  restore(): void;
  scale(x: number, y: number): void;
  translate(x: number, y: number): void;
  rotate(angle: number): void;
  beginPath(): void;
  lineTo(x: number, y: number): void;
  moveTo(x: number, y: number): void;
  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void;
  arc(x: number, y: number, r: number, startAngle: number, endAngle: number): void;
  stroke(): void;
  fill(): void;
  setLineDash(segments: number[]): void;
  strokeStyle: string;
  fillStyle: string;
  lineWidth: number;
  lineCap: string;
  globalAlpha: number;
}

interface HtmlCanvasLike {
  width: number;
  height: number;
  getContext(type: "2d"): Canvas2DContextLike | null;
}

function drawBird(ctx: Canvas2DContextLike, pose: ReturnType<typeof flightPose>, elapsed: number, ink: string, ui: Ui) {
  if (pose.scale <= 0) return;
  ctx.save();
  ctx.translate(pose.x, pose.y);
  ctx.scale(pose.facing * pose.scale, pose.scale);
  ctx.rotate(pose.pitch);
  ctx.setLineDash([]);
  const flap = Math.cos(elapsed * Math.PI / 115);
  const tip = -3 - 11 * flap;
  const sweep = -10 - 3 * (1 - Math.abs(flap));
  const body = ui.c.foreground;
  const bib = ui.c.surface0;

  // Far wing, forked tail and beak.
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(3, tip * 0.4, 0, tip, sweep + 5, tip * 0.9);
  ctx.lineTo(-2, 0);
  ctx.moveTo(-4, -1);
  ctx.lineTo(-15, -4);
  ctx.lineTo(-10, 0);
  ctx.lineTo(-15, 3);
  ctx.lineTo(-4, 1);
  ctx.moveTo(8, -4);
  ctx.lineTo(13, -2);
  ctx.lineTo(8, -1);
  ctx.strokeStyle = bib;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(-8, 0);
  ctx.bezierCurveTo(-5, -3, 0, -3, 3, -5);
  ctx.bezierCurveTo(7, -8, 11, -5, 9, 0);
  ctx.bezierCurveTo(7, 6, -2, 6, -8, 0);
  ctx.stroke();
  ctx.fill();
  ctx.fillStyle = bib;
  ctx.beginPath();
  ctx.moveTo(-4, 1);
  ctx.bezierCurveTo(1, 2, 4, -2, 8, -1);
  ctx.bezierCurveTo(6, 5, 0, 5, -4, 1);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(6.8, -3.7, 0.95, 0, Math.PI * 2);
  ctx.fill();

  // The near wing folds back on each upstroke.
  ctx.beginPath();
  ctx.moveTo(3, -1);
  ctx.bezierCurveTo(1, tip * 0.6, -3, tip, sweep, tip);
  ctx.bezierCurveTo(-8, tip * 0.45, -8, 1, -2, 1);
  ctx.lineTo(3, -1);
  ctx.stroke();
  ctx.fillStyle = ink;
  ctx.fill();
  ctx.restore();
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

/** Compact real-event cadence sparkline rendered with SVG (no synthetic data). */
function EventCadenceSparkline({ events, color, width = 88, height = 22 }: { events: RuntimeEventEnvelope[]; color: string; width?: number; height?: number }) {
  if (Platform.OS !== "web" || events.length < 2) return null;
  const buckets = 12;
  const counts = cadence(events, buckets);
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

/** Each pulse uses the same measured ports and cubic curve as its underlying edge. */
function EventFlowCanvas({
  ui, stageSize, hubRect, ruleRects, workerRects, anchorRects, members, projectColors,
  focusId, matchedMemberIds, routes, pulses, quality, pageVisible,
}: {
  ui: Ui;
  stageSize: { width: number; height: number };
  hubRect: Rect | null;
  ruleRects: Record<string, Rect>;
  workerRects: Record<string, Rect>;
  anchorRects: Record<string, Rect>;
  members: WorkspaceMember[];
  projectColors: ReadonlyMap<string, string>;
  focusId: string | null;
  matchedMemberIds: Set<string> | null;
  routes: EventRoute[];
  pulses: FlightBatch | null;
  quality: VisualQuality;
  pageVisible: boolean;
}) {
  const canvas = useRef<HtmlCanvasLike | null>(null);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    const { width, height } = stageSize;
    if (!el || !ctx || !hubRect || !pageVisible || !width || !height) return;
    const dpr = Math.min((globalThis as { devicePixelRatio?: number }).devicePixelRatio ?? 1, 2);
    if (el.width !== Math.round(width * dpr)) el.width = Math.round(width * dpr);
    if (el.height !== Math.round(height * dpr)) el.height = Math.round(height * dpr);
    let frame = 0;
    const draw = () => {
      const elapsed = pulses ? Date.now() - pulses.started : 0;
      const progress = pulses ? elapsed / pulses.duration : 1;
      const animate = quality !== "minimal" && progress < 1;
      const birds: { pose: ReturnType<typeof flightPose>; ink: string }[] = [];
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);
      for (const member of members) {
        const id = member.workspaceId;
        const rule = ruleRects[id], worker = workerRects[id];
        if (!worker) continue;
        const selected = focusId === id;
        const dim = (focusId && !selected) || (matchedMemberIds && !matchedMemberIds.has(id));
        const projectColor = projectColors.get(id) ?? ui.c.accent;
        const color = !member.wireEnabled ? ui.c.foregroundMuted : member.manuallyStopped ? ui.c.statusWarning
          : member.status === "blocked" ? ui.c.statusDanger : projectColor;
        const signals = animate && pulses && !dim ? pulses.routes.filter(item => item.memberId === id) : [];
        const curve = (from: Rect, to: Rect, anchor?: EventRoute["anchorKey"], second = false) => {
          const start = { x: from.x + from.width, y: from.y + from.height / 2 };
          const end = { x: to.x, y: to.y + to.height / 2 };
          const [a, b] = bezierControls(start, end);
          const active = signals.filter(item => item.anchorKey === anchor);
          ctx.save();
          ctx.globalAlpha = dim ? 0.12 : !member.wireEnabled ? 0.28 : selected || active.length ? 0.95 : 0.5;
          ctx.lineWidth = selected || active.length ? 2 : 1.3;
          ctx.strokeStyle = color;
          ctx.lineCap = "round";
          if (anchor || !member.wireEnabled || member.manuallyStopped) ctx.setLineDash([4, 5]);
          ctx.beginPath();
          ctx.moveTo(start.x, start.y);
          ctx.bezierCurveTo(a.x, a.y, b.x, b.y, end.x, end.y);
          ctx.stroke();
          const dot = (p: Point, radius: number, fill: string) => {
            ctx.beginPath();
            ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
            ctx.fillStyle = fill;
            ctx.fill();
          };
          dot(start, 2.4, color);
          dot(end, 2.4, color);
          for (const signal of active) {
            // A coordinator receives one hop and hands off the next at its opposite port.
            const hop = second !== signal.reverse ? 1 : 0;
            const local = !anchor && rule ? progress * 2 - hop : progress;
            if (local < 0 || local > 1) continue;
            const pose = flightPose(start, a, b, end, local, signal.reverse);
            const ink = signal.kind === "error" ? ui.c.statusDanger : color;
            ctx.globalAlpha = 1;
            if (quality === "high") birds.push({ pose, ink });
            else dot(pose, 3.6, ink);
          }
          ctx.restore();
        };
        curve(hubRect, rule ?? worker);
        if (rule) curve(rule, worker, undefined, true);
        const anchors = new Set(routes.filter(route => route.memberId === id).map(route => route.anchorKey));
        for (const anchor of anchors) {
          if (anchor && anchorRects[anchor]) curve(worker, anchorRects[anchor], anchor);
        }
      }
      // Paint after every wire so crossings never cover a bird in flight.
      for (const { pose, ink } of birds) drawBird(ctx, pose, elapsed, ink, ui);
      ctx.restore();
      if (animate) frame = globalThis.requestAnimationFrame(draw);
    };
    draw();
    return () => globalThis.cancelAnimationFrame?.(frame);
  }, [ui, stageSize, hubRect, ruleRects, workerRects, anchorRects, members, projectColors,
    focusId, matchedMemberIds, routes, pulses, quality, pageVisible]);

  return (
    <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, ...stageSize }}>
      {createElement("canvas", { ref: canvas, style: { ...stageSize, display: "block", pointerEvents: "none" } })}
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
  onRecenter: (pan: Point) => void;
}) {
  if (Platform.OS !== "web" || stageSize.width <= 0 || stageSize.height <= 0) return null;
  const mapW = 128;
  const mapH = Math.max(64, Math.min(96, Math.round((stageSize.height / Math.max(1, stageSize.width)) * mapW)));
  const allRects = [
    ...(hubRect ? [{ rect: hubRect, color: ui.c.accent }] : []),
    ...Object.values(ruleRects).map((rect) => ({ rect, color: ui.c.statusSuccess })),
    ...Object.values(workerRects).map((rect) => ({ rect, color: ui.c.foregroundMuted })),
    ...Object.values(anchorRects).map((rect) => ({ rect, color: ui.c.foregroundMuted })),
  ];

  const left = Math.min(0, ...allRects.map(r => r.rect.x));
  const top = Math.min(0, ...allRects.map(r => r.rect.y));
  const sx = mapW / (Math.max(stageSize.width, ...allRects.map(r => r.rect.x + r.rect.width)) - left);
  const sy = mapH / (Math.max(stageSize.height, ...allRects.map(r => r.rect.y + r.rect.height)) - top);
  return (
    <Press
      ui={ui}
      role="button"
      label="拓扑缩略图，点击定位"
      onPress={({ nativeEvent }) => {
        const { offsetX, offsetY } = nativeEvent as { offsetX?: number; offsetY?: number };
        const x = offsetX ?? nativeEvent.locationX;
        const y = offsetY ?? nativeEvent.locationY;
        onRecenter({
          x: stageSize.width / 2 - (left + (Number.isFinite(x) ? x : mapW / 2) / sx) * zoom,
          y: stageSize.height / 2 - (top + (Number.isFinite(y) ? y : mapH / 2) / sy) * zoom,
        });
      }}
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
          pointerEvents="none"
          style={{
            position: "absolute",
            left: Math.max(2, (item.rect.x - left) * sx),
            top: Math.max(2, (item.rect.y - top) * sy),
            width: Math.max(6, item.rect.width * sx),
            height: Math.max(4, item.rect.height * sy),
            borderRadius: 2,
            backgroundColor: item.color,
            opacity: 0.75,
          }}
        />
      ))}
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          left: (-pan.x / zoom - left) * sx,
          top: (-pan.y / zoom - top) * sy,
          width: stageSize.width / zoom * sx,
          height: stageSize.height / zoom * sy,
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
  liveEvents,
  sync,
  blackboardPosts = [],
  blackboardTotal,
  onPostBlackboard,
  mode,
  onModeChange,
  onJumpWorkspace,
  onToggleWire,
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
  const workerCount = new Set(tickets.flatMap(ticket => ticket.agentId && ticket.status === "working" ? [ticket.agentId] : [])).size;
  const wired = set.members.filter((m) => m.wireEnabled).length;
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
  const [mentions, setMentions] = useState<string[]>([]);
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
  const [toolsOpen, setToolsOpen] = useState(false);
  const [pulses, setPulses] = useState<FlightBatch | null>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  const stacked = ui.compact || (viewportWidth > 0 && viewportWidth < (collection ? 940 : 700));

  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replayIndex, setReplayIndex] = useState(0);
  const [replaySpeed, setReplaySpeed] = useState<1 | 2>(1);

  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [colOffsets, setColOffsets] = useState<{ hub?: Point; rules?: Point; workers?: Point; anchors?: Point }>({});
  const [hubLocal, setHubLocal] = useState<Rect | null>(null);
  const [ruleLocals, setRuleLocals] = useState<Record<string, Rect>>({});
  const [workerLocals, setWorkerLocals] = useState<Record<string, Rect>>({});
  const [anchorLocals, setAnchorLocals] = useState<Record<string, Rect>>({});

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

  const replayEvent = mode === "replay" ? orderedEvents[replayIndex] : undefined;
  const history = useMemo(() => mode === "replay" ? orderedEvents.slice(0, replayIndex + 1) : orderedEvents,
    [mode, orderedEvents, replayIndex]);
  const memberIds = useMemo(() => new Set(set.members.map(m => m.workspaceId)), [set.members]);
  const focus = selectedNodeId && selectedNodeId !== "hub" ? selectedNodeId : null;
  const projectEvents = useMemo(() => focus
    ? history.filter(evt => eventRoute(evt, memberIds)?.memberId === focus) : history, [focus, history, memberIds]);
  const trace = pathTraceMode ? projectEvents.at(-1) : undefined;
  const shownEvents = trace ? traceEvents(history, trace) : projectEvents;
  const routes = (pathTraceMode ? shownEvents : mode === "replay" ? history.slice(-1) : history)
    .map(evt => eventRoute(evt, memberIds)).filter(route => route !== null);
  const eventCountsByMember = new Map<string, number>();
  for (const route of routes) eventCountsByMember.set(route.memberId, (eventCountsByMember.get(route.memberId) ?? 0) + 1);

  useEffect(() => {
    if (!pageVisible || mode !== "replay" || !replayPlaying) return;
    if (replayIndex + 1 >= orderedEvents.length) {
      setReplayPlaying(false);
      return;
    }
    const timer = setTimeout(() => setReplayIndex(index => index + 1), 950 / replaySpeed);
    return () => clearTimeout(timer);
  }, [mode, pageVisible, replayPlaying, replaySpeed, orderedEvents.length, replayIndex]);

  useEffect(() => {
    setFeedPage({ index: 0 });
  }, [mode, flowFilter, selectedNodeId, pathTraceMode]);

  const lastBatch = useRef(liveEvents);
  const lastReplay = useRef<RuntimeEventEnvelope | undefined>(undefined);
  useEffect(() => {
    if (mode === "replay" && lastReplay.current === replayEvent) return;
    if (mode === "live" && lastBatch.current === liveEvents && !lastReplay.current) return;
    lastReplay.current = replayEvent;
    lastBatch.current = liveEvents;
    const fresh = replayEvent ? [replayEvent] : liveEvents;
    const batch = new Map<string, EventRoute>();
    for (const evt of fresh) {
      const route = eventRoute(evt, memberIds);
      if (route) batch.set(route.memberId + ":" + route.anchorKey, route);
    }
    setPulses(batch.size ? {
      routes: [...batch.values()],
      started: Date.now(),
      duration: replayEvent ? 900 / replaySpeed : 1350,
    } : null);
  }, [liveEvents, mode, memberIds, replayEvent, replaySpeed]);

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
      if (!dragMovedRef.current && Math.hypot(dx, dy) <= 4) return;
      dragMovedRef.current = true;
      if (active.kind === "node") {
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
      setTimeout(() => {
        dragMovedRef.current = false;
      }, 40);
    };

    win.addEventListener("pointermove", onMove);
    win.addEventListener("pointerup", onUp);
    win.addEventListener("pointercancel", onUp);
    return () => {
      win.removeEventListener?.("pointermove", onMove);
      win.removeEventListener?.("pointerup", onUp);
      win.removeEventListener?.("pointercancel", onUp);
    };
  }, [zoom]);

  const search = nodeSearch.trim().toLowerCase();
  const matchedMemberIds = (!stacked && search) || pathTraceMode || (replayEvent && routes.length) ? new Set(set.members
    .filter(m => {
      if ((pathTraceMode || replayEvent) && !eventCountsByMember.has(m.workspaceId)) return false;
      if (!search || stacked) return true;
      return [m.alias, m.intentRule, m.cwd].some(value => value.toLowerCase().includes(search)) ||
        tickets.some(ticket => ticket.workspaceId === m.workspaceId &&
          (ticket.title.toLowerCase().includes(search) || ticket.ticketId.toLowerCase().startsWith(search.replace(/^#/, ""))));
    })
    .map(m => m.workspaceId)) : null;
  const matchingEvents = shownEvents.filter(evt => flowFilter === "all" || evt.flowKind === flowFilter).reverse();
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
    let error = 0, other = 0;
    for (const evt of shownEvents) {
      if (evt.flowKind === "error" || evt.status === "error") error += 1;
      else if (evt.flowKind === "data") data += 1;
      else if (evt.flowKind === "control") control += 1;
      else other += 1;
    }
    return [
      { key: "control", value: control, color: c.accent },
      { key: "data", value: data, color: c.statusSuccess },
      { key: "error", value: error, color: c.statusDanger },
      { key: "other", value: other, color: c.foregroundMuted },
    ];
  }, [shownEvents, c]);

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

  const showCanvas = Platform.OS === "web" && !stacked;
  const changeZoom = useCallback((delta: number, x = stageSize.width / 2, y = stageSize.height / 2) => {
    const next = Math.max(0.35, Math.min(1.8, Number((zoom + delta).toFixed(2))));
    setZoom(next);
    setPan(prev => ({ x: x - (x - prev.x) * next / zoom, y: y - (y - prev.y) * next / zoom }));
  }, [zoom, stageSize]);
  const canvasWheelRef = useRef<CanvasWheelTarget | null>(null);
  useEffect(() => {
    const canvas = canvasWheelRef.current;
    if (!showCanvas || !canvas) return;
    const zoomWithWheel = (event: CanvasWheelEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || !event.deltaY) return;
      event.preventDefault();
      event.stopPropagation();
      const delta = event.deltaY > 0 ? -0.06 : 0.06;
      const rect = canvas.getBoundingClientRect();
      changeZoom(delta, event.clientX - rect.left, event.clientY - rect.top);
    };
    canvas.addEventListener("wheel", zoomWithWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", zoomWithWheel);
  }, [showCanvas, changeZoom]);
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
    const fit = fitNodes(stageSize, [...(hubRect ? [hubRect] : []), ...Object.values(ruleRects),
      ...Object.values(workerRects), ...Object.values(anchorRects)]);
    setPan(fit.pan);
    setZoom(fit.zoom);
  };

  const startNodeDrag = (nodeKey: string) => (e: { nativeEvent?: { clientX?: number; clientY?: number }; stopPropagation?: () => void }) => {
    if (!showCanvas) return;
    e.stopPropagation?.();
    if (lockedNodes[nodeKey]) return;
    const cx = e.nativeEvent?.clientX;
    const cy = e.nativeEvent?.clientY;
    if (typeof cx !== "number" || typeof cy !== "number") return;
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

  const narrowTile = viewportWidth > 0 && (stacked ? viewportWidth < 500 : collection && viewportWidth < 1190);
  const tileSize = stacked ? { flexGrow: 1, flexBasis: "46%" as const, minWidth: 130 } : undefined;
  const collaboration = (
    <View onLayout={onColLayout("anchors")} style={{ flex: stacked ? undefined : 1.08, flexDirection: stacked ? "row" : "column", flexWrap: stacked ? "wrap" : "nowrap", gap: 10, zIndex: 1 }}>
        <Text style={[ui.bodyStrong, stacked && { width: "100%" }]}>团队协作</Text>
        <Press
          ui={ui}
          role="button"
          label="打开团队黑板"
          onPress={() => openOutsideFullscreen(() => setBlackboardOpen(true))}
          onLayout={(e) => {
            const layout = e.nativeEvent.layout;
            setAnchorLocals((prev) => ({ ...prev, blackboard: layout }));
          }}
          style={[ui.card, tileSize, { padding: 12, gap: 4, borderColor: blackboardPosts.length > 0 ? c.accent : c.border }]}
        >
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Glyph name="MessageSquareText" size={14} color={c.accent} />
              <Text style={ui.bodyStrong}>团队黑板</Text>
            </View>
            <Pill ui={ui} tone={blackboardTotal ? "success" : "muted"} label={blackboardTotal === null ? "待同步" : `${blackboardTotal} 帖`} />
          </View>
          <Text numberOfLines={1} style={ui.hint}>
            {blackboardPosts.length > 0
              ? `#${blackboardPosts[blackboardPosts.length - 1]!.seq} ${blackboardPosts[blackboardPosts.length - 1]!.author}：${blackboardPosts[blackboardPosts.length - 1]!.title || blackboardPosts[blackboardPosts.length - 1]!.body}`
              : "同步项目进展和阻塞"}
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
          style={[ui.card, tileSize, { padding: 12, gap: 4 }]}
        >
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Glyph name="FileText" size={14} color={c.accent} />
              <Text style={ui.bodyStrong}>共享契约</Text>
            </View>
            <Pill ui={ui} tone="neutral" label={`${set.contracts.length} 条`} />
          </View>
          <Text numberOfLines={1} style={ui.hint}>
            {set.contracts.length > 0 ? `团队约定 · ${set.contracts[0]!.key}` : "跨会话共享接口约定"}
          </Text>
        </Press>

        <Press
          ui={ui}
          role="button"
          label="打开工单与进度"
          onPress={() => openOutsideFullscreen(onOpenTaskboard)}
          onLayout={(e) => {
            const layout = e.nativeEvent.layout;
            setAnchorLocals((prev) => ({ ...prev, taskboard: layout }));
          }}
          style={[ui.card, tileSize, { padding: 12, gap: 6 }]}
        >
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Glyph name="LayoutList" size={14} color={c.statusSuccess} />
              <Text style={ui.bodyStrong}>工单与进度</Text>
            </View>
            <Glyph name="ChevronRight" size={14} color={c.foregroundMuted} />
          </View>
          <Text style={ui.hint}>
            {!tickets.length ? "查看工单与进度" : narrowTile
              ? `${runningTickets} 执行中 · ${completedTickets}/${tickets.length} 完成`
              : `${runningTickets} 执行中 · ${pendingTickets} 待处理 · ${completedTickets + otherEndedTickets} 已结束`}
            {!narrowTile && otherEndedTickets > 0 ? `（${completedTickets} 已完成）` : ""}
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
            ui.card, tileSize,
            {
              padding: 12,
              gap: 4,
              borderColor: pendingAttentionsCount > 0 ? c.statusWarning : c.border,
            },
          ]}
        >
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Glyph name="ShieldAlert" size={14} color={pendingAttentionsCount > 0 ? c.statusWarning : c.foregroundMuted} />
              <Text style={ui.bodyStrong}>{narrowTile ? "审批" : "计划与权限审批"}</Text>
            </View>
            <Pill
              ui={ui}
              tone={pendingAttentionsCount > 0 ? "warning" : "muted"}
              label={pendingAttentionsCount > 0 ? `${pendingAttentionsCount} 待处理` : "无待办"}
            />
          </View>
          <Text style={ui.hint}>
            {narrowTile ? "计划与工具权限" : pendingAttentionsCount > 0 ? "查看并处理审批" : "暂无待审批事项"}
          </Text>
        </Press>
    </View>
  );

  const dotGridStyle = showCanvas
    ? ({ backgroundImage: `radial-gradient(${c.border} 1px, transparent 1px)`, backgroundSize: "18px 18px" } as unknown as Record<string, unknown>)
    : undefined;

  return (
    <View style={{ gap: 14 }} onLayout={event => setViewportWidth(event.nativeEvent.layout.width)}>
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
            { gap: 12, paddingBottom: 16, overflow: "hidden", position: "relative" },
          ]}
        >
          <View style={{ paddingHorizontal: stacked ? 12 : 18, paddingVertical: 12, backgroundColor: c.surface0,
            flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", borderBottomWidth: 1, borderBottomColor: c.border }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: mode === "replay" ? c.accent :
                  sync === "loading" ? c.foregroundMuted : sync === "error" ? c.statusWarning : c.statusSuccess }} />
                <Text style={ui.bodyStrong}>{mode === "replay" ? "事件回放" : sync === "loading" ? "正在同步" : sync === "error" ? "同步异常" : "已同步"}</Text>
              </View>
              {[
                { label: "项目接入", value: wired, suffix: `/${set.members.length}` },
                { label: "工单", value: tickets.length },
                { label: "运行中 Worker", value: workerCount },
              ].map(stat => (
                <View key={stat.label} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                  <Text style={ui.hint}>{stat.label}</Text>
                  <Text style={ui.bodyStrong}><AnimatedNumber value={stat.value} />{stat.suffix}</Text>
                </View>
              ))}
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
              {showCanvas ? (
                <View style={[ui.inset, { flexDirection: "row", alignItems: "center", paddingHorizontal: 8, gap: 4, width: 190 }]}>
                  <Glyph name="Search" size={14} color={c.foregroundMuted} />
                  <TextInput accessibilityLabel="搜索拓扑节点" value={nodeSearch} onChangeText={setNodeSearch}
                    placeholder="查找项目或工单" placeholderTextColor={c.foregroundMuted}
                    style={[ui.input, { flex: 1, minHeight: 30, padding: 4, paddingHorizontal: 4, paddingVertical: 4, borderWidth: 0, fontSize: 12 }]} />
                </View>
              ) : null}
              <Button ui={ui} size="sm" title={pathTraceMode ? "退出追踪" : "路径追踪"} icon="Route"
                disabled={!pathTraceMode && !projectEvents.length} variant={pathTraceMode ? "primary" : "ghost"}
                onPress={() => setPathTraceMode(on => !on)} />
              <Button ui={ui} size="sm" title={mode === "live" ? "回放" : "返回实时"} icon={mode === "live" ? "History" : "Activity"}
                disabled={mode === "live" && !orderedEvents.length} variant={mode === "live" ? "ghost" : "primary"}
                onPress={() => { setReplayIndex(0); setReplayPlaying(false); setPathTraceMode(false); setSelectedNodeId(null);
                  onModeChange(mode === "live" ? "replay" : "live"); }} />
              {showCanvas ? (
                <Button ui={ui} size="sm" title="视图" icon="SlidersHorizontal" variant={toolsOpen ? "secondary" : "ghost"} onPress={() => setToolsOpen(open => !open)} />
              ) : null}
              {fullscreenDoc?.fullscreenEnabled ? (
                <Button ui={ui} size="sm" title={fullscreen ? "退出全屏" : "全屏"} icon={fullscreen ? "Minimize2" : "Maximize2"} onPress={toggleFullscreen} />
              ) : null}
            </View>
          </View>

          {showCanvas && toolsOpen ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, flexWrap: "wrap" }}>
              <Button ui={ui} size="sm" title="−" accessibilityLabel="缩小" disabled={zoom <= 0.35} onPress={() => changeZoom(-0.1)} />
              <Text style={ui.label}>{Math.round(zoom * 100)}%</Text>
              <Button ui={ui} size="sm" title="+" accessibilityLabel="放大" disabled={zoom >= 1.8} onPress={() => changeZoom(0.1)} />
              <Button ui={ui} size="sm" title="适应画布" icon="Scan" onPress={fitCanvas} />
              <Button ui={ui} size="sm" title="重置布局" disabled={!hasTransforms} onPress={resetLayout} />
              <Button ui={ui} size="sm" title={minimapOpen ? "收起缩略图" : "显示缩略图"} icon="Map" onPress={() => setMinimapOpen(open => !open)} />
              <Button ui={ui} size="sm" disabled={reducedMotion}
                title={reducedMotion ? "系统已减少动态效果" : quality === "high" ? "动效 · 飞鸟" : quality === "balanced" ? "动效 · 光点" : "动效 · 静态"}
                onPress={() => setQuality(q => q === "high" ? "balanced" : q === "balanced" ? "minimal" : "high")} />
              <Text style={ui.hint}>拖动画布平移 · Ctrl / ⌘ + 滚轮缩放</Text>
            </View>
          ) : null}
          {sync === "error" && mode === "live" ? (
            <View style={{ paddingHorizontal: 14 }}><Notice ui={ui} icon="RefreshCw" message="部分数据更新失败，已保留上次结果。正在自动重试。" /></View>
          ) : null}
          {search && showCanvas ? (
            <View style={{ flexDirection: "row", gap: 8, alignItems: "center", paddingHorizontal: 16 }}>
              <Text style={ui.body}>{matchedMemberIds?.size ? `匹配 ${matchedMemberIds.size} 个项目` : "未找到匹配的项目或工单"}</Text>
              <Button ui={ui} size="sm" title="清除搜索" onPress={() => setNodeSearch("")} />
            </View>
          ) : null}
          {pathTraceMode ? (
            <View style={{ paddingHorizontal: 16, gap: 6 }}>
              <Text style={ui.label}>{trace ? `最近路径 · ${shownEvents.length} 条关联事件` : "所选项目暂无关联事件"}</Text>
              <Text style={ui.body}>{shownEvents.slice(-4).map(evt => evt.summary).join("  →  ")}</Text>
            </View>
          ) : null}

          {/* Replay Bar */}
          {mode === "replay" ? (
            <View style={[ui.card, { marginHorizontal: 14, padding: 12, gap: 8, zIndex: 2 }]}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                <Button
                  ui={ui}
                  size="sm"
                  title={replayPlaying ? "暂停" : replayIndex + 1 >= orderedEvents.length ? "重新播放" : "播放"}
                  icon={replayPlaying ? "Pause" : "Play"}
                  variant="primary"
                  disabled={orderedEvents.length === 0}
                  onPress={() => {
                    if (replayIndex + 1 >= orderedEvents.length) setReplayIndex(0);
                    setReplayPlaying(playing => !playing);
                  }}
                />
                <Button
                  ui={ui}
                  size="sm"
                  title="上一步"
                  disabled={!replayIndex}
                  onPress={() => { setReplayPlaying(false); setReplayIndex(i => i - 1); }}
                />
                <Button
                  ui={ui}
                  size="sm"
                  title="下一步"
                  variant="secondary"
                  disabled={replayIndex + 1 >= orderedEvents.length}
                  onPress={() => { setReplayPlaying(false); setReplayIndex(i => i + 1); }}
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
              {replayEvent ? <Text style={ui.bodyStrong}>{replayEvent.summary} · {new Date(replayEvent.timestamp).toLocaleTimeString()}</Text> : null}
              <Text style={ui.hint}>按时间回放事件与连线。节点和工单状态保留进入回放时的快照。</Text>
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
              ...dotGridStyle,
              marginHorizontal: stacked ? 12 : 16,
              minHeight: stacked ? undefined : 260,
              overflow: "hidden",
              zIndex: 1,
            }}
          >
            <View
              style={{
                position: "relative",
                flexDirection: stacked ? "column" : "row",
                alignItems: stacked ? "stretch" : "center",
                gap: stacked ? 12 : 40,
                paddingVertical: 8,
                ...(showCanvas
                  ? ({
                      transform: [{ translateX: pan.x }, { translateY: pan.y }, { scale: zoom }],
                      transformOrigin: "top left",
                    } as never)
                  : {}),
              }}
            >
              {showCanvas ? (
                <>
                  <EventFlowCanvas
                    ui={ui}
                    stageSize={stageSize}
                    hubRect={hubRect}
                    ruleRects={ruleRects}
                    workerRects={workerRects}
                    anchorRects={anchorRects}
                    members={set.members}
                    projectColors={projectColors}
                    focusId={hoveredId || focus}
                    routes={routes}
                    pulses={pulses}
                    matchedMemberIds={matchedMemberIds}
                    quality={effectiveQuality}
                    pageVisible={pageVisible}
                  />
                </>
              ) : null}

              {/* Layer 1: Collection Main Coordinator */}
              <View onLayout={onColLayout("hub")} style={{ flex: stacked ? undefined : 1, zIndex: 1 }}>
                <View
                  onLayout={(e) => setHubLocal(e.nativeEvent.layout)}
                  {...(showCanvas ? { onPointerDown: startNodeDrag("hub") } : {})}
                  style={showCanvas ? { transform: [{ translateX: nodeOffsets.hub?.x ?? 0 }, { translateY: nodeOffsets.hub?.y ?? 0 }] } : undefined}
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
                        backgroundColor: c.surface0,
                        borderColor: c.accent,
                        borderWidth: selectedNodeId === "hub" ? 2 : 1,
                      },
                    ]}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 }}>
                        <View style={{ width: 28, height: 28, borderRadius: 8, backgroundColor: c.accent, alignItems: "center", justifyContent: "center" }}>
                          <Glyph name="Waypoints" size={15} color={c.accentForeground} />
                        </View>
                        <Text style={[ui.label, { flexShrink: 1 }]}>{hubTitle}</Text>
                      </View>
                      {showCanvas && (toolsOpen || lockedNodes["hub"]) ? (
                        <Press ui={ui} role="button" label="锁定或解锁协调器位置" onPress={() => toggleLock("hub")} style={{ padding: 2 }}>
                          <Glyph name={lockedNodes["hub"] ? "Lock" : "LockOpen"} size={12} color={lockedNodes["hub"] ? c.accent : c.foregroundMuted} />
                        </Press>
                      ) : null}
                    </View>
                    <View style={{ gap: 4 }}>
                      <Text style={ui.title}>{session?.name || set.name}</Text>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: set.orchestratorAgentId ? c.statusSuccess : c.statusWarning }} />
                        <Text style={[ui.hint, { flexShrink: 1 }]}>{set.orchestratorAgentId ? "已绑定" : session ? "未绑定协调器" : "未创建协调会话"}</Text>
                      </View>
                    </View>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: c.border }}>
                      <Button ui={ui} size="sm" title={`契约 ${set.contracts.length}`} icon="FileText" variant="ghost" onPress={() => openOutsideFullscreen(() => setContractsOpen(true))} />
                      {onDispatch ? <Button ui={ui} size="sm" title="派发" icon="Send" variant="primary" onPress={() => openOutsideFullscreen(() => onDispatch())} /> : null}
                    </View>
                    {collection ? <Text style={ui.hint}>{coordinatorTickets.length} 张团队工单</Text> : null}
                  </Press>
                </View>
              </View>

              {stacked ? collaboration : null}

              {/* Layer 2: Project Coordinators (in multi-repo collection mode) */}
              {collection ? (
                <View onLayout={onColLayout("rules")} style={{ flex: stacked ? undefined : 1.21, gap: 8, zIndex: 1 }}>
                  <Text style={ui.bodyStrong}>项目协调器</Text>
                  {set.members.map((m) => {
                    const agentId = projects[m.workspaceId];
                    const pending = set.delegations?.filter(d => d.workspaceId === m.workspaceId);
                    const current = pending?.find(d => ["rejected", "timed_out", "blocked"].includes(d.phase)) ?? pending?.[0];
                    const focused = hoveredId === m.workspaceId || selectedNodeId === m.workspaceId;
                    const dimmed = matchedMemberIds !== null && !matchedMemberIds.has(m.workspaceId);
                    const off = nodeOffsets[`rule:${m.workspaceId}`];

                    return (
                      <View
                        key={`project-${m.workspaceId}`}
                        onLayout={(e) => {
                          const layout = e.nativeEvent.layout;
                          setRuleLocals((prev) => ({ ...prev, [m.workspaceId]: layout }));
                        }}
                        {...(Platform.OS === "web"
                          ? ({

                              onPointerDown: startNodeDrag(`rule:${m.workspaceId}`),
                            } as object)
                          : {})}
                        style={showCanvas && off ? ({ transform: [{ translateX: off.x }, { translateY: off.y }] } as never) : undefined}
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
                              paddingVertical: 10, paddingHorizontal: 12,
                              gap: 5,
                              opacity: dimmed ? 0.35 : 1,
                              borderColor: m.status === "blocked" ? c.statusDanger : focused ? c.accent : c.border,
                              borderWidth: 1,
                            },
                          ]}
                        >
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                            <Glyph name="Network" size={15} color={projectColors.get(m.workspaceId) ?? c.accent} />
                            <Text numberOfLines={1} style={[ui.bodyStrong, { flex: 1 }]}>{m.alias}</Text>
                            {showCanvas && (toolsOpen || lockedNodes[`rule:${m.workspaceId}`]) ? (
                              <Press ui={ui} role="button" label={`锁定 ${m.alias} 节点位置`} onPress={() => toggleLock(`rule:${m.workspaceId}`)} style={{ padding: 2 }}>
                                <Glyph name={lockedNodes[`rule:${m.workspaceId}`] ? "Lock" : "LockOpen"} size={12} color={lockedNodes[`rule:${m.workspaceId}`] ? c.accent : c.foregroundMuted} />
                              </Press>
                            ) : null}
                          </View>
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: !m.wireEnabled ? c.border : m.manuallyStopped ? c.statusWarning : agentId ? c.statusSuccess : c.foregroundMuted }} />
                            <Text style={ui.hint}>{!m.wireEnabled ? "路由已断开" : m.manuallyStopped ? "已暂停" : current ? delegationLabel[current.phase] : agentId ? "已创建" : "待委派"}</Text>
                            {m.intentRule && m.intentRule !== m.alias ? <Text numberOfLines={1} style={[ui.hint, { flex: 1 }]}>· {m.intentRule}</Text> : null}
                          </View>
                        </Press>
                      </View>
                    );
                  })}
                </View>
              ) : null}

              {/* Layer 3: Ticket Workers */}
              <View onLayout={onColLayout("workers")} style={{ flex: stacked ? undefined : 1.27, gap: 8, zIndex: 1 }}>
                <Text style={ui.bodyStrong}>{collection ? "项目工单" : "工单"}</Text>
                {set.members.map((m) => {
                  const projectTickets = tickets.filter(ticket => !ticket.coordinator && ticket.workspaceId === m.workspaceId);
                  const focused = hoveredId === m.workspaceId || selectedNodeId === m.workspaceId;
                  const dimmed = matchedMemberIds !== null && !matchedMemberIds.has(m.workspaceId);
                  const off = nodeOffsets[`worker:${m.workspaceId}`];
                  const collapsed = Boolean(collapsedWorkers[m.workspaceId]);

                  return (
                    <View
                      key={`workers-${m.workspaceId}`}
                      onLayout={(e) => {
                        const layout = e.nativeEvent.layout;
                        setWorkerLocals((prev) => ({ ...prev, [m.workspaceId]: layout }));
                      }}
                      {...(Platform.OS === "web"
                        ? ({

                            onPointerDown: startNodeDrag(`worker:${m.workspaceId}`),
                          } as object)
                        : {})}
                      style={showCanvas && off ? ({ transform: [{ translateX: off.x }, { translateY: off.y }] } as never) : undefined}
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
                            paddingVertical: 10, paddingHorizontal: 12,
                            gap: 5,
                            opacity: dimmed ? 0.35 : 1,
                            borderColor: m.status === "blocked" ? c.statusDanger : focused ? c.accent : c.border,
                            borderWidth: 1,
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
                            {showCanvas && (toolsOpen || lockedNodes[`worker:${m.workspaceId}`]) ? (
                              <Press ui={ui} role="button" label={`锁定 ${m.alias} 工单组位置`} onPress={() => toggleLock(`worker:${m.workspaceId}`)} style={{ padding: 2 }}>
                                <Glyph name={lockedNodes[`worker:${m.workspaceId}`] ? "Lock" : "LockOpen"} size={12} color={lockedNodes[`worker:${m.workspaceId}`] ? c.accent : c.foregroundMuted} />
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
                            {projectTickets.length ? <Pill ui={ui} tone="neutral" label={`${projectTickets.length} 工单`} /> : null}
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

              {!stacked ? collaboration : null}
            </View>

          </View>
          {showCanvas && toolsOpen && minimapOpen ? (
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
                onRecenter={setPan}
              />
              <Text style={ui.hint}>点击缩略图定位</Text>
            </View>
          ) : null}
        </View>

        <View style={[ui.card, { padding: 16, gap: 12 }]}>
          {selectedNodeId ? (
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <Text style={ui.title}>节点详情</Text>
              <Button ui={ui} size="sm" title="清除" variant="ghost" onPress={() => setSelectedNodeId(null)} />
            </View>
          ) : null}

          {!selectedNodeId ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
              <DonutChart
                segments={flowBreakdown}
                trackColor={c.surface2}
                centerLabel={`${shownEvents.length}`}
                centerColor={c.foreground}
              />
              <View style={{ flex: 2, minWidth: 170, gap: 5 }}>
                <Text style={ui.title}>事件分布</Text>
                <Text style={ui.hint}>控制 {flowBreakdown[0]?.value ?? 0} · 数据 {flowBreakdown[1]?.value ?? 0} · 异常 {flowBreakdown[2]?.value ?? 0} · 其他 {flowBreakdown[3]?.value ?? 0}</Text>
              </View>
              {tickets.length > 0 ? (
                <View style={{ flex: 1, minWidth: 220 }}>
                  <DeterminateProgress ui={ui} completed={completedTickets} total={tickets.length} label="工单完成度" />
                </View>
              ) : null}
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
              {collection && !projects[selectedMember.workspaceId] ? (
                <Text style={ui.hint}>首次委派时会创建项目协调器和对应会话。</Text>
              ) : null}
              <Text style={ui.hint}>当前范围关联事件：{projectEvents.length} 条</Text>
              {set.delegations?.filter(row => row.workspaceId === selectedMember.workspaceId).map(row =>
                <Button key={row.triggerId} ui={ui} size="sm" title={delegationLabel[row.phase] + " · 查看总工单 " + row.parentId.slice(0, 8)}
                  onPress={() => openOutsideFullscreen(() => onOpenTicket?.(row.parentId, row.name))} />)}
              {selectedMember.archived ? <Text style={ui.hint}>已移出团队，保留历史工单和在途任务。</Text> : <Switch
                ui={ui}
                value={selectedMember.wireEnabled}
                accessibilityLabel={`${selectedMember.alias} 路由开关`}
                label="在本会话接收新任务"
                onChange={(enabled) => onToggleWire(selectedMember.workspaceId, enabled)}
              />}
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                <Button ui={ui} size="sm" title="打开仓库" icon="ArrowUpRight" onPress={() => openOutsideFullscreen(() => onJumpWorkspace({ ...selectedMember, workerAgentId: null }))} />
                {projects[selectedMember.workspaceId] && onOpenAgent ? (
                  <Button ui={ui} size="sm" title="项目协调器" icon="Network" onPress={() => openOutsideFullscreen(() => onOpenAgent(projects[selectedMember.workspaceId]!))} />
                ) : null}
                {!collection ? (
                  <Button ui={ui} size="sm" title="查看工单" onPress={() => openOutsideFullscreen(onOpenTaskboard)} />
                ) : projects[selectedMember.workspaceId] && onInspectProject ? (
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

      <View style={[ui.card, { padding: 14, gap: 10 }]}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Glyph name="Activity" size={15} color={c.accent} />
            <Text style={ui.bodyStrong}>运行事件</Text>
            <Pill ui={ui} tone="neutral" label={`${matchingEvents.length} 条`} />
            <EventCadenceSparkline events={shownEvents} color={c.accent} />
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {(["all", "control", "data", "event", "dependency", "metric", "error"] as const).map((kind) => (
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
            message={orderedEvents.length ? "当前筛选条件下没有事件。" : "派发任务或发帖后，协作记录会显示在这里。"}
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
                    <Text style={ui.hint}>{new Date(evt.timestamp).toLocaleTimeString()}</Text>
                    {!stacked ? <Text style={ui.hint}>#{evt.sequence}</Text> : null}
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
          <Text style={ui.hint}>团队长期共用的接口、字段等约定。新会话会读取已保存的契约，也可以广播给未结束的工单。</Text>
          <SharedContractsList key={set.id} ui={ui} contracts={set.contracts} />
        </Modal.Content>
      </Modal>

      <Modal open={blackboardOpen} onOpenChange={setBlackboardOpen} title={`团队黑板 · ${session?.name || set.name}`}>
        <Modal.Content>
          <View style={{ gap: 10 }}>
            <Text style={ui.hint}>本会话的跨项目讨论，按发帖顺序保留进展、问题和决定。需要长期复用的约定可以保存到共享契约。</Text>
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
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
                  {[{ workspaceId: collection ? "team-coordinator" : "coordinator", alias: "主协调器" }, ...set.members.filter(m => projects[m.workspaceId])].map(m =>
                    <Button key={m.workspaceId} ui={ui} size="sm" title={"@" + m.alias}
                      variant={mentions.includes(m.workspaceId) ? "primary" : "ghost"}
                      onPress={() => setMentions(prev => prev.includes(m.workspaceId) ? prev.filter(id => id !== m.workspaceId) : [...prev, m.workspaceId])} />)}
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
                    await onPostBlackboard({ type: bbType, title: bbTitle.trim() || undefined, body, mentions });
                    setMentions([]);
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
