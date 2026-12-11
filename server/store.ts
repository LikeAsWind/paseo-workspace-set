/** Paseo collection configuration stored using the upstream transactional SQLite Store. */
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PluginStateSchema, type PluginState, type WorkspaceSet } from "../shared/schema";
import { Store } from "./superagent/app/store.ts";
export const DATA_DIR = path.join(process.env.PASEO_HOME || path.join(os.homedir(), ".paseo"), "plugin-data", "workspace-set");
let store: Store | undefined;
export function configurationStore(): Store {
  if (store) return store;
  store = new Store(path.join(DATA_DIR, "configuration.sqlite"));
  if (!store.get("paseo:collections")) {
    let state: PluginState = { activeSetId: null, sets: [] };
    try {
      state = PluginStateSchema.parse(JSON.parse(readFileSync(path.join(DATA_DIR, "state.json"), "utf8")));
      for (const set of state.sets) {
        for (const member of set.members) {
          member.workerAgentId = null; member.status = "idle"; member.flowDirection = "idle";
          member.lastReport = "已迁移配置，等待官方 Engine 派发任务";
        }
        set.attentions = []; // Legacy requests belong to workers outside the new Ticket engine.
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") { store.close(); store = undefined; throw error; }
    }
    store.set("paseo:collections", state);
  }
  return store;
}
export async function readPluginState(): Promise<PluginState> {
  return PluginStateSchema.parse(configurationStore().get("paseo:collections"));
}
export async function mutatePluginState<T>(mutator: (state: PluginState) => T): Promise<T> {
  const db = configurationStore();
  return db.atomic(() => {
    const state = PluginStateSchema.parse(db.get("paseo:collections"));
    const result = mutator(state);
    db.set("paseo:collections", PluginStateSchema.parse(state));
    return result;
  });
}
export async function getSetById(setId: string): Promise<WorkspaceSet | undefined> {
  return (await readPluginState()).sets.find(set => set.id === setId && !set.deletion);
}
export function closeConfiguration(): void { store?.close(); store = undefined; }
