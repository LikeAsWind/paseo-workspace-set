import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PluginStateSchema, type PluginState, type WorkspaceSet } from "../shared/schema";

const PASEO_HOME = process.env.PASEO_HOME || path.join(os.homedir(), ".paseo");
const DATA_DIR = path.join(PASEO_HOME, "plugin-data", "workspace-set");
const STATE_FILE = path.join(DATA_DIR, "state.json");

let writeQueue: Promise<unknown> = Promise.resolve();

export async function readPluginState(): Promise<PluginState> {
  try {
    const raw = await readFile(STATE_FILE, "utf8");
    return PluginStateSchema.parse(JSON.parse(raw));
  } catch {
    return { activeSetId: null, sets: [] };
  }
}

export async function mutatePluginState<T>(
  mutator: (state: PluginState) => Promise<T> | T
): Promise<T> {
  const task = writeQueue.then(async () => {
    const current = await readPluginState();
    const result = await mutator(current);
    await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
    const tmpFile = `${STATE_FILE}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmpFile, JSON.stringify(current, null, 2), { encoding: "utf8", mode: 0o600 });
    await rename(tmpFile, STATE_FILE);
    return result;
  });
  writeQueue = task.catch(() => undefined);
  return task;
}

export async function getSetById(setId: string): Promise<WorkspaceSet | undefined> {
  const state = await readPluginState();
  return state.sets.find((s) => s.id === setId);
}
