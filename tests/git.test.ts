import { describe, expect, it } from "vitest";
import { type GitInfo, parseGit, sameGit, workReasons } from "../shared/git";

const descriptor = (fields: Record<string, unknown> = {}) => ({
  id: "w1",
  projectId: "p1",
  name: "w1",
  status: "done",
  ...fields,
});

function ok(input: unknown): GitInfo {
  const result = parseGit(input);
  if (result.kind !== "ok") throw new Error(`expected ok, got ${JSON.stringify(result)}`);
  return result.git;
}

describe("parseGit", () => {
  it("reads no runtime and no scripts when both are absent", () => {
    expect(ok(descriptor())).toEqual({ runtime: null, scripts: [] });
  });

  it("reads a null gitRuntime as no runtime", () => {
    expect(ok(descriptor({ gitRuntime: null })).runtime).toBeNull();
  });

  it("reads dirty and ahead", () => {
    expect(ok(descriptor({ gitRuntime: { isDirty: true, aheadOfOrigin: 0 } })).runtime).toEqual({
      dirty: true,
      ahead: 0,
    });
    expect(ok(descriptor({ gitRuntime: { isDirty: false, aheadOfOrigin: 3 } })).runtime).toEqual({
      dirty: false,
      ahead: 3,
    });
  });

  it("reads missing or unknown values as unknown", () => {
    expect(ok(descriptor({ gitRuntime: {} })).runtime).toEqual({ dirty: null, ahead: null });
    expect(
      ok(descriptor({ gitRuntime: { isDirty: "yes", aheadOfOrigin: "2", currentBranch: "x" } })).runtime,
    ).toEqual({ dirty: null, ahead: null });
    expect(ok(descriptor({ gitRuntime: { isDirty: null, aheadOfOrigin: null } })).runtime).toEqual({
      dirty: null,
      ahead: null,
    });
  });

  it("is malformed when gitRuntime isn't an object", () => {
    expect(parseGit(descriptor({ gitRuntime: "dirty" })).kind).toBe("malformed");
    expect(parseGit(descriptor({ gitRuntime: [] })).kind).toBe("malformed");
  });

  it("reads scripts: name, whether running, terminal id", () => {
    const scripts = [
      { scriptName: "dev", type: "service", lifecycle: "running", terminalId: "t1", port: 3000 },
      { scriptName: "lint", type: "script", lifecycle: "stopped", terminalId: null },
      { scriptName: "db", type: "service", lifecycle: "starting" },
    ];
    expect(ok(descriptor({ scripts })).scripts).toEqual([
      { name: "dev", running: true, terminalId: "t1" },
      { name: "lint", running: false, terminalId: null },
      { name: "db", running: false, terminalId: null },
    ]);
  });

  it("is malformed when scripts isn't a list of named scripts", () => {
    expect(parseGit(descriptor({ scripts: "dev" })).kind).toBe("malformed");
    expect(parseGit(descriptor({ scripts: [{ lifecycle: "running" }] })).kind).toBe("malformed");
    expect(parseGit(descriptor({ scripts: [null] })).kind).toBe("malformed");
  });

  it("is malformed when the descriptor isn't an object, with a reason", () => {
    const result = parseGit(null);
    expect(result.kind).toBe("malformed");
    expect(result.kind === "malformed" && result.reason.length > 0).toBe(true);
    const nested = parseGit(descriptor({ gitRuntime: 4 }));
    expect(nested.kind === "malformed" && nested.reason.startsWith("gitRuntime")).toBe(true);
  });
});

describe("sameGit", () => {
  it("compares runtime and scripts", () => {
    const base = ok(descriptor({ gitRuntime: { isDirty: true, aheadOfOrigin: 1 } }));
    expect(sameGit(base, ok(descriptor({ gitRuntime: { isDirty: true, aheadOfOrigin: 1 } })))).toBe(true);
    expect(sameGit(base, ok(descriptor({ gitRuntime: { isDirty: false, aheadOfOrigin: 1 } })))).toBe(false);
    expect(sameGit(base, ok(descriptor()))).toBe(false);
    const withScript = (lifecycle: string) =>
      ok(descriptor({ scripts: [{ scriptName: "dev", lifecycle, terminalId: "t" }] }));
    expect(sameGit(withScript("running"), withScript("running"))).toBe(true);
    expect(sameGit(withScript("running"), withScript("stopped"))).toBe(false);
  });
});

describe("workReasons", () => {
  it("is empty for a clean, pushed tree", () => {
    expect(workReasons({ dirty: false, ahead: 0 })).toEqual([]);
  });

  it("lists uncommitted changes and unpushed commits", () => {
    expect(workReasons({ dirty: true, ahead: 0 })).toEqual(["uncommitted changes"]);
    expect(workReasons({ dirty: false, ahead: 1 })).toEqual(["1 commit not pushed"]);
    expect(workReasons({ dirty: true, ahead: 3 })).toEqual([
      "uncommitted changes",
      "3 commits not pushed",
    ]);
  });

  it("counts unknown git status as holding work", () => {
    expect(workReasons(null)).toEqual(["git status unknown"]);
    expect(workReasons({ dirty: null, ahead: 0 })).toEqual(["git status unknown"]);
    expect(workReasons({ dirty: true, ahead: null })).toEqual(["uncommitted changes", "git status unknown"]);
  });
});
