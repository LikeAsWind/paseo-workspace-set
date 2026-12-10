import { z } from "zod";
export const GithubSettingsSchema = z.object({
  enabled: z.boolean().default(false), repository: z.string().trim().regex(/^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)?$/).default(""),
  cli: z.string().trim().min(1).default("gh"), allowed: z.array(z.string().trim().regex(/^[A-Za-z0-9-]+$/)).default([]),
  pollSeconds: z.number().int().min(60).max(3600).default(60),
  observeIssues: z.boolean().default(false), observePulls: z.boolean().default(false), observeComments: z.boolean().default(false), observeCi: z.boolean().default(false),
  login: z.string().default(""), noreply: z.string().default(""),
});
export type GithubSettings = z.infer<typeof GithubSettingsSchema>;
export const GithubInputSchema = GithubSettingsSchema.omit({ login: true, noreply: true });
