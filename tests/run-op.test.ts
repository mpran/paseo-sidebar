import { describe, expect, it } from "vitest";
import type { Layout } from "../shared/layout";
import { MISSING_PARENT, UNDO_STALE } from "../shared/ops";
import {
  GAVE_UP,
  type LayoutReadResult,
  type LayoutWriteResult,
  type RunOpDeps,
  runOp,
} from "../shared/run-op";

import { projectKey } from "../shared/placement";

const P1 = projectKey("mac", "p1");
const live = new Set([P1]);
const initial: Layout = {
  folders: [{ id: "a", name: "Fivetro", parentId: null, pinnedAt: null }],
  placements: {},
};

function store(options: { conflicts?: number; onConflict?: (values: Layout) => Layout } = {}) {
  let revision = "r0";
  let values: Layout = initial;
  let conflicts = options.conflicts ?? 0;
  const writes: Layout[] = [];
  const deps: RunOpDeps = {
    liveProjectKeys: live,
    read: async (): Promise<LayoutReadResult> => ({ status: "ready", revision, values }),
    write: async (input): Promise<LayoutWriteResult> => {
      if (conflicts > 0) {
        conflicts -= 1;
        if (options.onConflict) values = options.onConflict(values);
        revision = `${revision}x`;
        return { status: "conflict", error: "changed" };
      }
      if (input.revision !== revision) return { status: "conflict", error: "changed" };
      writes.push(input.values);
      values = input.values;
      revision = `${revision}+`;
      return { status: "saved", revision, values };
    },
  };
  return { deps, writes };
}

const place = { type: "placeProject", projectKey: P1, folderId: "a" } as const;
const placed: Layout = { ...initial, placements: { [P1]: "a" } };

describe("runOp", () => {
  it("saves on the first attempt", async () => {
    const { deps, writes } = store();
    expect(await runOp(deps, place)).toEqual({ ok: true, before: initial, after: placed });
    expect(writes).toEqual([placed]);
  });

  it("re-reads and re-applies after a conflict", async () => {
    const { deps, writes } = store({ conflicts: 1 });
    expect(await runOp(deps, place)).toMatchObject({ ok: true });
    expect(writes).toHaveLength(1);
  });

  it("gives up after three conflicts", async () => {
    const { deps, writes } = store({ conflicts: 3 });
    expect(await runOp(deps, place)).toEqual({ ok: false, error: GAVE_UP });
    expect(writes).toHaveLength(0);
  });

  it("returns op errors without writing", async () => {
    const { deps, writes } = store();
    const result = await runOp(deps, { type: "placeProject", projectKey: P1, folderId: "zz" });
    expect(result).toEqual({ ok: false, error: MISSING_PARENT });
    expect(writes).toHaveLength(0);
  });

  it("fails cleanly when another client deletes the target folder", async () => {
    const { deps, writes } = store({
      conflicts: 1,
      onConflict: () => ({ folders: [], placements: {} }),
    });
    expect(await runOp(deps, place)).toEqual({ ok: false, error: MISSING_PARENT });
    expect(writes).toHaveLength(0);
  });

  it("returns the snapshot the successful write was based on, for undo", async () => {
    const renamed: Layout = { ...initial, folders: [{ ...initial.folders[0]!, name: "Renamed" }] };
    const { deps } = store({ conflicts: 1, onConflict: () => renamed });
    const result = await runOp(deps, place);
    expect(result).toEqual({ ok: true, before: renamed, after: { ...renamed, placements: { [P1]: "a" } } });
  });

  it("undoes an op when nothing changed since", async () => {
    const { deps, writes } = store();
    const placedResult = await runOp(deps, place);
    if (!placedResult.ok) throw new Error(placedResult.error);
    const undone = await runOp(deps, {
      type: "restore",
      layout: placedResult.before,
      expected: placedResult.after,
    });
    expect(undone).toMatchObject({ ok: true, after: initial });
    expect(writes).toEqual([placed, initial]);
  });

  it("refuses to undo over a later edit", async () => {
    const { deps, writes } = store();
    const placedResult = await runOp(deps, place);
    if (!placedResult.ok) throw new Error(placedResult.error);
    await runOp(deps, { type: "renameFolder", folderId: "a", name: "Later" });
    const undone = await runOp(deps, {
      type: "restore",
      layout: placedResult.before,
      expected: placedResult.after,
    });
    expect(undone).toEqual({ ok: false, error: UNDO_STALE });
    expect(writes).toHaveLength(2);
  });

  it("parses a v1 document and writes ref keys", async () => {
    const { deps, writes } = store();
    deps.read = async () => ({
      status: "ready",
      revision: "r0",
      values: { folders: [{ id: "a", name: "Fivetro", parentId: null }], placements: { p1: "a" } },
    });
    const result = await runOp(deps, { type: "renameFolder", folderId: "a", name: "Fivetro" });
    expect(result).toMatchObject({ ok: true });
    expect(writes).toEqual([placed]);
  });

  it("reports an invalid stored layout", async () => {
    const deps: RunOpDeps = {
      liveProjectKeys: live,
      read: async () => ({ status: "invalid", revision: "r0", error: "bad json" }),
      write: async () => {
        throw new Error("must not write");
      },
    };
    const result = await runOp(deps, place);
    expect(result).toEqual({ ok: false, error: "Saved folders are invalid: bad json" });
  });

  it("reports a write the host rejects", async () => {
    const { deps } = store();
    deps.write = async () => ({ status: "invalid", error: "Folder a is inside its own subfolder" });
    expect(await runOp(deps, place)).toEqual({
      ok: false,
      error: "Folder a is inside its own subfolder",
    });
  });
});
