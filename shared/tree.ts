import type { Layout } from "./layout";
import type { QueueRow } from "./queues";
import { descendantIds } from "./ops";
import { resolvePlacement } from "./placement";
import { type Indicator, worstIndicator } from "./status";
import type { SectionNode } from "./views";

export interface ProjectInfo {
  /** Project ref key. */
  key: string;
  name: string;
}

export type WorkspaceKind = "directory" | "local_checkout" | "checkout" | "worktree";

export interface DiffStat {
  additions: number;
  deletions: number;
}

export interface WorkspaceInfo {
  /** Workspace ref key. */
  key: string;
  projectKey: string;
  name: string;
  title: string | null;
  branch: string | null;
  pinnedAt: string | null;
  indicator: Indicator;
  indicatorLabel: string | null;
  /** Ref key of the root agent's parent agent, or null. */
  parentAgentKey: string | null;
  archiving: boolean;
  /** Epoch ms of the workspace's last status change, or null. */
  statusEnteredAt: number | null;
  /** Epoch ms of the last user prompt, or null. */
  lastPromptAt: number | null;
  createdAt: number | null;
  /** A background agent's workspace, which Paseo's sidebar hides. */
  background: boolean;
  directory: string;
  /** Workspace label names on its host. */
  labels: string[];
}

export interface AgentInfo {
  key: string;
  workspaceKey: string;
}

export interface FolderNode {
  kind: "folder";
  key: string;
  id: string;
  name: string;
  parentId: string | null;
  pinned: boolean;
  children: (FolderNode | ProjectNode)[];
  projectCount: number;
  status: Indicator | null;
}

export interface ProjectNode {
  kind: "project";
  key: string;
  projectKey: string;
  name: string;
  folderId: string | null;
  workspaces: WorkspaceNode[];
  workspaceCount: number;
  status: Indicator | null;
  /** Focus, Display → Hide: how many of its workspaces moved to the sections above. */
  shownAbove?: number;
}

export interface WorkspaceNode {
  kind: "workspace";
  key: string;
  workspaceKey: string;
  projectKey: string;
  title: string;
  branch: string | null;
  pinned: boolean;
  indicator: Indicator;
  indicatorLabel: string | null;
  /** The worker's own project name when it differs from its coordinator's, else null. */
  projectName: string | null;
  workers: WorkspaceNode[];
  /** Most urgent indicator among nested workers, excluding this workspace. */
  workersStatus: Indicator | null;
  /** Set on rows outside the folder tree: Focus sections and All open groups. */
  detail?: WorkspaceDetail;
  /** Focus, Display → Dim: the row is also listed in a section above. */
  dim?: boolean;
  /** Queue rows: gates, extra lines and the trailing action. */
  queue?: QueueRow;
}

export interface WorkspaceDetail {
  /** Replaces the branch line: "Fivetro › WarehouseNow › docksnap"; null keeps the branch. */
  context: string | null;
  /** Shown after the title in Compact density. */
  inline: string | null;
  /** Epoch ms the right-aligned relative time counts from. */
  since: number | null;
  /** What the time measures: time in the status, since last activity, or a run's age. */
  sinceKind: "status" | "activity" | "age";
  /** The coordinator's title for a worker listed flat (↳), else null. */
  workerOf: string | null;
  /** The section already says Pinned. */
  hidePin: boolean;
}

export type TreeNode = FolderNode | ProjectNode | WorkspaceNode;

interface RowBase {
  key: string;
  depth: number;
  parentKey: string | null;
  /** Depths of the coordinator groups this row sits in; each draws a guide line. */
  guides: number[];
  expandable: boolean;
  expanded: boolean;
  /** Aggregate dot for a collapsed row, else null. */
  aggregate: Indicator | null;
}

export type TreeRow =
  | (RowBase & { kind: "folder"; node: FolderNode })
  | (RowBase & { kind: "project"; node: ProjectNode })
  | (RowBase & { kind: "workspace"; node: WorkspaceNode })
  | (RowBase & { kind: "section"; node: SectionNode })
  | (RowBase & { kind: "empty"; label: string });

export interface FolderOption {
  id: string | null;
  name: string;
  depth: number;
  current: boolean;
}

export const TOP_LEVEL = "Top level";

export function rowKey(kind: "folder" | "project" | "workspace" | "empty", id: string): string {
  return `${kind}:${id}`;
}

/** An inline edit: a rename keyed by its row, or a new folder under `parentId`. */
export type EditTarget =
  | { kind: "folder" | "workspace"; key: string }
  | { kind: "new"; parentId: string | null };

/**
 * Whether the row behind an open menu, or behind an inline edit (the renamed row or the parent
 * folder of a new one), is no longer rendered.
 */
export function staleOpen(
  present: { has(key: string): boolean },
  menuKey: string | null,
  edit: EditTarget | null,
): { menu: boolean; edit: boolean } {
  let editKey: string | null = null;
  if (edit?.kind === "new") editKey = edit.parentId === null ? null : rowKey("folder", edit.parentId);
  else if (edit) editKey = edit.key;
  return {
    menu: menuKey !== null && !present.has(menuKey),
    edit: editKey !== null && !present.has(editKey),
  };
}

function compareText(left: string, right: string): number {
  return left.localeCompare(right, undefined, { sensitivity: "base", numeric: true });
}

function compareFolders(
  left: Layout["folders"][number],
  right: Layout["folders"][number],
): number {
  const pinned = Number(right.pinnedAt !== null) - Number(left.pinnedAt !== null);
  return pinned || compareText(left.name, right.name) || left.id.localeCompare(right.id);
}

function compareWorkspaces(left: WorkspaceNode, right: WorkspaceNode): number {
  const pinned = Number(right.pinned) - Number(left.pinned);
  return (
    pinned ||
    compareText(left.title, right.title) ||
    left.workspaceKey.localeCompare(right.workspaceKey)
  );
}

function sortedChildFolders(layout: Layout, parentId: string | null) {
  return layout.folders.filter((folder) => folder.parentId === parentId).sort(compareFolders);
}

function subtreeStatus(node: WorkspaceNode): Indicator | null {
  return worstIndicator(node.indicator, node.workersStatus);
}

/**
 * Worker workspace key → its coordinator's workspace key. Only active (not archiving) workspaces
 * whose coordinator is active too; a worker in a coordinator cycle has none.
 */
export function coordinatorMap(
  workspaces: readonly WorkspaceInfo[],
  agents: readonly AgentInfo[],
): Map<string, string> {
  const active = new Map(
    workspaces.filter((item) => !item.archiving).map((item) => [item.key, item]),
  );
  const agentWorkspace = new Map(agents.map((item) => [item.key, item.workspaceKey]));
  const directCoordinator = (item: WorkspaceInfo): string | null => {
    if (item.parentAgentKey === null) return null;
    const coordinator = agentWorkspace.get(item.parentAgentKey);
    return coordinator !== undefined && coordinator !== item.key && active.has(coordinator)
      ? coordinator
      : null;
  };
  const inCycle = (item: WorkspaceInfo): boolean => {
    const seen = new Set<string>();
    let current = directCoordinator(item);
    while (current !== null && !seen.has(current)) {
      if (current === item.key) return true;
      seen.add(current);
      const next = active.get(current);
      current = next ? directCoordinator(next) : null;
    }
    return false;
  };
  const result = new Map<string, string>();
  for (const item of active.values()) {
    const coordinator = inCycle(item) ? null : directCoordinator(item);
    if (coordinator !== null) result.set(item.key, coordinator);
  }
  return result;
}

export function buildTree(
  layout: Layout,
  projects: readonly ProjectInfo[],
  workspaces: readonly WorkspaceInfo[],
  agents: readonly AgentInfo[],
): (FolderNode | ProjectNode)[] {
  const folderIds = new Set(layout.folders.map((folder) => folder.id));
  const liveKeys = projects.map((project) => project.key);
  const projectName = new Map(projects.map((project) => [project.key, project.name]));

  // A ref key wins over a legacy v1 id that resolves to the same project.
  const folderOfProject = new Map<string, string>();
  for (const [placementKey, folderId] of Object.entries(layout.placements)) {
    if (!folderIds.has(folderId)) continue;
    const resolved = resolvePlacement(placementKey, liveKeys);
    if (resolved === null) continue;
    if (placementKey === resolved || !folderOfProject.has(resolved))
      folderOfProject.set(resolved, folderId);
  }

  const coordinators = coordinatorMap(workspaces, agents);
  const workersOf = new Map<string, WorkspaceInfo[]>();
  const rootsOf = new Map<string, WorkspaceInfo[]>();
  for (const item of workspaces) {
    if (item.archiving) continue;
    const coordinator = coordinators.get(item.key) ?? null;
    const bucket = coordinator === null ? rootsOf : workersOf;
    const bucketKey = coordinator ?? item.projectKey;
    const list = bucket.get(bucketKey) ?? [];
    list.push(item);
    bucket.set(bucketKey, list);
  }

  const workspaceNode = (item: WorkspaceInfo, coordinatorProject: string | null): WorkspaceNode => {
    const workers = (workersOf.get(item.key) ?? [])
      .map((worker) => workspaceNode(worker, item.projectKey))
      .sort(compareWorkspaces);
    return {
      kind: "workspace",
      key: rowKey("workspace", item.key),
      workspaceKey: item.key,
      projectKey: item.projectKey,
      title: item.title ?? item.name,
      branch: item.branch,
      pinned: item.pinnedAt !== null,
      indicator: item.indicator,
      indicatorLabel: item.indicatorLabel,
      projectName:
        coordinatorProject !== null && coordinatorProject !== item.projectKey
          ? (projectName.get(item.projectKey) ?? null)
          : null,
      workers,
      workersStatus: workers.reduce<Indicator | null>(
        (status, worker) => worstIndicator(status, subtreeStatus(worker)),
        null,
      ),
    };
  };
  const countWorkspaces = (nodes: readonly WorkspaceNode[]): number =>
    nodes.reduce((total, node) => total + 1 + countWorkspaces(node.workers), 0);

  const projectNode = (project: ProjectInfo): ProjectNode => {
    const roots = (rootsOf.get(project.key) ?? [])
      .map((item) => workspaceNode(item, null))
      .sort(compareWorkspaces);
    return {
      kind: "project",
      key: rowKey("project", project.key),
      projectKey: project.key,
      name: project.name,
      folderId: folderOfProject.get(project.key) ?? null,
      workspaces: roots,
      workspaceCount: countWorkspaces(roots),
      status: roots.reduce<Indicator | null>(
        (status, node) => worstIndicator(status, subtreeStatus(node)),
        null,
      ),
    };
  };
  const sortedProjects = projects
    .slice()
    .sort((left, right) => compareText(left.name, right.name) || left.key.localeCompare(right.key));

  const childrenOf = (parentId: string | null): (FolderNode | ProjectNode)[] => {
    const folders = sortedChildFolders(layout, parentId).map((folder): FolderNode => {
      const children = childrenOf(folder.id);
      return {
        kind: "folder",
        key: rowKey("folder", folder.id),
        id: folder.id,
        name: folder.name,
        parentId: folder.parentId,
        pinned: folder.pinnedAt !== null,
        children,
        projectCount: children.reduce(
          (total, child) => total + (child.kind === "folder" ? child.projectCount : 1),
          0,
        ),
        status: children.reduce<Indicator | null>(
          (status, child) => worstIndicator(status, child.status),
          null,
        ),
      };
    });
    const placed = sortedProjects
      .filter((project) => (folderOfProject.get(project.key) ?? null) === parentId)
      .map(projectNode);
    return [...folders, ...placed];
  };
  return childrenOf(null);
}

export function flattenTree(
  nodes: readonly (FolderNode | ProjectNode)[],
  expanded: ReadonlySet<string>,
): TreeRow[] {
  const rows: TreeRow[] = [];
  const empty = (parentKey: string, depth: number, label: string) =>
    rows.push({
      kind: "empty",
      key: rowKey("empty", parentKey),
      depth,
      parentKey,
      guides: [],
      expandable: false,
      expanded: false,
      aggregate: null,
      label,
    });

  const visitWorkspace = (
    node: WorkspaceNode,
    depth: number,
    parentKey: string,
    guides: number[],
  ) => {
    const expandable = node.workers.length > 0;
    const isExpanded = expandable && expanded.has(node.key);
    rows.push({
      kind: "workspace",
      key: node.key,
      depth,
      parentKey,
      guides,
      expandable,
      expanded: isExpanded,
      aggregate: expandable && !isExpanded ? node.workersStatus : null,
      node,
    });
    if (!isExpanded) return;
    for (const worker of node.workers)
      visitWorkspace(worker, depth + 1, node.key, [...guides, depth]);
  };

  const visit = (node: FolderNode | ProjectNode, depth: number, parentKey: string | null) => {
    const isExpanded = expanded.has(node.key);
    const base = {
      key: node.key,
      depth,
      parentKey,
      guides: [],
      expandable: true,
      expanded: isExpanded,
      aggregate: isExpanded ? null : node.status,
    };
    if (node.kind === "folder") {
      rows.push({ ...base, kind: "folder", node });
      if (!isExpanded) return;
      if (node.children.length === 0) empty(node.key, depth + 1, "Empty folder");
      for (const child of node.children) visit(child, depth + 1, node.key);
      return;
    }
    rows.push({ ...base, kind: "project", node });
    if (!isExpanded) return;
    if (node.workspaces.length === 0)
      empty(
        node.key,
        depth + 1,
        node.shownAbove
          ? `${node.shownAbove} workspace${node.shownAbove === 1 ? "" : "s"} shown above`
          : "No active workspaces",
      );
    for (const workspace of node.workspaces) visitWorkspace(workspace, depth + 1, node.key, []);
  };
  for (const node of nodes) visit(node, 0, null);
  return rows;
}

/** First run: every folder expanded, projects and coordinators collapsed. */
export function defaultExpanded(layout: Layout): Set<string> {
  return new Set(layout.folders.map((folder) => rowKey("folder", folder.id)));
}

/** "Top level", then every folder in tree order, indented by depth. */
export function folderOptions(
  layout: Layout,
  options: { current: string | null; exclude?: string },
): FolderOption[] {
  const excluded = new Set<string>();
  if (options.exclude !== undefined) {
    excluded.add(options.exclude);
    for (const id of descendantIds(layout, options.exclude)) excluded.add(id);
  }
  const result: FolderOption[] = [
    { id: null, name: TOP_LEVEL, depth: 0, current: options.current === null },
  ];
  const visit = (parentId: string | null, depth: number) => {
    for (const folder of sortedChildFolders(layout, parentId)) {
      if (excluded.has(folder.id)) continue;
      result.push({ id: folder.id, name: folder.name, depth, current: folder.id === options.current });
      visit(folder.id, depth + 1);
    }
  };
  visit(null, 1);
  return result;
}

export function parentFolderName(layout: Layout, folderId: string): string {
  const parentId = layout.folders.find((folder) => folder.id === folderId)?.parentId ?? null;
  return layout.folders.find((folder) => folder.id === parentId)?.name ?? TOP_LEVEL;
}

/** A folder's direct subfolders and live projects, as `buildTree` placed them. */
export function directContents(
  tree: readonly (FolderNode | ProjectNode)[],
  folderId: string,
): { subfolders: number; projects: number } {
  const find = (nodes: readonly (FolderNode | ProjectNode)[]): FolderNode | null => {
    for (const node of nodes) {
      if (node.kind !== "folder") continue;
      if (node.id === folderId) return node;
      const hit = find(node.children);
      if (hit) return hit;
    }
    return null;
  };
  const children = find(tree)?.children ?? [];
  const subfolders = children.filter((child) => child.kind === "folder").length;
  return { subfolders, projects: children.length - subfolders };
}
