import type { Layout } from "./layout";
import { descendantIds } from "./ops";

export type WorkspaceStatus = "needs_input" | "failed" | "running" | "attention" | "done";

export interface ProjectInfo {
  id: string;
  name: string;
}

export interface WorkspaceInfo {
  id: string;
  projectId: string;
  name: string;
  status: WorkspaceStatus;
}

export type TreeNode =
  | { kind: "folder"; id: string; name: string; children: TreeNode[] }
  | { kind: "project"; id: string; name: string; workspaces: WorkspaceInfo[] };

export type TreeRow =
  | { kind: "folder"; key: string; depth: number; id: string; name: string; expanded: boolean }
  | {
      kind: "project";
      key: string;
      depth: number;
      id: string;
      name: string;
      expanded: boolean;
      workspaceCount: number;
    }
  | {
      kind: "workspace";
      key: string;
      depth: number;
      id: string;
      name: string;
      status: WorkspaceStatus;
    };

export interface FolderOption {
  id: string | null;
  name: string;
  depth: number;
}

export function rowKey(kind: "folder" | "project" | "workspace", id: string): string {
  return `${kind}:${id}`;
}

function byName(left: { id: string; name: string }, right: { id: string; name: string }) {
  return (
    left.name.localeCompare(right.name, undefined, { sensitivity: "base" }) ||
    left.id.localeCompare(right.id)
  );
}

export function buildTree(
  layout: Layout,
  projects: readonly ProjectInfo[],
  workspaces: readonly WorkspaceInfo[],
): TreeNode[] {
  const folderIds = new Set(layout.folders.map((folder) => folder.id));
  const workspacesByProject = new Map<string, WorkspaceInfo[]>();
  for (const workspace of workspaces) {
    const list = workspacesByProject.get(workspace.projectId) ?? [];
    list.push(workspace);
    workspacesByProject.set(workspace.projectId, list);
  }
  const parentOfProject = (projectId: string): string | null => {
    const target = layout.placements[projectId];
    return target !== undefined && folderIds.has(target) ? target : null;
  };
  const childrenOf = (parentId: string | null): TreeNode[] => {
    const folders: TreeNode[] = layout.folders
      .filter((folder) => folder.parentId === parentId)
      .sort(byName)
      .map((folder) => ({
        kind: "folder",
        id: folder.id,
        name: folder.name,
        children: childrenOf(folder.id),
      }));
    const placed: TreeNode[] = projects
      .filter((project) => parentOfProject(project.id) === parentId)
      .slice()
      .sort(byName)
      .map((project) => ({
        kind: "project",
        id: project.id,
        name: project.name,
        workspaces: (workspacesByProject.get(project.id) ?? []).slice().sort(byName),
      }));
    return [...folders, ...placed];
  };
  return childrenOf(null);
}

export function flattenTree(nodes: readonly TreeNode[], expanded: ReadonlySet<string>): TreeRow[] {
  const rows: TreeRow[] = [];
  const visit = (node: TreeNode, depth: number) => {
    const key = rowKey(node.kind, node.id);
    const isExpanded = expanded.has(key);
    if (node.kind === "folder") {
      rows.push({ kind: "folder", key, depth, id: node.id, name: node.name, expanded: isExpanded });
      if (isExpanded) for (const child of node.children) visit(child, depth + 1);
      return;
    }
    rows.push({
      kind: "project",
      key,
      depth,
      id: node.id,
      name: node.name,
      expanded: isExpanded,
      workspaceCount: node.workspaces.length,
    });
    if (!isExpanded) return;
    for (const workspace of node.workspaces) {
      rows.push({
        kind: "workspace",
        key: rowKey("workspace", workspace.id),
        depth: depth + 1,
        id: workspace.id,
        name: workspace.name,
        status: workspace.status,
      });
    }
  };
  for (const node of nodes) visit(node, 0);
  return rows;
}

export function folderOptions(layout: Layout, excludeSubtreeOf?: string): FolderOption[] {
  const excluded = new Set<string>();
  if (excludeSubtreeOf !== undefined) {
    excluded.add(excludeSubtreeOf);
    for (const id of descendantIds(layout, excludeSubtreeOf)) excluded.add(id);
  }
  const options: FolderOption[] = [{ id: null, name: "Top level", depth: 0 }];
  const visit = (parentId: string | null, depth: number) => {
    for (const folder of layout.folders
      .filter((candidate) => candidate.parentId === parentId && !excluded.has(candidate.id))
      .sort(byName)) {
      options.push({ id: folder.id, name: folder.name, depth });
      visit(folder.id, depth + 1);
    }
  };
  visit(null, 0);
  return options;
}
