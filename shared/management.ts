import { z } from "zod";

export const ManagementRuleSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/), name: z.string().trim().min(1).max(100),
  enabled: z.boolean(), instruction: z.string().trim().min(1).max(2000),
}).strict();
export const SettingsSaveSchema = z.object({
  setId: z.string(), sessionId: z.string().optional(), projectId: z.string().optional(), revision: z.number().int().nonnegative(),
  evalMode: z.enum(["off", "observe", "auto"]), evalTimeoutSeconds: z.number().int().min(30).max(600),
  maxWorkers: z.number().int().min(1).max(16),
  rules: z.array(ManagementRuleSchema).refine(rules => new Set(rules.map(rule => rule.id)).size === rules.length, "规则 ID 不能重复"),
});
export type SettingsSave = z.infer<typeof SettingsSaveSchema>;
export const HistoryEntrySchema = z.object({
  revision: z.number(), savedAt: z.string(), source: z.string(), policyChanged: z.boolean(),
  changes: z.array(z.object({ field: z.string(), from: z.unknown().optional(), to: z.unknown().optional() })),
});
export type HistoryEntry = z.infer<typeof HistoryEntrySchema>;
export const TeamSectionsSchema = z.object({
  "team/communication": z.string().trim().min(1).max(20000),
  "team/scope": z.string().trim().min(1).max(20000),
  "team/delivery": z.string().trim().min(1).max(20000),
}).strict();
export type TeamSections = z.infer<typeof TeamSectionsSchema>;
export const PromptStateSchema = z.object({ revision: z.number().int(), sections: TeamSectionsSchema, defaults: TeamSectionsSchema });
export const PromptPreviewSchema = z.object({ orchestrator: z.string(), worker: z.string() });
export const RepositoryLabelSchema = z.object({ name: z.string(), color: z.string(), description: z.string().nullable().optional() });
