import { describe, expect, it } from "vitest";
import { type Layout, validateLayout } from "../shared/layout";
import {
  BAD_NAME,
  INTO_ITSELF,
  MISSING_FOLDER,
  MISSING_PARENT,
  MISSING_PROJECT,
  UNDO_STALE,
  applyOp,
  descendantIds,
  newFolderId,
  type OpResult,
} from "../shared/ops";
import { projectKey } from "../shared/placement";

const P1 = projectKey("mac", "p1");
const P2 = projectKey("mac", "p2");
const live = new Set([P1, P2]);
const NOW = "2026-11-12T10:00:00.000Z";
const now = () => NOW;

const folder = (id: string, name: string, parentId: string | null, pinnedAt: string | null = null) => ({
  id,
  name,
  parentId,
  pinnedAt,
});

const base: Layout = {
  folders: [folder("a", "Fivetro", null), folder("b", "WarehouseNow", "a"), folder("c", "Deep", "b")],
  placements: { [P1]: "b" },
};

const EMPTY: Layout = { folders: [], placements: {} };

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
    expect(next.folders).toContainEqual(folder("n", "New", null));
  });

  it("adds a subfolder", () => {
    const next = ok(applyOp(base, { type: "createFolder", id: "n", name: "Sub", parentId: "c" }, live));
    expect(next.folders).toContainEqual(folder("n", "Sub", "c"));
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
    expect(next.placements).toEqual({ [P1]: "a" });
  });

  it("moves contents of a top-level folder to the top level", () => {
    const layout: Layout = { ...base, placements: { [P1]: "a" } };
    const next = ok(applyOp(layout, { type: "deleteFolder", folderId: "a" }, live));
    expect(next.folders.find((folder) => folder.id === "b")?.parentId).toBeNull();
    expect(next.placements).toEqual({});
  });

  it("re-parents placements that don't resolve to a live project", () => {
    const gone = projectKey("mac", "gone");
    const layout: Layout = { ...base, placements: { [P1]: "b", [gone]: "b", legacy: "b" } };
    const next = ok(applyOp(layout, { type: "deleteFolder", folderId: "b" }, live));
    expect(next.placements).toEqual({ [P1]: "a", [gone]: "a", legacy: "a" });
  });

  it("rejects a missing folder", () => {
    expect(error(applyOp(base, { type: "deleteFolder", folderId: "zz" }, live))).toBe(MISSING_FOLDER);
  });
});

describe("placeProject", () => {
  it("places a project in a folder", () => {
    const next = ok(applyOp(base, { type: "placeProject", projectKey: P2, folderId: "c" }, live));
    expect(next.placements).toEqual({ [P1]: "b", [P2]: "c" });
  });

  it("moves a project to the top level with null", () => {
    const next = ok(applyOp(base, { type: "placeProject", projectKey: P1, folderId: null }, live));
    expect(next.placements).toEqual({});
  });

  it("rejects a project that is not live", () => {
    const gone = projectKey("mac", "gone");
    expect(error(applyOp(base, { type: "placeProject", projectKey: gone, folderId: "a" }, live))).toBe(
      MISSING_PROJECT,
    );
  });

  it("rejects a missing folder", () => {
    expect(error(applyOp(base, { type: "placeProject", projectKey: P2, folderId: "zz" }, live))).toBe(
      MISSING_PARENT,
    );
  });

  it("placing a project in its current folder is a no-op", () => {
    const next = ok(applyOp(base, { type: "placeProject", projectKey: P1, folderId: "b" }, live));
    expect(next).toEqual(base);
  });

  it("moves a project still stored under its legacy v1 id", () => {
    const legacy: Layout = { ...base, placements: { p1: "b" } };
    const next = ok(applyOp(legacy, { type: "placeProject", projectKey: P1, folderId: null }, live));
    expect(next.placements).toEqual({});
  });
});

describe("pinFolder", () => {
  it("pins a folder with the current time", () => {
    const next = ok(applyOp(base, { type: "pinFolder", folderId: "b", pinned: true }, live, now));
    expect(next.folders.find((item) => item.id === "b")?.pinnedAt).toBe(NOW);
  });

  it("keeps the original time when pinning a pinned folder", () => {
    const pinned: Layout = { folders: [folder("a", "Fivetro", null, "earlier")], placements: {} };
    const next = ok(applyOp(pinned, { type: "pinFolder", folderId: "a", pinned: true }, live, now));
    expect(next.folders[0]?.pinnedAt).toBe("earlier");
  });

  it("unpins a folder", () => {
    const pinned: Layout = { ...base, folders: [folder("a", "Fivetro", null, "earlier")], placements: {} };
    const next = ok(applyOp(pinned, { type: "pinFolder", folderId: "a", pinned: false }, live, now));
    expect(next.folders[0]?.pinnedAt).toBeNull();
  });

  it("rejects a missing folder", () => {
    expect(error(applyOp(base, { type: "pinFolder", folderId: "zz", pinned: true }, live, now))).toBe(
      MISSING_FOLDER,
    );
  });

  it("keeps the pin when a folder is renamed or moved", () => {
    const pinned: Layout = { ...base, folders: [...base.folders.slice(0, 2), folder("c", "Deep", "b", "t")] };
    const renamed = ok(applyOp(pinned, { type: "renameFolder", folderId: "c", name: "Deeper" }, live));
    const moved = ok(applyOp(renamed, { type: "moveFolder", folderId: "c", parentId: null }, live));
    expect(moved.folders.find((item) => item.id === "c")).toEqual(folder("c", "Deeper", null, "t"));
  });
});

describe("restore", () => {
  it("replaces the layout with the snapshot when nothing changed since the op", () => {
    const deleted = ok(applyOp(base, { type: "deleteFolder", folderId: "b" }, live));
    const restored = ok(applyOp(deleted, { type: "restore", layout: base, expected: deleted }, live));
    expect(restored).toEqual(base);
  });

  it("refuses after an intervening rename", () => {
    const deleted = ok(applyOp(base, { type: "deleteFolder", folderId: "b" }, live));
    const renamed = ok(applyOp(deleted, { type: "renameFolder", folderId: "a", name: "X" }, live));
    expect(error(applyOp(renamed, { type: "restore", layout: base, expected: deleted }, live))).toBe(
      UNDO_STALE,
    );
  });

  it("refuses after an intervening create", () => {
    const moved = ok(applyOp(base, { type: "moveFolder", folderId: "c", parentId: null }, live));
    const created = ok(
      applyOp(moved, { type: "createFolder", id: "n", name: "New", parentId: null }, live),
    );
    expect(error(applyOp(created, { type: "restore", layout: base, expected: moved }, live))).toBe(
      UNDO_STALE,
    );
  });

  it("compares after rewriting legacy keys", () => {
    const stored: Layout = { ...base, placements: { p1: "b" } };
    const restored = ok(applyOp(stored, { type: "restore", layout: EMPTY, expected: base }, live));
    expect(restored).toEqual(EMPTY);
  });

  it("ignores folder and key order", () => {
    const shuffled: Layout = {
      folders: [...base.folders].reverse().map(({ pinnedAt, parentId, name, id }) => ({
        pinnedAt,
        parentId,
        name,
        id,
      })),
      placements: { [P2]: "a", [P1]: "b" },
    };
    const current: Layout = { ...base, placements: { [P1]: "b", [P2]: "a" } };
    expect(applyOp(current, { type: "restore", layout: EMPTY, expected: shuffled }, live).ok).toBe(true);
  });

  it("rewrites the snapshot's resolvable legacy keys and keeps the rest", () => {
    const snapshot: Layout = { ...base, placements: { p2: "a", [projectKey("mac", "gone")]: "a" } };
    const restored = ok(applyOp(EMPTY, { type: "restore", layout: snapshot, expected: EMPTY }, live));
    expect(restored.placements).toEqual({ [P2]: "a", [projectKey("mac", "gone")]: "a" });
  });

  it("refuses an invalid snapshot", () => {
    const broken: Layout = { folders: [folder("a", "A", "missing")], placements: {} };
    expect(error(applyOp(base, { type: "restore", layout: broken, expected: base }, live))).toBe(
      "Folder a has a missing parent missing",
    );
  });
});

describe("normalization", () => {
  it("keeps a dead ref key through an op", () => {
    const layout: Layout = { ...base, placements: { [P1]: "b", [projectKey("mac", "gone")]: "a" } };
    const next = ok(applyOp(layout, { type: "renameFolder", folderId: "a", name: "X" }, live));
    expect(next.placements).toEqual({ [P1]: "b", [projectKey("mac", "gone")]: "a" });
  });

  it("keeps placements of projects that haven't loaded yet", () => {
    const layout: Layout = { ...base, placements: { [P1]: "b", [P2]: "a", p3: "c" } };
    const next = ok(applyOp(layout, { type: "renameFolder", folderId: "a", name: "X" }, new Set([P1])));
    expect(next.placements).toEqual({ [P1]: "b", [P2]: "a", p3: "c" });
  });

  it("rewrites a v1 layout's resolvable bare ids to ref keys and keeps the rest", () => {
    const v1: Layout = { ...base, placements: { p1: "b", p2: "a", gone: "a" } };
    const next = ok(applyOp(v1, { type: "pinFolder", folderId: "a", pinned: true }, live, now));
    expect(next.placements).toEqual({ [P1]: "b", [P2]: "a", gone: "a" });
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
