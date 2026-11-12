import { describe, expect, it } from "vitest";
import type { Layout } from "../shared/layout";
import { MISSING_PARENT } from "../shared/ops";
import {
  GAVE_UP,
  type LayoutReadResult,
  type LayoutWriteResult,
  type RunOpDeps,
  runOp,
} from "../shared/run-op";

const live = new Set(["p1"]);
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
    liveProjectIds: live,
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

const place = { type: "placeProject", projectId: "p1", folderId: "a" } as const;

describe("runOp", () => {
  it("saves on the first attempt", async () => {
    const { deps, writes } = store();
    expect(await runOp(deps, place)).toEqual({ ok: true });
    expect(writes).toEqual([{ ...initial, placements: { p1: "a" } }]);
  });

  it("re-reads and re-applies after a conflict", async () => {
    const { deps, writes } = store({ conflicts: 1 });
    expect(await runOp(deps, place)).toEqual({ ok: true });
    expect(writes).toHaveLength(1);
  });

  it("gives up after three conflicts", async () => {
    const { deps, writes } = store({ conflicts: 3 });
    expect(await runOp(deps, place)).toEqual({ ok: false, error: GAVE_UP });
    expect(writes).toHaveLength(0);
  });

  it("returns op errors without writing", async () => {
    const { deps, writes } = store();
    const result = await runOp(deps, { type: "placeProject", projectId: "p1", folderId: "zz" });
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

  it("reports an invalid stored layout", async () => {
    const deps: RunOpDeps = {
      liveProjectIds: live,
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
