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
  return (
    <SidebarRow
      icon="Layers"
      active={currentScreen?.screenId === "workspace-set-router"}
      onPress={() => openScreen({ screenId: "workspace-set-router" })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  client.addScreen({
    id: "workspace-set-router",
    title: "Workspace Set",
    Component: RouterScreen,
  });

  client.addSidebarHeaderItem({
    id: "workspace-set-router",
    title: "Workspace Set",
    Component: WorkspaceSetSidebarItem,
  });

  client.addWorkspacePanel({
    id: "workspace-set",
    title: "Workspace Set",
    icon: "Layers",
    context: "workspace",
    locations: ["workspace", "explorer"],
    Component: SetWorkspacePanel,
  });

  client.addCommandCenterItem({
    id: "open-workspace-set",
    title: "Open Workspace Set Router",
    icon: "Layers",
    context: "workspace",
    onSelect({ workspaceLayout }) {
      workspaceLayout.open({ panelId: "workspace-set" });
    },
  });

  client.addSlashCommand({
    name: "stack",
    description: "管理 Workspace Set（bind / sync / status / pause）",
    argumentHint: "[bind|sync|status|pause]",
    context: "agent",
    async onSubmit({ args, agent, workspace, rpc, openScreen, workspaceLayout }) {
      const sub = args.trim().toLowerCase();
      const state = await rpc(listStateRpc, {});
      const activeSet = state.sets.find((s) => s.id === state.activeSetId) ?? state.sets[0];

      if (!sub || sub === "bind") {
        if (activeSet && agent) {
          await rpc(bindOrchestratorRpc, {
            setId: activeSet.id,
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
        await rpc(syncSetContractsRpc, { setId: activeSet.id });
        workspaceLayout.open({ panelId: "workspace-set" });
        return;
      }

      if (sub === "pause") {
        await rpc(pauseSetWorkersRpc, { setId: activeSet.id });
        workspaceLayout.open({ panelId: "workspace-set" });
        return;
      }

      workspaceLayout.open({ panelId: "workspace-set" });
    },
  });

  return () => {};
}
