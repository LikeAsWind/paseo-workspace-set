import type { CoordinationSession, WorkspaceSet } from "./schema";

/** Old collections retain their exact coordinator identity and original runtime directory. */
export function sessionsOf(set: WorkspaceSet): CoordinationSession[] {
  if (set.sessions) return set.sessions;
  return set.orchestratorAgentId ? [{ id: set.orchestratorAgentId, agentId: set.orchestratorAgentId, workspaceId: set.orchestratorWorkspaceId, name: "原有协调会话", createdAt: "", mode: "legacy", workspaceIds: set.members.map(member => member.workspaceId), projects: {} }] : [];
}
export function selectedSession(set: WorkspaceSet, id?: string): CoordinationSession | undefined {
  const sessions = sessionsOf(set), selected = id || set.defaultSessionId || set.orchestratorAgentId;
  return sessions.find(session => session.id === selected) ?? (!id ? sessions[0] : undefined);
}
export function sessionView(set: WorkspaceSet, id?: string, projectId?: string): WorkspaceSet {
  const session = selectedSession(set, id);
  if (id && !session) throw new Error("协调会话不属于当前集合");
  if (!session) return { ...set, sessions: [], defaultSessionId: set.defaultSessionId ?? set.orchestratorAgentId };
  if (projectId && (!session.workspaceIds.includes(projectId) || !session.projects[projectId])) throw new Error("项目协调器不属于当前会话");
  return { ...set, sessions: sessionsOf(set), selectedSessionId: session.id, defaultSessionId: set.defaultSessionId ?? set.orchestratorAgentId,
    orchestratorWorkspaceId: session.workspaceId || set.coordinationWorkspaceId || set.orchestratorWorkspaceId,
    orchestratorAgentId: projectId ? session.projects[projectId] : session.agentId || session.id, projectWorkspaceId: projectId,
    collectionMembers: set.members,
    members: session.workspaceIds.flatMap(workspaceId => {
      if (projectId && workspaceId !== projectId) return [];
      const archived = session.archivedMembers?.find(member => member.workspaceId === workspaceId);
      const member = archived ?? set.members.find(member => member.workspaceId === workspaceId);
      if (!member) return [];
      return archived || session.disabledWorkspaceIds?.includes(workspaceId)
        ? [{ ...member, archived: !!archived, routingPaused: true, wireEnabled: false }]
        : [member];
    }) };
}
