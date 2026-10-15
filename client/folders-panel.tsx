import type { PluginClientContext, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import type { ComponentType } from "react";
import { FolderTree } from "./folder-tree";
import { PANEL_ID } from "./ids";

export function createFoldersPanel(
  openPanel: PluginClientContext["openPanel"],
): ComponentType<PluginWorkspacePanelProps> {
  return function FoldersPanel({ theme, layout, navigation }: PluginWorkspacePanelProps) {
    const open = (workspaceId: string) => {
      try {
        openPanel(PANEL_ID, { workspaceId, location: "explorer" });
      } catch {
        navigation?.openWorkspace({ workspaceId });
      }
    };
    return <FolderTree theme={theme} compact={layout.compact} onOpenWorkspace={open} />;
  };
}
