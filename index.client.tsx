import type { PluginClientContext } from "@getpaseo/plugin/client";
import { FoldersView } from "./client/view";

export default function contribute(client: PluginClientContext) {
  return client.addSidebarView({
    id: "folders",
    title: "Custom folders",
    description: "Projects in nested folders, with coordinators and their workers.",
    Component: FoldersView,
  });
}
