import type { Indicator } from "./status";
import type { AgentInfo, WorkspaceInfo } from "./tree";

/**
 * The query hooks return refs only. The view reads the fields the tree needs by encoding them
 * into a group title, so a group (and the hook result) changes only when one of them changes.
 */
export interface WorkspaceFields {
  readonly project: { readonly key: string };
  readonly name: string;
  readonly title: string | null;
  readonly branch: string | null;
  readonly pinnedAt: string | null;
  readonly indicator: Indicator;
  readonly indicatorLabel: string | null;
  readonly parentAgent: { readonly key: string } | null;
  readonly archivingAt: string | null;
}

type EncodedWorkspace = [
  string,
  string,
  string | null,
  string | null,
  string | null,
  Indicator,
  string | null,
  string | null,
  boolean,
];

export function encodeWorkspace(workspace: WorkspaceFields): string {
  const fields: EncodedWorkspace = [
    workspace.project.key,
    workspace.name,
    workspace.title,
    workspace.branch,
    workspace.pinnedAt,
    workspace.indicator,
    workspace.indicatorLabel,
    workspace.parentAgent?.key ?? null,
    workspace.archivingAt !== null,
  ];
  return JSON.stringify(fields);
}

export function decodeWorkspace(key: string, encoded: string): WorkspaceInfo {
  const [projectKey, name, title, branch, pinnedAt, indicator, indicatorLabel, parentAgentKey, archiving] =
    JSON.parse(encoded) as EncodedWorkspace;
  return {
    key,
    projectKey,
    name,
    title,
    branch,
    pinnedAt,
    indicator,
    indicatorLabel,
    parentAgentKey,
    archiving,
  };
}

export function encodeAgent(agent: { readonly workspace: { readonly key: string } }): string {
  return agent.workspace.key;
}

export function decodeAgent(key: string, encoded: string): AgentInfo {
  return { key, workspaceKey: encoded };
}

export interface AgentTitleFields {
  readonly workspace: { readonly key: string };
  readonly title: string | null;
  readonly background: boolean;
}

/** Search reads titles of the agents a user sees; background helpers stay out. */
export function hasSearchableTitle(agent: AgentTitleFields): boolean {
  return !agent.background && agent.title !== null && agent.title.trim() !== "";
}

export function encodeAgentTitle(agent: AgentTitleFields): string {
  return JSON.stringify([agent.workspace.key, agent.title ?? ""]);
}

/** Workspace ref key → its agents' titles, A–Z. */
export function decodeAgentTitles(
  groups: readonly { readonly title: string | null }[],
): Map<string, string[]> {
  const titles = new Map<string, string[]>();
  for (const group of groups) {
    if (group.title === null) continue;
    const [workspaceKey, title] = JSON.parse(group.title) as [string, string];
    const list = titles.get(workspaceKey) ?? [];
    list.push(title);
    titles.set(workspaceKey, list);
  }
  for (const list of titles.values())
    list.sort((left, right) => left.localeCompare(right, undefined, { sensitivity: "base" }));
  return titles;
}
