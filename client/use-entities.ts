import {
  type AgentRef,
  type ProjectRef,
  type WorkspaceRef,
  useAgents,
  useProjects,
  useWorkspaces,
} from "@getpaseo/plugin/client";
import { useMemo } from "react";
import {
  type AgentDetail,
  type QueueFields,
  decodeAgent,
  decodeAgentDetail,
  decodeAgentTitles,
  decodeQueueFields,
  decodeWorkspace,
  encodeAgent,
  encodeAgentDetail,
  encodeAgentTitle,
  encodeQueueFields,
  encodeWorkspace,
  hasSearchableTitle,
} from "../shared/entities";
import type { AgentInfo, ProjectInfo, WorkspaceInfo } from "../shared/tree";

export interface Entities {
  projects: ProjectInfo[];
  workspaces: WorkspaceInfo[];
  agents: AgentInfo[];
  liveProjectKeys: ReadonlySet<string>;
  projectRefs: ReadonlyMap<string, ProjectRef>;
  workspaceRefs: ReadonlyMap<string, WorkspaceRef>;
}

/**
 * Every connected host's projects, workspaces and the coordinator agents the tree needs. The
 * query hooks return refs; grouping each entity under its own key with an encoded title gives
 * the fields too, and the result changes only when one of those fields changes.
 */
export function useEntities(): Entities {
  const projectGroups = useProjects({
    groupBy: (project) => ({ key: project.ref.key, title: project.displayName }),
  });
  const workspaceGroups = useWorkspaces({
    groupBy: (workspace) => ({ key: workspace.ref.key, title: encodeWorkspace(workspace) }),
  });

  const fromWorkspaces = useMemo(() => {
    const workspaces: WorkspaceInfo[] = [];
    const workspaceRefs = new Map<string, WorkspaceRef>();
    const parentAgentKeys = new Set<string>();
    for (const group of workspaceGroups) {
      const ref = group.items[0];
      if (!ref || group.title === null) continue;
      const info = decodeWorkspace(group.key, group.title);
      workspaces.push(info);
      workspaceRefs.set(group.key, ref);
      if (info.parentAgentKey !== null) parentAgentKeys.add(info.parentAgentKey);
    }
    return { workspaces, workspaceRefs, parentAgentKeys };
  }, [workspaceGroups]);

  const { parentAgentKeys } = fromWorkspaces;
  const agentGroups = useAgents({
    where: (agent) => parentAgentKeys.has(agent.ref.key),
    groupBy: (agent) => ({ key: agent.ref.key, title: encodeAgent(agent) }),
  });

  const fromProjects = useMemo(() => {
    const projects: ProjectInfo[] = [];
    const projectRefs = new Map<string, ProjectRef>();
    for (const group of projectGroups) {
      const ref = group.items[0];
      if (!ref) continue;
      projects.push({ key: group.key, name: group.title ?? ref.id });
      projectRefs.set(group.key, ref);
    }
    return { projects, projectRefs, liveProjectKeys: new Set(projectRefs.keys()) };
  }, [projectGroups]);

  const agents = useMemo(
    () =>
      agentGroups.flatMap((group) =>
        group.title === null ? [] : [decodeAgent(group.key, group.title)],
      ),
    [agentGroups],
  );

  return useMemo(
    () => ({
      projects: fromProjects.projects,
      projectRefs: fromProjects.projectRefs,
      liveProjectKeys: fromProjects.liveProjectKeys,
      workspaces: fromWorkspaces.workspaces,
      workspaceRefs: fromWorkspaces.workspaceRefs,
      agents,
    }),
    [fromProjects, fromWorkspaces, agents],
  );
}

const NO_TITLES: ReadonlyMap<string, readonly string[]> = new Map();

/**
 * Workspace ref key → its agents' titles, for search. One group per agent carries only the
 * workspace key and title, so status and activity updates don't change the result. Off while
 * the query is empty: the hook then matches nothing and returns a constant.
 */
export function useAgentTitles(enabled: boolean): ReadonlyMap<string, readonly string[]> {
  const groups = useAgents({
    where: (agent) => enabled && hasSearchableTitle(agent),
    groupBy: (agent) => ({ key: agent.ref.key, title: encodeAgentTitle(agent) }),
  });
  return useMemo(() => (groups.length === 0 ? NO_TITLES : decodeAgentTitles(groups)), [groups]);
}

export interface AgentDetails {
  agents: readonly AgentDetail[];
  refs: ReadonlyMap<string, AgentRef>;
}

const NO_DETAILS: AgentDetails = { agents: [], refs: new Map() };

/**
 * Every agent's status and attention, for picking where a prompt goes. Off unless `enabled`:
 * the hook then matches nothing, so agent activity doesn't re-render the other modes.
 */
export function useAgentDetails(enabled: boolean): AgentDetails {
  const groups = useAgents({
    where: () => enabled,
    groupBy: (agent) => ({ key: agent.ref.key, title: encodeAgentDetail(agent) }),
  });
  return useMemo(() => {
    if (groups.length === 0) return NO_DETAILS;
    const agents: AgentDetail[] = [];
    const refs = new Map<string, AgentRef>();
    for (const group of groups) {
      const ref = group.items[0];
      if (!ref || group.title === null) continue;
      agents.push(decodeAgentDetail(group.key, group.title));
      refs.set(group.key, ref);
    }
    return { agents, refs };
  }, [groups]);
}

const NO_FIELDS: ReadonlyMap<string, QueueFields> = new Map();

/**
 * Workspace kind and diff size by ref key, for the queue modes. Off unless `enabled`, so a git
 * refresh that changes `diffStat` doesn't re-render Folders, Focus or All open.
 */
export function useQueueFields(enabled: boolean): ReadonlyMap<string, QueueFields> {
  const groups = useWorkspaces({
    where: () => enabled,
    groupBy: (workspace) => ({ key: workspace.ref.key, title: encodeQueueFields(workspace) }),
  });
  return useMemo(() => {
    if (groups.length === 0) return NO_FIELDS;
    const fields = new Map<string, QueueFields>();
    for (const group of groups)
      if (group.title !== null) fields.set(group.key, decodeQueueFields(group.title));
    return fields;
  }, [groups]);
}
