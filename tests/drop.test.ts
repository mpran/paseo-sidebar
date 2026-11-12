import { describe, expect, it } from "vitest";
import { dropVerdict } from "../shared/drop";
import type { Layout } from "../shared/layout";

const layout: Layout = {
  folders: [
    { id: "a", name: "A", parentId: null, pinnedAt: null },
    { id: "b", name: "B", parentId: "a", pinnedAt: null },
    { id: "c", name: "C", parentId: null, pinnedAt: null },
  ],
  placements: {},
};

describe("dropVerdict", () => {
  it("accepts a folder dropped on another folder or the top level", () => {
    expect(dropVerdict(layout, { kind: "folder", id: "b" }, "c")).toBe("ok");
    expect(dropVerdict(layout, { kind: "folder", id: "b" }, null)).toBe("ok");
  });

  it("refuses a folder dropped on itself or its subtree", () => {
    expect(dropVerdict(layout, { kind: "folder", id: "a" }, "a")).toBe("bad");
    expect(dropVerdict(layout, { kind: "folder", id: "a" }, "b")).toBe("bad");
  });

  it("ignores a folder dropped where it already is", () => {
    expect(dropVerdict(layout, { kind: "folder", id: "b" }, "a")).toBe("noop");
    expect(dropVerdict(layout, { kind: "folder", id: "a" }, null)).toBe("noop");
  });

  it("accepts a project dropped on a different folder and ignores its current one", () => {
    expect(dropVerdict(layout, { kind: "project", key: "k", folderId: "a" }, "c")).toBe("ok");
    expect(dropVerdict(layout, { kind: "project", key: "k", folderId: "a" }, null)).toBe("ok");
    expect(dropVerdict(layout, { kind: "project", key: "k", folderId: "a" }, "a")).toBe("noop");
    expect(dropVerdict(layout, { kind: "project", key: "k", folderId: null }, null)).toBe("noop");
  });
});
