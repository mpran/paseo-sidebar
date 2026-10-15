import { describe, expect, it } from "vitest";
import type { Layout } from "../shared/layout";
import {
  type ProjectInfo,
  type WorkspaceInfo,
  buildTree,
  flattenTree,
  folderOptions,
  rowKey,
} from "../shared/tree";

const layout: Layout = {
  folders: [
    { id: "a", name: "fivetro", parentId: null },
    { id: "b", name: "Avenue", parentId: null },
    { id: "c", name: "WarehouseNow", parentId: "a" },
  ],
  placements: { p1: "c", p2: "a", gone: "a" },
};

const projects: ProjectInfo[] = [
  { id: "p1", name: "warehouse_now" },
  { id: "p2", name: "lookout" },
  { id: "p3", name: "brainstorming" },
  { id: "p4", name: "Bosun" },
];

const workspaces: WorkspaceInfo[] = [
  { id: "w2", projectId: "p1", name: "zeta", status: "done" },
  { id: "w1", projectId: "p1", name: "Alpha", status: "running" },
];

describe("buildTree", () => {
  const tree = buildTree(layout, projects, workspaces);

  it("puts folders before unplaced projects at the top level, A-Z case-insensitive", () => {
    expect(tree.map((node) => `${node.kind}:${node.name}`)).toEqual([
      "folder:Avenue",
      "folder:fivetro",
      "project:Bosun",
      "project:brainstorming",
    ]);
  });

  it("nests subfolders and placed projects", () => {
    const fivetro = tree[1];
    if (fivetro?.kind !== "folder") throw new Error("expected folder");
    expect(fivetro.children.map((node) => `${node.kind}:${node.name}`)).toEqual([
      "folder:WarehouseNow",
      "project:lookout",
    ]);
  });

  it("lists a project's workspaces A-Z", () => {
    const fivetro = tree[1];
    if (fivetro?.kind !== "folder") throw new Error("expected folder");
    const warehouse = fivetro.children[0];
    if (warehouse?.kind !== "folder") throw new Error("expected folder");
    const project = warehouse.children[0];
    if (project?.kind !== "project") throw new Error("expected project");
    expect(project.workspaces.map((workspace) => workspace.name)).toEqual(["Alpha", "zeta"]);
  });

  it("ignores placements of projects that are not live", () => {
    const names = JSON.stringify(tree);
    expect(names).not.toContain("gone");
  });

  it("ignores workspaces of unknown projects", () => {
    const orphan: WorkspaceInfo = { id: "w9", projectId: "missing", name: "orphan", status: "done" };
    expect(() => buildTree(layout, projects, [...workspaces, orphan])).not.toThrow();
    expect(JSON.stringify(buildTree(layout, projects, [orphan]))).not.toContain("orphan");
  });

  it("keeps projects with the same name, ordered by id", () => {
    const twins: ProjectInfo[] = [
      { id: "z", name: "iac" },
      { id: "y", name: "iac" },
    ];
    const nodes = buildTree({ folders: [], placements: {} }, twins, []);
    expect(nodes.map((node) => node.id)).toEqual(["y", "z"]);
  });
});

describe("flattenTree", () => {
  const tree = buildTree(layout, projects, workspaces);

  it("shows only the top level when nothing is expanded", () => {
    const rows = flattenTree(tree, new Set());
    expect(rows.map((row) => row.key)).toEqual([
      "folder:b",
      "folder:a",
      "project:p4",
      "project:p3",
    ]);
    expect(rows.every((row) => row.depth === 0)).toBe(true);
  });

  it("shows children of expanded folders and projects one level deeper", () => {
    const expanded = new Set([rowKey("folder", "a"), rowKey("folder", "c"), rowKey("project", "p1")]);
    const rows = flattenTree(tree, expanded);
    expect(rows.map((row) => `${row.key}@${row.depth}`)).toEqual([
      "folder:b@0",
      "folder:a@0",
      "folder:c@1",
      "project:p1@2",
      "workspace:w1@3",
      "workspace:w2@3",
      "project:p2@1",
      "project:p4@0",
      "project:p3@0",
    ]);
  });

  it("reports expanded state and workspace counts", () => {
    const rows = flattenTree(tree, new Set([rowKey("folder", "a"), rowKey("folder", "c")]));
    const project = rows.find((row) => row.key === "project:p1");
    expect(project).toMatchObject({ kind: "project", expanded: false, workspaceCount: 2 });
    expect(rows.find((row) => row.key === "folder:a")).toMatchObject({ expanded: true });
  });
});

describe("folderOptions", () => {
  it("lists Top level first, then folders depth-first A-Z", () => {
    expect(folderOptions(layout)).toEqual([
      { id: null, name: "Top level", depth: 0 },
      { id: "b", name: "Avenue", depth: 0 },
      { id: "a", name: "fivetro", depth: 0 },
      { id: "c", name: "WarehouseNow", depth: 1 },
    ]);
  });

  it("hides a folder and its subfolders when excluded", () => {
    expect(folderOptions(layout, "a").map((option) => option.id)).toEqual([null, "b"]);
  });
});
