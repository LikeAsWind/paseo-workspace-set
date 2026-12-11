import { expect, it, vi } from "vitest";
import { createPaseoClient } from "@getpaseo/client";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Creates only its own idle test workspace/session, and never targets installed collections.
it.skipIf(process.env.PASEO_COLLECTION_DELETE_SMOKE !== "1")("deletes a test collection through native reload/metadata/archive APIs", async () => {
  vi.resetModules();
  const originalHome = process.env.PASEO_HOME, directory = mkdtempSync(join(tmpdir(), "paseo-delete-smoke-"));
  process.env.PASEO_HOME = directory;
  const { default: contribute } = await import("../index.server");
  const client = createPaseoClient({ url: process.env.PASEO_SMOKE_URL || "ws://127.0.0.1:6767/ws", connectTimeoutMs: 10000, reconnect: { enabled: false } });
  const handlers = new Map<string, any>();
  const close = contribute({ addHook: () => () => {}, handle: (contract: any, handler: any) => handlers.set(contract.name, handler) } as any) as () => Promise<void>;
  const call = (name: string, input: any) => handlers.get("workspace_set." + name)(input, { paseo: client });
  let owned: { agentId: string; workspaceId: string } | undefined;
  try {
    await client.connect();
    const set = await call("set.save", { name: "集合删除验证", backgroundWorkers: true, members: [{ workspaceId: "test-business", alias: "test", cwd: directory, role: "shared" }] });
    const session = await call("session.create", { setId: set.id, name: "空闲测试会话" });
    owned = { agentId: session.orchestratorAgentId, workspaceId: session.coordinationWorkspaceId };
    expect(session.warning).toBeUndefined();
    expect(await client.workspaces.ref(owned.workspaceId).refresh()).toBeTruthy();
    expect(await call("set.delete.info", { setId: set.id })).toMatchObject({ sessions: 1, openTickets: 0, canArchiveCoordinator: true });
    const result = await call("set.delete", { setId: set.id, archiveCoordinator: true });
    expect(result).toEqual({ activeSetId: null, sets: [] });
    const agent = await client.agents.ref(owned.agentId).refresh();
    expect(agent).toBeTruthy();
    expect(agent?.agent.metadata?.["workspace-set.setId"] ?? null).toBeNull();
    const workspace = await client.workspaces.ref(owned.workspaceId).refresh();
    // Workspace refresh enumerates visible/background entries; archived ones are omitted.
    expect(workspace).toBeNull();
  } finally {
    try {
      await close();
      if (owned) { await client.agents.ref(owned.agentId).archive(); await client.workspaces.archive(owned.workspaceId); }
    } finally {
      await client.close(); rmSync(directory, { recursive: true, force: true });
      if (originalHome === undefined) delete process.env.PASEO_HOME; else process.env.PASEO_HOME = originalHome;
    }
  }
}, 90000);
