import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { join } from "node:path";
import { DATA_DIR, closeConfiguration, getSetById, readPluginState } from "../store";
import { key } from "../superagent/core/index.ts";
import { PaseoRuntime } from "./runtime";
const runtimes = new Map<string, PaseoRuntime>();
export async function runtimeFor(paseo: PluginHandlerContext["paseo"], setId: string): Promise<PaseoRuntime> {
  const set = await getSetById(setId);
  if (!set) throw new Error("工作区集合不存在");
  let runtime = runtimes.get(setId);
  if (!runtime) {
    runtime = new PaseoRuntime({ set, paseo, directory: join(DATA_DIR, "sets", key(setId)) });
    runtimes.set(setId, runtime);
  } else runtime.update(set);
  return runtime;
}
export async function currentState(paseo: PluginHandlerContext["paseo"]) {
  const state = await readPluginState();
  for (let index = 0; index < state.sets.length; index++) {
    const set = state.sets[index];
    state.sets[index] = (await runtimeFor(paseo, set.id)).project(set);
  }
  return state;
}
export async function closeRuntimes(): Promise<void> {
  await Promise.all([...runtimes.values()].map(runtime => runtime.close()));
  runtimes.clear(); closeConfiguration();
}
