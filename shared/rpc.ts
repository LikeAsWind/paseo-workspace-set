import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { PluginStateSchema, RoleEnum, WorkspaceSetSchema } from "./schema";

export const listStateRpc = defineRpc({
  name: "workspace_set.state.list",
  input: z.object({}),
  output: PluginStateSchema,
});

export const saveSetRpc = defineRpc({
  name: "workspace_set.set.save",
  input: z.object({
    id: z.string().optional(),
    name: z.string().min(1),
    orchestratorWorkspaceId: z.string().min(1),
    backgroundWorkers: z.boolean().default(true),
    members: z.array(
      z.object({
        workspaceId: z.string().min(1),
        alias: z.string().min(1),
        cwd: z.string().min(1),
        branch: z.string().optional(),
        role: RoleEnum,
        intentRule: z.string().optional(),
      })
    ).min(1),
  }),
  output: WorkspaceSetSchema,
});

export const setActiveSetRpc = defineRpc({
  name: "workspace_set.set.activate",
  input: z.object({ setId: z.string().min(1) }),
  output: PluginStateSchema,
});

export const toggleWireRpc = defineRpc({
  name: "workspace_set.wire.toggle",
  input: z.object({
    setId: z.string().min(1),
    workspaceId: z.string().min(1),
    enabled: z.boolean(),
  }),
  output: WorkspaceSetSchema,
});

export const upsertContractRpc = defineRpc({
  name: "workspace_set.contract.upsert",
  input: z.object({
    setId: z.string().min(1),
    key: z.string().min(1),
    body: z.string().min(1),
    updatedBy: z.string().default("Developer"),
  }),
  output: WorkspaceSetSchema,
});

export const resolveAttentionRpc = defineRpc({
  name: "workspace_set.attention.resolve",
  input: z.object({
    setId: z.string().min(1),
    attentionId: z.string().min(1),
    decision: z.enum(["allow", "deny"]),
    message: z.string().optional(),
  }),
  output: WorkspaceSetSchema,
});

export const bindOrchestratorRpc = defineRpc({
  name: "workspace_set.orchestrator.bind",
  input: z.object({
    setId: z.string().min(1),
    agentId: z.string().min(1),
    workspaceId: z.string().min(1),
  }),
  output: WorkspaceSetSchema,
});

export const pauseSetWorkersRpc = defineRpc({
  name: "workspace_set.workers.pause",
  input: z.object({
    setId: z.string().min(1),
  }),
  output: WorkspaceSetSchema,
});

export const syncSetContractsRpc = defineRpc({
  name: "workspace_set.contracts.sync",
  input: z.object({
    setId: z.string().min(1),
  }),
  output: z.object({
    notifiedWorkers: z.number().int(),
  }),
});
