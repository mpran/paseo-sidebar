import { describe, expect, it } from "vitest";
import type { ViewPrefs } from "../shared/layout";
import {
  type ChoiceEntry,
  type MenuEntry,
  displayMenu,
  menuFor,
  modeLabel,
  modeMenu,
  showsHoverArchive,
  touchMenus,
} from "../shared/menu-items";

const ids = (entries: MenuEntry[]) =>
  entries.map((entry) => (entry.type === "separator" ? "—" : entry.id));

describe("menuFor", () => {
  it("lists folder actions with the delete hint", () => {
    const entries = menuFor({ kind: "folder", pinned: false, parentName: "Fivetro" });
    expect(ids(entries)).toEqual(["newSubfolder", "rename", "move", "pin", "—", "delete"]);
    expect(entries).toContainEqual({
      type: "item",
      id: "delete",
      label: "Delete folder",
      icon: "Trash2",
      danger: true,
      hint: "Contents move up to Fivetro",
    });
    expect(entries).toContainEqual(expect.objectContaining({ id: "pin", label: "Pin to top" }));
  });

  it("offers unpin for a pinned folder", () => {
    const entries = menuFor({ kind: "folder", pinned: true, parentName: "Top level" });
    expect(entries).toContainEqual(expect.objectContaining({ id: "pin", label: "Unpin from top" }));
  });

  it("offers Remove from folder only for a placed project", () => {
    expect(ids(menuFor({ kind: "project", placed: false }))).toEqual(["newWorkspace", "move"]);
    expect(ids(menuFor({ kind: "project", placed: true }))).toEqual([
      "newWorkspace",
      "move",
      "removeFromFolder",
    ]);
    expect(menuFor({ kind: "project", placed: false })).toContainEqual(
      expect.objectContaining({ id: "move", label: "Move to folder…" }),
    );
  });

  it("lists workspace actions, with Copy path always and Copy branch name only with a branch", () => {
    expect(ids(menuFor({ kind: "workspace", pinned: false, branch: "main" }))).toEqual([
      "rename",
      "pin",
      "labels",
      "copyBranch",
      "copyPath",
      "—",
      "archive",
    ]);
    expect(ids(menuFor({ kind: "workspace", pinned: true, branch: null }))).toEqual([
      "rename",
      "pin",
      "labels",
      "copyPath",
      "—",
      "archive",
    ]);
    expect(menuFor({ kind: "workspace", pinned: true, branch: null })).toContainEqual(
      expect.objectContaining({ id: "pin", label: "Unpin" }),
    );
  });
  it("hints Labels with the workspace's labels", () => {
    const labels = (assigned?: readonly string[]) =>
      menuFor({ kind: "workspace", pinned: false, branch: null, labels: assigned }).find(
        (entry) => entry.type === "item" && entry.id === "labels",
      );
    expect(labels(["Urgent", "client"])).toEqual({
      type: "item",
      id: "labels",
      label: "Labels…",
      icon: "Tag",
      hint: "Urgent, client",
    });
    expect(labels([])).toEqual({ type: "item", id: "labels", label: "Labels…", icon: "Tag" });
    expect(labels()).toEqual({ type: "item", id: "labels", label: "Labels…", icon: "Tag" });
  });
});

describe("menuFor: views", () => {
  it("adds Show in folders to rows outside the folder tree", () => {
    expect(
      ids(menuFor({ kind: "workspace", pinned: false, branch: "main", showInFolders: true })),
    ).toEqual(["rename", "pin", "labels", "showInFolders", "copyBranch", "copyPath", "—", "archive"]);
    expect(
      menuFor({ kind: "workspace", pinned: false, branch: null, showInFolders: true }),
    ).toContainEqual(
      expect.objectContaining({ id: "showInFolders", label: "Show in folders", icon: "FolderOpen" }),
    );
  });

  it("offers Open pull request only with a PR, hinted with its number and state", () => {
    const pr = { number: 412, state: "draft" } as const;
    expect(ids(menuFor({ kind: "workspace", pinned: false, branch: "main", pr }))).toEqual([
      "rename",
      "pin",
      "labels",
      "openPr",
      "copyBranch",
      "copyPath",
      "—",
      "archive",
    ]);
    expect(
      ids(menuFor({ kind: "workspace", pinned: false, branch: null, showInFolders: true, pr })),
    ).toEqual(["rename", "pin", "labels", "showInFolders", "openPr", "copyPath", "—", "archive"]);
    expect(menuFor({ kind: "workspace", pinned: false, branch: null, pr })).toContainEqual({
      type: "item",
      id: "openPr",
      label: "Open pull request",
      icon: "ExternalLink",
      hint: "#412 · Draft",
    });
    expect(ids(menuFor({ kind: "workspace", pinned: false, branch: null, pr: null }))).toEqual([
      "rename",
      "pin",
      "labels",
      "copyPath",
      "—",
      "archive",
    ]);
  });

  it("offers Collapse or Expand on a section header", () => {
    expect(menuFor({ kind: "section", expanded: true, project: false })).toEqual([
      { type: "item", id: "toggleSection", label: "Collapse", icon: "ChevronsDownUp" },
    ]);
    expect(menuFor({ kind: "section", expanded: false, project: false })).toEqual([
      { type: "item", id: "toggleSection", label: "Expand", icon: "ChevronsUpDown" },
    ]);
  });

  it("offers New workspace on a project group header", () => {
    expect(ids(menuFor({ kind: "section", expanded: true, project: true }))).toEqual([
      "newWorkspace",
      "toggleSection",
    ]);
  });
});

const prefs = (overrides: Partial<ViewPrefs> = {}): ViewPrefs => ({
  mode: "folders",
  groupBy: "folder",
  shownAbove: "keep",
  folderStatus: "dot",
  density: "comfortable",
  background: "hide",
  ...overrides,
});
const summary = (entries: ChoiceEntry[]) =>
  entries.map((entry) =>
    entry.type === "header"
      ? `# ${entry.label}`
      : entry.type === "separator"
        ? "—"
        : `${entry.checked ? "*" : " "}${entry.label}`,
  );

describe("modeMenu", () => {
  it("lists the views, then the built queues, and checks the current one", () => {
    expect(summary(modeMenu("focus"))).toEqual([
      "# View",
      " Folders",
      "*Focus",
      " All open",
      "—",
      "# Queues",
      " Inbox",
      " Ship",
      " Runs",
      " Catch up",
      " Cleanup",
    ]);
  });

  it("offers Inbox with its icon and hint", () => {
    expect(modeMenu("inbox").at(-5)).toEqual({
      type: "choice",
      label: "Inbox",
      hint: "Requests waiting on you, answer in place",
      icon: "Check",
      checked: true,
      set: { mode: "inbox" },
    });
    expect(modeMenu("folders").at(-5)).toMatchObject({ icon: "Inbox", checked: false });
    expect(modeLabel("inbox")).toEqual({ label: "Inbox", icon: "Inbox" });
  });

  it("offers Cleanup with its icon and hint", () => {
    expect(modeMenu("cleanup").at(-1)).toEqual({
      type: "choice",
      label: "Cleanup",
      hint: "What can be archived, and what still holds work",
      icon: "Check",
      checked: true,
      set: { mode: "cleanup" },
    });
    expect(modeLabel("cleanup")).toEqual({ label: "Cleanup", icon: "Archive" });
  });

  it("offers Runs between Ship and Catch up with its icon and hint", () => {
    expect(modeMenu("runs").at(-3)).toEqual({
      type: "choice",
      label: "Runs",
      hint: "Coordinator runs: progress and the worker holding each up",
      icon: "Check",
      checked: true,
      set: { mode: "runs" },
    });
    expect(modeMenu("folders").at(-4)).toMatchObject({ label: "Ship" });
    expect(modeLabel("runs")).toEqual({ label: "Runs", icon: "Workflow" });
  });

  it("offers Ship with its icon and hint, and checks it when current", () => {
    expect(modeMenu("ship").at(-4)).toEqual({
      type: "choice",
      label: "Ship",
      hint: "PRs by what stands between them and merge",
      icon: "Check",
      checked: true,
      set: { mode: "ship" },
    });
    expect(modeMenu("folders").at(-4)).toMatchObject({ icon: "GitMerge", checked: false });
    expect(modeLabel("ship")).toEqual({ label: "Ship", icon: "GitMerge" });
  });

  it("offers Catch up between Runs and Cleanup with its icon and hint", () => {
    expect(modeMenu("catchup").at(-2)).toEqual({
      type: "choice",
      label: "Catch up",
      hint: "What changed since you last cleared it",
      icon: "Check",
      checked: true,
      set: { mode: "catchup" },
    });
    expect(modeMenu("folders").at(-2)).toMatchObject({ icon: "History", checked: false });
    expect(modeLabel("catchup")).toEqual({ label: "Catch up", icon: "History" });
  });

  it("swaps the current mode's icon for a check and sets the mode", () => {
    const entries = modeMenu("open");
    expect(entries[3]).toEqual({
      type: "choice",
      label: "All open",
      hint: "Every open workspace, grouped",
      icon: "Check",
      checked: true,
      set: { mode: "open" },
    });
    expect(entries[1]).toMatchObject({ icon: "Folder", checked: false, set: { mode: "folders" } });
  });
});

describe("displayMenu", () => {
  it("shows folder status and density in Folders", () => {
    expect(summary(displayMenu(prefs(), false))).toEqual([
      "# Folder status",
      "*Dot",
      " Counts",
      "—",
      "# Background workspaces",
      "*Hide",
      " Show",
      "—",
      "# Density",
      "*Comfortable",
      " Compact",
    ]);
  });

  it("adds Workspaces shown above in Focus", () => {
    expect(summary(displayMenu(prefs({ mode: "focus", shownAbove: "hide" }), false))).toEqual([
      "# Folder status",
      "*Dot",
      " Counts",
      "—",
      "# Workspaces shown above",
      " Keep in folders",
      " Dim in folders",
      "*Hide from folders",
      "—",
      "# Background workspaces",
      "*Hide",
      " Show",
      "—",
      "# Density",
      "*Comfortable",
      " Compact",
    ]);
  });

  it("leaves out folder status in All open, which has no folder rows", () => {
    expect(summary(displayMenu(prefs({ mode: "open", density: "compact" }), false))).toEqual([
      "# Background workspaces",
      "*Hide",
      " Show",
      "—",
      "# Density",
      " Comfortable",
      "*Compact",
    ]);
  });

  it("offers background workspaces and density in Ship", () => {
    expect(summary(displayMenu(prefs({ mode: "ship" }), false))).toEqual([
      "# Background workspaces",
      "*Hide",
      " Show",
      "—",
      "# Density",
      "*Comfortable",
      " Compact",
    ]);
    expect(summary(displayMenu(prefs({ mode: "inbox", background: "show" }), false))).toEqual([
      "# Background workspaces",
      " Hide",
      "*Show",
      "—",
      "# Density",
      "*Comfortable",
      " Compact",
    ]);
  });

  it("offers only background workspaces in Ship on touch", () => {
    expect(summary(displayMenu(prefs({ mode: "ship" }), true))).toEqual([
      "# Background workspaces",
      "*Hide",
      " Show",
    ]);
  });

  it("leaves out density on touch layouts, which ignore it", () => {
    expect(summary(displayMenu(prefs({ mode: "focus" }), true))).not.toContain("# Density");
    expect(summary(displayMenu(prefs({ mode: "focus" }), true)).at(-1)).toBe(" Show");
  });

  it("sets the chosen preference", () => {
    const counts = displayMenu(prefs(), false).find(
      (entry) => entry.type === "choice" && entry.label === "Counts",
    );
    expect(counts).toMatchObject({ set: { folderStatus: "counts" }, icon: null });
    const show = displayMenu(prefs(), false).find(
      (entry) => entry.type === "choice" && entry.label === "Show",
    );
    expect(show).toMatchObject({ set: { background: "show" } });
  });
});

describe("touchMenus", () => {
  it("is on in the compact layout", () => {
    expect(touchMenus(true, "web")).toBe(true);
    expect(touchMenus(true, "ios")).toBe(true);
  });

  it("is on for tablets that aren't compact", () => {
    expect(touchMenus(false, "ios")).toBe(true);
    expect(touchMenus(false, "android")).toBe(true);
  });

  it("is off on desktop web", () => {
    expect(touchMenus(false, "web")).toBe(false);
  });
});

describe("showsHoverArchive", () => {
  const pointer = { touch: false, hovered: true, editing: false };

  it("shows on a hovered workspace row on a pointer layout", () => {
    expect(showsHoverArchive({ kind: "workspace", queue: false }, pointer)).toBe(true);
  });

  it("stays off queue rows, which have their own action", () => {
    expect(showsHoverArchive({ kind: "workspace", queue: true }, pointer)).toBe(false);
  });

  it("stays off folders, projects and section headers", () => {
    for (const kind of ["folder", "project", "section"] as const)
      expect(showsHoverArchive({ kind, queue: false }, pointer)).toBe(false);
  });

  it("needs the pointer over the row, outside touch layouts and renaming", () => {
    const row = { kind: "workspace", queue: false } as const;
    expect(showsHoverArchive(row, { ...pointer, hovered: false })).toBe(false);
    expect(showsHoverArchive(row, { ...pointer, touch: true })).toBe(false);
    expect(showsHoverArchive(row, { ...pointer, editing: true })).toBe(false);
  });
});
