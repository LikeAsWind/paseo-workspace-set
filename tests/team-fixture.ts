import { afterEach, beforeAll, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Compile the server graph before timing individual assertions; importing registers no resources.
beforeAll(async () => {
  await import("../index.server");
}, 60000);
const originalHome = process.env.PASEO_HOME;
export let directory: string;
let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
  if (directory) rmSync(directory, { recursive: true, force: true });
  if (originalHome === undefined) delete process.env.PASEO_HOME;
  else process.env.PASEO_HOME = originalHome;
});

export async function boot() {
  vi.resetModules();
  directory = mkdtempSync(join(tmpdir(), "paseo-set-create-"));
  process.env.PASEO_HOME = directory;
  const { default: contribute } = await import("../index.server");
  const { readPluginState } = await import("../server/store");
  const handlers = new Map<string, any>(),
    hooks = new Map<string, any>();
  close = contribute({
    addHook: (name: string, hook: any) => {
      hooks.set(name, hook);
      return () => {};
    },
    handle: (contract: any, handler: any) => handlers.set(contract.name, handler),
  } as any) as () => Promise<void>;
  const agent = {
    send: vi.fn(async (_text?: string) => {}),
    refresh: vi.fn(async () => ({ agent: { id: "router", workspaceId: "root", provider: "codex" } })),
    setMetadata: vi.fn(async () => {}),
    reload: vi.fn(async () => {}),
  };
  const autoAgent = {
    send: vi.fn(async () => {}),
    refresh: vi.fn(async () => ({ agent: { provider: "codex", model: "default-model" } })),
    reload: vi.fn(async () => {}),
    archive: vi.fn(async () => {}),
  };
  const workspace = { id: "coord-workspace", setMetadata: vi.fn(async () => {}) };
  const providers = {
    waitForReady: vi.fn(async () => ({
      entries: [{ provider: "codex", status: "ready", models: [{ id: "other" }, { id: "default-model", isDefault: true }] }],
    })),
  };
  const reused = {
    id: workspace.id,
    directory,
    refresh: vi.fn(async () => ({ metadata: workspace.setMetadata.mock.calls.at(-1)?.[0] })),
    agents: { create: vi.fn(async () => ({})) },
  };
  const workspaces = { ref: () => reused, create: vi.fn(async () => workspace), archive: vi.fn(async () => ({})) };
  const paseo = { agents: { ref: (id: string) => (id === "router" ? agent : autoAgent) }, workspaces, providers } as any;
  const save = (input: any) => handlers.get("workspace_set.set.save")(input, { paseo });
  const input = {
    name: "Test",
    orchestratorWorkspaceId: "root",
    backgroundWorkers: true,
    members: [{ workspaceId: "web", alias: "web", cwd: directory, role: "worker" }],
  };
  const create = (setId: string, name = "Session") => handlers.get("workspace_set.session.create")({ setId, name }, { paseo });
  return {
    create,
    reused,
    handlers,
    hooks,
    paseo,
    save,
    agent,
    autoAgent,
    workspace,
    providers,
    workspaces,
    input,
    readPluginState,
  };
}
