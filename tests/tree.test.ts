import { describe, expect, it } from "vitest";
import type { Layout } from "../shared/layout";
import { projectKey } from "../shared/placement";
import type { Indicator } from "../shared/status";
import {
  type AgentInfo,
  type FolderNode,
  type ProjectInfo,
  type ProjectNode,
  type TreeNode,
  type WorkspaceInfo,
  type WorkspaceNode,
  buildTree,
  defaultExpanded,
  directContents,
  flattenTree,
  folderOptions,
  parentFolderName,
  rowKey,
  staleOpen,
} from "../shared/tree";

const key = (id: string) => JSON.stringify(["mac", id]);
const P = (id: string) => projectKey("mac", id);

const folder = (
  id: string,
  name: string,
  parentId: string | null = null,
  pinnedAt: string | null = null,
) => ({ id, name, parentId, pinnedAt });

function ws(
  id: string,
  project: string,
  options: Partial<Omit<WorkspaceInfo, "key" | "projectKey">> = {},
): WorkspaceInfo {
  return {
    key: key(id),
    projectKey: P(project),
    name: id,
    title: null,
    branch: `branch/${id}`,
    pinnedAt: null,
    indicator: "done",
    indicatorLabel: "Done",
    parentAgentKey: null,
    archiving: false,
    statusEnteredAt: null,
    lastPromptAt: null,
    createdAt: null,
    background: false,
    directory: `/src/${id}`,
    labels: [],
    ...options,
  };
}

const agent = (id: string, workspace: string): AgentInfo => ({
  key: JSON.stringify(["mac", id]),
  workspaceKey: key(workspace),
});
const parent = (id: string) => JSON.stringify(["mac", id]);

const projects: ProjectInfo[] = [
  { key: P("p1"), name: "warehousenow/core" },
  { key: P("p2"), name: "fivetro/lookout" },
  { key: P("p3"), name: "brainstorming" },
  { key: P("p4"), name: "Bosun" },
];

const layout: Layout = {
  folders: [
    folder("a", "fivetro"),
    folder("b", "Avenue"),
    folder("c", "WarehouseNow", "a"),
    folder("z", "Zed pinned", null, "2026-01-01T00:00:00.000Z"),
  ],
  placements: { [P("p1")]: "c", [P("p2")]: "a", [P("gone")]: "a" },
};

function find(nodes: readonly TreeNode[], nodeKey: string): TreeNode | undefined {
  for (const node of nodes) {
    if (node.key === nodeKey) return node;
    const children =
      node.kind === "folder"
        ? node.children
        : node.kind === "project"
          ? node.workspaces
          : node.workers;
    const hit = find(children, nodeKey);
    if (hit) return hit;
  }
  return undefined;
}

const label = (node: TreeNode) =>
  node.kind === "workspace" ? `workspace:${node.title}` : `${node.kind}:${node.name}`;

const projectNode = (tree: readonly TreeNode[], id: string) =>
  find(tree, rowKey("project", P(id))) as ProjectNode;
const workspaceNode = (tree: readonly TreeNode[], id: string) =>
  find(tree, rowKey("workspace", key(id))) as WorkspaceNode;

describe("buildTree order", () => {
  const tree = buildTree(layout, projects, [], []);

  it("puts pinned folders, then folders, then unplaced projects, each A-Z case-insensitive", () => {
    expect(tree.map(label)).toEqual([
      "folder:Zed pinned",
      "folder:Avenue",
      "folder:fivetro",
      "project:Bosun",
      "project:brainstorming",
    ]);
  });

  it("sorts pinned subfolders first inside a folder too", () => {
    const nested: Layout = {
      folders: [folder("a", "A"), folder("x", "x-sub", "a"), folder("y", "y-sub", "a", "t")],
      placements: { [P("p4")]: "a" },
    };
    const top = buildTree(nested, projects, [], [])[0] as FolderNode;
    expect(top.children.map(label)).toEqual(["folder:y-sub", "folder:x-sub", "project:Bosun"]);
  });

  it("breaks name ties by id", () => {
    const tied: Layout = { folders: [folder("2", "Same"), folder("1", "Same")], placements: {} };
    expect(buildTree(tied, [], [], []).map((node) => (node as FolderNode).id)).toEqual(["1", "2"]);
  });

  it("nests placed projects and ignores placements of unknown projects", () => {
    const fivetro = find(tree, rowKey("folder", "a")) as FolderNode;
    expect(fivetro.children.map(label)).toEqual(["folder:WarehouseNow", "project:fivetro/lookout"]);
  });

  it("marks pinned folders and records each project's folder", () => {
    expect((tree[0] as FolderNode).pinned).toBe(true);
    expect((tree[1] as FolderNode).pinned).toBe(false);
    expect(projectNode(tree, "p1").folderId).toBe("c");
    expect(projectNode(tree, "p4").folderId).toBeNull();
  });

  it("resolves v1 placements keyed by bare project id", () => {
    const v1: Layout = { folders: [folder("a", "A")], placements: { p3: "a" } };
    const top = buildTree(v1, projects, [], [])[0] as FolderNode;
    expect(top.children.map(label)).toEqual(["project:brainstorming"]);
  });

  it("treats a placement into a missing folder as top level", () => {
    const stray: Layout = { folders: [], placements: { [P("p4")]: "missing" } };
    expect(buildTree(stray, projects, [], []).map(label)).toContain("project:Bosun");
  });
});

describe("buildTree counts", () => {
  it("counts every project inside a folder, including subfolders", () => {
    const tree = buildTree(layout, projects, [], []);
    expect((find(tree, rowKey("folder", "a")) as FolderNode).projectCount).toBe(2);
    expect((find(tree, rowKey("folder", "c")) as FolderNode).projectCount).toBe(1);
    expect((find(tree, rowKey("folder", "b")) as FolderNode).projectCount).toBe(0);
  });

  it("counts every workspace shown inside a project, including nested workers", () => {
    const workspaces = [
      ws("coord", "p4"),
      ws("w1", "p4", { parentAgentKey: parent("ac") }),
      ws("other", "p4"),
    ];
    const tree = buildTree(layout, projects, workspaces, [agent("ac", "coord")]);
    expect(projectNode(tree, "p4").workspaceCount).toBe(3);
  });
});

describe("buildTree workspaces", () => {
  it("lists pinned workspaces first, then the rest A-Z by title, falling back to name", () => {
    const workspaces = [
      ws("w-zeta", "p4", { title: "zeta" }),
      ws("w-alpha", "p4", { title: "Alpha" }),
      ws("w-main", "p4", { title: null, name: "main" }),
      ws("w-pin", "p4", { title: "Pinned one", pinnedAt: "2026-01-01T00:00:00.000Z" }),
    ];
    const project = projectNode(buildTree(layout, projects, workspaces, []), "p4");
    expect(project.workspaces.map(label)).toEqual([
      "workspace:Pinned one",
      "workspace:Alpha",
      "workspace:main",
      "workspace:zeta",
    ]);
    expect(project.workspaces[0]?.pinned).toBe(true);
    expect(project.workspaces[1]?.pinned).toBe(false);
  });

  it("omits workspaces being archived", () => {
    const workspaces = [ws("keep", "p4"), ws("going", "p4", { archiving: true })];
    const project = projectNode(buildTree(layout, projects, workspaces, []), "p4");
    expect(project.workspaces.map(label)).toEqual(["workspace:keep"]);
  });

  it("carries branch, indicator and label", () => {
    const workspaces = [ws("w", "p4", { indicator: "failed", indicatorLabel: "Failed" })];
    expect(workspaceNode(buildTree(layout, projects, workspaces, []), "w")).toMatchObject({
      workspaceKey: key("w"),
      projectKey: P("p4"),
      branch: "branch/w",
      indicator: "failed",
      indicatorLabel: "Failed",
    });
  });
});

describe("coordinator nesting", () => {
  it("nests a worker under its coordinator in the same project", () => {
    const workspaces = [ws("coord", "p4"), ws("w1", "p4", { parentAgentKey: parent("ac") })];
    const tree = buildTree(layout, projects, workspaces, [agent("ac", "coord")]);
    const project = projectNode(tree, "p4");
    expect(project.workspaces.map(label)).toEqual(["workspace:coord"]);
    expect(project.workspaces[0]?.workers.map(label)).toEqual(["workspace:w1"]);
    expect(project.workspaces[0]?.workers[0]?.projectName).toBeNull();
  });

  it("nests a worker from another project and names its project", () => {
    const workspaces = [ws("coord", "p1"), ws("w1", "p4", { parentAgentKey: parent("ac") })];
    const tree = buildTree(layout, projects, workspaces, [agent("ac", "coord")]);
    expect(projectNode(tree, "p4").workspaces).toEqual([]);
    expect(workspaceNode(tree, "w1").projectName).toBe("Bosun");
    expect(projectNode(tree, "p1").workspaces[0]?.workers.map(label)).toEqual(["workspace:w1"]);
  });

  it("nests twice", () => {
    const workspaces = [
      ws("top", "p4"),
      ws("mid", "p4", { parentAgentKey: parent("a-top") }),
      ws("leaf", "p4", { parentAgentKey: parent("a-mid") }),
    ];
    const agents = [agent("a-top", "top"), agent("a-mid", "mid")];
    const project = projectNode(buildTree(layout, projects, workspaces, agents), "p4");
    expect(project.workspaces.map(label)).toEqual(["workspace:top"]);
    expect(project.workspaces[0]?.workers[0]?.workers.map(label)).toEqual(["workspace:leaf"]);
  });

  it("renders a worker under its own project when the coordinator is missing or archiving", () => {
    const workspaces = [
      ws("orphan", "p4", { parentAgentKey: parent("unknown-agent") }),
      ws("archived-coord", "p4", { archiving: true }),
      ws("w2", "p4", { parentAgentKey: parent("a2") }),
      ws("w3", "p4", { parentAgentKey: parent("a3") }),
    ];
    const agents = [agent("a2", "archived-coord"), agent("a3", "not-loaded")];
    const project = projectNode(buildTree(layout, projects, workspaces, agents), "p4");
    expect(project.workspaces.map(label)).toEqual([
      "workspace:orphan",
      "workspace:w2",
      "workspace:w3",
    ]);
  });

  it("guards against cycles by falling back to the project list", () => {
    const workspaces = [
      ws("x", "p4", { parentAgentKey: parent("ay") }),
      ws("y", "p4", { parentAgentKey: parent("ax") }),
      ws("self", "p4", { parentAgentKey: parent("aself") }),
      ws("tail", "p4", { parentAgentKey: parent("ax") }),
    ];
    const agents = [agent("ax", "x"), agent("ay", "y"), agent("aself", "self")];
    const tree = buildTree(layout, projects, workspaces, agents);
    expect(projectNode(tree, "p4").workspaces.map(label)).toEqual([
      "workspace:self",
      "workspace:x",
      "workspace:y",
    ]);
    expect(workspaceNode(tree, "x").workers.map(label)).toEqual(["workspace:tail"]);
  });

  it("sorts workers with pinned first, then A-Z", () => {
    const workspaces = [
      ws("coord", "p4"),
      ws("wb", "p4", { title: "b", parentAgentKey: parent("ac") }),
      ws("wa", "p4", { title: "a", parentAgentKey: parent("ac") }),
      ws("wp", "p4", { title: "z", pinnedAt: "t", parentAgentKey: parent("ac") }),
    ];
    const tree = buildTree(layout, projects, workspaces, [agent("ac", "coord")]);
    expect(workspaceNode(tree, "coord").workers.map(label)).toEqual([
      "workspace:z",
      "workspace:a",
      "workspace:b",
    ]);
  });
});

describe("aggregate status", () => {
  const statusOf = (indicators: Indicator[]) => {
    const workspaces = indicators.map((indicator, index) => ws(`w${index}`, "p1", { indicator }));
    const tree = buildTree(layout, projects, workspaces, []);
    return {
      project: projectNode(tree, "p1").status,
      folder: (find(tree, rowKey("folder", "c")) as FolderNode).status,
      parent: (find(tree, rowKey("folder", "a")) as FolderNode).status,
    };
  };

  it("shows nothing when everything is done", () => {
    expect(statusOf(["done", "done"])).toEqual({ project: null, folder: null, parent: null });
  });

  it("propagates the most urgent indicator up through folders", () => {
    expect(statusOf(["running", "failed", "done"]).parent).toBe("failed");
    expect(statusOf(["running", "failed", "attention"]).parent).toBe("attention");
    expect(statusOf(["needs_input", "failed", "running"]).parent).toBe("needs_input");
    expect(statusOf(["running"]).folder).toBe("running");
  });

  it("gives a coordinator the worst status of its workers, excluding itself", () => {
    const workspaces = [
      ws("coord", "p4", { indicator: "failed" }),
      ws("w1", "p4", { indicator: "running", parentAgentKey: parent("ac") }),
      ws("w2", "p1", { indicator: "done", parentAgentKey: parent("ac") }),
    ];
    const tree = buildTree(layout, projects, workspaces, [agent("ac", "coord")]);
    expect(workspaceNode(tree, "coord").workersStatus).toBe("running");
    expect(projectNode(tree, "p4").status).toBe("failed");
  });

  it("counts a worker's status in the coordinator's project, not its own", () => {
    const workspaces = [
      ws("coord", "p4"),
      ws("w1", "p1", { indicator: "needs_input", parentAgentKey: parent("ac") }),
    ];
    const tree = buildTree(layout, projects, workspaces, [agent("ac", "coord")]);
    expect(projectNode(tree, "p4").status).toBe("needs_input");
    expect(projectNode(tree, "p1").status).toBeNull();
  });
});

describe("flattenTree", () => {
  const workspaces = [
    ws("coord", "p4", { indicator: "running" }),
    ws("w1", "p4", { indicator: "failed", parentAgentKey: parent("ac") }),
    ws("leaf", "p4", { parentAgentKey: parent("a1") }),
  ];
  const tree = buildTree(layout, projects, workspaces, [agent("ac", "coord"), agent("a1", "w1")]);
  const rows = (expanded: string[]) => flattenTree(tree, new Set(expanded));
  const row = (expanded: string[], rowKeyValue: string) =>
    rows(expanded).find((item) => item.key === rowKeyValue);

  it("shows only top-level rows when nothing is expanded", () => {
    expect(rows([]).map((item) => item.key)).toEqual([
      rowKey("folder", "z"),
      rowKey("folder", "b"),
      rowKey("folder", "a"),
      rowKey("project", P("p4")),
      rowKey("project", P("p3")),
    ]);
  });

  it("descends into expanded rows with depth and parent keys", () => {
    const result = rows([rowKey("folder", "a"), rowKey("folder", "c")]);
    expect(result.map((item) => [item.key, item.depth, item.parentKey])).toEqual([
      [rowKey("folder", "z"), 0, null],
      [rowKey("folder", "b"), 0, null],
      [rowKey("folder", "a"), 0, null],
      [rowKey("folder", "c"), 1, rowKey("folder", "a")],
      [rowKey("project", P("p1")), 2, rowKey("folder", "c")],
      [rowKey("project", P("p2")), 1, rowKey("folder", "a")],
      [rowKey("project", P("p4")), 0, null],
      [rowKey("project", P("p3")), 0, null],
    ]);
  });

  it("shows an empty row inside an expanded empty folder or project", () => {
    const empties = rows([rowKey("folder", "b"), rowKey("project", P("p3"))]).flatMap((item) =>
      item.kind === "empty" ? [[item.label, item.depth, item.parentKey]] : [],
    );
    expect(empties).toEqual([
      ["Empty folder", 1, rowKey("folder", "b")],
      ["No active workspaces", 1, rowKey("project", P("p3"))],
    ]);
  });

  it("shows the aggregate only on collapsed rows", () => {
    expect(row([], rowKey("project", P("p4")))?.aggregate).toBe("failed");
    const expanded = [rowKey("project", P("p4"))];
    expect(row(expanded, rowKey("project", P("p4")))?.aggregate).toBeNull();
    expect(row(expanded, rowKey("workspace", key("coord")))).toMatchObject({
      aggregate: "failed",
      expandable: true,
      expanded: false,
    });
  });

  it("draws guides for every coordinator group a worker sits in", () => {
    const expanded = [
      rowKey("project", P("p4")),
      rowKey("workspace", key("coord")),
      rowKey("workspace", key("w1")),
    ];
    expect(row(expanded, rowKey("workspace", key("coord")))?.guides).toEqual([]);
    expect(row(expanded, rowKey("workspace", key("w1")))?.guides).toEqual([1]);
    expect(row(expanded, rowKey("workspace", key("leaf")))).toMatchObject({
      guides: [1, 2],
      depth: 3,
      expandable: false,
      parentKey: rowKey("workspace", key("w1")),
    });
  });
});

describe("defaultExpanded", () => {
  it("expands every folder and no project", () => {
    expect(defaultExpanded(layout)).toEqual(
      new Set(["a", "b", "c", "z"].map((id) => rowKey("folder", id))),
    );
  });
});

describe("folderOptions", () => {
  it("lists Top level, then folders in tree order indented by depth", () => {
    expect(folderOptions(layout, { current: "c" })).toEqual([
      { id: null, name: "Top level", depth: 0, current: false },
      { id: "z", name: "Zed pinned", depth: 1, current: false },
      { id: "b", name: "Avenue", depth: 1, current: false },
      { id: "a", name: "fivetro", depth: 1, current: false },
      { id: "c", name: "WarehouseNow", depth: 2, current: true },
    ]);
  });

  it("marks Top level as current", () => {
    expect(folderOptions(layout, { current: null })[0]?.current).toBe(true);
  });

  it("excludes a moving folder and its subtree", () => {
    expect(
      folderOptions(layout, { current: null, exclude: "a" }).map((option) => option.id),
    ).toEqual([null, "z", "b"]);
  });
});

describe("parentFolderName", () => {
  it("names the parent or the top level", () => {
    expect(parentFolderName(layout, "c")).toBe("fivetro");
    expect(parentFolderName(layout, "a")).toBe("Top level");
  });
});

describe("directContents", () => {
  const tree = buildTree(layout, projects, [], []);

  it("counts a folder's direct subfolders and projects, not deeper ones", () => {
    expect(directContents(tree, "a")).toEqual({ subfolders: 1, projects: 1 });
    expect(directContents(tree, "c")).toEqual({ subfolders: 0, projects: 1 });
  });

  it("is zero for an empty or missing folder", () => {
    expect(directContents(tree, "b")).toEqual({ subfolders: 0, projects: 0 });
    expect(directContents(tree, "missing")).toEqual({ subfolders: 0, projects: 0 });
  });
});

describe("staleOpen", () => {
  const present = new Set([rowKey("folder", "a"), rowKey("workspace", "w1")]);

  it("keeps a menu and an edit whose rows are still there", () => {
    expect(
      staleOpen(present, rowKey("folder", "a"), { kind: "workspace", key: rowKey("workspace", "w1") }),
    ).toEqual({ menu: false, edit: false });
  });

  it("flags a menu whose row went away", () => {
    expect(staleOpen(present, rowKey("folder", "gone"), null)).toEqual({ menu: true, edit: false });
  });

  it("flags a rename whose row went away", () => {
    expect(staleOpen(present, null, { kind: "folder", key: rowKey("folder", "gone") })).toEqual({
      menu: false,
      edit: true,
    });
  });

  it("flags a new subfolder whose parent went away", () => {
    expect(staleOpen(present, null, { kind: "new", parentId: "gone" }).edit).toBe(true);
    expect(staleOpen(present, null, { kind: "new", parentId: "a" }).edit).toBe(false);
  });

  it("never flags a new top-level folder", () => {
    expect(staleOpen(new Set(), null, { kind: "new", parentId: null })).toEqual({
      menu: false,
      edit: false,
    });
  });
});
