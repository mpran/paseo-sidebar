import type { PluginServerContext } from "@getpaseo/plugin/server";
import { layoutSettings } from "./shared/layout";

export default function contribute(server: PluginServerContext) {
  server.registerSettings(layoutSettings);
  return () => {};
}
