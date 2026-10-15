import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { FolderTree } from "./folder-tree";

export function FoldersScreen({ theme, layout, navigation }: PluginScreenProps) {
  return (
    <FolderTree
      theme={theme}
      compact={layout.compact}
      onOpenWorkspace={
        navigation ? (workspaceId) => navigation.openWorkspace({ workspaceId }) : undefined
      }
    />
  );
}
