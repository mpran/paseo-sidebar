import { describe, expect, it } from "vitest";
import type { WorkspaceNode } from "../shared/tree";
import {
  type SectionNode,
  activeHold,
  captureHold,
  focusSections,
  indexTree,
  naturalSection,
  nextHeld,
  nextHold,
  shortName,
} from "../shared/views";
import {
  DAY,
  HOUR,
  MIDNIGHT,
  MIN,
  P,
  agent,
  input,
  iso,
  key,
  ws,
  workerOf,
} from "./fixtures";

const titles = (section: SectionNode | undefined) =>
  section?.children.map((child) => child.title) ?? [];
const section = (sections: SectionNode[], id: string) =>
  sections.find((item) => item.key === `section:focus:${id}`);

describe("shortName", () => {
  it("is the text after the last slash", () => {
    expect(shortName("warehousenow/docksnap")).toBe("docksnap");
    expect(shortName("a/b/c")).toBe("c");
  });

  it("is the whole name without a slash or with nothing after it", () => {
    expect(shortName("brainstorming")).toBe("brainstorming");
    expect(shortName("odd/")).toBe("odd/");
  });
});

describe("indexTree", () => {
  const { index } = input([]);

  it("builds each project's context line from its folder path and short name", () => {
    expect(index.context.get(P("docksnap"))).toBe("Fivetro › WarehouseNow › docksnap");
    expect(index.context.get(P("lookout"))).toBe("Fivetro › lookout");
  });

  it("omits the folder path for an unplaced project", () => {
    expect(index.context.get(P("brain"))).toBe("brainstorming");
  });

  it("lists folders in tree order with their full paths", () => {
    expect(index.folders).toEqual([
      { id: "fivetro", path: ["Fivetro"] },
      { id: "wn", path: ["Fivetro", "WarehouseNow"] },
      { id: "avenue", path: ["Avenue"] },
    ]);
    expect(index.folderOf.get(P("docksnap"))).toBe("wn");
    expect(index.folderOf.get(P("brain"))).toBeNull();
  });

  it("is empty for an empty tree", () => {
    expect(indexTree([]).folders).toEqual([]);
  });
});

describe("naturalSection", () => {
  const at = (indicator: WorkspaceNode["indicator"], extra = {}) =>
    ws("x", "brain", { indicator, ...extra });

  it("puts a pinned workspace in Pinned whatever its status", () => {
    expect(naturalSection(at("needs_input", { pinnedAt: iso(0) }), MIDNIGHT)).toBe("pinned");
    expect(naturalSection(at("done", { pinnedAt: iso(0) }), MIDNIGHT)).toBe("pinned");
  });

  it("puts needs input and failed in Needs you, attention in Ready to review", () => {
    expect(naturalSection(at("needs_input"), MIDNIGHT)).toBe("needs");
    expect(naturalSection(at("failed"), MIDNIGHT)).toBe("needs");
    expect(naturalSection(at("attention"), MIDNIGHT)).toBe("review");
  });

  it("puts running and today's activity in Today, the rest nowhere", () => {
    expect(naturalSection(at("running"), MIDNIGHT)).toBe("today");
    expect(naturalSection(at("done", { lastPromptAt: MIDNIGHT + HOUR }), MIDNIGHT)).toBe("today");
    expect(naturalSection(at("done", { statusEnteredAt: MIDNIGHT - 1 }), MIDNIGHT)).toBeNull();
  });
});

describe("focusSections", () => {
  it("shows sections top to bottom and hides empty ones", () => {
    const { sections } = focusSections(
      input([
        ws("t", "brain", { indicator: "running" }),
        ws("p", "brain", { pinnedAt: iso(0) }),
        ws("n", "brain", { indicator: "needs_input" }),
        ws("old", "brain", { statusEnteredAt: MIDNIGHT - DAY }),
      ]),
      null,
    );
    expect(sections.map((item) => [item.key, item.label, item.count])).toEqual([
      ["section:focus:pinned", "Pinned", 1],
      ["section:focus:needs", "Needs you", 1],
      ["section:focus:today", "Today", 1],
    ]);
  });

  it("puts each workspace in one section and reports which ones it shows", () => {
    const { sections, shown } = focusSections(
      input([
        ws("pinned-failed", "brain", { pinnedAt: iso(0), indicator: "failed" }),
        ws("old", "brain", { statusEnteredAt: MIDNIGHT - DAY }),
      ]),
      null,
    );
    expect(sections.flatMap((item) => item.children.map((child) => child.workspaceKey))).toEqual([
      key("pinned-failed"),
    ]);
    expect([...shown]).toEqual([key("pinned-failed")]);
  });

  it("skips workspaces being archived", () => {
    const { sections } = focusSections(
      input([ws("a", "brain", { indicator: "needs_input", archiving: true })]),
      null,
    );
    expect(sections).toEqual([]);
  });

  it("orders Pinned by pin time, oldest first", () => {
    const { sections } = focusSections(
      input([
        ws("new", "brain", { title: "New", pinnedAt: iso(3000) }),
        ws("old", "brain", { title: "Old", pinnedAt: iso(1000) }),
        ws("mid", "brain", { title: "Mid", pinnedAt: iso(2000) }),
      ]),
      null,
    );
    expect(titles(section(sections, "pinned"))).toEqual(["Old", "Mid", "New"]);
  });

  it("orders Needs you with needs input first, then the newest status change", () => {
    const { sections } = focusSections(
      input([
        ws("f-new", "brain", { title: "Failed new", indicator: "failed", statusEnteredAt: 900 }),
        ws("n-old", "brain", { title: "Input old", indicator: "needs_input", statusEnteredAt: 100 }),
        ws("n-new", "brain", { title: "Input new", indicator: "needs_input", statusEnteredAt: 500 }),
        ws("f-old", "brain", { title: "Failed old", indicator: "failed", statusEnteredAt: 200 }),
      ]),
      null,
    );
    expect(titles(section(sections, "needs"))).toEqual([
      "Input new",
      "Input old",
      "Failed new",
      "Failed old",
    ]);
  });

  it("orders Ready to review newest first", () => {
    const { sections } = focusSections(
      input([
        ws("a", "brain", { title: "A", indicator: "attention", statusEnteredAt: 100 }),
        ws("b", "brain", { title: "B", indicator: "attention", statusEnteredAt: 300 }),
        ws("c", "brain", { title: "C", indicator: "attention", statusEnteredAt: 200 }),
      ]),
      null,
    );
    expect(titles(section(sections, "review"))).toEqual(["B", "C", "A"]);
  });

  it("orders Today running first by start time, then the rest by last activity", () => {
    const { sections } = focusSections(
      input([
        ws("done-late", "brain", { title: "Done late", statusEnteredAt: MIDNIGHT + 5 * HOUR }),
        ws("run-late", "brain", { title: "Run late", indicator: "running", statusEnteredAt: MIDNIGHT + 4 * HOUR }),
        ws("done-early", "brain", {
          title: "Done early",
          statusEnteredAt: MIDNIGHT + HOUR,
          lastPromptAt: MIDNIGHT + 2 * HOUR,
        }),
        ws("run-early", "brain", { title: "Run early", indicator: "running", statusEnteredAt: MIDNIGHT - DAY }),
      ]),
      null,
    );
    expect(titles(section(sections, "today"))).toEqual([
      "Run early",
      "Run late",
      "Done late",
      "Done early",
    ]);
  });

  it("gives section rows a context line, a time and their own keys", () => {
    const { sections } = focusSections(
      input([
        ws("d", "docksnap", { title: "Dock", indicator: "needs_input", statusEnteredAt: 700 }),
        ws("b", "brain", { title: "Brain", lastPromptAt: MIDNIGHT + MIN, statusEnteredAt: 5 }),
        ws("p", "lookout", { title: "Pin", pinnedAt: iso(1), statusEnteredAt: 40, lastPromptAt: 90 }),
      ]),
      null,
    );
    const needs = section(sections, "needs")?.children[0];
    expect(needs?.key).toBe(`section:focus:needs/${key("d")}`);
    expect(needs?.workspaceKey).toBe(key("d"));
    expect(needs?.detail).toEqual({
      context: "Fivetro › WarehouseNow › docksnap",
      inline: "docksnap",
      since: 700,
      sinceKind: "status",
      workerOf: null,
      hidePin: false,
    });
    expect(section(sections, "today")?.children[0]?.detail).toMatchObject({
      context: "brainstorming",
      since: MIDNIGHT + MIN,
      sinceKind: "activity",
    });
    expect(section(sections, "pinned")?.children[0]?.detail).toMatchObject({
      since: 90,
      sinceKind: "activity",
      hidePin: true,
    });
  });

  it("lists workers flat with their coordinator's title", () => {
    const { sections } = focusSections(
      input(
        [
          ws("coord", "brain", { title: "Coordinator", indicator: "running" }),
          ws("worker", "docksnap", { title: "Worker", indicator: "running", ...workerOf("a-coord") }),
        ],
        [agent("a-coord", "coord")],
      ),
      null,
    );
    const today = section(sections, "today");
    expect(today?.children.map((child) => [child.title, child.workers.length])).toEqual([
      ["Coordinator", 0],
      ["Worker", 0],
    ]);
    expect(today?.children[1]?.detail?.workerOf).toBe("Coordinator");
    expect(today?.children[0]?.detail?.workerOf).toBeNull();
  });
});

describe("held row", () => {
  const before = [
    ws("a", "brain", { title: "A", indicator: "attention", statusEnteredAt: 300 }),
    ws("b", "brain", { title: "B", indicator: "attention", statusEnteredAt: 200 }),
    ws("c", "brain", { title: "C", indicator: "attention", statusEnteredAt: 100 }),
  ];
  // Opening B reads it: Paseo marks it done and moves statusEnteredAt to now.
  const after = before.map((item) =>
    item.key === key("b") ? { ...item, indicator: "done" as const, statusEnteredAt: MIDNIGHT + HOUR } : item,
  );

  it("captures the section, status and times a workspace had when opened", () => {
    expect(captureHold(before[1]!, MIDNIGHT)).toEqual({
      workspaceKey: key("b"),
      section: "review",
      indicator: "attention",
      statusEnteredAt: 200,
      activity: 200,
    });
  });

  it("captures nothing for a pinned workspace or one in no section", () => {
    expect(captureHold(ws("p", "brain", { pinnedAt: iso(0) }), MIDNIGHT)).toBeNull();
    expect(captureHold(ws("o", "brain", { statusEnteredAt: 1 }), MIDNIGHT)).toBeNull();
  });

  it("keeps the opened workspace in its section and position after its status changes", () => {
    const hold = captureHold(before[1]!, MIDNIGHT);
    const { sections } = focusSections(input(after), hold);
    expect(titles(section(sections, "review"))).toEqual(["A", "B", "C"]);
    expect(section(sections, "today")).toBeUndefined();
    expect(section(sections, "review")?.children[1]?.indicator).toBe("done");
  });

  it("lets it go once the hold is cleared", () => {
    const { sections } = focusSections(input(after), null);
    expect(titles(section(sections, "review"))).toEqual(["A", "C"]);
    expect(titles(section(sections, "today"))).toEqual(["B"]);
  });

  it("keeps a Needs you row there while it runs again", () => {
    const asked = ws("q", "brain", { title: "Q", indicator: "needs_input", statusEnteredAt: 50 });
    const hold = captureHold(asked, MIDNIGHT);
    const answered = { ...asked, indicator: "running" as const, statusEnteredAt: MIDNIGHT + HOUR };
    const { sections } = focusSections(input([answered]), hold);
    expect(titles(section(sections, "needs"))).toEqual(["Q"]);
  });

  it("moves it up when its own state ranks higher", () => {
    const hold = captureHold(before[1]!, MIDNIGHT);
    const pinned = after.map((item) => (item.key === key("b") ? { ...item, pinnedAt: iso(5) } : item));
    const { sections } = focusSections(input(pinned), hold);
    expect(titles(section(sections, "pinned"))).toEqual(["B"]);
    expect(titles(section(sections, "review"))).toEqual(["A", "C"]);
  });

  it("sorts a row promoted from its held Today section by its live values", () => {
    const opened = ws("t", "brain", { title: "T", indicator: "done", statusEnteredAt: MIDNIGHT + HOUR });
    const hold = captureHold(opened, MIDNIGHT);
    expect(hold?.section).toBe("today");
    const asked = { ...opened, indicator: "needs_input" as const, statusEnteredAt: MIDNIGHT + 3 * HOUR };
    const rows = [
      ws("n1", "brain", { title: "N1", indicator: "needs_input", statusEnteredAt: MIDNIGHT + 4 * HOUR }),
      ws("n2", "brain", { title: "N2", indicator: "needs_input", statusEnteredAt: MIDNIGHT + 2 * HOUR }),
      ws("f", "brain", { title: "F", indicator: "failed", statusEnteredAt: MIDNIGHT + 5 * HOUR }),
      asked,
    ];
    const { sections } = focusSections(input(rows), hold);
    expect(titles(section(sections, "needs"))).toEqual(["N1", "T", "N2", "F"]);
  });

  it("ignores a hold for a workspace that's gone", () => {
    const hold = captureHold(before[1]!, MIDNIGHT);
    const { sections } = focusSections(input([before[0]!]), hold);
    expect(titles(section(sections, "review"))).toEqual(["A"]);
  });
});

describe("nextHold and activeHold", () => {
  const review = ws("r", "brain", { indicator: "attention", statusEnteredAt: 100 });
  const other = ws("o", "brain", { indicator: "needs_input", statusEnteredAt: 50 });
  const held = captureHold(review, MIDNIGHT);

  it("captures the newly opened workspace as it was before opening", () => {
    expect(nextHold(null, null, key("r"), review, MIDNIGHT)).toEqual(held);
  });

  it("keeps a hold captured on press when that workspace opens", () => {
    expect(nextHold(held, key("o"), key("r"), { ...review, indicator: "done" }, MIDNIGHT)).toBe(held);
  });

  it("replaces it when another workspace opens", () => {
    expect(nextHold(held, key("r"), key("o"), other, MIDNIGHT)?.workspaceKey).toBe(key("o"));
    expect(nextHold(held, key("r"), key("o"), undefined, MIDNIGHT)).toBeNull();
  });

  it("recaptures when the same workspace reopens after nothing was open", () => {
    const opened = nextHold(null, null, key("r"), review, MIDNIGHT);
    const closed = nextHold(opened, key("r"), null, undefined, MIDNIGHT);
    const read = { ...review, indicator: "done" as const, statusEnteredAt: MIDNIGHT + HOUR };
    const reopened = nextHold(closed, null, key("r"), read, MIDNIGHT);
    expect(reopened).toEqual(captureHold(read, MIDNIGHT));
  });

  it("keeps it while nothing is open, but applies it only to the open workspace", () => {
    expect(nextHold(held, key("o"), null, undefined, MIDNIGHT)).toBe(held);
    expect(activeHold(held, null)).toBeNull();
    expect(activeHold(held, key("o"))).toBeNull();
    expect(activeHold(held, key("r"))).toBe(held);
  });
});

describe("nextHeld", () => {
  const capture = (key: string) => () => ({ workspaceKey: key, value: 1 });

  it("captures the workspace that opens, keeps it while open, drops it when it closes", () => {
    const held = nextHeld(null, null, key("a"), capture(key("a")));
    expect(held).toEqual({ workspaceKey: key("a"), value: 1 });
    expect(nextHeld(held, key("b"), key("a"), capture(key("a")))).toBe(held);
    expect(nextHeld(held, key("a"), null, capture("x"))).toBeNull();
    expect(nextHeld(held, key("b"), null, capture("x"))).toBe(held);
    expect(nextHeld(held, key("a"), key("b"), () => null)).toBeNull();
  });
});
