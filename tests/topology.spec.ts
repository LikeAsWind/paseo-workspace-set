import { expect, it } from "vitest";
import { cadence, eventRoute, fitNodes, flightPose, traceEvents } from "../client/topology";
import type { RuntimeEventEnvelope } from "../shared/events";

const ids = new Set(["api", "web"]);
const event = (patch: Partial<RuntimeEventEnvelope> = {}): RuntimeEventEnvelope => ({
  eventId: "e1", eventType: "assignment.started", setId: "s", sessionId: "session", source: "hub",
  timestamp: "2026-01-01T00:00:00Z", traceId: "session", sequence: 1, spanId: "span",
  schemaVersion: 1, status: "ok", flowKind: "control", summary: "", payload: {}, ...patch,
});

it("never emits project traffic for a team-only update or an out-of-scope project", () => {
  expect(eventRoute(event({ eventType: "blackboard.posted", target: "blackboard" }), ids)).toBeNull();
  expect(eventRoute(event({ projectId: "other", target: "api" }), ids)).toBeNull();
  expect(eventRoute(event({ eventType: "agent.permission.requested", source: "api" }), ids))
    .toMatchObject({ memberId: "api", anchorKey: "attentions", reverse: false });
  expect(eventRoute(event({ eventType: "blackboard.read", source: "blackboard", target: "web" }), ids))
    .toMatchObject({ memberId: "web", anchorKey: "blackboard", reverse: true });
  expect(eventRoute(event({ eventType: "agent.report", source: "web" }), ids)).toMatchObject({ memberId: "web", reverse: true });
});

it("flies along the wire tangent and turns around for a report without flipping upside down", () => {
  const curve = [{ x: 0, y: 0 }, { x: 36, y: 0 }, { x: 4, y: 90 }, { x: 40, y: 90 }] as const;
  const outbound = flightPose(...curve, 0.5, false);
  const returning = flightPose(...curve, 0.5, true);
  expect(outbound).toMatchObject({ x: 20, y: 45, facing: 1, scale: 1 });
  expect(returning).toMatchObject({ x: 20, y: 45, facing: -1, scale: 1 });
  expect(outbound.pitch).toBeGreaterThan(0);
  expect(outbound.pitch).toBeLessThan(Math.PI / 2);
  expect(returning.pitch).toBeCloseTo(-outbound.pitch);
  expect(flightPose(...curve, 0, false)).toMatchObject({ ...curve[0], scale: 0 });
  expect(flightPose(...curve, 1, false)).toMatchObject({ ...curve[3], scale: 0 });
  expect(flightPose(...curve, 0, true)).toMatchObject({ ...curve[3], scale: 0 });
  expect(flightPose(...curve, 1, true)).toMatchObject({ ...curve[0], scale: 0 });
});

it("traces a single ticket or explicit trace without conflating unrelated events in one session", () => {
  const first = event({ ticketId: "t1", traceId: "t1" });
  const other = event({ eventId: "e2", ticketId: "t2", traceId: "t2" });
  const last = event({ eventId: "e3", ticketId: "t1", traceId: "t1" });
  expect(traceEvents([first, other, last], last)).toEqual([first, last]);
  const sessionEvent = event({ eventId: "s2" });
  expect(traceEvents([event(), sessionEvent], sessionEvent)).toEqual([sessionEvent]);
});

it("counts events by elapsed time, independent of sequence gaps", () => {
  expect(cadence([event(), event({ sequence: 1000 }), event({ timestamp: "2026-01-01T00:00:03Z" })], 4)).toEqual([2, 0, 0, 1]);
});

it("fits real dragged bounds and keeps all four edges inside the viewport", () => {
  const nodes = [{ x: -180, y: -32, width: 90, height: 40 }, { x: 900, y: 1100, width: 100, height: 60 }];
  const size = { width: 800, height: 400 };
  const { pan, zoom } = fitNodes(size, nodes);
  expect(zoom).toBeGreaterThan(0);
  for (const r of nodes) {
    expect(pan.x + zoom * r.x).toBeGreaterThanOrEqual(0);
    expect(pan.y + zoom * r.y).toBeGreaterThanOrEqual(0);
    expect(pan.x + zoom * (r.x + r.width)).toBeLessThanOrEqual(size.width);
    expect(pan.y + zoom * (r.y + r.height)).toBeLessThanOrEqual(size.height);
  }
});
