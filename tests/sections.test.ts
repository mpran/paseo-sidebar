import { afterAll, describe, expect, it, vi } from "vitest";
import type { TreeRow } from "../shared/tree";
import { flattenSections, focusSections, openGroups, searchSections } from "../shared/views";
import { HOUR, MIDNIGHT, P, W, agent, input, key, ws, workerOf } from "./fixtures";

vi.stubEnv("TZ", "UTC");
afterAll(() => {
  vi.unstubAllEnvs();
});

const t = (hours: number) => MIDNIGHT + hours * HOUR;

const world = input(
  [
    ws("coord", "docksnap", { title: "Coordinator", indicator: "running", statusEnteredAt: t(1) }),
    ws("w1", "docksnap", { title: "Fix login", branch: "fix/login", statusEnteredAt: t(2), ...workerOf("a-coord") }),
    ws("w2", "lookout", { title: "Billing", statusEnteredAt: t(3), ...workerOf("a-coord") }),
    ws("dock", "docksnap", { title: "Dock doors", indicator: "needs_input", statusEnteredAt: t(4) }),
    ws("brain", "brain", { title: "Ideas", indicator: "attention", statusEnteredAt: t(5) }),
  ],
  [agent("a-coord", "coord")],
);
const NO_AGENTS = new Map<string, readonly string[]>();
const shape = (rows: TreeRow[]) =>
  rows.map((row) => [row.kind, row.key, row.depth, row.parentKey, row.expandable, row.expanded]);

describe("flattenSections", () => {
  const folderGroups = openGroups(world, "folder");
  const wn = "section:open:folder:wn";

  it("lists headers with their rows one level in", () => {
    const rows = flattenSections(focusSections(world, null).sections, () => true);
    expect(shape(rows).slice(0, 3)).toEqual([
      ["section", "section:focus:needs", 0, null, true, true],
      ["workspace", `section:focus:needs/${key("dock")}`, 1, "section:focus:needs", false, false],
      ["section", "section:focus:review", 0, null, true, true],
    ]);
  });

  it("reuses the previous row objects whose node and place are unchanged", () => {
    const sections = focusSections(world, null).sections;
    const first = flattenSections(sections, () => true);
    const again = flattenSections(sections, () => true, first);
    expect(again.every((row, index) => row === first[index])).toBe(true);
    const collapsed = flattenSections(sections, (rowKey) => rowKey !== "section:focus:needs", first);
    const header = collapsed.find((row) => row.key === "section:focus:needs");
    expect(header).not.toBe(first.find((row) => row.key === "section:focus:needs"));
    const other = collapsed.find((row) => row.key === "section:focus:review");
    expect(other).toBe(first.find((row) => row.key === "section:focus:review"));
  });

  it("hides the rows of a collapsed header", () => {
    const rows = flattenSections(folderGroups, (rowKey) => rowKey !== wn);
    expect(rows.filter((row) => row.parentKey === wn)).toEqual([]);
    expect(rows.find((row) => row.key === wn)).toMatchObject({ expandable: true, expanded: false });
  });

  it("nests workers under an expanded coordinator with a guide", () => {
    const rows = flattenSections(folderGroups, () => true);
    const coordinator = rows.find((row) => row.key === W("coord"));
    expect(coordinator).toMatchObject({ depth: 1, expandable: true, expanded: true, aggregate: null });
    const worker = rows.find((row) => row.key === W("w2"));
    expect(worker).toMatchObject({ depth: 2, parentKey: W("coord"), guides: [1] });
  });

  it("hides a collapsed coordinator's workers and shows their most urgent status", () => {
    const urgent = input(
      [ws("c", "brain"), ws("x", "brain", { indicator: "failed", ...workerOf("a-c") })],
      [agent("a-c", "c")],
    );
    const rows = flattenSections(openGroups(urgent, "folder"), (rowKey) => rowKey !== W("c"));
    expect(rows.find((row) => row.key === W("c"))).toMatchObject({
      expanded: false,
      aggregate: "failed",
    });
    expect(rows.some((row) => row.key === W("x"))).toBe(false);
  });
});

describe("searchSections", () => {
  const index = world.index;

  it("returns the sections untouched for an empty query", () => {
    const sections = focusSections(world, null).sections;
    const result = searchSections(sections, [], NO_AGENTS, index);
    expect(result.sections).toBe(sections);
    expect(result.expanded).toBeNull();
  });

  it("keeps matching rows and their headers, dropping empty sections", () => {
    const result = searchSections(focusSections(world, null).sections, ["dock"], NO_AGENTS, index);
    expect(result.sections.map((section) => [section.key, section.children.map((row) => row.title)])).toEqual([
      ["section:focus:needs", ["Dock doors"]],
      ["section:focus:today", ["Coordinator", "Fix login"]],
    ]);
    expect(result.expanded?.has("section:focus:needs")).toBe(true);
    expect(result.firstWorkspace).toBe(key("dock"));
  });

  it("matches a term in the title, branch, context or project name, every term on one row", () => {
    const sections = openGroups(world, "status");
    const terms = (query: string) =>
      searchSections(sections, query.split(" "), NO_AGENTS, index).sections.flatMap((section) =>
        section.children.map((row) => row.title),
      );
    expect(terms("fix/login")).toEqual(["Fix login"]);
    expect(terms("warehousenow")).toEqual(["Dock doors", "Coordinator", "Fix login"]);
    expect(terms("lookout billing")).toEqual(["Billing"]);
    expect(terms("lookout dock")).toEqual([]);
  });

  it("keeps a coordinator to reach a matching worker and expands it", () => {
    const result = searchSections(openGroups(world, "folder"), ["billing"], NO_AGENTS, index);
    const wn = result.sections.find((section) => section.key === "section:open:folder:wn");
    expect(wn?.children.map((row) => [row.title, row.workers.map((worker) => worker.title)])).toEqual([
      ["Coordinator", ["Billing"]],
    ]);
    expect(wn?.count).toBe(2);
    expect(result.expanded?.has(W("coord"))).toBe(true);
    expect(result.matches.has(W("w2"))).toBe(true);
    expect(result.matches.has(W("coord"))).toBe(false);
  });

  it("matches through agent titles and reports them", () => {
    const agents = new Map([[key("brain"), ["Write the pitch deck"]]]);
    const result = searchSections(focusSections(world, null).sections, ["pitch"], agents, index);
    const row = result.sections[0]?.children[0];
    expect(row?.title).toBe("Ideas");
    expect(result.agentLines.get(row?.key ?? "")).toEqual(["Write the pitch deck"]);
  });

  it("finds nothing for a term no row has", () => {
    const result = searchSections(openGroups(world, "recency"), ["zzz"], NO_AGENTS, index);
    expect(result.sections).toEqual([]);
    expect(result.firstWorkspace).toBeNull();
  });

  it("keeps a project group's avatar key", () => {
    const result = searchSections(openGroups(world, "project"), ["ideas"], NO_AGENTS, index);
    expect(result.sections.map((section) => section.projectKey)).toEqual([P("brain")]);
  });
});

describe("searchSections by PR number", () => {
  it("matches #N and N on section rows", () => {
    const prs = new Map([[key("dock"), "#412"]]);
    const sections = focusSections(world, null).sections;
    for (const query of ["#412", "412"]) {
      const result = searchSections(sections, [query], NO_AGENTS, world.index, prs);
      expect([...result.matches]).toEqual([`section:focus:needs/${key("dock")}`]);
    }
    expect(searchSections(sections, ["412"], NO_AGENTS, world.index).matches.size).toBe(0);
  });
});

describe("searchSections: extra text", () => {
  it("matches a row on its mode's extra text", () => {
    const { sections } = focusSections(world, null);
    const extra = new Map([[key("dock"), "lint e2e"]]);
    const result = searchSections(sections, ["e2e"], NO_AGENTS, world.index, new Map(), extra);
    expect(result.sections.flatMap((section) => section.children.map((row) => row.workspaceKey))).toEqual([
      key("dock"),
    ]);
    expect(result.matches.size).toBe(1);
  });
});
