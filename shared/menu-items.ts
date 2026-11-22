import { BUILT_MODES, type ViewMode, type ViewPrefs, isQueueMode } from "./layout";
import { type PrState, prStateLabel } from "./pr";

export type MenuAction =
  | "showInFolders"
  | "toggleSection"
  | "newSubfolder"
  | "rename"
  | "move"
  | "pin"
  | "delete"
  | "newWorkspace"
  | "removeFromFolder"
  | "openPr"
  | "copyBranch"
  | "copyPath"
  | "labels"
  | "archive";

export type MenuEntry =
  | {
      type: "item";
      id: MenuAction;
      label: string;
      /** Lucide icon name. */
      icon: string;
      hint?: string;
      danger?: boolean;
    }
  | { type: "separator" };

export type MenuSubject =
  | { kind: "folder"; pinned: boolean; parentName: string }
  | { kind: "project"; placed: boolean }
  | {
      kind: "workspace";
      pinned: boolean;
      branch: string | null;
      /** Rows in Focus sections and All open groups. */
      showInFolders?: boolean;
      /** The workspace's pull request; null while the PR feed is in error. */
      pr?: { number: number; state: PrState } | null;
      /** Label names it carries. */
      labels?: readonly string[];
    }
  | { kind: "section"; expanded: boolean; project: boolean };

const separator: MenuEntry = { type: "separator" };

export function menuFor(subject: MenuSubject): MenuEntry[] {
  switch (subject.kind) {
    case "folder":
      return [
        { type: "item", id: "newSubfolder", label: "New subfolder", icon: "FolderPlus" },
        { type: "item", id: "rename", label: "Rename", icon: "Pencil" },
        { type: "item", id: "move", label: "Move to…", icon: "FolderInput" },
        {
          type: "item",
          id: "pin",
          label: subject.pinned ? "Unpin from top" : "Pin to top",
          icon: subject.pinned ? "PinOff" : "Pin",
        },
        separator,
        {
          type: "item",
          id: "delete",
          label: "Delete folder",
          icon: "Trash2",
          danger: true,
          hint: `Contents move up to ${subject.parentName}`,
        },
      ];
    case "project": {
      const entries: MenuEntry[] = [
        { type: "item", id: "newWorkspace", label: "New workspace", icon: "Plus" },
        { type: "item", id: "move", label: "Move to folder…", icon: "FolderInput" },
      ];
      if (subject.placed)
        entries.push({
          type: "item",
          id: "removeFromFolder",
          label: "Remove from folder",
          icon: "ArrowUpFromLine",
          hint: "Moves to top level",
        });
      return entries;
    }
    case "workspace": {
      const entries: MenuEntry[] = [
        { type: "item", id: "rename", label: "Rename", icon: "Pencil" },
        {
          type: "item",
          id: "pin",
          label: subject.pinned ? "Unpin" : "Pin",
          icon: subject.pinned ? "PinOff" : "Pin",
        },
        {
          type: "item",
          id: "labels",
          label: "Labels…",
          icon: "Tag",
          ...(subject.labels && subject.labels.length > 0 ? { hint: subject.labels.join(", ") } : {}),
        },
      ];
      if (subject.showInFolders)
        entries.push({
          type: "item",
          id: "showInFolders",
          label: "Show in folders",
          icon: "FolderOpen",
        });
      if (subject.pr)
        entries.push({
          type: "item",
          id: "openPr",
          label: "Open pull request",
          icon: "ExternalLink",
          hint: `#${subject.pr.number} · ${prStateLabel(subject.pr.state)}`,
        });
      if (subject.branch !== null)
        entries.push({ type: "item", id: "copyBranch", label: "Copy branch name", icon: "Copy" });
      entries.push({ type: "item", id: "copyPath", label: "Copy path", icon: "Copy" });
      entries.push(separator, { type: "item", id: "archive", label: "Archive", icon: "Archive" });
      return entries;
    }
    case "section": {
      const entries: MenuEntry[] = [];
      if (subject.project)
        entries.push({ type: "item", id: "newWorkspace", label: "New workspace", icon: "Plus" });
      entries.push({
        type: "item",
        id: "toggleSection",
        label: subject.expanded ? "Collapse" : "Expand",
        icon: subject.expanded ? "ChevronsDownUp" : "ChevronsUpDown",
      });
      return entries;
    }
  }
}

/**
 * The one-press Archive beside the hovered ⋯, as Paseo's sidebar has: workspace rows on pointer
 * layouts. Queue rows leave it out; their trailing action already says what to do.
 */
export function showsHoverArchive(
  row: { kind: "folder" | "project" | "workspace" | "section"; queue: boolean },
  state: { touch: boolean; hovered: boolean; editing: boolean },
): boolean {
  return row.kind === "workspace" && !row.queue && !state.touch && state.hovered && !state.editing;
}

/** The view switcher and Display menus: radio choices that each set one preference. */
export type ChoiceEntry =
  | { type: "header"; label: string }
  | { type: "separator" }
  | {
      type: "choice";
      label: string;
      hint?: string;
      /** Lucide icon name, or null for an empty slot that keeps labels aligned. */
      icon: string | null;
      checked: boolean;
      set: Partial<ViewPrefs>;
    };

interface ModeItem {
  mode: ViewMode;
  label: string;
  icon: string;
  hint: string;
}

const VIEWS: readonly ModeItem[] = [
  { mode: "folders", label: "Folders", icon: "Folder", hint: "Your folder tree" },
  { mode: "focus", label: "Focus", icon: "Target", hint: "What needs you, then your folders" },
  { mode: "open", label: "All open", icon: "List", hint: "Every open workspace, grouped" },
];

const ALL_QUEUES: readonly ModeItem[] = [
  { mode: "inbox", label: "Inbox", icon: "Inbox", hint: "Requests waiting on you, answer in place" },
  { mode: "ship", label: "Ship", icon: "GitMerge", hint: "PRs by what stands between them and merge" },
  {
    mode: "runs",
    label: "Runs",
    icon: "Workflow",
    hint: "Coordinator runs: progress and the worker holding each up",
  },
  { mode: "catchup", label: "Catch up", icon: "History", hint: "What changed since you last cleared it" },
  {
    mode: "cleanup",
    label: "Cleanup",
    icon: "Archive",
    hint: "What can be archived, and what still holds work",
  },
];

/** Queue modes not built yet stay out of the menu. */
const QUEUES = ALL_QUEUES.filter((item) => BUILT_MODES.includes(item.mode));

export function modeLabel(mode: ViewMode): { label: string; icon: string } {
  const found = [...VIEWS, ...QUEUES].find((item) => item.mode === mode) ?? VIEWS[0]!;
  return { label: found.label, icon: found.icon };
}

/** "View": Folders, Focus, All open; then "Queues": the queue modes this build has. */
export function modeMenu(current: ViewMode): ChoiceEntry[] {
  const choice = (item: ModeItem): ChoiceEntry => ({
    type: "choice",
    label: item.label,
    hint: item.hint,
    icon: item.mode === current ? "Check" : item.icon,
    checked: item.mode === current,
    set: { mode: item.mode },
  });
  const entries: ChoiceEntry[] = [{ type: "header", label: "View" }, ...VIEWS.map(choice)];
  if (QUEUES.length > 0)
    entries.push(separator as ChoiceEntry, { type: "header", label: "Queues" }, ...QUEUES.map(choice));
  return entries;
}

/**
 * Display choices for the current mode. Folder status needs folder rows, so All open and the
 * queues leave it out; touch layouts ignore density, so they leave that out. Every mode offers
 * background workspaces.
 */
export function displayMenu(prefs: ViewPrefs, touch: boolean): ChoiceEntry[] {
  const radio = <K extends keyof ViewPrefs>(
    label: string,
    key: K,
    value: ViewPrefs[K],
    hint?: string,
  ): ChoiceEntry => ({
    type: "choice",
    label,
    ...(hint ? { hint } : {}),
    icon: prefs[key] === value ? "Check" : null,
    checked: prefs[key] === value,
    set: { [key]: value } as Partial<ViewPrefs>,
  });
  const groups: ChoiceEntry[][] = [];
  if (prefs.mode !== "open" && !isQueueMode(prefs.mode))
    groups.push([
      { type: "header", label: "Folder status" },
      radio("Dot", "folderStatus", "dot", "Most urgent status, on collapsed rows"),
      radio("Counts", "folderStatus", "counts", "e.g. 2 need input · 5 working · 3 done today"),
    ]);
  if (prefs.mode === "focus")
    groups.push([
      { type: "header", label: "Workspaces shown above" },
      radio("Keep in folders", "shownAbove", "keep"),
      radio("Dim in folders", "shownAbove", "dim"),
      radio("Hide from folders", "shownAbove", "hide", "A coordinator stays while a worker is still listed"),
    ]);
  groups.push([
    { type: "header", label: "Background workspaces" },
    radio("Hide", "background", "hide", "A coordinator's background workers stay with it"),
    radio("Show", "background", "show", "Workspaces of background agents"),
  ]);
  if (!touch)
    groups.push([
      { type: "header", label: "Density" },
      radio("Comfortable", "density", "comfortable", "Two lines per workspace"),
      radio("Compact", "density", "compact", "One line, context inline"),
    ]);
  return groups.flatMap((group, index) => (index === 0 ? group : [separator as ChoiceEntry, ...group]));
}

/**
 * Touch menus: ⋯ always visible, long-press opens the menu, menus and pickers open as sheets.
 * On for the compact layout and for every native device, including tablets that aren't compact.
 */
export function touchMenus(compact: boolean, os: string): boolean {
  return compact || os !== "web";
}
