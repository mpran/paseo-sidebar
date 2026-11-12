import { describe, expect, it } from "vitest";
import {
  normalizePlacements,
  parsePlacementKey,
  projectKey,
  resolvePlacement,
} from "../shared/placement";

const mac = (id: string) => projectKey("mac", id);
const box = (id: string) => projectKey("box", id);

describe("projectKey", () => {
  it("matches the SDK ref key format", () => {
    expect(projectKey("mac", "p1")).toBe(JSON.stringify(["mac", "p1"]));
  });
});

describe("parsePlacementKey", () => {
  it("parses a ref key", () => {
    expect(parsePlacementKey(mac("p1"))).toEqual({ hostId: "mac", id: "p1" });
  });

  it("treats a bare project id as legacy", () => {
    expect(parsePlacementKey("p1")).toBeNull();
  });

  it("treats JSON that is not a two-string array as legacy", () => {
    expect(parsePlacementKey("[1,2]")).toBeNull();
    expect(parsePlacementKey('["a"]')).toBeNull();
    expect(parsePlacementKey('["a","b","c"]')).toBeNull();
    expect(parsePlacementKey("42")).toBeNull();
    expect(parsePlacementKey("[")).toBeNull();
  });
});

describe("resolvePlacement", () => {
  const live = [mac("p1"), box("p1"), mac("p2")];

  it("matches a ref key exactly", () => {
    expect(resolvePlacement(box("p1"), live)).toBe(box("p1"));
  });

  it("matches a legacy project id to the first connected project with that id", () => {
    expect(resolvePlacement("p1", live)).toBe(mac("p1"));
    expect(resolvePlacement("p2", live)).toBe(mac("p2"));
  });

  it("returns null for a dead ref key or unknown legacy id", () => {
    expect(resolvePlacement(mac("gone"), live)).toBeNull();
    expect(resolvePlacement("gone", live)).toBeNull();
  });
});

describe("normalizePlacements", () => {
  const live = new Set([mac("p1"), mac("p2"), box("p3")]);

  it("rewrites legacy keys to ref keys", () => {
    expect(normalizePlacements({ p1: "a", p3: "b" }, live)).toEqual({
      [mac("p1")]: "a",
      [box("p3")]: "b",
    });
  });

  it("keeps keys that match no live project", () => {
    expect(normalizePlacements({ [mac("gone")]: "a", gone: "b", p2: "c" }, live)).toEqual({
      [mac("gone")]: "a",
      gone: "b",
      [mac("p2")]: "c",
    });
  });

  it("keeps every other placement when only some projects have loaded", () => {
    const placements = { [mac("p1")]: "a", [mac("p7")]: "b", [box("p8")]: "c" };
    expect(normalizePlacements(placements, new Set([mac("p1")]))).toEqual(placements);
  });

  it("keeps an unresolved legacy key", () => {
    expect(normalizePlacements({ p9: "a" }, live)).toEqual({ p9: "a" });
  });

  it("prefers an existing ref key over a legacy key for the same project", () => {
    expect(normalizePlacements({ p1: "old", [mac("p1")]: "new" }, live)).toEqual({
      [mac("p1")]: "new",
    });
  });

  it("keeps ref keys of a host that has no live projects (offline host)", () => {
    expect(normalizePlacements({ [projectKey("laptop", "p9")]: "a" }, live)).toEqual({
      [projectKey("laptop", "p9")]: "a",
    });
  });

  it("changes nothing while no project is live yet", () => {
    const placements = { p1: "a", [mac("p2")]: "b" };
    expect(normalizePlacements(placements, new Set())).toEqual(placements);
  });

  it("is idempotent", () => {
    const once = normalizePlacements({ p1: "a", p3: "b", gone: "c" }, live);
    expect(normalizePlacements(once, live)).toEqual(once);
  });
});
