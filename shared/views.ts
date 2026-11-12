import { type Indicator, worstIndicator } from "./status";
import type { GroupBy, ShownAbove } from "./layout";
import {
  type FolderNode,
  type ProjectNode,
  type WorkspaceDetail,
  type WorkspaceInfo,
  type WorkspaceNode,
  rowKey,
} from "./tree";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// ------------------------------------------------------------------ time

export interface ActivityTimes {
  statusEnteredAt: number | null;
  lastPromptAt: number | null;
  createdAt: number | null;
}

/**
 * The later of the last prompt and the last status change. A workspace with neither falls back
 * to its creation time. `statusEnteredAt` also moves when a workspace is read.
 */
export function lastActivity(times: ActivityTimes): number | null {
  const { statusEnteredAt: status, lastPromptAt: prompt } = times;
  if (status === null && prompt === null) return times.createdAt;
  return Math.max(status ?? -Infinity, prompt ?? -Infinity);
}

/** Local midnight of the day `offset` calendar days from `now`'s day. DST-safe. */
export function localDayStart(now: number, offset = 0): number {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  if (offset !== 0) {
    date.setDate(date.getDate() + offset);
    date.setHours(0, 0, 0, 0);
  }
  return date.getTime();
}

/** Running, or active at or after local midnight. */
export function isToday(
  workspace: ActivityTimes & { indicator: Indicator },
  midnight: number,
): boolean {
  if (workspace.indicator === "running") return true;
  const at = lastActivity(workspace);
  return at !== null && at >= midnight;
}

/** "now", "5m", "3h", "2d", then the local date ("Nov 3"). */
export function relativeTime(at: number, now: number): string {
  const elapsed = now - at;
  if (elapsed < MINUTE) return "now";
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)}m`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)}h`;
  if (elapsed < 7 * DAY) return `${Math.floor(elapsed / DAY)}d`;
  const date = new Date(at);
  return `${MONTHS[date.getMonth()]} ${date.getDate()}`;
}

/** Delay until the next whole minute, so a ticking clock flips labels on time. */
export function msToNextMinute(now: number): number {
  return MINUTE - (now % MINUTE);
}

// ------------------------------------------------------------------ shared

export const PATH_SEPARATOR = " › ";

/** Section and group headers in Focus and All open. */
export interface SectionNode {
  kind: "section";
  key: string;
  label: string;
  /** Lucide icon name; unused when `projectKey` draws an avatar. */
  icon: string;
  /** Tints the icon with this status color. */
  tone: Indicator | null;
  /** All open, grouped by project: avatar and New workspace. */
  projectKey: string | null;
  children: WorkspaceNode[];
  /** Rows inside, nested workers included. */
  count: number;
}

/** The text after the last "/" of a project's display name, or the whole name. */
export function shortName(displayName: string): string {
  const tail = displayName.slice(displayName.lastIndexOf("/") + 1);
  return tail === "" ? displayName : tail;
}

export interface TreeIndex {
  /** Folders in tree order (pinned first, A–Z, depth first) with their names from the top. */
  folders: { id: string; path: string[] }[];
  /** Project ref key → its folder id, or null at the top level. */
  folderOf: Map<string, string | null>;
  projectName: Map<string, string>;
  /** Project ref key → "Fivetro › WarehouseNow › docksnap"; just the short name when unplaced. */
  context: Map<string, string>;
}

export function indexTree(tree: readonly (FolderNode | ProjectNode)[]): TreeIndex {
  const index: TreeIndex = {
    folders: [],
    folderOf: new Map(),
    projectName: new Map(),
    context: new Map(),
  };
  const visit = (nodes: readonly (FolderNode | ProjectNode)[], path: string[]) => {
    for (const node of nodes) {
      if (node.kind === "folder") {
        const inner = [...path, node.name];
        index.folders.push({ id: node.id, path: inner });
        visit(node.children, inner);
      } else {
        index.folderOf.set(node.projectKey, node.folderId);
        index.projectName.set(node.projectKey, node.name);
        index.context.set(node.projectKey, [...path, shortName(node.name)].join(PATH_SEPARATOR));
      }
    }
  };
  visit(tree, []);
  return index;
}

/** What Focus and All open derive their rows from. */
export interface ViewInput {
  workspaces: readonly WorkspaceInfo[];
  /** Worker workspace key → coordinator workspace key (`coordinatorMap`). */
  coordinators: ReadonlyMap<string, string>;
  index: TreeIndex;
  /** Local midnight today (`localDayStart`). */
  midnight: number;
}

function compareText(left: string, right: string): number {
  return left.localeCompare(right, undefined, { sensitivity: "base", numeric: true });
}

function titleOf(workspace: WorkspaceInfo): string {
  return workspace.title ?? workspace.name;
}

/** Title A–Z, then key: the last tie-break everywhere, so order never depends on input order. */
function byTitle(left: WorkspaceInfo, right: WorkspaceInfo): number {
  return compareText(titleOf(left), titleOf(right)) || left.key.localeCompare(right.key);
}

/** Newest first; a missing time sorts last. */
function newestFirst(left: number | null, right: number | null): number {
  return (right ?? -Infinity) - (left ?? -Infinity);
}

function subtreeStatus(node: WorkspaceNode): Indicator | null {
  return worstIndicator(node.indicator, node.workersStatus);
}

export function countRows(nodes: readonly WorkspaceNode[]): number {
  return nodes.reduce((total, node) => total + 1 + countRows(node.workers), 0);
}

function workspaceRow(
  workspace: WorkspaceInfo,
  key: string,
  options: {
    detail: WorkspaceDetail;
    workers?: WorkspaceNode[];
    projectName?: string | null;
  },
): WorkspaceNode {
  const workers = options.workers ?? [];
  return {
    kind: "workspace",
    key,
    workspaceKey: workspace.key,
    projectKey: workspace.projectKey,
    title: titleOf(workspace),
    branch: workspace.branch,
    pinned: workspace.pinnedAt !== null,
    indicator: workspace.indicator,
    indicatorLabel: workspace.indicatorLabel,
    projectName: options.projectName ?? null,
    workers,
    workersStatus: workers.reduce<Indicator | null>(
      (status, worker) => worstIndicator(status, subtreeStatus(worker)),
      null,
    ),
    detail: options.detail,
  };
}

function sectionNode(
  key: string,
  label: string,
  icon: string,
  children: WorkspaceNode[],
  options: { tone?: Indicator | null; projectKey?: string | null } = {},
): SectionNode {
  return {
    kind: "section",
    key,
    label,
    icon,
    tone: options.tone ?? null,
    projectKey: options.projectKey ?? null,
    children,
    count: countRows(children),
  };
}

function activeWorkspaces(input: ViewInput): WorkspaceInfo[] {
  return input.workspaces.filter((workspace) => !workspace.archiving);
}

/** The coordinator's title for a workspace listed flat, or null. */
function coordinatorTitle(
  input: ViewInput,
  byKey: ReadonlyMap<string, WorkspaceInfo>,
  workspace: WorkspaceInfo,
): string | null {
  const coordinator = input.coordinators.get(workspace.key);
  const found = coordinator === undefined ? undefined : byKey.get(coordinator);
  return found ? titleOf(found) : null;
}

/** Context line, short project name for Compact, worker mark and time for a flat row. */
function flatDetail(
  input: ViewInput,
  byKey: ReadonlyMap<string, WorkspaceInfo>,
  workspace: WorkspaceInfo,
  since: "status" | "activity",
  hidePin = false,
): WorkspaceDetail {
  const name = input.index.projectName.get(workspace.projectKey);
  return {
    context: input.index.context.get(workspace.projectKey) ?? null,
    inline: name === undefined ? null : shortName(name),
    since: since === "status" ? workspace.statusEnteredAt : lastActivity(workspace),
    sinceKind: since,
    workerOf: coordinatorTitle(input, byKey, workspace),
    hidePin,
  };
}

// ------------------------------------------------------------------ Focus

export type FocusSectionId = "pinned" | "needs" | "review" | "today";

const FOCUS_SECTIONS: readonly {
  id: FocusSectionId;
  label: string;
  icon: string;
  tone: Indicator | null;
  since: "status" | "activity";
}[] = [
  { id: "pinned", label: "Pinned", icon: "Pin", tone: null, since: "activity" },
  { id: "needs", label: "Needs you", icon: "CircleAlert", tone: "needs_input", since: "status" },
  { id: "review", label: "Ready to review", icon: "CircleCheck", tone: "attention", since: "status" },
  { id: "today", label: "Today", icon: "Clock", tone: null, since: "activity" },
];

const SECTION_RANK: Record<FocusSectionId, number> = { pinned: 0, needs: 1, review: 2, today: 3 };

export function focusSectionKey(id: FocusSectionId): string {
  return `section:focus:${id}`;
}

/** The first section whose rule matches, top to bottom, or null (folders only). */
export function naturalSection(workspace: WorkspaceInfo, midnight: number): FocusSectionId | null {
  if (workspace.pinnedAt !== null) return "pinned";
  if (workspace.indicator === "needs_input" || workspace.indicator === "failed") return "needs";
  if (workspace.indicator === "attention") return "review";
  if (isToday(workspace, midnight)) return "today";
  return null;
}

/**
 * The workspace the user opened, as it was then. Until another workspace opens it keeps that
 * section and sorts by these values, so a read or a new status doesn't move it under the cursor.
 * Pinned isn't held: only the user's own pin or unpin moves a row in or out of it.
 */
export interface Hold {
  workspaceKey: string;
  section: FocusSectionId;
  indicator: Indicator;
  statusEnteredAt: number | null;
  activity: number | null;
}

export function captureHold(workspace: WorkspaceInfo, midnight: number): Hold | null {
  const section = naturalSection(workspace, midnight);
  if (section === null || section === "pinned") return null;
  return {
    workspaceKey: workspace.key,
    section,
    indicator: workspace.indicator,
    statusEnteredAt: workspace.statusEnteredAt,
    activity: lastActivity(workspace),
  };
}

/** The workspace's own section, or the held one while that ranks higher. */
export function focusSection(
  workspace: WorkspaceInfo,
  midnight: number,
  hold: Hold | null,
): FocusSectionId | null {
  const natural = naturalSection(workspace, midnight);
  if (hold === null || hold.workspaceKey !== workspace.key) return natural;
  if (natural === null || SECTION_RANK[natural] > SECTION_RANK[hold.section]) return hold.section;
  return natural;
}

interface SortValues {
  indicator: Indicator;
  statusEnteredAt: number | null;
  activity: number | null;
  pinnedAt: number | null;
}

function sortValues(workspace: WorkspaceInfo, hold: Hold | null): SortValues {
  const pinnedAt = workspace.pinnedAt === null ? null : Date.parse(workspace.pinnedAt);
  const held = hold !== null && hold.workspaceKey === workspace.key;
  return {
    indicator: held ? hold.indicator : workspace.indicator,
    statusEnteredAt: held ? hold.statusEnteredAt : workspace.statusEnteredAt,
    activity: held ? hold.activity : lastActivity(workspace),
    pinnedAt: Number.isNaN(pinnedAt) ? null : pinnedAt,
  };
}

const SECTION_ORDER: Record<FocusSectionId, (left: SortValues, right: SortValues) => number> = {
  pinned: (left, right) => newestFirst(right.pinnedAt, left.pinnedAt),
  needs: (left, right) =>
    Number(left.indicator !== "needs_input") - Number(right.indicator !== "needs_input") ||
    newestFirst(left.statusEnteredAt, right.statusEnteredAt),
  review: (left, right) => newestFirst(left.statusEnteredAt, right.statusEnteredAt),
  // Running rows keep their start order so they don't reshuffle; the rest go newest first.
  today: (left, right) => {
    const running = Number(right.indicator === "running") - Number(left.indicator === "running");
    if (running !== 0) return running;
    return left.indicator === "running"
      ? newestFirst(right.statusEnteredAt, left.statusEnteredAt)
      : newestFirst(left.activity, right.activity);
  },
};

export interface FocusResult {
  sections: SectionNode[];
  /** Workspace ref keys listed in a section. */
  shown: ReadonlySet<string>;
}

/** Status sections above the folder tree. Each workspace lands in at most one, flat. */
export function focusSections(input: ViewInput, hold: Hold | null): FocusResult {
  const workspaces = activeWorkspaces(input);
  const byKey = new Map(workspaces.map((workspace) => [workspace.key, workspace]));
  const buckets = new Map<FocusSectionId, WorkspaceInfo[]>();
  const shown = new Set<string>();
  for (const workspace of workspaces) {
    const id = focusSection(workspace, input.midnight, hold);
    if (id === null) continue;
    const list = buckets.get(id) ?? [];
    list.push(workspace);
    buckets.set(id, list);
    shown.add(workspace.key);
  }
  const sections: SectionNode[] = [];
  for (const definition of FOCUS_SECTIONS) {
    const list = buckets.get(definition.id);
    if (!list) continue;
    const order = SECTION_ORDER[definition.id];
    const key = focusSectionKey(definition.id);
    const rows = list
      .map((workspace) => ({ workspace, values: sortValues(workspace, hold) }))
      .sort((left, right) => order(left.values, right.values) || byTitle(left.workspace, right.workspace))
      .map(({ workspace }) =>
        workspaceRow(workspace, `${key}/${workspace.key}`, {
          detail: flatDetail(input, byKey, workspace, definition.since, definition.id === "pinned"),
        }),
      );
    sections.push(
      sectionNode(key, definition.label, definition.icon, rows, { tone: definition.tone }),
    );
  }
  return { sections, shown };
}

/**
 * The folder tree below the Focus sections. Keep leaves it alone; Dim marks rows listed above;
 * Hide removes them, except a coordinator that still has a listed worker (dimmed). A project
 * records how many of its workspaces moved up, for its "N workspaces shown above" row.
 */
export function applyShownAbove(
  tree: (FolderNode | ProjectNode)[],
  shown: ReadonlySet<string>,
  mode: ShownAbove,
): (FolderNode | ProjectNode)[] {
  if (mode === "keep" || shown.size === 0) return tree;
  let removed = 0;
  const visitWorkspace = (node: WorkspaceNode): WorkspaceNode | null => {
    const workers = node.workers.flatMap((worker) => visitWorkspace(worker) ?? []);
    const listed = shown.has(node.workspaceKey);
    if (listed && mode === "hide" && workers.length === 0) {
      removed += 1;
      return null;
    }
    return listed ? { ...node, workers, dim: true } : { ...node, workers };
  };
  const visit = (node: FolderNode | ProjectNode): FolderNode | ProjectNode => {
    if (node.kind === "folder") return { ...node, children: node.children.map(visit) };
    removed = 0;
    const workspaces = node.workspaces.flatMap((item) => visitWorkspace(item) ?? []);
    return removed > 0 ? { ...node, workspaces, shownAbove: removed } : { ...node, workspaces };
  };
  return tree.map(visit);
}

// ------------------------------------------------------------------ Show in folders

/** The rows to expand, top down, so a workspace's tree row is visible; null if it isn't there. */
export function revealPath(
  tree: readonly (FolderNode | ProjectNode)[],
  workspaceKey: string,
): { target: string; expand: string[] } | null {
  const target = rowKey("workspace", workspaceKey);
  const inWorkspaces = (nodes: readonly WorkspaceNode[], path: string[]): string[] | null => {
    for (const node of nodes) {
      if (node.key === target) return path;
      const hit = inWorkspaces(node.workers, [...path, node.key]);
      if (hit) return hit;
    }
    return null;
  };
  const visit = (nodes: readonly (FolderNode | ProjectNode)[], path: string[]): string[] | null => {
    for (const node of nodes) {
      const hit =
        node.kind === "folder"
          ? visit(node.children, [...path, node.key])
          : inWorkspaces(node.workspaces, [...path, node.key]);
      if (hit) return hit;
    }
    return null;
  };
  const expand = visit(tree, []);
  return expand === null ? null : { target, expand };
}

// ------------------------------------------------------------------ All open

/** Paseo's status-group order and labels (STATUS_BUCKET_ORDER, sidebar.statusBucket.*). */
const STATUS_GROUPS: readonly { indicator: Indicator; label: string; icon: string }[] = [
  { indicator: "needs_input", label: "Needs input", icon: "CircleAlert" },
  { indicator: "failed", label: "Failed", icon: "CircleX" },
  { indicator: "attention", label: "Ready to review", icon: "CircleCheck" },
  { indicator: "running", label: "Working", icon: "CircleDot" },
  { indicator: "done", label: "Done", icon: "CircleCheck" },
];

export type RecencyId = "today" | "yesterday" | "week" | "older";

const RECENCY_GROUPS: readonly { id: RecencyId; label: string; icon: string }[] = [
  { id: "today", label: "Today", icon: "Clock" },
  { id: "yesterday", label: "Yesterday", icon: "History" },
  { id: "week", label: "Last 7 days", icon: "CalendarClock" },
  { id: "older", label: "Older", icon: "Archive" },
];

/** Headers collapsed until the user opens them. */
export const DEFAULT_COLLAPSED: readonly string[] = ["section:open:recency:older"];

function recencyOf(workspace: WorkspaceInfo, midnight: number): RecencyId {
  if (isToday(workspace, midnight)) return "today";
  const at = lastActivity(workspace);
  if (at === null) return "older";
  if (at >= localDayStart(midnight, -1)) return "yesterday";
  if (at >= localDayStart(midnight, -6)) return "week";
  return "older";
}

function groupInto<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  return groups;
}

function byActivity(left: WorkspaceInfo, right: WorkspaceInfo): number {
  return newestFirst(lastActivity(left), lastActivity(right)) || byTitle(left, right);
}

/**
 * Every open workspace: a Pinned group first, then the rest grouped. Folder and Project nest
 * workers under their coordinator; Status and Recency are flat and mark workers with ↳.
 */
export function openGroups(input: ViewInput, groupBy: GroupBy): SectionNode[] {
  const workspaces = activeWorkspaces(input);
  const byKey = new Map(workspaces.map((workspace) => [workspace.key, workspace]));
  const groups: SectionNode[] = [];
  const flat = (workspace: WorkspaceInfo, since: "status" | "activity", hidePin = false) =>
    workspaceRow(workspace, rowKey("workspace", workspace.key), {
      detail: flatDetail(input, byKey, workspace, since, hidePin),
    });

  const pinned = workspaces
    .filter((workspace) => workspace.pinnedAt !== null)
    .map((workspace) => ({ workspace, values: sortValues(workspace, null) }))
    .sort((left, right) => SECTION_ORDER.pinned(left.values, right.values) || byTitle(left.workspace, right.workspace))
    .map(({ workspace }) => flat(workspace, "activity", true));
  if (pinned.length > 0)
    groups.push(sectionNode(`section:open:pinned:${groupBy}`, "Pinned", "Pin", pinned));
  const rest = workspaces.filter((workspace) => workspace.pinnedAt === null);

  if (groupBy === "folder" || groupBy === "project") {
    const inRest = new Set(rest.map((workspace) => workspace.key));
    const nestedUnder = (workspace: WorkspaceInfo): string | null => {
      const coordinator = input.coordinators.get(workspace.key);
      return coordinator !== undefined && inRest.has(coordinator) ? coordinator : null;
    };
    const workersOf = groupInto(
      rest.filter((workspace) => nestedUnder(workspace) !== null),
      (workspace) => nestedUnder(workspace) as string,
    );
    const nest = (workspace: WorkspaceInfo, coordinatorProject: string | null): WorkspaceNode => {
      const workers = (workersOf.get(workspace.key) ?? [])
        .slice()
        .sort(byActivity)
        .map((worker) => nest(worker, workspace.projectKey));
      const name = input.index.projectName.get(workspace.projectKey) ?? null;
      const short = name === null ? null : shortName(name);
      const detail: WorkspaceDetail =
        groupBy === "folder"
          ? {
              context:
                short === null
                  ? workspace.branch
                  : workspace.branch === null
                    ? short
                    : `${short} · ${workspace.branch}`,
              inline: short,
              since: lastActivity(workspace),
              sinceKind: "activity",
              workerOf: coordinatorProject === null ? coordinatorTitle(input, byKey, workspace) : null,
              hidePin: false,
            }
          : {
              context: null,
              inline: workspace.branch,
              since: lastActivity(workspace),
              sinceKind: "activity",
              workerOf: coordinatorProject === null ? coordinatorTitle(input, byKey, workspace) : null,
              hidePin: false,
            };
      return workspaceRow(workspace, rowKey("workspace", workspace.key), {
        detail,
        workers,
        projectName:
          groupBy === "project" && coordinatorProject !== null && coordinatorProject !== workspace.projectKey
            ? name
            : null,
      });
    };
    const tops = rest.filter((workspace) => nestedUnder(workspace) === null).sort(byActivity);

    if (groupBy === "folder") {
      const byFolder = groupInto(tops, (workspace) => input.index.folderOf.get(workspace.projectKey) ?? "");
      for (const folder of input.index.folders) {
        const rows = byFolder.get(folder.id);
        if (rows)
          groups.push(
            sectionNode(
              `section:open:folder:${folder.id}`,
              folder.path.join(PATH_SEPARATOR),
              "Folder",
              rows.map((workspace) => nest(workspace, null)),
            ),
          );
      }
      const loose = byFolder.get("");
      if (loose)
        groups.push(
          sectionNode("section:open:nofolder", "No folder", "Folder", loose.map((workspace) => nest(workspace, null))),
        );
    } else {
      const byProject = groupInto(tops, (workspace) => workspace.projectKey);
      const nameOf = (projectKey: string) => input.index.projectName.get(projectKey) ?? projectKey;
      const keys = [...byProject.keys()].sort(
        (left, right) => compareText(nameOf(left), nameOf(right)) || left.localeCompare(right),
      );
      for (const projectKey of keys)
        groups.push(
          sectionNode(
            `section:open:project:${projectKey}`,
            nameOf(projectKey),
            "Folder",
            (byProject.get(projectKey) ?? []).map((workspace) => nest(workspace, null)),
            { projectKey },
          ),
        );
    }
    return groups;
  }

  if (groupBy === "status") {
    const projectName = (workspace: WorkspaceInfo) => input.index.projectName.get(workspace.projectKey) ?? "";
    for (const definition of STATUS_GROUPS) {
      const rows = rest
        .filter((workspace) => workspace.indicator === definition.indicator)
        .sort(
          (left, right) =>
            newestFirst(left.statusEnteredAt, right.statusEnteredAt) ||
            compareText(projectName(left), projectName(right)) ||
            byTitle(left, right),
        );
      if (rows.length > 0)
        groups.push(
          sectionNode(
            `section:open:status:${definition.indicator}`,
            definition.label,
            definition.icon,
            rows.map((workspace) => flat(workspace, "status")),
            { tone: definition.indicator },
          ),
        );
    }
    return groups;
  }

  const buckets = groupInto(rest, (workspace) => recencyOf(workspace, input.midnight));
  for (const definition of RECENCY_GROUPS) {
    const rows = buckets.get(definition.id);
    if (rows)
      groups.push(
        sectionNode(
          `section:open:recency:${definition.id}`,
          definition.label,
          definition.icon,
          rows.sort(byActivity).map((workspace) => flat(workspace, "activity")),
        ),
      );
  }
  return groups;
}

/** Workspaces the SDK returns that aren't being archived: the "N open" header. */
export function openCount(workspaces: readonly WorkspaceInfo[]): number {
  return workspaces.filter((workspace) => !workspace.archiving).length;
}

// ------------------------------------------------------------------ Counts

export interface StatusCounts {
  needs_input: number;
  failed: number;
  attention: number;
  running: number;
  doneToday: number;
}

export type CountKind = keyof StatusCounts;

const COUNT_ORDER: readonly CountKind[] = ["needs_input", "failed", "attention", "running", "doneToday"];

const COUNT_WORDS: Record<CountKind, (count: number) => string> = {
  needs_input: (count) => `${count} need${count === 1 ? "s" : ""} input`,
  failed: (count) => `${count} failed`,
  attention: (count) => `${count} ready to review`,
  running: (count) => `${count} working`,
  doneToday: (count) => `${count} done today`,
};

function zeroCounts(): StatusCounts {
  return { needs_input: 0, failed: 0, attention: 0, running: 0, doneToday: 0 };
}

/**
 * Folder and project row key → per-status counts of every workspace inside, nested workers and
 * subfolders included. Done counts only when its last activity is today.
 */
export function statusCounts(
  tree: readonly (FolderNode | ProjectNode)[],
  workspaces: readonly WorkspaceInfo[],
  midnight: number,
): Map<string, StatusCounts> {
  const byKey = new Map(workspaces.map((workspace) => [workspace.key, workspace]));
  const result = new Map<string, StatusCounts>();
  const add = (into: StatusCounts, from: StatusCounts) => {
    for (const kind of COUNT_ORDER) into[kind] += from[kind];
  };
  const countWorkspace = (node: WorkspaceNode, into: StatusCounts) => {
    if (node.indicator !== "done") into[node.indicator] += 1;
    else {
      const info = byKey.get(node.workspaceKey);
      const at = info ? lastActivity(info) : null;
      if (at !== null && at >= midnight) into.doneToday += 1;
    }
    for (const worker of node.workers) countWorkspace(worker, into);
  };
  const visit = (node: FolderNode | ProjectNode): StatusCounts => {
    const counts = zeroCounts();
    if (node.kind === "folder") for (const child of node.children) add(counts, visit(child));
    else for (const workspace of node.workspaces) countWorkspace(workspace, counts);
    result.set(node.key, counts);
    return counts;
  };
  for (const node of tree) visit(node);
  return result;
}

/** Non-zero counts in Paseo's status order. */
export function countEntries(counts: StatusCounts): { kind: CountKind; count: number }[] {
  return COUNT_ORDER.filter((kind) => counts[kind] > 0).map((kind) => ({ kind, count: counts[kind] }));
}

/** "2 need input · 1 failed · 5 working · 3 done today". */
export function countsSummary(counts: StatusCounts): string {
  return countEntries(counts)
    .map(({ kind, count }) => COUNT_WORDS[kind](count))
    .join(" · ");
}
