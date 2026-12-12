import { useRpc } from "@getpaseo/plugin/client";
import type { PluginRpcContract } from "@getpaseo/plugin";
import { createContext, useCallback, useContext } from "react";
import type { ZodType, input as ZodInput } from "zod";

export interface SessionScope { sessionId?: string; projectId?: string }
export const SessionScopeContext = createContext<SessionScope>({});

/** Runtime reads and actions follow the selected session, independent of collection defaults. */
export function useSessionRpc<I extends ZodType, O extends ZodType>(contract: PluginRpcContract<I, O>) {
  const invoke = useRpc(contract);
  const { sessionId, projectId } = useContext(SessionScopeContext);
  return useCallback((input: ZodInput<I>) =>
    invoke({ ...input as object, sessionId, projectId: projectId ?? (input as SessionScope).projectId } as Parameters<typeof invoke>[0]),
  [invoke, sessionId, projectId]);
}
