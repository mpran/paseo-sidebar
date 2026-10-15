import { describe, expect, it } from "vitest";
import {
  EMPTY_LAYOUT,
  layoutSchema,
  layoutSettings,
  validateLayout,
} from "../shared/layout";

const folder = (id: string, name: string, parentId: string | null = null) => ({
  id,
  name,
  parentId,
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

describe("layoutSettings", () => {
  it("is a host-scoped version 1 document named layout", () => {
    expect(layoutSettings).toMatchObject({ id: "layout", scope: "host", version: 1 });
  });
});
