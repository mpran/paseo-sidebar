import type { PluginClientContext } from "@getpaseo/plugin/client";
import { FoldersView } from "./client/view";
import { viewCommands } from "./client/view-commands";

export default function contribute(client: PluginClientContext) {
  const cleanups = [
    client.addSidebarView({
      id: "folders",
      title: "Custom folders",
      description: "Projects in nested folders, with coordinators and their workers.",
      Component: FoldersView,
    }),
    client.addCommandCenterItem({
      id: "show-in-folders",
      title: "Show in folders",
      icon: "FolderOpen",
      context: "workspace",
      keywords: ["custom folders", "reveal", "sidebar"],
      onSelect: ({ workspace }) =>
        viewCommands.send({ type: "showInFolders", workspaceKey: workspace.ref.key }),
    }),
    client.addCommandCenterItem({
      id: "move-project-to-folder",
      title: "Move project to folder…",
      icon: "FolderInput",
      context: "workspace",
      keywords: ["custom folders", "move", "folder"],
      onSelect: ({ workspace }) =>
        viewCommands.send({ type: "moveProject", projectKey: workspace.project.key }),
    }),
  ];
  return async () => {
    viewCommands.clear();
    await Promise.allSettled(cleanups.map(async (cleanup) => cleanup()));
  };
}
