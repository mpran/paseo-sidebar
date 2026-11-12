import { describe, expect, it } from "vitest";
import {
  type FolderNode,
  type ProjectNode,
  type TreeNode,
  type WorkspaceNode,
  flattenTree,
} from "../shared/tree";
import { applyShownAbove, revealPath } from "../shared/views";
import { F, P, PR, W, agent, input, key, ws, workerOf } from "./fixtures";

function find(nodes: readonly TreeNode[], nodeKey: string): TreeNode | undefined {
  for (const node of nodes) {
    if (node.key === nodeKey) return node;
    const children =
      node.kind === "folder" ? node.children : node.kind === "project" ? node.workspaces : node.workers;
    const hit = find(children, nodeKey);
    if (hit) return hit;
  }
  return undefined;
}

const workspaces = [
  ws("solo", "brain", { title: "Solo" }),
  ws("other", "brain", { title: "Other" }),
  ws("coord", "docksnap", { title: "Coord" }),
  ws("w1", "docksnap", { title: "W1", ...workerOf("a-coord") }),
  ws("w2", "docksnap", { title: "W2", ...workerOf("a-coord") }),
];
const agents = [agent("a-coord", "coord")];
const { tree } = input(workspaces, agents);

describe("applyShownAbove", () => {
  it("keeps the tree as is", () => {
    expect(applyShownAbove(tree, new Set([key("solo")]), "keep")).toBe(tree);
  });

  it("dims rows listed above, workers included, and leaves the rest", () => {
    const result = applyShownAbove(tree, new Set([key("solo"), key("w1")]), "dim");
    expect((find(result, W("solo")) as WorkspaceNode).dim).toBe(true);
    expect((find(result, W("w1")) as WorkspaceNode).dim).toBe(true);
    expect((find(result, W("other")) as WorkspaceNode).dim).toBeFalsy();
    expect((find(result, W("coord")) as WorkspaceNode).dim).toBeFalsy();
    expect(find(tree, W("solo"))).not.toHaveProperty("dim");
  });

  it("hides rows listed above", () => {
    const result = applyShownAbove(tree, new Set([key("solo")]), "hide");
    expect(find(result, W("solo"))).toBeUndefined();
    expect(find(result, W("other"))).toBeDefined();
  });

  it("keeps a hidden coordinator, dimmed, while one of its workers is still listed", () => {
    const result = applyShownAbove(tree, new Set([key("coord"), key("w1")]), "hide");
    const coord = find(result, W("coord")) as WorkspaceNode;
    expect(coord.dim).toBe(true);
    expect(coord.workers.map((worker) => worker.key)).toEqual([W("w2")]);
  });

  it("drops the coordinator once all its workers are shown above too", () => {
    const result = applyShownAbove(tree, new Set([key("coord"), key("w1"), key("w2")]), "hide");
    expect(find(result, W("coord"))).toBeUndefined();
  });

  it("counts what a project lost and says so when nothing is left", () => {
    const result = applyShownAbove(
      tree,
      new Set([key("solo"), key("other"), key("coord"), key("w1"), key("w2")]),
      "hide",
    );
    const brain = find(result, PR("brain")) as ProjectNode;
    expect(brain.workspaces).toEqual([]);
    expect(brain.shownAbove).toBe(2);
    expect((find(result, PR("docksnap")) as ProjectNode).shownAbove).toBe(3);
    const rows = flattenTree(result, new Set([PR("brain"), F("avenue"), PR("dough")]));
    // Avenue › dough (never had any) comes before the unplaced brainstorming.
    expect(rows.filter((row) => row.kind === "empty").map((row) => row.kind === "empty" && row.label)).toEqual([
      "No active workspaces",
      "2 workspaces shown above",
    ]);
  });

  it("adds no row while a project still lists a workspace", () => {
    const result = applyShownAbove(tree, new Set([key("solo")]), "hide");
    const rows = flattenTree(result, new Set([PR("brain")]));
    expect(rows.some((row) => row.kind === "empty")).toBe(false);
    expect((find(result, PR("brain")) as ProjectNode).shownAbove).toBe(1);
  });

  it("says one workspace in the singular", () => {
    const { tree: single } = input([ws("only", "brain")]);
    const result = applyShownAbove(single, new Set([key("only")]), "hide");
    const rows = flattenTree(result, new Set([PR("brain")]));
    expect(rows.find((row) => row.kind === "empty")).toMatchObject({ label: "1 workspace shown above" });
  });

  it("keeps folder and project counts and status", () => {
    const result = applyShownAbove(tree, new Set([key("coord"), key("w1"), key("w2")]), "hide");
    const before = find(tree, PR("docksnap")) as ProjectNode;
    const after = find(result, PR("docksnap")) as ProjectNode;
    expect(after.workspaceCount).toBe(before.workspaceCount);
    expect((find(result, F("fivetro")) as FolderNode).projectCount).toBe(
      (find(tree, F("fivetro")) as FolderNode).projectCount,
    );
  });
});

describe("revealPath", () => {
  it("expands folders, the project and coordinators down to a nested worker", () => {
    expect(revealPath(tree, key("w2"))).toEqual({
      target: W("w2"),
      expand: [F("fivetro"), F("wn"), PR("docksnap"), W("coord")],
    });
  });

  it("expands only the project for an unplaced one", () => {
    expect(revealPath(tree, key("solo"))).toEqual({ target: W("solo"), expand: [PR("brain")] });
  });

  it("is null for a workspace that isn't in the tree", () => {
    expect(revealPath(tree, key("missing"))).toBeNull();
    expect(revealPath(tree, P("brain"))).toBeNull();
  });
});
