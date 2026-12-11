import { createElement, useEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";

export type WebGLParticleMode = "assemble" | "comet" | "burst";

export interface RealWebGLSignal {
  memberId: string;
  color: string;
  reverse?: boolean;
  burst?: boolean;
}

interface ManagedContextEntry {
  id: string;
  routeKey: string;
  canvas: unknown;
  gl: WebGLRenderingContextLike | null;
  lastUsedAt: number;
  dispose: () => void;
}

interface WebGLRenderingContextLike {
  viewport(x: number, y: number, w: number, h: number): void;
  clearColor(r: number, g: number, b: number, a: number): void;
  clear(mask: number): void;
  enable(cap: number): void;
  blendFunc(sfactor: number, dfactor: number): void;
  createShader(type: number): unknown;
  shaderSource(shader: unknown, source: string): void;
  compileShader(shader: unknown): void;
  getShaderParameter(shader: unknown, pname: number): unknown;
  createProgram(): unknown;
  attachShader(program: unknown, shader: unknown): void;
  linkProgram(program: unknown): void;
  getProgramParameter(program: unknown, pname: number): unknown;
  useProgram(program: unknown): void;
  createBuffer(): unknown;
  bindBuffer(target: number, buffer: unknown): void;
  bufferData(target: number, data: Float32Array, usage: number): void;
  getAttribLocation(program: unknown, name: string): number;
  enableVertexAttribArray(index: number): void;
  vertexAttribPointer(index: number, size: number, type: number, normalized: boolean, stride: number, offset: number): void;
  getUniformLocation(program: unknown, name: string): unknown;
  uniform4f(loc: unknown, x: number, y: number, z: number, w: number): void;
  drawArrays(mode: number, first: number, count: number): void;
  deleteBuffer(buffer: unknown): void;
  deleteProgram(program: unknown): void;
  deleteShader(shader: unknown): void;
  getExtension(name: string): { loseContext?: () => void } | null;
  COLOR_BUFFER_BIT: number;
  BLEND: number;
  SRC_ALPHA: number;
  ONE: number;
  VERTEX_SHADER: number;
  FRAGMENT_SHADER: number;
  ARRAY_BUFFER: number;
  DYNAMIC_DRAW: number;
  FLOAT: number;
  POINTS: number;
}

const MAX_WEBGL_CONTEXTS = 16;
const MAX_SIMULTANEOUS_ACTIVE = 4;

/**
 * Manages WebGL contexts with 3-tier lifecycle:
 * 1. Lazy activation (only when element enters viewport)
 * 2. Route-level disposal (disposeByRoute on tab/screen leave)
 * 3. LRU eviction (cap at 16 contexts) + Canvas2D degradation when crowded
 */
class WebGLContextPool {
  private entries = new Map<string, ManagedContextEntry>();

  shouldDegradeTo2D(): boolean {
    return this.entries.size >= MAX_SIMULTANEOUS_ACTIVE;
  }

  register(entry: ManagedContextEntry): void {
    if (this.entries.has(entry.id)) {
      this.touch(entry.id);
      return;
    }
    while (this.entries.size >= MAX_WEBGL_CONTEXTS) {
      let oldestKey: string | null = null;
      let oldestTime = Infinity;
      for (const [k, v] of this.entries) {
        if (v.lastUsedAt < oldestTime) {
          oldestTime = v.lastUsedAt;
          oldestKey = k;
        }
      }
      if (!oldestKey) break;
      this.dispose(oldestKey);
    }
    this.entries.set(entry.id, entry);
  }

  touch(id: string): void {
    const existing = this.entries.get(id);
    if (existing) existing.lastUsedAt = Date.now();
  }

  dispose(id: string, loseContext = true): void {
    const existing = this.entries.get(id);
    if (!existing) return;
    try {
      existing.dispose();
      if (loseContext) existing.gl?.getExtension("WEBGL_lose_context")?.loseContext?.();
    } catch { /* ignore context loss errors */ }
    this.entries.delete(id);
  }

  disposeByRoute(routeKey: string): void {
    for (const [id, entry] of [...this.entries.entries()]) {
      if (entry.routeKey === routeKey) this.dispose(id);
    }
  }
}

export const webglPool = new WebGLContextPool();

function hexToRgba(hex: string): [number, number, number, number] {
  const clean = hex.replace("#", "");
  if (clean.length === 3) {
    const r = parseInt(clean[0]! + clean[0]!, 16) / 255;
    const g = parseInt(clean[1]! + clean[1]!, 16) / 255;
    const b = parseInt(clean[2]! + clean[2]!, 16) / 255;
    return [r || 0.35, g || 0.55, b || 0.95, 1];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    return [Number.isFinite(r) ? r : 0.35, Number.isFinite(g) ? g : 0.55, Number.isFinite(b) ? b : 0.95, 1];
  }
  return [0.35, 0.55, 0.95, 1];
}

const VERT_SRC = `
  attribute vec2 a_pos;
  attribute float a_size;
  attribute float a_alpha;
  varying float v_alpha;
  void main() {
    gl_Position = vec4(a_pos, 0.0, 1.0);
    gl_PointSize = a_size;
    v_alpha = a_alpha;
  }
`;

const FRAG_SRC = `
  precision mediump float;
  uniform vec4 u_color;
  varying float v_alpha;
  void main() {
    vec2 d = gl_PointCoord - vec2(0.5);
    float dist = dot(d, d);
    if (dist > 0.25) discard;
    float glow = exp(-dist * 10.0);
    gl_FragColor = vec4(u_color.rgb, u_color.a * glow * v_alpha);
  }
`;

interface RealGLParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
}

/**
 * Real-Event-Only WebGL Particle Stage:
 * - Zero fake idle/ambient particles when no events are arriving.
 * - Spawns GPU point-sprite bursts/comets strictly when real RuntimeEventEnvelope signals arrive.
 * - Automatically sleeps when active particles finish, and falls back to Canvas 2D when crowded.
 */
export function WebGLTopologyStage({
  id,
  routeKey,
  width,
  height,
  accentColor,
  signals,
  enabled,
}: {
  id: string;
  routeKey: string;
  width: number;
  height: number;
  accentColor: string;
  signals: RealWebGLSignal[];
  enabled: boolean;
}) {
  const hostRef = useRef<unknown>(null);
  const canvasRef = useRef<{
    width: number;
    height: number;
    getContext: (t: string, opts?: object) => unknown;
  } | null>(null);
  const [inViewport, setInViewport] = useState(true);
  const particlesRef = useRef<RealGLParticle[]>([]);
  const colorRef = useRef(accentColor);
  const wakeRef = useRef<(() => void) | null>(null);
  colorRef.current = accentColor;

  useEffect(() => {
    if (Platform.OS !== "web" || !enabled) return;
    const IO = (globalThis as { IntersectionObserver?: new (cb: (entries: Array<{ isIntersecting: boolean }>) => void) => { observe: (el: unknown) => void; disconnect: () => void } }).IntersectionObserver;
    if (!IO || !hostRef.current) return;
    const obs = new IO((entries) => {
      if (entries[0]) setInViewport(entries[0].isIntersecting);
    });
    obs.observe(hostRef.current);
    return () => obs.disconnect();
  }, [enabled]);

  useEffect(() => {
    return () => {
      webglPool.disposeByRoute(routeKey);
    };
  }, [routeKey]);

  // Spawn real WebGL particles ONLY when real event signals arrive.
  useEffect(() => {
    if (!enabled || signals.length === 0) return;
    for (const sig of signals) {
      colorRef.current = sig.color || accentColor;
      const count = sig.burst ? 14 : 6;
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2;
        if (sig.burst) {
          particlesRef.current.push({
            x: sig.reverse ? 0.55 : -0.45,
            y: 0,
            vx: Math.cos(angle) * 0.018,
            vy: Math.sin(angle) * 0.018,
            size: 4.5,
            life: 0,
            maxLife: 34,
          });
        } else {
          particlesRef.current.push({
            x: sig.reverse ? 0.85 : -0.85,
            y: ((i - count / 2) / count) * 0.45,
            vx: sig.reverse ? -0.032 : 0.032,
            vy: ((i % 3) - 1) * 0.004,
            size: 4.2,
            life: 0,
            maxLife: 48,
          });
        }
      }
    }
    if (particlesRef.current.length > 96) {
      particlesRef.current = particlesRef.current.slice(-96);
    }
    wakeRef.current?.();
  }, [signals, enabled, accentColor]);

  useEffect(() => {
    if (Platform.OS !== "web" || !enabled || !inViewport || width <= 0 || height <= 0) {
      webglPool.dispose(id);
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;

    const g = globalThis as unknown as {
      requestAnimationFrame?: (cb: () => void) => number;
      cancelAnimationFrame?: (id: number) => void;
      devicePixelRatio?: number;
    };
    if (!g.requestAnimationFrame || !g.cancelAnimationFrame) return;

    const dpr = Math.min(g.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);

    const degrade2d = webglPool.shouldDegradeTo2D();
    const gl = !degrade2d
      ? ((canvas.getContext("webgl", { alpha: true, antialias: true }) ||
          canvas.getContext("experimental-webgl", { alpha: true })) as WebGLRenderingContextLike | null)
      : null;

    let rafId = 0;
    let running = false;
    let disposed = false;

    if (gl) {
      const vs = gl.createShader(gl.VERTEX_SHADER);
      const fs = gl.createShader(gl.FRAGMENT_SHADER);
      gl.shaderSource(vs, VERT_SRC);
      gl.shaderSource(fs, FRAG_SRC);
      gl.compileShader(vs);
      gl.compileShader(fs);
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      const buf = gl.createBuffer();

      webglPool.register({
        id,
        routeKey,
        canvas,
        gl,
        lastUsedAt: Date.now(),
        dispose: () => {
          disposed = true;
          gl.deleteBuffer(buf);
          gl.deleteProgram(prog);
          gl.deleteShader(vs);
          gl.deleteShader(fs);
        },
      });

      const renderGL = () => {
        if (disposed) return;
        webglPool.touch(id);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);

        const active = particlesRef.current;
        if (active.length === 0) {
          running = false;
          return;
        }

        const next: RealGLParticle[] = [];
        const data = new Float32Array(active.length * 4);
        let written = 0;
        for (const p of active) {
          p.life += 1;
          if (p.life >= p.maxLife) continue;
          p.x += p.vx;
          p.y += p.vy;
          const alpha = (1 - p.life / p.maxLife) * 0.85;
          const idx = written * 4;
          data[idx] = p.x;
          data[idx + 1] = p.y;
          data[idx + 2] = p.size * dpr;
          data[idx + 3] = alpha;
          written += 1;
          next.push(p);
        }
        particlesRef.current = next;

        if (written > 0) {
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
          gl.useProgram(prog);
          const [r, gr, b, a] = hexToRgba(colorRef.current);
          gl.uniform4f(gl.getUniformLocation(prog, "u_color"), r, gr, b, a);
          gl.bindBuffer(gl.ARRAY_BUFFER, buf);
          gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, written * 4), gl.DYNAMIC_DRAW);
          const aPos = gl.getAttribLocation(prog, "a_pos");
          const aSize = gl.getAttribLocation(prog, "a_size");
          const aAlpha = gl.getAttribLocation(prog, "a_alpha");
          if (aPos >= 0) {
            gl.enableVertexAttribArray(aPos);
            gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
          }
          if (aSize >= 0) {
            gl.enableVertexAttribArray(aSize);
            gl.vertexAttribPointer(aSize, 1, gl.FLOAT, false, 16, 8);
          }
          if (aAlpha >= 0) {
            gl.enableVertexAttribArray(aAlpha);
            gl.vertexAttribPointer(aAlpha, 1, gl.FLOAT, false, 16, 12);
          }
          gl.drawArrays(gl.POINTS, 0, written);
          rafId = g.requestAnimationFrame!(renderGL);
        } else {
          running = false;
        }
      };

      wakeRef.current = () => {
        if (!running && !disposed) {
          running = true;
          rafId = g.requestAnimationFrame!(renderGL);
        }
      };
      if (particlesRef.current.length > 0) wakeRef.current();

      return () => {
        wakeRef.current = null;
        g.cancelAnimationFrame?.(rafId);
        // Layout changes reuse this canvas, so only release its drawing resources.
        webglPool.dispose(id, false);
      };
    }

    // Canvas 2D fallback (also strictly real-event-driven, zero idle particles)
    const ctx2d = canvas.getContext("2d") as {
      clearRect: (x: number, y: number, w: number, h: number) => void;
      beginPath: () => void;
      arc: (x: number, y: number, r: number, s: number, e: number) => void;
      fill: () => void;
      fillStyle: string;
      globalAlpha: number;
    } | null;
    if (!ctx2d) return;

    const render2D = () => {
      if (disposed) return;
      ctx2d.clearRect(0, 0, canvas.width, canvas.height);
      const next: RealGLParticle[] = [];
      ctx2d.fillStyle = colorRef.current;
      for (const p of particlesRef.current) {
        p.life += 1;
        if (p.life >= p.maxLife) continue;
        p.x += p.vx;
        p.y += p.vy;
        const px = ((p.x + 1) * 0.5) * canvas.width;
        const py = ((1 - p.y) * 0.5) * canvas.height;
        ctx2d.globalAlpha = (1 - p.life / p.maxLife) * 0.75;
        ctx2d.beginPath();
        ctx2d.arc(px, py, Math.max(1.5, p.size * 0.5), 0, Math.PI * 2);
        ctx2d.fill();
        next.push(p);
      }
      particlesRef.current = next;
      if (next.length > 0) {
        rafId = g.requestAnimationFrame!(render2D);
      } else {
        running = false;
      }
    };

    wakeRef.current = () => {
      if (!running && !disposed) {
        running = true;
        rafId = g.requestAnimationFrame!(render2D);
      }
    };
    if (particlesRef.current.length > 0) wakeRef.current();

    return () => {
      disposed = true;
      wakeRef.current = null;
      g.cancelAnimationFrame?.(rafId);
    };
  }, [id, routeKey, width, height, enabled, inViewport]);

  if (Platform.OS !== "web" || !enabled || width <= 0 || height <= 0) return null;

  return createElement(View, {
    ref: (el: unknown) => { hostRef.current = el; },
    pointerEvents: "none",
    style: { position: "absolute", top: 0, left: 0, width, height, zIndex: 0 },
  }, createElement("canvas", {
    ref: (el: typeof canvasRef.current) => { canvasRef.current = el; },
    style: { width, height, display: "block", pointerEvents: "none" },
  }));
}
