import {
  type ProjectRef,
  type WorkspaceRef,
  useAgents,
  useProjects,
  useWorkspaces,
} from "@getpaseo/plugin/client";
import { useMemo } from "react";
import { decodeAgent, decodeWorkspace, encodeAgent, encodeWorkspace } from "../shared/entities";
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
