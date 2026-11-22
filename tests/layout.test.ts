import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  EMPTY_LAYOUT,
  layoutSchema,
  layoutSettings,
  mergeViewPatch,
  validateLayout,
  validateName,
  viewPrefs,
  viewSettings,
} from "../shared/layout";

const folder = (id: string, name: string, parentId: string | null = null) => ({
  id,
  name,
  parentId,
  pinnedAt: null,
});

describe("layoutSchema", () => {
  it("parses a missing document as an empty layout", () => {
    expect(layoutSchema.parse({})).toEqual(EMPTY_LAYOUT);
  });

  it("trims folder names", () => {
    const parsed = layoutSchema.parse({ folders: [folder("a", "  Fivetro  ")] });
    expect(parsed.folders[0]?.name).toBe("Fivetro");
  });

  it("rejects blank folder names", () => {
    expect(layoutSchema.safeParse({ folders: [folder("a", "   ")] }).success).toBe(false);
  });

  it("rejects names over 80 characters", () => {
    expect(layoutSchema.safeParse({ folders: [folder("a", "x".repeat(81))] }).success).toBe(
      false,
    );
  });

  it("rejects duplicate folder ids", () => {
    const result = layoutSchema.safeParse({ folders: [folder("a", "One"), folder("a", "Two")] });
    expect(result.success).toBe(false);
  });

  it("rejects a parent that does not exist", () => {
    const result = layoutSchema.safeParse({ folders: [folder("a", "One", "missing")] });
    expect(result.success).toBe(false);
  });

  it("rejects a placement into a missing folder", () => {
    const result = layoutSchema.safeParse({ folders: [], placements: { p1: "missing" } });
    expect(result.success).toBe(false);
  });

  it("rejects a parent cycle", () => {
    const result = layoutSchema.safeParse({
      folders: [folder("a", "One", "b"), folder("b", "Two", "a")],
    });
    expect(result.success).toBe(false);
  });

  it("accepts nested folders and placements", () => {
    const layout = {
      folders: [folder("a", "Fivetro"), folder("b", "WarehouseNow", "a")],
      placements: { p1: "b" },
    };
    expect(layoutSchema.parse(layout)).toEqual(layout);
    expect(validateLayout(layout)).toEqual([]);
  });
});

describe("v1 documents", () => {
  it("parse with pinnedAt defaulting to null and bare project id placements kept", () => {
    const v1 = {
      folders: [
        { id: "a", name: "Fivetro", parentId: null },
        { id: "b", name: "WarehouseNow", parentId: "a" },
      ],
      placements: { "proj-1": "b" },
    };
    expect(layoutSchema.parse(v1)).toEqual({
      folders: [
        { id: "a", name: "Fivetro", parentId: null, pinnedAt: null },
        { id: "b", name: "WarehouseNow", parentId: "a", pinnedAt: null },
      ],
      placements: { "proj-1": "b" },
    });
  });

  it("keeps a folder pin", () => {
    const pinned = { ...folder("a", "Fivetro"), pinnedAt: "2026-11-12T00:00:00.000Z" };
    expect(layoutSchema.parse({ folders: [pinned] }).folders[0]?.pinnedAt).toBe(
      "2026-11-12T00:00:00.000Z",
    );
  });
});

describe("validateName", () => {
  it("accepts a trimmed name", () => {
    expect(validateName("  Fivetro ")).toBeNull();
  });

  it("rejects blank", () => {
    expect(validateName("   ")).toBe("Name can't be blank");
  });

  it("rejects over 80 characters after trimming", () => {
    expect(validateName("x".repeat(80))).toBeNull();
    expect(validateName(` ${"x".repeat(81)} `)).toBe("Too long: 81/80 characters");
  });
});

describe("layoutSettings", () => {
  it("is a host-scoped version 1 document named layout", () => {
    expect(layoutSettings).toMatchObject({ id: "layout", scope: "host", version: 1 });
  });
});

describe("viewSettings", () => {
  it("is a device-scoped version 1 document named view", () => {
    expect(viewSettings).toMatchObject({ id: "view", scope: "device", version: 1 });
  });

  it("leaves expanded unset for a missing document so first run can apply defaults", () => {
    expect(viewSettings.schema.parse({})).toEqual({});
  });

  it("parses saved row keys", () => {
    expect(viewSettings.schema.parse({ expanded: ["folder:a"] })).toEqual({
      expanded: ["folder:a"],
    });
  });

  it("parses the view mode, Display choices, grouping and collapsed headers", () => {
    const stored = {
      expanded: ["folder:a"],
      mode: "focus",
      groupBy: "status",
      shownAbove: "hide",
      folderStatus: "counts",
      density: "compact",
      collapsed: ["section:focus:today"],
    };
    expect(viewSettings.schema.parse(stored)).toEqual(stored);
  });

  it("drops an unknown choice instead of rejecting the whole document", () => {
    expect(
      viewSettings.schema.parse({ expanded: ["folder:a"], mode: "kanban", density: 3 }),
    ).toStrictEqual({ expanded: ["folder:a"] });
  });

  it("parses a document with unknown values into valid JSON", () => {
    const stored = { mode: "kanban", groupBy: 7, density: "tiny", collapsed: "x" };
    expect(() => z.json().parse(viewSettings.schema.parse(stored))).not.toThrow();
  });

  it("keeps the valid fields of a document with unknown values", () => {
    const stored = {
      expanded: ["folder:a"],
      mode: "kanban",
      groupBy: "status",
      shownAbove: "sometimes",
      folderStatus: "counts",
      density: 3,
      collapsed: ["section:focus:today"],
    };
    expect(viewSettings.schema.parse(stored)).toStrictEqual({
      expanded: ["folder:a"],
      groupBy: "status",
      folderStatus: "counts",
      collapsed: ["section:focus:today"],
    });
  });
});

describe("viewPrefs", () => {
  it("defaults to Folders, group by folder, keep, dot, comfortable and background hidden", () => {
    expect(viewPrefs({})).toEqual({
      mode: "folders",
      groupBy: "folder",
      shownAbove: "keep",
      folderStatus: "dot",
      density: "comfortable",
      background: "hide",
    });
  });

  it("drops an unknown background choice instead of failing the document", () => {
    expect(viewPrefs(viewSettings.schema.parse({ background: "sometimes" })).background).toBe("hide");
  });

  it("keeps saved choices", () => {
    expect(
      viewPrefs({
        mode: "open",
        groupBy: "recency",
        shownAbove: "dim",
        folderStatus: "counts",
        density: "compact",
        background: "show",
      }),
    ).toEqual({
      mode: "open",
      groupBy: "recency",
      shownAbove: "dim",
      folderStatus: "counts",
      density: "compact",
      background: "show",
    });
  });
});

describe("mergeViewPatch", () => {
  it("merges a patch made before load into the loaded doc", () => {
    const loaded = {
      expanded: ["folder:a"],
      collapsed: ["section:focus:today"],
      mode: "focus" as const,
    };
    expect(mergeViewPatch(loaded, { density: "compact" })).toStrictEqual({
      expanded: ["folder:a"],
      collapsed: ["section:focus:today"],
      mode: "focus",
      density: "compact",
    });
  });

  it("lets the patch win over the loaded fields it changes", () => {
    expect(
      mergeViewPatch({ mode: "focus", groupBy: "status" }, { mode: "open" }),
    ).toStrictEqual({ mode: "open", groupBy: "status" });
  });
});
