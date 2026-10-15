import type { ProjectInfo, WorkspaceInfo, WorkspaceStatus } from "./tree";

export interface ProjectDescriptor {
  projectId: string;
  projectDisplayName: string;
}

export interface WorkspaceDescriptor {
  id: string;
  projectId: string;
  name: string;
  status: WorkspaceStatus;
  archivingAt?: string | null;
}

export type ProjectUpdate =
  | { kind: "upsert"; project: ProjectDescriptor }
  | { kind: "remove"; projectId: string };

export type WorkspaceUpdate =
  | { kind: "upsert"; workspace: WorkspaceDescriptor }
  | { kind: "remove"; id: string };

export interface WorkspacePage {
  entries: WorkspaceDescriptor[];
  pageInfo: { nextCursor: string | null; hasMore: boolean };
}

export function toProjectInfo(project: ProjectDescriptor): ProjectInfo {
  return { id: project.projectId, name: project.projectDisplayName };
}

export function toWorkspaceInfo(workspace: WorkspaceDescriptor): WorkspaceInfo | null {
  if (workspace.archivingAt) return null;
  return {
    id: workspace.id,
    projectId: workspace.projectId,
    name: workspace.name,
    status: workspace.status,
  };
}

export function applyProjectUpdate(
  projects: ReadonlyMap<string, ProjectInfo>,
  update: ProjectUpdate,
): Map<string, ProjectInfo> {
  const next = new Map(projects);
  if (update.kind === "remove") next.delete(update.projectId);
  else next.set(update.project.projectId, toProjectInfo(update.project));
  return next;
}

export function applyWorkspaceUpdate(
  workspaces: ReadonlyMap<string, WorkspaceInfo>,
  update: WorkspaceUpdate,
): Map<string, WorkspaceInfo> {
  const next = new Map(workspaces);
  if (update.kind === "remove") {
    next.delete(update.id);
    return next;
  }
  const info = toWorkspaceInfo(update.workspace);
  if (info) next.set(info.id, info);
  else next.delete(update.workspace.id);
  return next;
}

export async function loadRemainingWorkspaces(
  first: WorkspacePage,
  fetchPage: (cursor: string) => Promise<WorkspacePage>,
): Promise<WorkspaceDescriptor[]> {
  const all = [...first.entries];
  let page = first;
  while (page.pageInfo.hasMore && page.pageInfo.nextCursor) {
    page = await fetchPage(page.pageInfo.nextCursor);
    all.push(...page.entries);
  }
  return all;
}
