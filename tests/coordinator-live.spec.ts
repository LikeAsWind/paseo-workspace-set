import { expect, it, vi } from "vitest";
import { createPaseoClient } from "@getpaseo/client";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

// Explicit opt-in: creates and then archives its own native workspace and idle agent; sends no prompt.
it.skipIf(process.env.PASEO_COORDINATOR_SMOKE !== "1")("registers a visible native coordinator workspace and session", async () => {
  vi.resetModules();
  const originalHome = process.env.PASEO_HOME;
  const directory = mkdtempSync(join(tmpdir(), "paseo-coordinator-smoke-"));
  process.env.PASEO_HOME = directory;
  const { createCoordinator } = await import("../server/paseo/coordinator");
  const client = createPaseoClient({ url: process.env.PASEO_SMOKE_URL || "ws://127.0.0.1:6767/ws", connectTimeoutMs: 10000, reconnect: { enabled: false } });
  let second: { workspaceId: string; agentId: string } | undefined;
  let created: { workspaceId: string; agentId: string } | undefined;
  try {
    await client.connect();
    const setId = `smoke-${randomUUID()}`;
    created = await createCoordinator(client, setId, "协调中心验证");
    second = await createCoordinator(client, setId, "协调中心验证", { workspaceId: created.workspaceId, title: "第二协调会话" });
    expect(second.workspaceId).toBe(created.workspaceId);
    expect(second.agentId).not.toBe(created.agentId);
    expect((await client.agents.ref(second.agentId).refresh())?.agent.workspaceId).toBe(created.workspaceId);
    const workspace = await client.workspaces.ref(created.workspaceId).refresh();
    const session = await client.agents.ref(created.agentId).refresh();
    expect(workspace).toMatchObject({ id: created.workspaceId, name: "协调中心验证 · 协调中心", background: false });
    expect(session?.agent).toMatchObject({ workspaceId: created.workspaceId, title: "协调中心验证 · 总协调者" });
    expect(session?.agent.background ?? false).toBe(false);
    const visible = await client.workspaces.list({ filter: { query: "协调中心验证" }, page: { limit: 100 } });
    expect(visible.entries.map(workspace => workspace.id)).toContain(created.workspaceId);
  } finally {
    try {
      if (second) await client.agents.ref(second.agentId).archive();
      if (created) {
        await client.agents.ref(created.agentId).archive();
        const archived = await client.workspaces.archive(created.workspaceId);
        expect(archived.error).toBeNull();
      }
      rmSync(directory, { recursive: true, force: true });
    } finally {
      await client.close();
      if (originalHome === undefined) delete process.env.PASEO_HOME; else process.env.PASEO_HOME = originalHome;
    }
  }
}, 90000);
