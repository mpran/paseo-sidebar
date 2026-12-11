import { afterAll, describe, expect, it, vi } from "vitest";
import type { WorkspaceNode } from "../shared/tree";
import { type SectionNode, openCount, openGroups } from "../shared/views";
import {
  DAY,
  HOUR,
  MIDNIGHT,
  P,
  W,
  agent,
  input,
  iso,
  ws,
  workerOf,
} from "./fixtures";

// The fixtures' midnight is UTC midnight; day boundaries step back in local time. Groups are
// built while tests are collected, so the zone is set at import.
vi.stubEnv("TZ", "UTC");
afterAll(() => {
  vi.unstubAllEnvs();
});

const shape = (groups: SectionNode[]) =>
  groups.map((group) => [group.key, group.label, group.count]);
const titles = (nodes: readonly WorkspaceNode[] | undefined): unknown[] =>
  (nodes ?? []).map((node) =>
    node.workers.length > 0 ? [node.title, titles(node.workers)] : node.title,
  );
const group = (groups: SectionNode[], groupKey: string) =>
  groups.find((item) => item.key === groupKey);

const t = (hours: number) => MIDNIGHT + hours * HOUR;

const world = input(
  [
    ws("pin-late", "brain", { title: "Pin late", pinnedAt: iso(2000), statusEnteredAt: t(1) }),
    ws("pin-early", "dough", { title: "Pin early", pinnedAt: iso(1000), ...workerOf("a-coord") }),
    ws("coord", "docksnap", { title: "Coord", indicator: "running", statusEnteredAt: t(1) }),
    ws("w-old", "docksnap", { title: "W old", statusEnteredAt: t(2), ...workerOf("a-coord") }),
    ws("w-new", "lookout", { title: "W new", indicator: "attention", statusEnteredAt: t(5), ...workerOf("a-coord") }),
    ws("dock", "docksnap", { title: "Dock", indicator: "needs_input", statusEnteredAt: t(3) }),
    ws("look", "lookout", { title: "Look", indicator: "failed", statusEnteredAt: t(-30) }),
    ws("brain", "brain", { title: "Brain", lastPromptAt: t(-20), statusEnteredAt: t(-40) }),
    ws("old", "brain", { title: "Old", statusEnteredAt: t(-24 * 9) }),
    ws("week", "dough", { title: "Week", statusEnteredAt: t(-24 * 6) }),
    ws("never", "dough", { title: "Never" }),
    ws("gone", "dough", { title: "Gone", archiving: true, indicator: "needs_input" }),
  ],
  [agent("a-coord", "coord")],
);

describe("openGroups: Pinned", () => {
  it("comes first in every grouping, oldest pin first, flat", () => {
    for (const by of ["folder", "project", "status", "recency"] as const) {
      const groups = openGroups(world, by);
      expect(groups[0]?.key).toBe(`section:open:pinned:${by}`);
      expect(groups[0]?.label).toBe("Pinned");
      expect(titles(groups[0]?.children)).toEqual(["Pin early", "Pin late"]);
    }
  });

  it("marks a pinned worker with its coordinator and hides the pin icon", () => {
    const pinned = openGroups(world, "folder")[0];
    expect(pinned?.children[0]?.detail).toMatchObject({
      context: "Avenue › dough",
      workerOf: "Coord",
      hidePin: true,
      sinceKind: "activity",
    });
  });

  it("keeps pinned workspaces out of the other groups", () => {
    const rest = openGroups(world, "status").slice(1);
    const all = rest.flatMap((item) => item.children.map((child) => child.title));
    expect(all).not.toContain("Pin early");
    expect(all).not.toContain("Pin late");
  });

  it("skips workspaces being archived", () => {
    const all = openGroups(world, "recency").flatMap((item) => item.children.map((child) => child.title));
    expect(all).not.toContain("Gone");
  });
});

describe("openGroups: Folder", () => {
  const groups = openGroups(world, "folder");

  it("has one group per folder that holds workspaces, in tree order, with full paths, then No folder", () => {
    expect(shape(groups)).toEqual([
      ["section:open:pinned:folder", "Pinned", 2],
      ["section:open:folder:fivetro", "Fivetro", 1],
      ["section:open:folder:wn", "Fivetro › WarehouseNow", 4],
      ["section:open:folder:avenue", "Avenue", 2],
      ["section:open:nofolder", "No folder", 2],
    ]);
  });

  it("sorts by last activity, newest first, and nests workers under their coordinator", () => {
    expect(titles(group(groups, "section:open:folder:wn")?.children)).toEqual([
      "Dock",
      ["Coord", ["W new", "W old"]],
    ]);
    expect(titles(group(groups, "section:open:folder:avenue")?.children)).toEqual(["Week", "Never"]);
  });

  it("uses tree row keys and shows the project and branch", () => {
    const dock = group(groups, "section:open:folder:wn")?.children[0];
    expect(dock?.key).toBe(W("dock"));
    expect(dock?.detail).toMatchObject({
      context: "docksnap · branch/dock",
      inline: "docksnap",
      since: t(3),
      sinceKind: "activity",
      workerOf: null,
    });
  });

  it("rolls the workers' status up to the coordinator", () => {
    const coord = group(groups, "section:open:folder:wn")?.children[1];
    expect(coord?.workersStatus).toBe("attention");
  });
});

describe("openGroups: Project", () => {
  const groups = openGroups(world, "project");

  it("has one group per project, A–Z, with its avatar key", () => {
    expect(groups.slice(1).map((item) => [item.label, item.projectKey, item.count])).toEqual([
      ["Avenue-Logistics/dough", P("dough"), 2],
      ["brainstorming", P("brain"), 2],
      ["fivetro/lookout", P("lookout"), 1],
      ["warehousenow/docksnap", P("docksnap"), 4],
    ]);
    expect(groups[1]?.key).toBe(`section:open:project:${P("dough")}`);
  });

  it("nests workers under their coordinator, naming a worker's other project", () => {
    const dock = groups.find((item) => item.projectKey === P("docksnap"));
    expect(titles(dock?.children)).toEqual(["Dock", ["Coord", ["W new", "W old"]]]);
    const coord = dock?.children[1];
    expect(coord?.workers[0]?.projectName).toBe("fivetro/lookout");
    expect(coord?.workers[1]?.projectName).toBeNull();
  });

  it("keeps the branch line", () => {
    const dock = groups.find((item) => item.projectKey === P("docksnap"))?.children[0];
    expect(dock?.detail).toMatchObject({ context: null, inline: "branch/dock", sinceKind: "activity" });
  });
});

describe("openGroups: Status", () => {
  const groups = openGroups(world, "status");

  it("uses Paseo's order and labels, skipping empty ones", () => {
    expect(groups.slice(1).map((item) => [item.key, item.label, item.tone])).toEqual([
      ["section:open:status:needs_input", "Needs input", "needs_input"],
      ["section:open:status:failed", "Failed", "failed"],
      ["section:open:status:attention", "Ready to review", "attention"],
      ["section:open:status:running", "Working", "running"],
      ["section:open:status:done", "Done", "done"],
    ]);
  });

  it("gives waiting its own group after Working", () => {
    const some = openGroups(
      input([
        ws("d", "brain"),
        ws("w", "brain", { indicator: "waiting" }),
        ws("r", "brain", { indicator: "running" }),
      ], []),
      "status",
    );
    expect(some.map((item) => item.label)).toEqual(["Working", "Waiting", "Done"]);
  });

  it("lists rows flat, newest status change first, workers marked", () => {
    const done = group(groups, "section:open:status:done");
    expect(titles(done?.children)).toEqual(["W old", "Brain", "Week", "Old", "Never"]);
    expect(done?.children[0]?.detail).toMatchObject({
      workerOf: "Coord",
      since: t(2),
      sinceKind: "status",
      context: "Fivetro › WarehouseNow › docksnap",
    });
    expect(done?.children[0]?.workers).toEqual([]);
  });
});

describe("openGroups: Recency", () => {
  const groups = openGroups(world, "recency");

  it("buckets by local day: Today, Yesterday, Last 7 days, Older", () => {
    expect(groups.slice(1).map((item) => [item.key, item.label, titles(item.children)])).toEqual([
      ["section:open:recency:today", "Today", ["W new", "Dock", "W old", "Coord"]],
      ["section:open:recency:yesterday", "Yesterday", ["Brain"]],
      ["section:open:recency:week", "Last 7 days", ["Look", "Week"]],
      ["section:open:recency:older", "Older", ["Old", "Never"]],
    ]);
  });

  it("puts running workspaces in Today whatever their last activity", () => {
    const stale = input([ws("r", "brain", { title: "R", indicator: "running", statusEnteredAt: t(-24 * 30) })]);
    expect(openGroups(stale, "recency").map((item) => item.key)).toEqual([
      "section:open:recency:today",
    ]);
  });

  it("uses the midnight it's given for every boundary", () => {
    const later = { ...world, midnight: MIDNIGHT + DAY };
    const labels = openGroups(later, "recency").map((item) => [item.label, titles(item.children)]);
    expect(labels).toContainEqual(["Yesterday", ["W new", "Dock", "W old"]]);
    expect(labels).toContainEqual(["Today", ["Coord"]]);
  });
});

describe("openGroups: keys", () => {
  it("never repeats a row key", () => {
    for (const by of ["folder", "project", "status", "recency"] as const) {
      const keys: string[] = [];
      const visit = (nodes: readonly WorkspaceNode[]) => {
        for (const node of nodes) {
          keys.push(node.key);
          visit(node.workers);
        }
      };
      for (const item of openGroups(world, by)) visit(item.children);
      expect(new Set(keys).size).toBe(keys.length);
      expect(keys).toContain(W("pin-early"));
    }
  });
});

describe("openCount", () => {
  it("counts every workspace not being archived", () => {
    expect(openCount(world.workspaces)).toBe(11);
  });
});
