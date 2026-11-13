import { describe, expect, it } from "vitest";
import { QUEUE_MODES, VIEW_MODES, viewPrefs, viewSettings } from "../shared/layout";
import {
  HEADER_KEYS_MAX,
  headerCollapsed,
  pruneRunKeys,
  pruneViewKeys,
  setHeaderCollapsed,
  startsCollapsed,
} from "../shared/views";

describe("view modes", () => {
  it("knows the three views and the five queues", () => {
    expect(VIEW_MODES).toEqual(["folders", "focus", "open", "inbox", "ship", "runs", "catchup", "cleanup"]);
    expect(QUEUE_MODES).toEqual(["inbox", "ship", "runs", "catchup", "cleanup"]);
  });

  it("parses each new mode", () => {
    for (const mode of QUEUE_MODES)
      expect(viewSettings.schema.parse({ mode })).toStrictEqual({ mode });
  });

  it("opens Inbox, Ship, Runs and Cleanup when saved", () => {
    expect(viewPrefs({ mode: "inbox" }).mode).toBe("inbox");
    expect(viewPrefs({ mode: "ship" }).mode).toBe("ship");
    expect(viewPrefs({ mode: "runs" }).mode).toBe("runs");
    expect(viewPrefs({ mode: "cleanup" }).mode).toBe("cleanup");
  });

  it("opens Folders for a mode this build doesn't know or hasn't built", () => {
    expect(viewSettings.schema.parse({ mode: "kanban" })).toStrictEqual({});
    expect(viewPrefs(viewSettings.schema.parse({ mode: "kanban" })).mode).toBe("folders");
    expect(viewPrefs({ mode: "catchup" }).mode).toBe("folders");
  });
});

describe("opened headers", () => {
  it("parses documents without `opened`", () => {
    expect(viewSettings.schema.parse({ collapsed: ["section:focus:today"] })).toStrictEqual({
      collapsed: ["section:focus:today"],
    });
  });

  it("keeps `opened` and drops it when invalid", () => {
    expect(viewSettings.schema.parse({ opened: ["section:ship:flight"] })).toStrictEqual({
      opened: ["section:ship:flight"],
    });
    expect(viewSettings.schema.parse({ expanded: [], opened: "x" })).toStrictEqual({ expanded: [] });
  });
});

describe("headerCollapsed", () => {
  const none = new Set<string>();

  it("collapses a default-open header only when the user closed it", () => {
    expect(headerCollapsed("section:ship:merge", none, none)).toBe(false);
    expect(headerCollapsed("section:ship:merge", new Set(["section:ship:merge"]), none)).toBe(true);
  });

  it("keeps a default-collapsed header collapsed until the user opens it", () => {
    expect(headerCollapsed("section:ship:flight", none, none)).toBe(true);
    expect(headerCollapsed("section:ship:landed", none, none)).toBe(true);
    expect(headerCollapsed("section:ship:flight", none, new Set(["section:ship:flight"]))).toBe(false);
  });

  it("keeps a new default-collapsed header collapsed on a document that already stores `collapsed`", () => {
    const stored = new Set(["section:focus:today"]);
    expect(headerCollapsed("section:ship:landed", stored, none)).toBe(true);
  });

  it("ignores `collapsed` for default-collapsed headers and `opened` for the rest", () => {
    expect(headerCollapsed("section:ship:flight", new Set(["section:ship:flight"]), new Set(["section:ship:flight"]))).toBe(false);
    expect(headerCollapsed("section:focus:today", none, new Set(["section:focus:today"]))).toBe(false);
  });
});

describe("setHeaderCollapsed", () => {
  it("records closing a default-open header in `collapsed`", () => {
    expect(setHeaderCollapsed({ collapsed: [], opened: [] }, "section:ship:merge", true)).toEqual({
      collapsed: ["section:ship:merge"],
      opened: [],
    });
    expect(
      setHeaderCollapsed({ collapsed: ["section:ship:merge"], opened: [] }, "section:ship:merge", false),
    ).toEqual({ collapsed: [], opened: [] });
  });

  it("records opening a default-collapsed header in `opened`", () => {
    expect(setHeaderCollapsed({ collapsed: [], opened: [] }, "section:ship:flight", false)).toEqual({
      collapsed: [],
      opened: ["section:ship:flight"],
    });
    expect(
      setHeaderCollapsed({ collapsed: [], opened: ["section:ship:flight"] }, "section:ship:flight", true),
    ).toEqual({ collapsed: [], opened: [] });
  });

  it("keeps at most 300 keys per list, dropping the oldest added", () => {
    const collapsed = Array.from({ length: HEADER_KEYS_MAX }, (_, index) => `section:x:${index}`);
    const next = setHeaderCollapsed({ collapsed, opened: [] }, "section:x:new", true);
    expect(next.collapsed).toHaveLength(HEADER_KEYS_MAX);
    expect(next.collapsed[0]).toBe("section:x:1");
    expect(next.collapsed.at(-1)).toBe("section:x:new");
    expect(HEADER_KEYS_MAX).toBe(300);
  });

  it("moves a key added again to the newest end", () => {
    expect(
      setHeaderCollapsed({ collapsed: ["section:ship:merge", "b"], opened: [] }, "section:ship:merge", true)
        .collapsed,
    ).toEqual(["b", "section:ship:merge"]);
  });
});

describe("Runs headers", () => {
  const none = new Set<string>();
  const run = `section:runs:run:${JSON.stringify(["mac", "r"])}`;
  const done = `section:runs:done:${JSON.stringify(["mac", "r"])}`;

  it("starts every done fold collapsed", () => {
    expect(startsCollapsed(done)).toBe(true);
    expect(headerCollapsed(done, none, none)).toBe(true);
    expect(headerCollapsed(done, none, new Set([done]))).toBe(false);
  });

  it("keeps an active run open by default and a finished one collapsed", () => {
    expect(headerCollapsed(run, none, none)).toBe(false);
    expect(headerCollapsed(run, none, none, true)).toBe(true);
    expect(headerCollapsed(run, none, new Set([run]), true)).toBe(false);
    expect(headerCollapsed(run, new Set([run]), none, false)).toBe(true);
  });

  it("records a finished run's open in `opened` and an active run's close in `collapsed`", () => {
    expect(setHeaderCollapsed({ collapsed: [], opened: [] }, run, false, true)).toEqual({
      collapsed: [],
      opened: [run],
    });
    expect(setHeaderCollapsed({ collapsed: [], opened: [] }, run, true)).toEqual({
      collapsed: [run],
      opened: [],
    });
  });
});

describe("pruneRunKeys", () => {
  const ref = (host: string, id: string) => JSON.stringify([host, id]);
  const listed = new Set([ref("mac", "a")]);
  const loaded = (hostId: string) => hostId === "mac";

  it("drops run and fold keys of workspaces a loaded host no longer lists", () => {
    const keys = [
      `section:runs:run:${ref("mac", "a")}`,
      `section:runs:run:${ref("mac", "gone")}`,
      `section:runs:done:${ref("mac", "gone")}`,
      `section:runs:done:${ref("mac", "a")}`,
    ];
    expect(pruneRunKeys(keys, listed, loaded)).toEqual([
      `section:runs:run:${ref("mac", "a")}`,
      `section:runs:done:${ref("mac", "a")}`,
    ]);
  });

  it("keeps keys of hosts that haven't loaded, section keys and other modes' keys", () => {
    const keys = [
      `section:runs:run:${ref("pi", "x")}`,
      "section:runs:active",
      "section:runs:finished",
      "section:ship:flight",
      "section:runs:run:not-a-ref",
    ];
    expect(pruneRunKeys(keys, listed, loaded)).toEqual(keys);
  });

  it("keeps keys the raw workspace feed still lists while the snapshot list lags", () => {
    const keys = [`section:runs:run:${ref("mac", "new")}`, `section:runs:done:${ref("mac", "gone")}`];
    const feedLists = (workspaceKey: string) => workspaceKey === ref("mac", "new");
    expect(pruneRunKeys(keys, listed, loaded, feedLists)).toEqual([`section:runs:run:${ref("mac", "new")}`]);
    expect(pruneViewKeys({ mode: "runs", collapsed: keys }, listed, loaded, feedLists).collapsed).toEqual([
      `section:runs:run:${ref("mac", "new")}`,
    ]);
  });

  it("keeps at most the newest 300 keys", () => {
    const keys = Array.from({ length: HEADER_KEYS_MAX + 5 }, (_, index) => `section:x:${index}`);
    const pruned = pruneRunKeys(keys, listed, loaded);
    expect(pruned).toHaveLength(HEADER_KEYS_MAX);
    expect(pruned[0]).toBe("section:x:5");
  });

  it("prunes both header lists of a view document and leaves the rest", () => {
    const doc = {
      mode: "runs" as const,
      collapsed: [`section:runs:run:${ref("mac", "gone")}`, "section:focus:today"],
      opened: [`section:runs:done:${ref("mac", "gone")}`],
      expanded: ["folder:x"],
    };
    expect(pruneViewKeys(doc, listed, loaded)).toEqual({
      mode: "runs",
      collapsed: ["section:focus:today"],
      opened: [],
      expanded: ["folder:x"],
    });
    expect(pruneViewKeys({ mode: "runs" }, listed, loaded)).toEqual({ mode: "runs" });
  });
});
