import { z } from "zod";
import type { Store } from "../superagent/app/store.ts";
import { SettingsSchema, policyVersion, type Settings, type SettingsOrigin, type SettingsSave } from "../superagent/policy.ts";
import { PROMPTS } from "./prompts";
import { TeamSectionsSchema, RepositoryLabelSchema, type HistoryEntry, type TeamSections } from "../../shared/management";

export function settingsRevision(store: Store): number { return store.settingsHistory(1)[0]?.revision ?? 0; }
export function recordSettings(store: Store, value: Settings, source: SettingsOrigin | "internal", block?: SettingsSave, notified: string[] = []): boolean {
  const parsed = SettingsSchema.parse(value), before = store.settings();
  if (JSON.stringify(parsed) === JSON.stringify(before)) return false;
  store.saveSettings(parsed, { source, block, policyVersion: policyVersion(parsed),
    policyChanged: policyVersion(before) !== policyVersion(parsed), notified });
  return true;
}
export function settingsHistory(store: Store): HistoryEntry[] {
  const versions = store.settingsHistory(51);
  return versions.slice(0, 50).map((version, index) => {
    const before = versions[index + 1]?.settings ?? SettingsSchema.parse({});
    const fields = (settings: Settings) => ({ paused: settings.paused, mode: settings.eval.mode, timeout: settings.eval.timeoutSeconds,
      maxWorkers: settings.executor.maxWorkers, rules: settings.policy.rules, sources: settings.policy.sources });
    const a = fields(before), b = fields(version.settings);
    return { revision: version.revision, savedAt: version.savedAt, source: version.source, policyChanged: version.policyChanged,
      changes: Object.keys(b).flatMap(field => {
        const key = field as keyof typeof b;
        return JSON.stringify(a[key]) === JSON.stringify(b[key]) ? [] : [{ field, from: a[key], to: b[key] }];
      }) };
  });
}
const promptKey = "paseo:team-prompts";
export const defaultTeamSections = (): TeamSections => TeamSectionsSchema.parse(Object.fromEntries(Object.keys(TeamSectionsSchema.shape).map(key => [key, PROMPTS[key as keyof typeof PROMPTS]])));
export function teamPrompts(store: Store) {
  const saved = store.get<{ revision: number; sections: TeamSections }>(promptKey);
  return { revision: saved?.revision ?? 0, sections: saved?.sections ?? defaultTeamSections(), defaults: defaultTeamSections() };
}
export function saveTeamPrompts(store: Store, revision: number, sections: TeamSections) {
  sections = TeamSectionsSchema.parse(sections);
  return store.atomic(() => {
    const before = teamPrompts(store);
    if (before.revision !== revision) throw new Error("提示词已变更，请重新加载后保存");
    if (JSON.stringify(before.sections) !== JSON.stringify(sections)) store.set(promptKey, { revision: revision + 1, sections });
    return teamPrompts(store);
  });
}
export const RepositoryLabelsSchema = z.array(RepositoryLabelSchema);
