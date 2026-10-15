import { describe, expect, it } from "vitest";
import {
  type WorkspaceDescriptor,
  type WorkspacePage,
  applyProjectUpdate,
  applyWorkspaceUpdate,
  loadRemainingWorkspaces,
  toProjectInfo,
  toWorkspaceInfo,
} from "../shared/directory";
import type { ProjectInfo, WorkspaceInfo } from "../shared/tree";

const workspace = (id: string, extra: Partial<WorkspaceDescriptor> = {}): WorkspaceDescriptor => ({
  id,
  projectId: "p1",
  name: id,
  status: "done",
  archivingAt: null,
  ...extra,
});

describe("mapping", () => {
  it("maps a project descriptor", () => {
    expect(toProjectInfo({ projectId: "p1", projectDisplayName: "fivetro/iac" })).toEqual({
      id: "p1",
      name: "fivetro/iac",
    });
  });

  it("maps a workspace descriptor", () => {
    expect(toWorkspaceInfo(workspace("w1", { status: "running" }))).toEqual({
      id: "w1",
      projectId: "p1",
      name: "w1",
      status: "running",
    });
  });

  it("drops a workspace that is archiving", () => {
    expect(toWorkspaceInfo(workspace("w1", { archivingAt: "2026-10-14T00:00:00Z" }))).toBeNull();
  });
});

describe("applyProjectUpdate", () => {
  const start = new Map<string, ProjectInfo>([["p1", { id: "p1", name: "old" }]]);

  it("upserts without mutating the input", () => {
    const next = applyProjectUpdate(start, {
      kind: "upsert",
      project: { projectId: "p1", projectDisplayName: "new" },
    });
    expect(next.get("p1")?.name).toBe("new");
    expect(start.get("p1")?.name).toBe("old");
  });

  it("removes", () => {
    expect(applyProjectUpdate(start, { kind: "remove", projectId: "p1" }).size).toBe(0);
  });
});

describe("applyWorkspaceUpdate", () => {
  const start = new Map<string, WorkspaceInfo>([
    ["w1", { id: "w1", projectId: "p1", name: "w1", status: "done" }],
  ]);

  it("upserts", () => {
    const next = applyWorkspaceUpdate(start, { kind: "upsert", workspace: workspace("w2") });
    expect([...next.keys()]).toEqual(["w1", "w2"]);
    expect(start.size).toBe(1);
  });

  it("removes", () => {
    expect(applyWorkspaceUpdate(start, { kind: "remove", id: "w1" }).size).toBe(0);
  });

  it("removes a workspace whose upsert says it is archiving", () => {
    const next = applyWorkspaceUpdate(start, {
      kind: "upsert",
      workspace: workspace("w1", { archivingAt: "2026-10-14T00:00:00Z" }),
    });
    expect(next.has("w1")).toBe(false);
  });
});

describe("loadRemainingWorkspaces", () => {
  it("returns the first page when there is no more", async () => {
    const first: WorkspacePage = {
      entries: [workspace("w1")],
      pageInfo: { nextCursor: null, hasMore: false },
    };
    const all = await loadRemainingWorkspaces(first, async () => {
      throw new Error("must not fetch");
    });
    expect(all.map((entry) => entry.id)).toEqual(["w1"]);
  });

  it("loads every page", async () => {
    const pages: Record<string, WorkspacePage> = {
      c1: { entries: [workspace("w2")], pageInfo: { nextCursor: "c2", hasMore: true } },
      c2: { entries: [workspace("w3")], pageInfo: { nextCursor: null, hasMore: false } },
    };
    const first: WorkspacePage = {
      entries: [workspace("w1")],
      pageInfo: { nextCursor: "c1", hasMore: true },
    };
    const requested: string[] = [];
    const all = await loadRemainingWorkspaces(first, async (cursor) => {
      requested.push(cursor);
      const page = pages[cursor];
      if (!page) throw new Error(`unknown cursor ${cursor}`);
      return page;
    });
    expect(requested).toEqual(["c1", "c2"]);
    expect(all.map((entry) => entry.id)).toEqual(["w1", "w2", "w3"]);
  });
});
