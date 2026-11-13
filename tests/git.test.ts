import { describe, expect, it } from "vitest";
import {
  type ArchiveData,
  type GitInfo,
  archiveRisk,
  archiveStillOk,
  feedReady,
  parseGit,
  sameGit,
  shownRisk,
  unpushed,
} from "../shared/git";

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
      aheadOfBase: null,
      branch: null,
    });
    expect(ok(descriptor({ gitRuntime: { isDirty: false, aheadOfOrigin: 3 } })).runtime).toEqual({
      dirty: false,
      ahead: 3,
      aheadOfBase: null,
      branch: null,
    });
  });

  it("reads commits ahead of the base from aheadBehind", () => {
    const runtime = { isDirty: false, aheadOfOrigin: null, aheadBehind: { ahead: 4, behind: 1 } };
    expect(ok(descriptor({ gitRuntime: runtime })).runtime).toEqual({ dirty: false, ahead: null, aheadOfBase: 4, branch: null });
    expect(ok(descriptor({ gitRuntime: { aheadBehind: null } })).runtime?.aheadOfBase).toBeNull();
    expect(ok(descriptor({ gitRuntime: { aheadBehind: { ahead: "4" } } })).runtime?.aheadOfBase).toBeNull();
  });

  it("reads the current branch, null for a detached HEAD or when it doesn't say", () => {
    const branch = (gitRuntime: Record<string, unknown>) => ok(descriptor({ gitRuntime })).runtime?.branch;
    expect(branch({ currentBranch: "feat/rates" })).toBe("feat/rates");
    expect(branch({ currentBranch: null })).toBeNull();
    expect(branch({})).toBeNull();
    expect(branch({ currentBranch: 3 })).toBeNull();
  });

  it("reads missing or unknown values as unknown", () => {
    const unknown = { dirty: null, ahead: null, aheadOfBase: null, branch: null };
    expect(ok(descriptor({ gitRuntime: {} })).runtime).toEqual(unknown);
    expect(
      ok(descriptor({ gitRuntime: { isDirty: "yes", aheadOfOrigin: "2", currentBranch: 1 } })).runtime,
    ).toEqual(unknown);
    expect(ok(descriptor({ gitRuntime: { isDirty: null, aheadOfOrigin: null } })).runtime).toEqual(unknown);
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
    const behind = (ahead: number) =>
      ok(descriptor({ gitRuntime: { isDirty: true, aheadOfOrigin: 1, aheadBehind: { ahead, behind: 0 } } }));
    expect(sameGit(behind(2), behind(2))).toBe(true);
    expect(sameGit(behind(2), behind(3))).toBe(false);
    const on = (currentBranch: string | null) =>
      ok(descriptor({ gitRuntime: { isDirty: true, aheadOfOrigin: 1, currentBranch } }));
    expect(sameGit(on("a"), on("a"))).toBe(true);
    expect(sameGit(on("a"), on("b"))).toBe(false);
    expect(sameGit(on("a"), on(null))).toBe(false);
    const withScript = (lifecycle: string) =>
      ok(descriptor({ scripts: [{ scriptName: "dev", lifecycle, terminalId: "t" }] }));
    expect(sameGit(withScript("running"), withScript("running"))).toBe(true);
    expect(sameGit(withScript("running"), withScript("stopped"))).toBe(false);
  });
});

describe("unpushed", () => {
  const runtime = (
    dirty: boolean | null,
    ahead: number | null,
    aheadOfBase: number | null = null,
    branch: string | null = "feat/rates",
  ): GitInfo => ({
    runtime: { dirty, ahead, aheadOfBase, branch },
    scripts: [],
  });

  it("is empty for a clean, pushed tree", () => {
    expect(unpushed(runtime(false, 0))).toEqual({ reasons: [], unknown: false });
    expect(unpushed(runtime(false, 0, 4))).toEqual({ reasons: [], unknown: false });
  });

  it("lists uncommitted changes and commits not on the upstream", () => {
    expect(unpushed(runtime(true, 0))).toEqual({ reasons: ["uncommitted changes"], unknown: false });
    expect(unpushed(runtime(false, 1))).toEqual({ reasons: ["1 commit not pushed"], unknown: false });
    expect(unpushed(runtime(true, 3)).reasons).toEqual(["uncommitted changes", "3 commits not pushed"]);
  });

  it("counts a never-pushed branch's commits ahead of the base", () => {
    expect(unpushed(runtime(false, null, 2))).toEqual({ reasons: ["2 commits not pushed"], unknown: false });
  });

  it("counts commits ahead of the base once the upstream is gone", () => {
    const gone = ok(descriptor({ gitRuntime: { isDirty: false, aheadOfOrigin: null, aheadBehind: { ahead: 1, behind: 5 } } }));
    expect(unpushed(gone)).toEqual({ reasons: ["1 commit not pushed"], unknown: false });
  });

  it("knows nothing is unpushed with no upstream and nothing ahead of the base", () => {
    expect(unpushed(runtime(false, null, 0))).toEqual({ reasons: [], unknown: false });
  });

  it("is unknown when both counts are missing, keeping what it does know", () => {
    expect(unpushed(runtime(false, null, null))).toEqual({ reasons: [], unknown: true });
    expect(unpushed(runtime(true, null, null))).toEqual({ reasons: ["uncommitted changes"], unknown: true });
  });

  it("is unknown without a runtime or a dirty flag", () => {
    expect(unpushed(null)).toEqual({ reasons: [], unknown: true });
    expect(unpushed({ runtime: null, scripts: [] })).toEqual({ reasons: [], unknown: true });
    expect(unpushed(runtime(null, 0))).toEqual({ reasons: [], unknown: true });
  });
});

describe("archiveRisk", () => {
  const runtime = (
    dirty: boolean | null,
    ahead: number | null,
    aheadOfBase: number | null = null,
    branch: string | null = "feat/rates",
  ): GitInfo => ({
    runtime: { dirty, ahead, aheadOfBase, branch },
    scripts: [],
  });
  const merged = { state: "merged", headRef: "feat/rates" };
  const open = { state: "open", headRef: "feat/rates" };

  it("is nothing for a clean, pushed tree, merged or not", () => {
    expect(archiveRisk(open, runtime(false, 0))).toEqual({ reasons: [], branchDeleted: false });
    expect(archiveRisk(merged, runtime(false, 0, 3))).toEqual({ reasons: [], branchDeleted: false });
  });

  it("names unpushed work, then git status unknown", () => {
    expect(archiveRisk(open, runtime(true, 2)).reasons).toEqual(["uncommitted changes", "2 commits not pushed"]);
    expect(archiveRisk(open, runtime(false, null, 2)).reasons).toEqual(["2 commits not pushed"]);
    expect(archiveRisk(open, runtime(true, null, null)).reasons).toEqual(["uncommitted changes", "git status unknown"]);
    expect(archiveRisk(open, runtime(null, 0)).reasons).toEqual(["git status unknown"]);
    expect(archiveRisk(open, null).reasons).toEqual(["git status unknown"]);
    expect(archiveRisk(merged, { runtime: null, scripts: [] }).reasons).toEqual(["git status unknown"]);
  });

  it("marks a merged PR whose upstream is gone as branch deleted, ignoring commits ahead of the base", () => {
    // A squash merge leaves the branch ahead of the base.
    expect(archiveRisk(merged, runtime(false, null, 4))).toEqual({ reasons: [], branchDeleted: true });
    expect(archiveRisk(merged, runtime(false, null, null))).toEqual({ reasons: [], branchDeleted: true });
  });

  it("still counts a dirty tree on a merged PR with the upstream gone, and an unknown one", () => {
    expect(archiveRisk(merged, runtime(true, null, 4))).toEqual({ reasons: ["uncommitted changes"], branchDeleted: false });
    expect(archiveRisk(merged, runtime(null, null, 4))).toEqual({ reasons: ["git status unknown"], branchDeleted: false });
  });

  it("counts commits ahead of the base when the PR isn't merged", () => {
    expect(archiveRisk(open, runtime(false, null, 4))).toEqual({ reasons: ["4 commits not pushed"], branchDeleted: false });
  });

  it("reads no PR as not merged", () => {
    expect(archiveRisk(null, runtime(false, null, 4))).toEqual({ reasons: ["4 commits not pushed"], branchDeleted: false });
  });

  it("isn't branch deleted on a detached HEAD or another branch than the PR's: status unknown", () => {
    const unknown = { reasons: ["git status unknown"], branchDeleted: false };
    expect(archiveRisk(merged, runtime(false, null, 4, null))).toEqual(unknown);
    expect(archiveRisk(merged, runtime(false, null, 0, "other"))).toEqual(unknown);
    expect(archiveRisk({ state: "merged", headRef: null }, runtime(false, null, 4))).toEqual(unknown);
    expect(archiveRisk(merged, runtime(true, null, 4, null))).toEqual({
      reasons: ["uncommitted changes", "git status unknown"],
      branchDeleted: false,
    });
  });
});

describe("archive re-check at confirm", () => {
  const K = (host: string, id: string) => JSON.stringify([host, id]);
  const git = (dirty: boolean | null, ahead: number | null, aheadOfBase: number | null = null): GitInfo => ({
    runtime: { dirty, ahead, aheadOfBase, branch: "feat/rates" },
    scripts: [],
  });
  const merged = { state: "merged", headRef: "feat/rates" };
  const data = (fields: Partial<ArchiveData> = {}): ArchiveData => ({
    prs: new Map([[K("mac", "a"), merged]]),
    gits: new Map([[K("mac", "a"), git(false, 0)]]),
    health: { pr: true, git: true },
    loaded: () => true,
    ...fields,
  });
  const nothing = { reasons: [], branchDeleted: false };

  it("is ready only with the host loaded and both families healthy", () => {
    expect(feedReady(K("mac", "a"), data())).toBe(true);
    expect(feedReady(K("mac", "a"), data({ loaded: (host) => host !== "mac" }))).toBe(false);
    expect(feedReady(K("mac", "a"), data({ health: { pr: false, git: true } }))).toBe(false);
    expect(feedReady(K("mac", "a"), data({ health: { pr: true, git: false } }))).toBe(false);
    expect(feedReady("not a ref key", data())).toBe(false);
  });

  it("archives when the risk now is what the dialog showed, or less", () => {
    expect(archiveStillOk(K("mac", "a"), nothing, data())).toBe(true);
    const shown = { reasons: ["uncommitted changes", "git status unknown"], branchDeleted: false };
    const dirty = data({ gits: new Map([[K("mac", "a"), git(true, 0)]]) });
    expect(archiveStillOk(K("mac", "a"), shown, dirty)).toBe(true);
    expect(archiveStillOk(K("mac", "a"), shown, data())).toBe(true);
  });

  it("refuses when the reasons grew", () => {
    const dirty = data({ gits: new Map([[K("mac", "a"), git(true, 0)]]) });
    expect(archiveStillOk(K("mac", "a"), nothing, dirty)).toBe(false);
    const more = data({ gits: new Map([[K("mac", "a"), git(false, 3)]]) });
    expect(archiveStillOk(K("mac", "a"), { reasons: ["1 commit not pushed"], branchDeleted: false }, more)).toBe(false);
    expect(archiveStillOk(K("mac", "a"), nothing, data({ gits: new Map() }))).toBe(false);
  });

  it("refuses when branch deleted changed either way", () => {
    const deleted = data({ gits: new Map([[K("mac", "a"), git(false, null, 2)]]) });
    expect(archiveStillOk(K("mac", "a"), { reasons: [], branchDeleted: true }, deleted)).toBe(true);
    expect(archiveStillOk(K("mac", "a"), nothing, deleted)).toBe(false);
    expect(archiveStillOk(K("mac", "a"), { reasons: [], branchDeleted: true }, data())).toBe(false);
  });

  it("refuses while the host isn't loaded or a family is in error", () => {
    const unknown = shownRisk(null);
    expect(archiveStillOk(K("mac", "a"), unknown, data({ loaded: () => false }))).toBe(false);
    expect(archiveStillOk(K("mac", "a"), unknown, data({ health: { pr: true, git: false } }))).toBe(false);
    expect(archiveStillOk(K("mac", "a"), unknown, data({ health: { pr: false, git: true } }))).toBe(false);
  });

  it("shows an unknown risk as git status unknown", () => {
    expect(shownRisk(null)).toEqual({ reasons: ["git status unknown"], branchDeleted: false });
    expect(shownRisk(nothing)).toBe(nothing);
  });
});
