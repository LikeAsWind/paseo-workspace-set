import type { RuntimeEventEnvelope as Event } from "../shared/events";

export function eventRoute(event: Event, members: ReadonlySet<string>) {
  const memberId = event.projectId ?? (members.has(event.source) ? event.source : event.target);
  if (!memberId || !members.has(memberId)) return null;
  const type = event.eventType;
  const anchorKey = type === "blackboard.posted" || type === "blackboard.read" ? "blackboard"
    : type === "contracts.synced" ? "contracts"
    : type === "agent.permission.requested" || type === "brief.submitted" ? "attentions"
    : type.startsWith("ticket.") ? "taskboard" : undefined;
  const reverse = anchorKey ? type === "blackboard.read" || type === "contracts.synced" : event.source === memberId;
  return { memberId, kind: event.flowKind, reverse, anchorKey } as const;
}

export type EventRoute = NonNullable<ReturnType<typeof eventRoute>>;

// The event bus falls back to the session or team ID when there is no actual trace.
export function traceEvents(events: Event[], focus: Event) {
  const explicit = focus.traceId !== focus.sessionId && focus.traceId !== focus.setId;
  return events.filter(event => event.eventId === focus.eventId ||
    (focus.ticketId && event.ticketId === focus.ticketId) ||
    (explicit && event.traceId === focus.traceId));
}

export function cadence(events: Event[], buckets: number): number[] {
  const times = events.map(event => Date.parse(event.timestamp)).filter(Number.isFinite);
  const start = Math.min(...times);
  const step = Math.max(1, (Math.max(...times) - start) / buckets);
  const result = Array<number>(buckets).fill(0);
  for (const time of times) result[Math.min(buckets - 1, Math.floor((time - start) / step))]++;
  return result;
}

type Size = { width: number; height: number };
export function fitNodes(size: Size, nodes: (Size & { x: number; y: number })[]) {
  if (!nodes.length || !size.width || !size.height) return { zoom: 1, pan: { x: 0, y: 0 } };
  const left = Math.min(...nodes.map(node => node.x)) - 8;
  const top = Math.min(...nodes.map(node => node.y)) - 30;
  const width = Math.max(...nodes.map(node => node.x + node.width)) + 8 - left;
  const height = Math.max(...nodes.map(node => node.y + node.height)) + 8 - top;
  const zoom = Math.min(1, size.width / width, size.height / height);
  return { zoom, pan: {
    x: (size.width - width * zoom) / 2 - left * zoom,
    y: (size.height - height * zoom) / 2 - top * zoom,
  } };
}
