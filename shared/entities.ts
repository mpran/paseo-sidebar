import { type Indicator, knownIndicator } from "./status";
import type { AgentInfo, DiffStat, WorkspaceInfo, WorkspaceKind } from "./tree";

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
  readonly statusEnteredAt: string | null;
  readonly lastPromptAt: string | null;
  readonly createdAt: string | null;
  readonly background: boolean;
  readonly directory: string;
  readonly labels: readonly string[];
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
  string | null,
  string | null,
  string | null,
  boolean,
  string,
  readonly string[],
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
    workspace.statusEnteredAt,
    workspace.lastPromptAt,
    workspace.createdAt,
    workspace.background,
    workspace.directory,
    workspace.labels,
  ];
  return JSON.stringify(fields);
}

/**
 * Fields only the queue modes read, in their own query: `diffStat` changes on every git refresh,
 * and in the base encoding it would re-render Folders, Focus and All open each time.
 */
export interface QueueFields {
  kind: WorkspaceKind;
  diffStat: DiffStat | null;
}

export interface QueueFieldSource {
  readonly kind: WorkspaceKind;
  readonly diffStat: { readonly additions: number; readonly deletions: number } | null;
}

export function encodeQueueFields(workspace: QueueFieldSource): string {
  const { kind, diffStat } = workspace;
  return JSON.stringify([
    kind,
    diffStat ? { additions: diffStat.additions, deletions: diffStat.deletions } : null,
  ]);
}

export function decodeQueueFields(encoded: string): QueueFields {
  const [kind, diffStat] = JSON.parse(encoded) as [WorkspaceKind, DiffStat | null];
  return { kind, diffStat };
}

/** Milliseconds since the epoch, or null for a missing or unparsable ISO time. */
function parseTime(value: string | null): number | null {
  if (value === null) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : time;
}

export function decodeWorkspace(key: string, encoded: string): WorkspaceInfo {
  const [
    projectKey,
    name,
    title,
    branch,
    pinnedAt,
    indicator,
    indicatorLabel,
    parentAgentKey,
    archiving,
    statusEnteredAt,
    lastPromptAt,
    createdAt,
    background,
    directory,
    labels,
  ] = JSON.parse(encoded) as EncodedWorkspace;
  return {
    key,
    projectKey,
    name,
    title,
    branch,
    pinnedAt,
    indicator: knownIndicator(indicator),
    indicatorLabel,
    parentAgentKey,
    archiving,
    statusEnteredAt: parseTime(statusEnteredAt),
    lastPromptAt: parseTime(lastPromptAt),
    createdAt: parseTime(createdAt),
    background,
    directory,
    labels: [...labels],
  };
}

/**
 * Paseo's sidebar hides background workspaces unless Show background is on. Here a coordinator
 * and its workers go together: a group stays while any of its workspaces isn't background, so a
 * visible coordinator keeps its background helpers nested, and a visible worker keeps its
 * background coordinator. `coordinators` maps a worker's key to its coordinator's.
 */
export function shownWorkspaces<T extends { readonly key: string; readonly background: boolean }>(
  workspaces: readonly T[],
  coordinators: ReadonlyMap<string, string>,
  showBackground: boolean,
): readonly T[] {
  if (showBackground || !workspaces.some((workspace) => workspace.background)) return workspaces;
  const root = (key: string): string => {
    const seen = new Set([key]);
    let current = key;
    let next = coordinators.get(current);
    while (next !== undefined && !seen.has(next)) {
      seen.add(next);
      current = next;
      next = coordinators.get(current);
    }
    return current;
  };
  const visibleRoots = new Set(
    workspaces.filter((workspace) => !workspace.background).map((workspace) => root(workspace.key)),
  );
  const shown = workspaces.filter(
    (workspace) => !workspace.background || visibleRoots.has(root(workspace.key)),
  );
  return shown.length === workspaces.length ? workspaces : shown;
}

export function encodeAgent(agent: { readonly workspace: { readonly key: string } }): string {
  return agent.workspace.key;
}

export function decodeAgent(key: string, encoded: string): AgentInfo {
  return { key, workspaceKey: encoded };
}

export type AgentStatus = "initializing" | "idle" | "running" | "error" | "closed";
export type AttentionReason = "finished" | "error" | "permission";

/** What prompt actions read to pick a workspace's agent and address it. */
export interface AgentDetail {
  key: string;
  workspaceKey: string;
  status: AgentStatus;
  requiresAttention: boolean;
  attentionReason: AttentionReason | null;
  lastActivityAt: number | null;
  createdAt: number | null;
  currentModeId: string | null;
  background: boolean;
  title: string | null;
  /** Ref key of the agent that started this one, or null. */
  parentAgentKey: string | null;
}

export interface AgentDetailFields {
  readonly workspace: { readonly key: string };
  readonly status: AgentStatus;
  readonly requiresAttention: boolean;
  readonly attentionReason: AttentionReason | null;
  readonly lastActivityAt: string;
  readonly createdAt: string;
  readonly currentModeId: string | null;
  readonly background: boolean;
  readonly title: string | null;
  readonly parentAgent: { readonly key: string } | null;
}

type EncodedAgent = [
  string,
  AgentStatus,
  boolean,
  AttentionReason | null,
  string,
  string,
  string | null,
  boolean,
  string | null,
  string | null,
];

export function encodeAgentDetail(agent: AgentDetailFields): string {
  const fields: EncodedAgent = [
    agent.workspace.key,
    agent.status,
    agent.requiresAttention,
    agent.attentionReason,
    agent.lastActivityAt,
    agent.createdAt,
    agent.currentModeId,
    agent.background,
    agent.title,
    agent.parentAgent?.key ?? null,
  ];
  return JSON.stringify(fields);
}

export function decodeAgentDetail(key: string, encoded: string): AgentDetail {
  const [
    workspaceKey,
    status,
    requiresAttention,
    attentionReason,
    lastActivityAt,
    createdAt,
    currentModeId,
    background,
    title,
    parentAgentKey,
  ] = JSON.parse(encoded) as EncodedAgent;
  return {
    key,
    workspaceKey,
    status,
    requiresAttention,
    attentionReason,
    lastActivityAt: parseTime(lastActivityAt),
    createdAt: parseTime(createdAt),
    currentModeId,
    background,
    title,
    parentAgentKey,
  };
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
