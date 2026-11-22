import type { Layout } from "../shared/layout";
import { projectKey } from "../shared/placement";
import {
  type AgentInfo,
  type ProjectInfo,
  type WorkspaceInfo,
  buildTree,
  coordinatorMap,
  rowKey,
} from "../shared/tree";
import { type ViewInput, indexTree } from "../shared/views";

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

/** Local midnight is passed in explicitly, so these fixtures don't depend on the zone. */
export const MIDNIGHT = Date.UTC(2026, 10, 12);
export const NOW = MIDNIGHT + 15 * HOUR;

export const key = (id: string) => JSON.stringify(["mac", id]);
export const P = (id: string) => projectKey("mac", id);
export const F = (id: string) => rowKey("folder", id);
export const PR = (id: string) => rowKey("project", P(id));
export const W = (id: string) => rowKey("workspace", key(id));

export function ws(
  id: string,
  project: string,
  options: Partial<Omit<WorkspaceInfo, "key" | "projectKey">> = {},
): WorkspaceInfo {
  return {
    key: key(id),
    projectKey: P(project),
    name: id,
    title: null,
    branch: `branch/${id}`,
    pinnedAt: null,
    indicator: "done",
    indicatorLabel: null,
    parentAgentKey: null,
    archiving: false,
    statusEnteredAt: null,
    lastPromptAt: null,
    createdAt: null,
    background: false,
    directory: `/src/${id}`,
    labels: [],
    ...options,
  };
}

export const agent = (id: string, workspace: string): AgentInfo => ({
  key: key(id),
  workspaceKey: key(workspace),
});

/** A worker of the workspace that runs agent `coordinatorAgent`. */
export const workerOf = (coordinatorAgent: string) => ({ parentAgentKey: key(coordinatorAgent) });

export const iso = (time: number) => new Date(time).toISOString();

export const projects: ProjectInfo[] = [
  { key: P("docksnap"), name: "warehousenow/docksnap" },
  { key: P("lookout"), name: "fivetro/lookout" },
  { key: P("brain"), name: "brainstorming" },
  { key: P("dough"), name: "Avenue-Logistics/dough" },
];

const folder = (id: string, name: string, parentId: string | null, pinnedAt: string | null = null) => ({
  id,
  name,
  parentId,
  pinnedAt,
});

/** Fivetro (pinned) › WarehouseNow, and Avenue. brainstorming is unplaced. */
export const layout: Layout = {
  folders: [
    folder("avenue", "Avenue", null),
    folder("fivetro", "Fivetro", null, "2026-01-01T00:00:00.000Z"),
    folder("wn", "WarehouseNow", "fivetro"),
  ],
  placements: { [P("docksnap")]: "wn", [P("lookout")]: "fivetro", [P("dough")]: "avenue" },
};

export function input(
  workspaces: WorkspaceInfo[],
  agents: AgentInfo[] = [],
  midnight = MIDNIGHT,
): ViewInput & { tree: ReturnType<typeof buildTree> } {
  const tree = buildTree(layout, projects, workspaces, agents);
  return {
    tree,
    workspaces,
    coordinators: coordinatorMap(workspaces, agents),
    index: indexTree(tree),
    midnight,
  };
}
