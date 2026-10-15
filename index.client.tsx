import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { createFoldersPanel } from "./client/folders-panel";
import { FoldersScreen } from "./client/folders-screen";
import { PANEL_ID, SCREEN_ID, SIDEBAR_ITEM_ID } from "./client/ids";

function FoldersSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="FolderTree"
      active={currentScreen?.screenId === SCREEN_ID}
      onPress={() => openScreen({ screenId: SCREEN_ID })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  client.addScreen({ id: SCREEN_ID, title: "Folders", Component: FoldersScreen });
  client.addSidebarHeaderItem({
    id: SIDEBAR_ITEM_ID,
    title: "Folders",
    Component: FoldersSidebarItem,
  });
  client.addWorkspacePanel({
    id: PANEL_ID,
    title: "Folders",
    icon: "FolderTree",
    context: "workspace",
    locations: ["explorer"],
    Component: createFoldersPanel((id, options) => client.openPanel(id, options)),
  });
  return () => {};
}
