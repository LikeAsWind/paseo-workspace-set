import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import React from "react";
import { RouterScreen } from "./client/RouterScreen";
import { SetWorkspacePanel } from "./client/SetWorkspacePanel";
import {
  bindOrchestratorRpc,
  listStateRpc,
  pauseSetWorkersRpc,
  syncSetContractsRpc,
} from "./shared/rpc";

function WorkspaceSetSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  const active =
    currentScreen?.screenId === "workspace-set-router" ||
    currentScreen?.screenId === "workspace-set-console";
  return (
    <SidebarRow
      id="workspace-set"
      icon="Layers"
      label="协同工作台"
      active={active}
      onPress={() => openScreen({ screenId: "workspace-set-router" })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  client.addScreen({
    id: "workspace-set-router",
    title: "协同工作台",
    Component: RouterScreen,
  });

  // Alias route so any deep link to console lands in the unified shell on the overview tab.
  client.addScreen({
    id: "workspace-set-console",
    title: "协同工作台",
    Component: (props) => <RouterScreen {...props} initialNav="overview" />,
  });

  client.addSidebarHeaderItem({
    id: "workspace-set-router",
    title: "协同工作台",
    Component: WorkspaceSetSidebarItem,
  });

  client.addWorkspacePanel({
    id: "workspace-set",
    title: "协同工作台",
    icon: "Layers",
    context: "workspace",
    locations: ["workspace", "explorer"],
    Component: SetWorkspacePanel,
  });

  client.addCommandCenterItem({
    id: "open-workspace-set",
    title: "打开协同工作台",
    icon: "Layers",
    context: "workspace",
    onSelect({ workspaceLayout }) {
      workspaceLayout.open({ panelId: "workspace-set" });
    },
  });

  client.addSlashCommand({
    name: "stack",
    description: "管理协同工作台（bind / sync / status / pause）",
    argumentHint: "[bind|sync|status|pause]",
    context: "agent",
    async onSubmit({ args, agent, workspace, rpc, openScreen, workspaceLayout }) {
      const sub = args.trim().toLowerCase();
      if (!sub) {
        openScreen?.({ screenId: "workspace-set-router" });
        return;
      }
      const state = await rpc(listStateRpc, {});
      const activeSet = state.sets.find(s => s.sessions?.some(session => (session.agentId || session.id) === agent?.id || Object.values(session.projects).includes(agent?.id || ""))) ?? state.sets.find((s) => s.id === state.activeSetId) ?? state.sets[0];
      const sessionId = activeSet?.sessions?.find(session => (session.agentId || session.id) === agent?.id || Object.values(session.projects).includes(agent?.id || ""))?.id || activeSet?.selectedSessionId;

      if (sub === "bind") {
        if (activeSet && sessionId && agent) {
          await rpc(bindOrchestratorRpc, {
            setId: activeSet.id, sessionId,
            agentId: agent.id,
            workspaceId: workspace.id,
          });
        }
        openScreen?.({ screenId: "workspace-set-router" });
        return;
      }

      if (!activeSet) {
        workspaceLayout.open({ panelId: "workspace-set" });
        return;
      }

      if (sub === "sync") {
        await rpc(syncSetContractsRpc, { setId: activeSet.id, sessionId });
        workspaceLayout.open({ panelId: "workspace-set" });
        return;
      }

      if (sub === "pause") {
        await rpc(pauseSetWorkersRpc, { setId: activeSet.id, sessionId });
        workspaceLayout.open({ panelId: "workspace-set" });
        return;
      }

      workspaceLayout.open({ panelId: "workspace-set" });
    },
  });

  return () => {};
}
