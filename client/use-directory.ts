import { usePaseo } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  applyProjectUpdate,
  applyWorkspaceUpdate,
  loadRemainingWorkspaces,
  toProjectInfo,
  toWorkspaceInfo,
} from "../shared/directory";
import type { ProjectInfo, WorkspaceInfo } from "../shared/tree";

type Snapshot =
  | { status: "loading" }
  | { status: "error"; error: string }
  | { status: "ready"; projects: ProjectInfo[]; workspaces: WorkspaceInfo[] };

export type DirectoryState = Snapshot & { retry(): void };

const PAGE_SIZE = 200;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useDirectory(): DirectoryState {
  const paseo = usePaseo();
  const [attempt, setAttempt] = useState(0);
  const [snapshot, setSnapshot] = useState<Snapshot>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    let loaded = false;
    let projects = new Map<string, ProjectInfo>();
    let workspaces = new Map<string, WorkspaceInfo>();
    let release: (() => Promise<void>) | null = null;

    const publish = () => {
      if (cancelled || !loaded) return;
      setSnapshot({
        status: "ready",
        projects: [...projects.values()],
        workspaces: [...workspaces.values()],
      });
    };

    const stopProjects = paseo.projects.subscribe((update) => {
      projects = applyProjectUpdate(projects, update);
      publish();
    });
    const stopWorkspaces = paseo.workspaces.subscribe((update) => {
      workspaces = applyWorkspaceUpdate(workspaces, update);
      publish();
    });

    void (async () => {
      try {
        const projectList = await paseo.projects.list();
        const first = await paseo.workspaces.list({ subscribe: {}, page: { limit: PAGE_SIZE } });
        release = () => first.subscription.release();
        if (cancelled) {
          void release().catch(() => undefined);
          return;
        }
        const entries = await loadRemainingWorkspaces(first, (cursor) =>
          paseo.workspaces.list({ page: { limit: PAGE_SIZE, cursor } }),
        );
        projects = new Map(
          projectList.projects.map((project) => [project.projectId, toProjectInfo(project)]),
        );
        workspaces = new Map();
        for (const entry of entries) {
          const info = toWorkspaceInfo(entry);
          if (info) workspaces.set(info.id, info);
        }
        loaded = true;
        publish();
      } catch (error) {
        if (!cancelled) setSnapshot({ status: "error", error: message(error) });
      }
    })();

    return () => {
      cancelled = true;
      stopProjects();
      stopWorkspaces();
      if (release) void release().catch(() => undefined);
    };
  }, [paseo, attempt]);

  const retry = useCallback(() => {
    setSnapshot({ status: "loading" });
    setAttempt((value) => value + 1);
  }, []);

  return useMemo(() => ({ ...snapshot, retry }), [snapshot, retry]);
}
