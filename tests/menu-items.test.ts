import { describe, expect, it } from "vitest";
import { type MenuEntry, menuFor, touchMenus } from "../shared/menu-items";

const ids = (entries: MenuEntry[]) =>
  entries.map((entry) => (entry.type === "separator" ? "—" : entry.id));

describe("menuFor", () => {
  it("lists folder actions with the delete hint", () => {
    const entries = menuFor({ kind: "folder", pinned: false, parentName: "Fivetro" });
    expect(ids(entries)).toEqual(["newSubfolder", "rename", "move", "pin", "—", "delete"]);
    expect(entries).toContainEqual({
      type: "item",
      id: "delete",
      label: "Delete folder",
      icon: "Trash2",
      danger: true,
      hint: "Contents move up to Fivetro",
    });
    expect(entries).toContainEqual(expect.objectContaining({ id: "pin", label: "Pin to top" }));
  });

  it("offers unpin for a pinned folder", () => {
    const entries = menuFor({ kind: "folder", pinned: true, parentName: "Top level" });
    expect(entries).toContainEqual(expect.objectContaining({ id: "pin", label: "Unpin from top" }));
  });

  it("offers Remove from folder only for a placed project", () => {
    expect(ids(menuFor({ kind: "project", placed: false }))).toEqual(["newWorkspace", "move"]);
    expect(ids(menuFor({ kind: "project", placed: true }))).toEqual([
      "newWorkspace",
      "move",
      "removeFromFolder",
    ]);
    expect(menuFor({ kind: "project", placed: false })).toContainEqual(
      expect.objectContaining({ id: "move", label: "Move to folder…" }),
    );
  });

  it("lists workspace actions and hides Copy branch name without a branch", () => {
    expect(ids(menuFor({ kind: "workspace", pinned: false, branch: "main" }))).toEqual([
      "rename",
      "pin",
      "copyBranch",
      "—",
      "archive",
    ]);
    expect(ids(menuFor({ kind: "workspace", pinned: true, branch: null }))).toEqual([
      "rename",
      "pin",
      "—",
      "archive",
    ]);
    expect(menuFor({ kind: "workspace", pinned: true, branch: null })).toContainEqual(
      expect.objectContaining({ id: "pin", label: "Unpin" }),
    );
  });
});

describe("touchMenus", () => {
  it("is on in the compact layout", () => {
    expect(touchMenus(true, "web")).toBe(true);
    expect(touchMenus(true, "ios")).toBe(true);
  });

  it("is on for tablets that aren't compact", () => {
    expect(touchMenus(false, "ios")).toBe(true);
    expect(touchMenus(false, "android")).toBe(true);
  });

  it("is off on desktop web", () => {
    expect(touchMenus(false, "web")).toBe(false);
  });
});
