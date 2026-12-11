import { describe, expect, it } from "vitest";
import { countEntries, countsSummary, statusCounts } from "../shared/views";
import { F, HOUR, MIDNIGHT, PR, agent, input, ws, workerOf } from "./fixtures";

const world = input(
  [
    ws("n1", "docksnap", { indicator: "needs_input" }),
    ws("n2", "docksnap", { indicator: "needs_input" }),
    ws("f", "lookout", { indicator: "failed" }),
    ws("r", "lookout", { indicator: "running" }),
    ws("coord", "brain", { indicator: "attention" }),
    // A worker in docksnap nests under the brainstorming coordinator and counts there.
    ws("worker", "docksnap", { indicator: "running", ...workerOf("a-coord") }),
    ws("today", "docksnap", { statusEnteredAt: MIDNIGHT + HOUR }),
    ws("yesterday", "docksnap", { statusEnteredAt: MIDNIGHT - HOUR }),
    ws("gone", "lookout", { indicator: "failed", archiving: true }),
  ],
  [agent("a-coord", "coord")],
);
const counts = statusCounts(world.tree, world.workspaces, MIDNIGHT);

describe("statusCounts", () => {
  it("counts each project's workspaces by status, done only when done today", () => {
    expect(counts.get(PR("docksnap"))).toEqual({
      needs_input: 2,
      failed: 0,
      attention: 0,
      running: 0,
      waiting: 0,
      doneToday: 1,
    });
  });

  it("counts nested workers under their coordinator's project", () => {
    expect(counts.get(PR("brain"))).toEqual({
      needs_input: 0,
      failed: 0,
      attention: 1,
      running: 1,
      waiting: 0,
      doneToday: 0,
    });
  });

  it("adds up everything inside a folder, subfolders included", () => {
    expect(counts.get(F("fivetro"))).toEqual({
      needs_input: 2,
      failed: 1,
      attention: 0,
      running: 1,
      waiting: 0,
      doneToday: 1,
    });
  });

  it("gives empty projects and folders all zeros", () => {
    expect(counts.get(PR("dough"))).toEqual({
      needs_input: 0,
      failed: 0,
      attention: 0,
      running: 0,
      waiting: 0,
      doneToday: 0,
    });
    expect(counts.get(F("avenue"))?.running).toBe(0);
  });
});

describe("statusCounts: waiting", () => {
  it("counts waiting workspaces on their own", () => {
    const waiting = input([ws("w", "brain", { indicator: "waiting" })], []);
    expect(statusCounts(waiting.tree, waiting.workspaces, MIDNIGHT).get(PR("brain"))?.waiting).toBe(1);
  });
});

describe("countEntries and countsSummary", () => {
  const sample = { needs_input: 2, failed: 1, attention: 0, running: 5, waiting: 1, doneToday: 3 };

  it("list non-zero counts in Paseo's status order", () => {
    expect(countEntries(sample)).toEqual([
      { kind: "needs_input", count: 2 },
      { kind: "failed", count: 1 },
      { kind: "running", count: 5 },
      { kind: "waiting", count: 1 },
      { kind: "doneToday", count: 3 },
    ]);
  });

  it("spell the counts out", () => {
    expect(countsSummary(sample)).toBe("2 need input · 1 failed · 5 working · 1 waiting · 3 done today");
    expect(countsSummary({ needs_input: 1, failed: 0, attention: 4, running: 0, waiting: 0, doneToday: 0 })).toBe(
      "1 needs input · 4 ready to review",
    );
  });

  it("are empty when everything is zero", () => {
    const zero = { needs_input: 0, failed: 0, attention: 0, running: 0, waiting: 0, doneToday: 0 };
    expect(countEntries(zero)).toEqual([]);
    expect(countsSummary(zero)).toBe("");
  });
});
