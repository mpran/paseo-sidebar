import { describe, expect, it } from "vitest";
import { type Layout, validateLayout } from "../shared/layout";
import {
  BAD_NAME,
  INTO_ITSELF,
  MISSING_FOLDER,
  MISSING_PARENT,
  MISSING_PROJECT,
  applyOp,
  descendantIds,
  newFolderId,
  type OpResult,
} from "../shared/ops";

const live = new Set(["p1", "p2"]);

const base: Layout = {
  folders: [
    { id: "a", name: "Fivetro", parentId: null },
    { id: "b", name: "WarehouseNow", parentId: "a" },
    { id: "c", name: "Deep", parentId: "b" },
  ],
  placements: { p1: "b" },
};

function ok(result: OpResult): Layout {
  if (!result.ok) throw new Error(result.error);
  expect(validateLayout(result.layout)).toEqual([]);
  return result.layout;
}

function error(result: OpResult): string {
  if (result.ok) throw new Error("expected the op to fail");
  return result.error;
}

describe("createFolder", () => {
  it("adds a top-level folder with a trimmed name", () => {
    const next = ok(applyOp(base, { type: "createFolder", id: "n", name: "  New ", parentId: null }, live));
    expect(next.folders).toContainEqual({ id: "n", name: "New", parentId: null });
  });

  it("adds a subfolder", () => {
    const next = ok(applyOp(base, { type: "createFolder", id: "n", name: "Sub", parentId: "c" }, live));
    expect(next.folders).toContainEqual({ id: "n", name: "Sub", parentId: "c" });
  });

  it("rejects a blank name", () => {
    expect(error(applyOp(base, { type: "createFolder", id: "n", name: "  ", parentId: null }, live))).toBe(BAD_NAME);
  });

  it("rejects a missing parent", () => {
    expect(error(applyOp(base, { type: "createFolder", id: "n", name: "X", parentId: "zz" }, live))).toBe(MISSING_PARENT);
  });

  it("rejects a duplicate id", () => {
    expect(error(applyOp(base, { type: "createFolder", id: "a", name: "X", parentId: null }, live))).toBe(
      "That folder already exists",
    );
  });
});

describe("renameFolder", () => {
  it("renames", () => {
    const next = ok(applyOp(base, { type: "renameFolder", folderId: "a", name: "Customers" }, live));
    expect(next.folders.find((folder) => folder.id === "a")?.name).toBe("Customers");
  });

  it("rejects a missing folder", () => {
    expect(error(applyOp(base, { type: "renameFolder", folderId: "zz", name: "X" }, live))).toBe(MISSING_FOLDER);
  });
});

describe("moveFolder", () => {
  it("moves a folder to the top level", () => {
    const next = ok(applyOp(base, { type: "moveFolder", folderId: "c", parentId: null }, live));
    expect(next.folders.find((folder) => folder.id === "c")?.parentId).toBeNull();
  });

  it("refuses to move a folder into itself", () => {
    expect(error(applyOp(base, { type: "moveFolder", folderId: "a", parentId: "a" }, live))).toBe(INTO_ITSELF);
  });

  it("refuses to move a folder into a descendant", () => {
    expect(error(applyOp(base, { type: "moveFolder", folderId: "a", parentId: "c" }, live))).toBe(INTO_ITSELF);
  });

  it("rejects a missing target", () => {
    expect(error(applyOp(base, { type: "moveFolder", folderId: "c", parentId: "zz" }, live))).toBe(MISSING_PARENT);
  });

  it("moving a folder to its current parent is a no-op", () => {
    const next = ok(applyOp(base, { type: "moveFolder", folderId: "b", parentId: "a" }, live));
    expect(next).toEqual(base);
  });
});

describe("deleteFolder", () => {
  it("moves subfolders and projects up to the parent", () => {
    const next = ok(applyOp(base, { type: "deleteFolder", folderId: "b" }, live));
    expect(next.folders.map((folder) => folder.id)).toEqual(["a", "c"]);
    expect(next.folders.find((folder) => folder.id === "c")?.parentId).toBe("a");
    expect(next.placements).toEqual({ p1: "a" });
  });

  it("moves contents of a top-level folder to the top level", () => {
    const layout: Layout = { ...base, placements: { p1: "a" } };
    const next = ok(applyOp(layout, { type: "deleteFolder", folderId: "a" }, live));
    expect(next.folders.find((folder) => folder.id === "b")?.parentId).toBeNull();
    expect(next.placements).toEqual({});
  });

  it("rejects a missing folder", () => {
    expect(error(applyOp(base, { type: "deleteFolder", folderId: "zz" }, live))).toBe(MISSING_FOLDER);
  });
});

describe("placeProject", () => {
  it("places a project in a folder", () => {
    const next = ok(applyOp(base, { type: "placeProject", projectId: "p2", folderId: "c" }, live));
    expect(next.placements).toEqual({ p1: "b", p2: "c" });
  });

  it("moves a project to the top level with null", () => {
    const next = ok(applyOp(base, { type: "placeProject", projectId: "p1", folderId: null }, live));
    expect(next.placements).toEqual({});
  });

  it("rejects a project that is not live", () => {
    expect(error(applyOp(base, { type: "placeProject", projectId: "gone", folderId: "a" }, live))).toBe(
      MISSING_PROJECT,
    );
  });

  it("rejects a missing folder", () => {
    expect(error(applyOp(base, { type: "placeProject", projectId: "p2", folderId: "zz" }, live))).toBe(
      MISSING_PARENT,
    );
  });

  it("placing a project in its current folder is a no-op", () => {
    const next = ok(applyOp(base, { type: "placeProject", projectId: "p1", folderId: "b" }, live));
    expect(next).toEqual(base);
  });
});

describe("pruning", () => {
  it("drops placements of projects that left Paseo on any successful op", () => {
    const layout: Layout = { ...base, placements: { p1: "b", gone: "a" } };
    const next = ok(applyOp(layout, { type: "renameFolder", folderId: "a", name: "X" }, live));
    expect(next.placements).toEqual({ p1: "b" });
  });
});

describe("helpers", () => {
  it("descendantIds returns every nested folder", () => {
    expect(descendantIds(base, "a")).toEqual(new Set(["b", "c"]));
    expect(descendantIds(base, "c")).toEqual(new Set());
  });

  it("newFolderId returns distinct ids", () => {
    const first = newFolderId();
    const second = newFolderId();
    expect(first).toMatch(/^f_[a-z0-9]+$/);
    expect(first).not.toBe(second);
  });
});
